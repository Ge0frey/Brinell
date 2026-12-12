"use client";
import Link from "next/link";
import { useState } from "react";
import { Status } from "@brinell/engine";
import type { VaultView } from "@/lib/data";
import { age, explorerTx, ratio, short } from "@/lib/format";
import { FIXED_NOTE } from "@/lib/labels";
import { Reading, StatusWord } from "../components/Marks";

type Signer = { address: string; tokens: number; left: number };
type Result =
  | { state: "sending" }
  | { state: "accepted" | "refused" | "pending"; signature: string; errorCode: number | null }
  | { state: "error"; message: string };

const hours = (s: number) => (s % 3600 === 0 ? `${s / 3600} h` : `${Math.round(s / 60)} min`);
const ageShort = (s: number) => age(s).replace(" ago", "");

function reason(v: VaultView, code: number | null): string {
  const c = v.collateral;
  const r = c.report;
  switch (code) {
    case 6001:
      if (r.status === Status.UnderReview) return "The guarded report is under review, so the guard refuses deposits against it.";
      return `The guarded report says faking this price pays: cost is ${ratio(r.ratioBps)} the gain, below the vault's ${ratio(v.minRatioBps)} minimum.`;
    case 6000:
      return `The guarded report is ${ageShort(c.ageS)} old, over the vault's ${hours(v.maxAgeS)} maximum.`;
    case 6002:
      return "The guarded report wasn't published by the keeper Brinell's config trusts.";
    case 6003:
      return "The guarded report covers a different reserve than this vault expects.";
    default:
      return code == null ? "The transaction failed." : `The transaction failed with error ${code}.`;
  }
}

const ERROR_NAME: Record<number, string> = { 6000: "STALE", 6001: "UNSAFE", 6002: "UNTRUSTED_KEEPER", 6003: "REPORT_MISMATCH" };

function ResultBox({ v, result }: { v: VaultView; result: Result | undefined }) {
  if (!result) return <div className="result pending" aria-live="polite">No deposit yet.</div>;
  if (result.state === "sending") return <div className="result pending" aria-live="polite" role="status">Sending to devnet…</div>;
  if (result.state === "error") return <div className="result no" aria-live="polite"><strong>Not sent</strong>{result.message}</div>;
  const link = <a className="mono" href={explorerTx(result.signature)}>{short(result.signature)}</a>;
  if (result.state === "accepted") {
    return <div className="result ok" aria-live="polite"><strong>Accepted</strong>1 test token deposited · {link}</div>;
  }
  if (result.state === "pending") {
    return (
      <div className="result pending" aria-live="polite">
        <strong>Not confirmed yet</strong>Signature <span className="mono">{short(result.signature)}</span> ·{" "}
        <a href={explorerTx(result.signature)}>Check it on the explorer</a>
      </div>
    );
  }
  const name = result.errorCode != null ? ERROR_NAME[result.errorCode] : undefined;
  return (
    <div className="result no" aria-live="polite">
      <strong>Refused{name ? `: ${name} (${result.errorCode})` : ""}</strong>
      {reason(v, result.errorCode)} The failed transaction is on devnet · {link}
    </div>
  );
}

function Slip({ v, signer, busy, result, onDeposit }: { v: VaultView; signer: Signer | null; busy: boolean; result: Result | undefined; onDeposit: () => void }) {
  const c = v.collateral;
  const r = c.report;
  const sending = result?.state === "sending";
  return (
    <article className="slip" id={v.key} aria-labelledby={`v-${v.key}-h`}>
      <h2 id={`v-${v.key}-h`}>{v.key === "live" ? "Live vault" : "What-if vault"}</h2>
      <Reading status={r.status} stale={c.stale} ratioBps={r.ratioBps} />
      <p className="guards">
        {v.key === "live" ? (
          <>Guards <Link href={`/reserves/${r.reserve}?scenario=live`}>{c.token}&apos;s live report</Link> on {c.marketName}.</>
        ) : (
          <>Guards <Link href={`/reserves/${r.reserve}?scenario=whatif`}>a what-if report</Link>: {c.whatIf?.name ?? c.token}, published to devnet, not live.</>
        )}
        {c.fixed && ` ${FIXED_NOTE}.`}
      </p>
      <dl className="fields">
        <div className="fld"><dt>Report</dt><dd><StatusWord status={r.status} stale={c.stale} /></dd></div>
        <div className="fld"><dt>Minimum</dt><dd>{ratio(v.minRatioBps)}</dd></div>
        <div className="fld"><dt>Age · max</dt><dd>{ageShort(c.ageS)} · {hours(v.maxAgeS)}</dd></div>
        <div className="fld"><dt>Report account</dt><dd>{short(r.address)}</dd></div>
      </dl>
      <div className="act">
        <button className="btn btn-primary deposit" type="button" disabled={!signer || busy || sending} onClick={onDeposit}>
          {sending ? "Sending to devnet…" : "Deposit 1 test token"}
        </button>
      </div>
      <ResultBox v={v} result={result} />
    </article>
  );
}

