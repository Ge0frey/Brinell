"use client";
// SC3's form and result. A pasted mint is checked as base58 before any request; a valid one loads Coingecko's
// Solana pools for it, marked with whether Brinell can read their depth. "Run the what-if" posts the parameters
// and shows the reading, the impression and the ladder, labeled not published.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Status, type Move } from "@brinell/engine";
import type { WhatIfPools, WhatIfResult } from "@/lib/what-if";
import { duration, explorerAddress, isUnbounded, price, ratio, short, tokens, usd, usdCompact, usdWhole, utc } from "@/lib/format";
import { Impression } from "@/app/components/Impression";
import { Reading } from "@/app/components/Marks";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const COINGECKO = "https://www.coingecko.com/en/api";
const SLOW_MS = 60_000;

type Pools = { kind: "idle" } | { kind: "loading" } | { kind: "ready"; data: WhatIfPools } | { kind: "error"; error: string; code: string };
type Run =
  | { kind: "idle"; note?: string }
  | { kind: "running"; slow: boolean }
  | { kind: "done"; result: WhatIfResult }
  | { kind: "error"; error: string; code: string };

const TWAPS = [
  { value: "1h", label: "1 h" },
  { value: "8h", label: "8 h" },
  { value: "24h", label: "24 h" },
  { value: "7d", label: "7 d" },
  { value: "off", label: "None: no TWAP check" },
];

const parse = (s: string) => Number(s.replace(/,/g, "").trim());

