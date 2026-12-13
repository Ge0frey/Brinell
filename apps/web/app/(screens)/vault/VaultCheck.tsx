"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ConnectionProvider, useConnection, useWallet, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletReadyState, type Adapter, type WalletName } from "@solana/wallet-adapter-base";
import { PublicKey, Transaction, type Connection } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { depositIx, errorNumber, TEST_TOKEN_DECIMALS } from "@brinell/collect/vault-ix";
import { Status } from "@brinell/engine";
import type { VaultView } from "@/lib/data";
import { age, explorerTx, ratio, short } from "@/lib/format";
import { FIXED_NOTE } from "@/lib/labels";
import { Reading, StatusWord } from "@/app/components/Marks";

// A wallet's own transactions go through the public devnet endpoint: Wallet Standard reads the cluster from the
// endpoint's name, and the keyed RPC stays on the server.
const DEVNET = "https://api.devnet.solana.com";
const DEVNET_CHAIN = "solana:devnet";
const NO_ADAPTERS: Adapter[] = [];
const ONE_TOKEN = 10n ** BigInt(TEST_TOKEN_DECIMALS);
const FEE_LAMPORTS = 5_000;
const CONFIRM_MS = 30_000;
const FAUCET = "https://faucet.solana.com/";
const NOT_SENT = "Devnet isn't responding. Nothing was sent.";

type Demo = { address: string; tokens: number; left: number };
type Result =
  | { state: "sending" }
  | { state: "accepted" | "refused" | "pending"; signature: string; errorCode: number | null }
  | { state: "error"; message: string };
type WalletRead = { status: "reading" } | { status: "down" } | { status: "read"; tokens: number; lamports: number; devnet: boolean };
type Minting = { state: "idle" | "minting" | "limited" } | { state: "minted"; signature: string; minted: number } | { state: "error"; message: string };

const hours = (s: number) => (s % 3600 === 0 ? `${s / 3600} h` : `${Math.round(s / 60)} min`);
const ageShort = (s: number) => age(s).replace(" ago", "");
const tokensOf = (base: bigint) => Number(base) / 10 ** TEST_TOKEN_DECIMALS;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The Wallet Standard side of a wallet, which the adapter keeps: its accounts list the chains each one serves.
type StdAccount = { address: string; chains: readonly string[] };
type StdSign = { signTransaction(...inputs: { account: StdAccount; chain: string; transaction: Uint8Array }[]): Promise<{ signedTransaction: Uint8Array }[]> };
type StdWallet = { accounts: readonly StdAccount[]; features: Record<string, unknown> };

function standard(adapter: Adapter | undefined, address: string): { account: StdAccount; sign: StdSign | null } | null {
  const w = (adapter as { wallet?: StdWallet } | undefined)?.wallet;
  const account = w && Array.isArray(w.accounts) ? w.accounts.find((a) => a.address === address) : undefined;
  if (!w || !account) return null;
  return { account, sign: (w.features["solana:signTransaction"] as StdSign | undefined) ?? null };
}

/** The wallet's devnet SOL and test tokens, in one read. */
async function readWallet(connection: Connection, owner: PublicKey, mint: PublicKey): Promise<{ tokens: number; lamports: number }> {
  const [wallet, tokens] = await connection.getMultipleAccountsInfo([owner, getAssociatedTokenAddressSync(mint, owner)], "confirmed");
  const amount = tokens && tokens.data.length >= 72 ? new DataView(tokens.data.buffer, tokens.data.byteOffset + 64, 8).getBigUint64(0, true) : 0n;
  return { tokens: tokensOf(amount), lamports: wallet?.lamports ?? 0 };
}

/** Waits up to 30 s for a sent deposit to land: accepted, or refused with the guard's error code. */
async function confirmed(connection: Connection, signature: string): Promise<Result> {
  try {
    const deadline = Date.now() + CONFIRM_MS;
    while (Date.now() < deadline) {
      const st = (await connection.getSignatureStatuses([signature])).value[0];
      if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
        if (!st.err) return { state: "accepted", signature, errorCode: null };
        const t = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
        return { state: "refused", signature, errorCode: errorNumber(t?.meta?.logMessages) };
      }
      await sleep(1000);
    }
  } catch {
    // Sent, but its status couldn't be read: say so with the signature rather than claim nothing was sent.
  }
  return { state: "pending", signature, errorCode: null };
}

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

function Slip({ v, canDeposit, busy, result, onDeposit }: { v: VaultView; canDeposit: boolean; busy: boolean; result: Result | undefined; onDeposit: () => void }) {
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
        <button className="btn btn-primary deposit" type="button" disabled={!canDeposit || busy || sending} onClick={onDeposit}>
          {sending ? "Sending to devnet…" : "Deposit 1 test token"}
        </button>
      </div>
      <ResultBox v={v} result={result} />
    </article>
  );
}