export function VaultCheck({ vaults }: { vaults: VaultView[] }) {
  const [signer, setSigner] = useState<Signer | null>(null);
  const [signerState, setSignerState] = useState<"none" | "loading" | "busy" | "down" | "unavailable">("none");
  const [results, setResults] = useState<Record<string, Result>>({});
  const inFlight = Object.values(results).some((r) => r.state === "sending");

  async function useDemoSigner() {
    setSignerState("loading");
    try {
      const res = await fetch("/api/vault/demo-signer", { cache: "no-store" });
      const body = await res.json();
      if (res.status === 503) return setSignerState("unavailable");
      if (!res.ok) return setSignerState("down");
      setSigner(body as Signer);
      setSignerState(body.left === 0 ? "busy" : "none");
    } catch {
      setSignerState("down");
    }
  }

  async function deposit(key: string) {
    setResults((r) => ({ ...r, [key]: { state: "sending" } }));
    try {
      const res = await fetch("/api/vault/demo-deposit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ vault: key }) });
      const body = await res.json();
      if (res.status === 429) {
        setSignerState("busy");
        setSigner((s) => s && { ...s, left: 0 });
        setResults((r) => {
          const rest = { ...r };
          delete rest[key];
          return rest;
        });
        return;
      }
      if (!res.ok) {
        setResults((r) => ({ ...r, [key]: { state: "error", message: body.error ?? "Devnet isn't responding. Nothing was sent." } }));
        if (typeof body.left === "number") setSigner((s) => s && { ...s, left: body.left });
        return;
      }
      setResults((r) => ({ ...r, [key]: { state: body.state, signature: body.signature, errorCode: body.errorCode } }));
      setSigner((s) => s && { ...s, tokens: body.tokens, left: body.left });
    } catch {
      setResults((r) => ({ ...r, [key]: { state: "error", message: "Devnet isn't responding. Nothing was sent." } }));
    }
  }

  const landed = Object.values(results).filter((r) => r.state === "accepted" || r.state === "refused").length;

  return (
    <>
      <div className="signer">
        {!signer && signerState !== "unavailable" && (
          <>
            <p className="signer-line"><strong>Choose a signer to deposit.</strong> No wallet is needed for the demo signer.</p>
            <div className="signer-choice">
              <button className="btn btn-primary" type="button" onClick={useDemoSigner} disabled={signerState === "loading"}>
                {signerState === "loading" ? "Reading the demo signer…" : "Use the demo signer"}
              </button>
            </div>
          </>
        )}
        {signer && (
          <p className="signer-line" role="status">
            <strong>Demo signer</strong>
            <span>{signer.tokens.toLocaleString("en-US")} test tokens</span>
            <span>{signer.left} deposit{signer.left === 1 ? "" : "s"} left this hour</span>
            {landed > 0 && <span>{landed === 2 ? "Both deposits landed on devnet." : "The deposit landed on devnet."}</span>}
          </p>
        )}
        {signerState === "busy" && (
          <p className="state-note" role="alert">
            <span><strong>Demo signer busy.</strong> It has used this hour&apos;s 10 deposits for your session. Try again later.</span>
          </p>
        )}
        {signerState === "down" && (
          <p className="state-note" role="alert">
            <span><strong>Devnet isn&apos;t responding.</strong> Nothing was sent.</span>{" "}
            <button className="btn btn-outline" type="button" onClick={useDemoSigner}>Retry</button>
          </p>
        )}
        {signerState === "unavailable" && (
          <p className="state-note" role="alert"><span><strong>The demo signer isn&apos;t available on this server.</strong></span></p>
        )}
      </div>
      <div className="vaults">
        {vaults.map((v) => (
          <Slip key={v.key} v={v} signer={signer} busy={inFlight || signerState === "busy"} result={results[v.key]} onDeposit={() => deposit(v.key)} />
        ))}
      </div>
    </>
  );
}