export function WhatIfCheck({ initialMint }: { initialMint: string }) {
  const [mint, setMint] = useState(initialMint);
  const [mintError, setMintError] = useState<string | null>(null);
  const [pools, setPools] = useState<Pools>({ kind: "idle" });
  const [pool, setPool] = useState("");
  const [ltv, setLtv] = useState("65");
  const [cap, setCap] = useState("1,000,000");
  const [twap, setTwap] = useState("1h");
  const [divergence, setDivergence] = useState("3.00");
  const [upper, setUpper] = useState("");
  const [run, setRun] = useState<Run>({ kind: "idle" });
  const lookupId = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const abort = useRef<AbortController | null>(null);
  const busy = useRef(false);

  function lookup(m: string) {
    const id = ++lookupId.current;
    setPools({ kind: "loading" });
    fetch(`/api/what-if/pools?mint=${encodeURIComponent(m)}`)
      .then(async (r) => {
        const body = await r.json();
        if (id !== lookupId.current) return;
        if (!r.ok) {
          setPools({ kind: "error", error: body.error ?? "Coingecko's pools couldn't be loaded.", code: body.code ?? "error" });
          return;
        }
        const data = body as WhatIfPools;
        setPools({ kind: "ready", data });
        setPool(data.pools.find((p) => p.reader)?.address ?? "");
      })
      .catch(() => {
        if (id === lookupId.current) setPools({ kind: "error", error: "Coingecko's pools couldn't be loaded. Try again.", code: "network" });
      });
  }

  const lookupFirst = useEffectEvent((m: string) => lookup(m));
  useEffect(() => {
    if (!BASE58.test(initialMint)) return;
    const t = window.setTimeout(() => lookupFirst(initialMint), 0);
    return () => window.clearTimeout(t);
  }, [initialMint]);

  function onMint(v: string) {
    setMint(v);
    setMintError(null);
    window.clearTimeout(timer.current);
    const m = v.trim();
    if (!BASE58.test(m)) {
      lookupId.current++;
      setPools({ kind: "idle" });
      setPool("");
      return;
    }
    timer.current = window.setTimeout(() => lookup(m), 350);
  }

  function checkMintField(): boolean {
    const m = mint.trim();
    if (BASE58.test(m)) return true;
    setMintError(m ? "That isn't a token mint. A Solana mint address is 32 to 44 base58 characters." : "Paste a token mint.");
    return false;
  }

  function runIt() {
    if (busy.current) return;
    if (!checkMintField()) return;
    if (pools.kind === "error") {
      setRun({ kind: "error", error: pools.error, code: pools.code });
      return;
    }
    if (pools.kind !== "ready" || !pool) {
      setRun({ kind: "error", error: pools.kind === "loading" ? "Coingecko's pools are still loading." : "Pick a source pool first.", code: "no-pool-picked" });
      return;
    }
    busy.current = true;
    const ctrl = new AbortController();
    abort.current = ctrl;
    setRun({ kind: "running", slow: false });
    const slow = window.setTimeout(() => setRun((r) => (r.kind === "running" ? { kind: "running", slow: true } : r)), SLOW_MS);
    const heuristicUpper = upper.trim() === "" ? null : parse(upper);
    fetch("/api/what-if", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mint: mint.trim(), pool, ltv: parse(ltv), cap: parse(cap), twap, divergence: parse(divergence), heuristicUpper }),
      signal: ctrl.signal,
    })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) setRun({ kind: "error", error: body.error ?? "The what-if couldn't run.", code: body.code ?? "error" });
        else setRun({ kind: "done", result: body as WhatIfResult });
      })
      .catch(() => {
        if (ctrl.signal.aborted) setRun({ kind: "idle", note: "Cancelled. Nothing was published." });
        else setRun({ kind: "error", error: "The what-if couldn't reach Brinell's server. Try again.", code: "network" });
      })
      .finally(() => {
        window.clearTimeout(slow);
        busy.current = false;
        abort.current = null;
      });
  }

  const ready = pools.kind === "ready" ? pools.data : null;
  const readable = ready?.pools.filter((p) => p.reader) ?? [];
  const running = run.kind === "running";

  return (
    <div className="whatif">
      <form className="whatif-form" noValidate onSubmit={(e) => { e.preventDefault(); runIt(); }}>
        <label className="field-ctl">
          <span>Token mint</span>
          <input
            className="mono-in"
            type="text"
            value={mint}
            placeholder="Token mint address"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={mintError ? true : undefined}
            aria-describedby="wi-mint-msg"
            onChange={(e) => onMint(e.target.value)}
            onBlur={() => mint.trim() && checkMintField()}
          />
        </label>
        <p className={mintError || pools.kind === "error" ? "wi-msg err" : "wi-msg"} id="wi-mint-msg" aria-live="polite">
          {mintError ?? (pools.kind === "loading" ? "Loading Coingecko's pools…" : pools.kind === "error" ? pools.error : ready ? `${ready.symbol} · ${ready.pools.length} pools on Coingecko, ${readable.length} Brinell can read` : "")}
        </p>
        <label className="field-ctl">
          <span>Source pool, from Coingecko&apos;s pools for this token</span>
          <select value={pool} disabled={!ready || readable.length === 0} onChange={(e) => setPool(e.target.value)}>
            {!ready && <option value="">{pools.kind === "loading" ? "Loading…" : "Paste a mint first"}</option>}
            {ready && readable.length === 0 && <option value="">No Orca, Raydium CLMM or Meteora DLMM pool</option>}
            {ready?.pools.map((p) => (
              <option key={p.address} value={p.address} disabled={!p.reader}>
                {p.kind ?? p.dex} {p.name} · {usdCompact(p.reserveUsd)}{p.reader ? "" : " · depth not read"}
              </option>
            ))}
          </select>
        </label>
        <div className="pair">
          <label className="field-ctl"><span>LTV, %</span><input className="mono-in" type="text" inputMode="decimal" value={ltv} onChange={(e) => setLtv(e.target.value)} /></label>
          <label className="field-ctl"><span>Deposit cap, tokens</span><input className="mono-in" type="text" inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value)} /></label>
        </div>
        <div className="pair">
          <label className="field-ctl">
            <span>TWAP period</span>
            <select value={twap} onChange={(e) => setTwap(e.target.value)}>
              {TWAPS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </label>
          <label className="field-ctl"><span>Max divergence, %</span><input className="mono-in" type="text" inputMode="decimal" value={divergence} disabled={twap === "off"} onChange={(e) => setDivergence(e.target.value)} /></label>
        </div>
        <label className="field-ctl"><span>Heuristic upper, USD</span><input className="mono-in" type="text" inputMode="decimal" value={upper} placeholder="none" onChange={(e) => setUpper(e.target.value)} /></label>
        <button className="btn btn-primary" type="submit" disabled={running}>{running ? "Running…" : "Run the what-if"}</button>
        <p className="attr">Pools: <a href={COINGECKO}>Powered by Coingecko</a>{ready && `, fetched ${utc(ready.fetchedAt)}`}{ready?.fromFallback && " (Coingecko's last values)"}</p>
      </form>

      <div className="wi-out">
        {run.kind === "idle" && (
          <p className="state-note">
            <span>{run.note ?? "Paste a mint, pick a pool and run: the reading shows here. Nothing is published."}</span>
          </p>
        )}
        {run.kind === "running" && !run.slow && (
          <ol className="steps" role="status">
            <li className="done"><span className="tick">✓</span>Mint and pool checked</li>
            <li className="now"><span className="tick">→</span>Pricing the push…</li>
            <li><span className="tick"></span>Setting the safe cap</li>
          </ol>
        )}
        {run.kind === "running" && run.slow && (
          <p className="state-note" role="status">
            <span><strong>Still computing.</strong> The engine is walking the source pool&apos;s depth and the token&apos;s arbitrage pools.</span>{" "}
            <button className="btn btn-outline" type="button" onClick={() => abort.current?.abort()}>Cancel</button>
          </p>
        )}
        {run.kind === "error" && (
          <p className="state-note" role="alert">
            <span><strong>{run.error}</strong>{run.code === "no-pool" && " Brinell needs a pool to press."}</span>
          </p>
        )}
        {run.kind === "done" && <Result r={run.result} />}
      </div>
    </div>
  );
}