export function VaultCheck({ vaults }: { vaults: VaultView[] }) {
  return (
    <ConnectionProvider endpoint={DEVNET} config={{ commitment: "confirmed" }}>
      <WalletProvider wallets={NO_ADAPTERS} autoConnect={false} onError={() => {}}>
        <Check vaults={vaults} />
      </WalletProvider>
    </ConnectionProvider>
  );
}

function Check({ vaults }: { vaults: VaultView[] }) {
  const { connection } = useConnection();
  const { wallets, wallet, publicKey, connected, select, connect, disconnect, signTransaction } = useWallet();
  const [chosen, setChosen] = useState<"demo" | "wallet" | null>(null);
  const [demo, setDemo] = useState<Demo | null>(null);
  const [demoState, setDemoState] = useState<"none" | "loading" | "busy" | "down" | "unavailable">("none");
  const [walletStep, setWalletStep] = useState<"none" | "choose" | "nowallet" | "connecting" | "notconnected">("none");
  const [walletRead, setWalletRead] = useState<WalletRead>({ status: "reading" });
  const [reads, setReads] = useState(0);
  const [minting, setMinting] = useState<Minting>({ state: "idle" });
  const [results, setResults] = useState<Record<string, Result>>({});
  const wanted = useRef<WalletName | null>(null);
  // One deposit at a time: a second tap before React re-renders the disabled button sends nothing.
  const inFlightRef = useRef(false);
  const inFlight = Object.values(results).some((r) => r.state === "sending");
  const mint = new PublicKey(vaults[0]!.mint);
  const address = publicKey?.toBase58() ?? null;
  const walletOn = chosen === "wallet" && connected && address != null;

  // Connect once the provider has switched to the wallet the visitor picked.
  useEffect(() => {
    if (!wallet || wanted.current !== wallet.adapter.name) return;
    wanted.current = null;
    connect().catch(() => setWalletStep("notconnected"));
  }, [wallet, connect]);

  // Read the connected wallet's devnet SOL and test tokens, and whether its account serves devnet.
  useEffect(() => {
    if (!walletOn || !publicKey) return;
    let current = true;
    const std = standard(wallet?.adapter, publicKey.toBase58());
    const devnet = std ? std.account.chains.includes(DEVNET_CHAIN) : true;
    readWallet(connection, publicKey, mint).then(
      (r) => current && setWalletRead({ status: "read", ...r, devnet }),
      () => current && setWalletRead({ status: "down" }),
    );
    return () => {
      current = false;
    };
    // mint is derived from the vaults, which don't change on this page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletOn, publicKey, wallet, connection, reads]);

  const ready = wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable);

  function leaveWallet() {
    if (connected) disconnect().catch(() => {});
    setWalletStep("none");
    setMinting({ state: "idle" });
  }

  async function useDemoSigner() {
    leaveWallet();
    setChosen("demo");
    setDemoState("loading");
    try {
      const res = await fetch("/api/vault/demo-signer", { cache: "no-store" });
      const body = await res.json();
      if (res.status === 503) return setDemoState("unavailable");
      if (!res.ok) return setDemoState("down");
      setDemo(body as Demo);
      setDemoState(body.left === 0 ? "busy" : "none");
    } catch {
      setDemoState("down");
    }
  }

  function pick(name: WalletName) {
    setChosen("wallet");
    setWalletStep("connecting");
    setWalletRead({ status: "reading" });
    if (wallet?.adapter.name === name) {
      connect().catch(() => setWalletStep("notconnected"));
    } else {
      wanted.current = name;
      select(name);
    }
  }

  function connectWallet() {
    setDemo(null);
    setDemoState("none");
    setChosen("wallet");
    if (ready.length === 0) return setWalletStep("nowallet");
    if (ready.length > 1) return setWalletStep("choose");
    pick(ready[0]!.adapter.name);
  }

  function changeSigner() {
    leaveWallet();
    setDemo(null);
    setDemoState("none");
    setChosen(null);
  }

  async function getTestTokens() {
    if (!address) return;
    setMinting({ state: "minting" });
    try {
      const res = await fetch("/api/vault/test-tokens", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: address }) });
      const body = await res.json();
      if (res.status === 429) return setMinting({ state: "limited" });
      if (!res.ok) return setMinting({ state: "error", message: body.error ?? "Devnet isn't responding. No tokens were minted." });
      setMinting({ state: "minted", signature: body.signature, minted: body.minted });
      setWalletRead((w) => (w.status === "read" ? { ...w, tokens: body.tokens } : w));
    } catch {
      setMinting({ state: "error", message: "Devnet isn't responding. No tokens were minted." });
    }
  }

  /** Signs for devnet: through Wallet Standard with the devnet chain named, else through the adapter. */
  async function signForDevnet(tx: Transaction): Promise<Uint8Array> {
    const std = address ? standard(wallet?.adapter, address) : null;
    if (std?.sign) {
      const [out] = await std.sign.signTransaction({ account: std.account, chain: DEVNET_CHAIN, transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }) });
      return out!.signedTransaction;
    }
    if (!signTransaction) throw new Error("This wallet can't sign transactions.");
    return (await signTransaction(tx)).serialize();
  }

  /** The wallet's deposit: signed in the wallet, sent without preflight so a refusal lands on devnet. */
  async function walletDeposit(v: VaultView): Promise<Result> {
    const user = publicKey!;
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: user, blockhash, lastValidBlockHeight }).add(depositIx(v, user, ONE_TOKEN));
    let signed: Uint8Array;
    try {
      signed = await signForDevnet(tx);
    } catch {
      return { state: "error", message: "The wallet didn't sign. Nothing was sent." };
    }
    const signature = await connection.sendRawTransaction(signed, { skipPreflight: true, maxRetries: 3 });
    return confirmed(connection, signature);
  }

  async function demoDeposit(key: string): Promise<Result | null> {
    const res = await fetch("/api/vault/demo-deposit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ vault: key }) });
    const body = await res.json();
    if (res.status === 429) {
      setDemoState("busy");
      setDemo((s) => s && { ...s, left: 0 });
      return null;
    }
    if (!res.ok) {
      if (typeof body.left === "number") setDemo((s) => s && { ...s, left: body.left });
      return { state: "error", message: body.error ?? NOT_SENT };
    }
    setDemo((s) => s && { ...s, tokens: body.tokens, left: body.left });
    return { state: body.state, signature: body.signature, errorCode: body.errorCode };
  }

  async function deposit(v: VaultView) {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setResults((r) => ({ ...r, [v.key]: { state: "sending" } }));
    let result: Result | null;
    try {
      result = chosen === "wallet" ? await walletDeposit(v) : await demoDeposit(v.key);
    } catch {
      result = { state: "error", message: NOT_SENT };
    } finally {
      inFlightRef.current = false;
    }
    setResults((r) => {
      const next = { ...r };
      if (result) next[v.key] = result;
      else delete next[v.key];
      return next;
    });
    if (chosen === "wallet") setReads((n) => n + 1);
  }

  const landed = Object.values(results).filter((r) => r.state === "accepted" || r.state === "refused").length;
  const landedNote = landed > 0 && <span>{landed === 2 ? "Both deposits landed on devnet." : "The deposit landed on devnet."}</span>;
  const read = walletOn && walletRead.status === "read" ? walletRead : null;
  const walletReady = !!read && read.devnet && read.lamports >= FEE_LAMPORTS && read.tokens >= 1;
  const canDeposit = chosen === "demo" ? !!demo && demoState !== "busy" : walletReady;
  const demoButton = (
    <button className="btn btn-outline" type="button" onClick={useDemoSigner}>Use the demo signer</button>
  );

  return (
    <>
      <div className="signer">
        {chosen == null && (
          <>
            <p className="signer-line"><strong>Choose a signer to deposit.</strong> No wallet is needed for the demo signer.</p>
            <div className="signer-choice">
              <button className="btn btn-outline" type="button" onClick={connectWallet}>Connect a devnet wallet</button>
              <button className="btn btn-primary" type="button" onClick={useDemoSigner}>Use the demo signer</button>
            </div>
          </>
        )}

        {chosen === "demo" && !demo && demoState === "loading" && (
          <p className="signer-line" role="status"><strong>Reading the demo signer…</strong></p>
        )}
        {chosen === "demo" && demo && (
          <p className="signer-line" role="status">
            <strong>Demo signer</strong>
            <span>{demo.tokens.toLocaleString("en-US")} test tokens</span>
            <span>{demo.left} deposit{demo.left === 1 ? "" : "s"} left this hour</span>
            {landedNote}
            <button className="act-link" type="button" onClick={changeSigner}>Change signer</button>
          </p>
        )}
        {chosen === "demo" && demoState === "busy" && (
          <p className="state-note" role="alert">
            <span><strong>Demo signer busy.</strong> It has used this hour&apos;s 10 deposits for your session, or its balance is being refilled. Connect a devnet wallet, or try again later.</span>
            <button className="btn btn-outline" type="button" onClick={connectWallet}>Connect a devnet wallet</button>
          </p>
        )}
        {chosen === "demo" && demoState === "down" && (
          <p className="state-note" role="alert">
            <span><strong>Devnet isn&apos;t responding.</strong> Nothing was sent.</span>{" "}
            <button className="btn btn-outline" type="button" onClick={useDemoSigner}>Retry</button>
          </p>
        )}
        {chosen === "demo" && demoState === "unavailable" && (
          <p className="state-note" role="alert">
            <span><strong>The demo signer isn&apos;t available on this server.</strong> Connect a devnet wallet instead.</span>
            <button className="btn btn-outline" type="button" onClick={connectWallet}>Connect a devnet wallet</button>
          </p>
        )}

        {chosen === "wallet" && walletStep === "nowallet" && (
          <p className="state-note" role="alert">
            <span><strong>No Solana wallet found in this browser.</strong> Install one that supports devnet, or use the demo signer.</span>
            {demoButton}
          </p>
        )}
        {chosen === "wallet" && walletStep === "choose" && !walletOn && (
          <>
            <p className="signer-line"><strong>Choose a wallet.</strong> It signs on devnet; nothing on mainnet is touched.</p>
            <div className="signer-choice">
              {ready.map((w) => (
                <button key={w.adapter.name} className="btn btn-outline" type="button" onClick={() => pick(w.adapter.name)}>{w.adapter.name}</button>
              ))}
              {demoButton}
            </div>
          </>
        )}
        {chosen === "wallet" && walletStep === "connecting" && !walletOn && (
          <p className="signer-line" role="status"><strong>Connecting…</strong> Approve the connection in your wallet.</p>
        )}
        {chosen === "wallet" && walletStep === "notconnected" && !walletOn && (
          <p className="state-note" role="alert">
            <span><strong>The wallet didn&apos;t connect.</strong> Nothing was sent.</span>
            <button className="btn btn-outline" type="button" onClick={connectWallet}>Try again</button>
            {demoButton}
          </p>
        )}

        {walletOn && (
          <p className="signer-line" role="status">
            <strong>Wallet</strong>
            <span className="mono">{short(address!)}</span>
            {walletRead.status === "reading" && <span>Reading its balance on devnet…</span>}
            {read && <span>{read.tokens.toLocaleString("en-US")} test token{read.tokens === 1 ? "" : "s"}</span>}
            {minting.state === "minted" && (
              <span>{minting.minted} minted · <a className="mono" href={explorerTx(minting.signature)}>{short(minting.signature)}</a></span>
            )}
            {landedNote}
            <button className="act-link" type="button" onClick={getTestTokens} disabled={minting.state === "minting"}>
              {minting.state === "minting" ? "Minting on devnet…" : "Get test tokens"}
            </button>
            <button className="act-link" type="button" onClick={changeSigner}>Change signer</button>
          </p>
        )}
        {walletOn && walletRead.status === "down" && (
          <p className="state-note" role="alert">
            <span><strong>Devnet isn&apos;t responding.</strong> The wallet&apos;s balance can&apos;t be read. Nothing was sent.</span>
            <button className="btn btn-outline" type="button" onClick={() => { setWalletRead({ status: "reading" }); setReads((n) => n + 1); }}>Retry</button>
          </p>
        )}
        {read && !read.devnet && (
          <p className="state-note" role="alert">
            <span><strong>Switch your wallet to devnet.</strong> This account doesn&apos;t serve devnet, and the vaults live there.</span>
            {demoButton}
          </p>
        )}
        {read && read.devnet && read.lamports < FEE_LAMPORTS && (
          <p className="state-note" role="alert">
            <span><strong>This wallet has no devnet SOL for fees.</strong> Get some from the <a href={FAUCET}>Solana faucet</a>, or use the demo signer.</span>
            {demoButton}
          </p>
        )}
        {read && read.devnet && read.lamports >= FEE_LAMPORTS && read.tokens < 1 && minting.state !== "limited" && minting.state !== "error" && (
          <p className="state-note" role="status"><span><strong>No test tokens yet.</strong> Get test tokens, then deposit.</span></p>
        )}
        {walletOn && minting.state === "limited" && (
          <p className="state-note" role="alert">
            <span><strong>Test tokens limited.</strong> This wallet has had this hour&apos;s 3 mints, or this hour&apos;s mints for everyone are used. Try again later, or use the demo signer.</span>
            {demoButton}
          </p>
        )}
        {walletOn && minting.state === "error" && (
          <p className="state-note" role="alert">
            <span><strong>Not minted.</strong> {minting.message}</span>
            <button className="btn btn-outline" type="button" onClick={getTestTokens}>Retry</button>
          </p>
        )}
      </div>
      <div className="vaults">
        {vaults.map((v) => (
          <Slip key={v.key} v={v} canDeposit={canDeposit} busy={inFlight} result={results[v.key]} onDeposit={() => deposit(v)} />
        ))}
      </div>
    </>
  );
}