function heldFor(m: Move, twap: string): string {
  const h = m.hold;
  if (h.path === "none") return twap === "off" ? "no TWAP check" : "inside the TWAP band";
  if (h.path === "spikes") return `${duration(h.seconds)}, ${h.samples} spikes`;
  return `${duration(h.seconds)}, steady`;
}

function heldSentence(m: Move): string {
  const h = m.hold;
  if (h.path === "spikes") return ` held ${duration(h.seconds)} by ${h.samples} spikes`;
  if (h.path === "steady") return ` held ${duration(h.seconds)}`;
  return " in one bundle";
}

function refusal(m: Move, r: WhatIfResult): string {
  if (m.refused === "heuristic") return `The reserve refuses this price: ${price(m.read)} is above the heuristic bound of ${price(r.params.heuristicUpper ?? 0)}. Nothing to gain.`;
  if (m.refused === "twap") return `klend refuses this price: ${price(m.read)} strays more than ${r.params.maxDivergenceBps / 100}% from the TWAP. Nothing to gain.`;
  return "The reserve doesn't read this price. Nothing to gain.";
}

function Result({ r }: { r: WhatIfResult }) {
  const f = r.figures;
  const unbounded = isUnbounded(f.ratioBps);
  const pays = BigInt(f.ratioBps) < 10_000n;
  const word = f.status === Status.Unsafe ? "Unsafe" : "Safe";
  const capWords = `With the cap at ${tokens(f.currentCap, r.decimals)} and LTV at ${r.params.ltvPct}%`;
  const push = f.worstMoveBps / 100;
  const allRefused = r.ladder.every((e) => e.move.refused);
  return (
    <>
      <p className="wi-label">What-if · not published</p>
      <section className="verdict" aria-label="What-if reading">
        <div>
          <Reading status={f.status} stale={false} ratioBps={f.ratioBps} />
          {unbounded ? (
            <>
              {allRefused ? (
                <p className="reading-cap"><b>{word}.</b> {capWords}, no push on {r.pool.label} gets a price the reserve accepts.</p>
              ) : (
                <p className="reading-cap">
                  <b>{word}.</b> {capWords}, no push the reserve accepts gains anything: each lets a deposit borrow less than it is worth
                  {r.heuristicMaxX != null && `, up to the heuristic bound at +${Math.round(r.heuristicMaxX * 1000) / 10}%`}.
                </p>
              )}
              <p className="formula-line">∞ = no push gains anything</p>
            </>
          ) : (
            <>
              <p className="reading-cap">
                <b>{word}.</b> {capWords},{" "}
                {pays
                  ? `faking ${r.token}'s price pays: the worst move, +${push}%${r.worst ? heldSentence(r.worst) : ""}, costs ${usd(f.costUsdMicro)} and would pay ${usd(f.gainUsdMicro)}.`
                  : `faking ${r.token}'s price costs ${ratio(f.ratioBps).replace("×", "")} times what it pays at the worst move, +${push}%${r.worst ? heldSentence(r.worst) : ""}.`}
              </p>
              <p className="formula-line">{ratio(f.ratioBps)} = cost {usd(f.costUsdMicro)} ÷ gain {usd(f.gainUsdMicro)}</p>
            </>
          )}
          <dl className="vals">
            <dt>margin</dt>
            <dd>{unbounded ? "n/a" : usd(f.marginUsdMicro)}<span className="src">cost minus gain</span></dd>
            <dt>safe cap</dt>
            <dd>
              {isUnbounded(f.safeCap) ? "no limit" : `${tokens(f.safeCap, r.decimals)} against ${tokens(f.currentCap, r.decimals)}`}
              <span className="src">at LTV {r.params.ltvPct}%</span>
            </dd>
          </dl>
        </div>
        <figure>
          <Impression kind="report" width={420} height={420} poolKey={r.pool.address} push={unbounded ? 0 : push} />
          <figcaption>
            {unbounded ? `${r.pool.label}, unpressed` : `${r.pool.label} pressed to +${push}%`}, at slot {r.slot.toLocaleString("en-US")} · liquidity profile illustrative
          </figcaption>
        </figure>
      </section>
      <table className="ladder">
        <thead>
          <tr><th scope="col">Push</th><th scope="col">Held for</th><th scope="col">Cost</th><th scope="col">Gain</th><th scope="col">Net profit</th><th scope="col">Pays?</th></tr>
        </thead>
        <tbody>
          {r.ladder.map((row) => {
            const m = row.move;
            return (
              <tr key={row.label} className={row.worst ? "worst" : undefined}>
                <td className="push">{row.label}{(row.worst || row.note) && <small>{row.worst ? "the worst move" : row.note}</small>}</td>
                {m.refused ? (
                  <td colSpan={5} className="refused">{refusal(m, r)}</td>
                ) : (
                  <>
                    <td data-l="Held for">{heldFor(m, r.params.twap)}</td>
                    <td data-l="Cost">{usdWhole(m.costUsd)}{m.outOfRange && <span className="tag">past the depth read</span>}</td>
                    <td data-l="Gain">{usdWhole(m.gainUsd)}</td>
                    <td data-l="Net profit">{usdWhole(m.profitUsd)}</td>
                    <td data-l="Pays?">{m.pays ? "Yes" : "No"}</td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {r.heuristicMaxX == null && !allRefused && (
        <p className="ladder-note">No heuristic bound: Brinell searches every push to +{Math.round(r.searchedTo * 100)}% in 1% steps.</p>
      )}
      <div className="wi-foot">
        <p>
          Priced from {r.pool.kind} pool <a className="mono" href={explorerAddress(r.pool.address, "mainnet")}>{short(r.pool.address)}</a> at
          slot {r.slot.toLocaleString("en-US")}, {price(r.p0)} now: the pool&apos;s price in {r.paid.symbol} × {r.paid.symbol} at {price(r.paid.usd)}, {r.paid.source}. Borrowing against{" "}
          <a href={explorerAddress(r.market.address, "mainnet")}>{r.market.name}</a>
          {r.borrowSymbol && <>, whose deepest borrowable is {r.borrowSymbol}</>}.
        </p>
        {r.depthNotes.map((n) => <p key={n}>{n}.</p>)}
        <p className="computed">Computed by Brinell, not a Coingecko field. Inputs hash <span className="mono">{r.inputsHash.slice(0, 8)}…{r.inputsHash.slice(-4)}</span>, not stored.</p>
        <p className="attr">
          Pools and trades: <a href={COINGECKO}>Powered by Coingecko</a>
          {r.coingeckoFetchedAt != null && `, fetched ${utc(r.coingeckoFetchedAt)}`}
          {r.coingeckoFromFallback && " (Coingecko's last values, up to 24 h old)"}
        </p>
      </div>
    </>
  );
}
