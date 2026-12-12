// F10.1: checks the replay fixture against mainnet. Every pool balance, feed reading, reserve parameter, borrowable
// balance and borrow is fetched again from the transaction or account the fixture cites and compared exactly; the
// pool's fee is checked by re-running each of the attacker's Saber swaps through the StableSwap maths.
// Usage: pnpm --filter @brinell/cli verify-replay   (MAINNET_RPC_URL: any RPC that serves 2022 transactions)
import { stableSwapExactIn, type StableSwapPool } from "@brinell/engine";
import { SOLEND_USDH as F, type FeedReading } from "@brinell/collect";

const RPC = process.env.MAINNET_RPC_URL || "https://api.mainnet-beta.solana.com";
const SOLEND = "So1endDq2YkqhipRh3WViPa8hdiSpxWy6z3Z6tMCpAo";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

interface TokenBalance {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount: { amount: string };
}
interface Tx {
  slot: number;
  blockTime: number;
  meta: { err: unknown; logMessages: string[]; preTokenBalances: TokenBalance[]; postTokenBalances: TokenBalance[]; loadedAddresses?: { writable: string[]; readonly: string[] } };
  transaction: { message: { accountKeys: string[]; instructions: { programIdIndex: number; accounts: number[]; data: string }[] } };
}

let failed = 0;
let passed = 0;
function check(label: string, ok: boolean, detail: string) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "✓" : "✗"} ${label}: ${detail}`);
}

function b58decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(ALPHABET.indexOf(c));
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const c of s) {
    if (c !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

function b58encode(b: Uint8Array): string {
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  let s = "";
  while (n > 0n) {
    s = ALPHABET[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const x of b) {
    if (x !== 0) break;
    s = "1" + s;
  }
  return s;
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const body = (await res.json()) as { result?: T; error?: { message: string } };
      if (body.error) throw new Error(body.error.message);
      return body.result as T;
    } catch (e) {
      if (attempt >= 4) throw new Error(`${method} failed: ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

const txs = new Map<string, Tx>();
async function tx(sig: string): Promise<Tx> {
  let t = txs.get(sig);
  if (!t) {
    t = await rpc<Tx>("getTransaction", [sig, { encoding: "json", maxSupportedTransactionVersion: 0 }]);
    if (!t) throw new Error(`transaction ${sig} not found`);
    txs.set(sig, t);
  }
  return t;
}

async function accountData(addr: string): Promise<{ owner: string; data: Uint8Array }> {
  const v = await rpc<{ value: { owner: string; data: [string, string] } | null }>("getAccountInfo", [addr, { encoding: "base64" }]);
  if (!v.value) throw new Error(`account ${addr} not found`);
  return { owner: v.value.owner, data: Uint8Array.from(Buffer.from(v.value.data[0], "base64")) };
}

const keysOf = (t: Tx) => [...t.transaction.message.accountKeys, ...(t.meta.loadedAddresses?.writable ?? []), ...(t.meta.loadedAddresses?.readonly ?? [])];
const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");
const short = (s: string) => `${s.slice(0, 6)}…`;
const fmt = (raw: string | bigint, decimals = 6) => (Number(raw) / 10 ** decimals).toLocaleString("en-US", { maximumFractionDigits: decimals });

function balance(t: Tx, account: string, side: "pre" | "post"): bigint {
  const i = keysOf(t).indexOf(account);
  const b = t.meta[side === "pre" ? "preTokenBalances" : "postTokenBalances"].find((x) => x.accountIndex === i);
  if (!b) throw new Error(`${account} has no ${side} balance in the transaction`);
  return BigInt(b.uiTokenAmount.amount);
}

function ownerDelta(t: Tx, owner: string, mint: string): bigint {
  let d = 0n;
  for (const b of t.meta.postTokenBalances) if (b.owner === owner && b.mint === mint) d += BigInt(b.uiTokenAmount.amount);
  for (const b of t.meta.preTokenBalances) if (b.owner === owner && b.mint === mint) d -= BigInt(b.uiTokenAmount.amount);
  return d;
}

const u64 = (d: Uint8Array, off: number) => new DataView(d.buffer, d.byteOffset).getBigUint64(off, true);
const key = (d: Uint8Array, off: number) => b58encode(d.subarray(off, off + 32));

async function pool() {
  const p = F.pool;
  const { owner, data } = await accountData(p.address);
  const ampInitial = u64(data, 3);
  const ampTarget = u64(data, 11);
  const rampStop = u64(data, 27);
  check("pool account", owner === p.program && key(data, 107) === p.vaultA && key(data, 139) === p.vaultB && key(data, 203) === p.mintA && key(data, 235) === p.mintB,
    `Saber swap ${short(p.address)}: vaults ${short(p.vaultA)} ${short(p.vaultB)}, mints USDH and USDC`);
  check("pool amp", ampInitial === BigInt(p.amp) && ampTarget === BigInt(p.amp) && rampStop === 0n, `initial and target ${ampTarget}, never ramped (fixture ${p.amp})`);

  for (const m of p.moments) {
    const t = await tx(m.signature);
    const usdh = balance(t, p.vaultA, m.side);
    const usdc = balance(t, p.vaultB, m.side);
    check(`pool, ${m.label.toLowerCase()}`, usdh === BigInt(m.usdh) && usdc === BigInt(m.usdc) && t.slot === m.slot && iso(t.blockTime) === m.time,
      `${fmt(usdh)} USDH, ${fmt(usdc)} USDC, ${m.side} ${short(m.signature)} at slot ${t.slot}`);
  }

  // Each swap's transfers, in the order the transaction made them: into one vault, then out of the other.
  const transfers = (t: Tx) => {
    const keys = keysOf(t);
    const out: { from: string; to: string; amount: bigint }[] = [];
    for (const inner of (t.meta as { innerInstructions?: { instructions: { programIdIndex: number; accounts: number[]; data: string }[] }[] }).innerInstructions ?? []) {
      for (const ix of inner.instructions) {
        const d = b58decode(ix.data);
        if (keys[ix.programIdIndex] !== TOKEN || d[0] !== 3) continue;
        out.push({ from: keys[ix.accounts[0]!]!, to: keys[ix.accounts[1]!]!, amount: u64(d, 1) });
      }
    }
    return out;
  };
  const swapsOnChain: { signature: string; in: string; amountIn: bigint; amountOut: bigint }[] = [];
  for (const sig of [F.attackerCost.push, F.attackerCost.unwind]) {
    let pending: { in: string; amountIn: bigint } | null = null;
    for (const t of transfers(await tx(sig))) {
      if (t.to === p.vaultA || t.to === p.vaultB) pending = { in: t.to === p.vaultA ? "USDH" : "USDC", amountIn: t.amount };
      else if ((t.from === p.vaultA || t.from === p.vaultB) && pending && t.amount > 0n) {
        swapsOnChain.push({ signature: sig, ...pending, amountOut: t.amount });
        pending = null;
      }
    }
  }
  const same = swapsOnChain.length === p.swaps.length && p.swaps.every((s, i) => {
    const c = swapsOnChain[i]!;
    return c.signature === s.signature && c.in === s.in && c.amountIn === BigInt(s.amountIn) && c.amountOut === BigInt(s.amountOut);
  });
  check("pool swaps", same, `${swapsOnChain.length} Saber swaps in the push and the unwind, each amount as the fixture lists it`);

  // The fee: replay every swap from the balances before it, with the fee kept in the pool. The fixture's fee must give
  // each output exactly; with no fee each output must come out higher.
  for (const [label, sig, start] of [["push", F.attackerCost.push, p.moments[0]!], ["unwind", F.attackerCost.unwind, null]] as const) {
    const t = await tx(sig);
    let usdh = start ? BigInt(start.usdh) : balance(t, p.vaultA, "pre");
    let usdc = start ? BigInt(start.usdc) : balance(t, p.vaultB, "pre");
    let worst = 0;
    let feeFree = Infinity;
    for (const s of p.swaps.filter((x) => x.signature === sig)) {
      const usdcIn = s.in === "USDC";
      const pool = (fee: bigint): StableSwapPool => ({ amp: BigInt(p.amp), reserveIn: usdcIn ? usdc : usdh, reserveOut: usdcIn ? usdh : usdc, feeNumerator: fee, feeDenominator: 1_000_000n });
      const err = (fee: bigint) => Math.abs(Number(stableSwapExactIn(pool(fee), BigInt(s.amountIn)).amountOut - BigInt(s.amountOut))) / Number(s.amountOut);
      worst = Math.max(worst, err(BigInt(p.feeRate)));
      feeFree = Math.min(feeFree, err(0n));
      if (usdcIn) [usdc, usdh] = [usdc + BigInt(s.amountIn), usdh - BigInt(s.amountOut)];
      else [usdh, usdc] = [usdh + BigInt(s.amountIn), usdc - BigInt(s.amountOut)];
    }
    check(`pool fee, ${label}`, worst < 0.000001 && feeFree > 100 * worst,
      `each swap's output within ${(worst * 100).toFixed(5)}% at ${p.feeRate / 100} bp; fee-free maths miss each by at least ${(feeFree * 100).toFixed(4)}%`);
  }
}

async function attacker() {
  const c = F.attackerCost;
  const [push, unwind] = [await tx(c.push), await tx(c.unwind)];
  const usdc = ownerDelta(push, c.wallet, F.pool.mintB) + ownerDelta(unwind, c.wallet, F.pool.mintB);
  const usdh = ownerDelta(push, c.wallet, F.pool.mintA) + ownerDelta(unwind, c.wallet, F.pool.mintA);
  check("attacker's cost", -usdc === BigInt(c.usdcRaw) && usdh === BigInt(c.usdhKeptRaw),
    `wallet ${short(c.wallet)} spent ${fmt(-usdc)} USDC net over the push and unwind, kept ${fmt(usdh)} USDH`);
}

async function feed() {
  const readings: [string, FeedReading][] = [["before the push", F.feed.before], ["read by the 02:16 borrows", F.feed.wave0216], ["read by the 02:53 borrows", F.feed.wave0253]];
  for (const [label, r] of readings) {
    const t = await tx(r.signature);
    const logged = t.meta.logMessages.map((l) => /'result': Some\(([-0-9.e]+)\)/.exec(l)?.[1]).find((x) => x != null);
    check(`feed, ${label}`, keysOf(t).includes(F.feed.address) && logged != null && Number(logged) === r.price && t.slot === r.slot && iso(t.blockTime) === r.time,
      `round result ${logged} (fixture ${r.price}), ${short(r.signature)} at slot ${t.slot}`);
  }
}

async function reserve() {
  const r = F.reserve;
  const { owner, data } = await accountData(r.address);
  check("reserve account", owner === SOLEND && key(data, 10) === r.market && key(data, 42) === r.mint && key(data, 75) === r.supplyVault,
    `${short(r.address)} in market ${short(r.market)}: USDH, supply vault ${short(r.supplyVault)}`);

  const t = await tx(r.configSignature);
  const keys = keysOf(t);
  const ix = t.transaction.message.instructions
    .map((i) => ({ program: keys[i.programIdIndex], accounts: i.accounts.map((a) => keys[a]), data: b58decode(i.data) }))
    .find((i) => i.program === SOLEND && i.data[0] === 16 && i.accounts.includes(r.address));
  const cfg = ix?.data.subarray(1);
  const ok = !!cfg && cfg[1] === r.ltvPct && cfg[3] === r.liquidationThresholdPct && u64(cfg, 24) === BigInt(r.depositLimit) && u64(cfg, 32) === BigInt(r.borrowLimit) && iso(t.blockTime) === r.configTime;
  check("reserve config", ok, cfg ? `UpdateReserveConfig ${short(r.configSignature)}: LTV ${cfg[1]}%, liquidation ${cfg[3]}%, deposit limit ${fmt(u64(cfg, 24))} USDH` : "no UpdateReserveConfig for the reserve");

  const d = r.deposits;
  const dt = await tx(d.signature);
  const held = balance(dt, d.account, d.side);
  check("reserve deposits", d.account === r.supplyVault && held === BigInt(d.value) && dt.slot < F.pool.moments[0]!.slot && dt.slot === d.slot,
    `${fmt(held)} USDH in the supply vault, ${d.side} ${short(d.signature)} at slot ${dt.slot}, before the push`);
}

async function borrowables() {
  for (const b of F.borrowables) {
    const { owner, data } = await accountData(b.reserve);
    const t = await tx(b.signature);
    const avail = balance(t, b.supplyVault, b.side);
    check(`borrowable ${b.symbol}`, owner === SOLEND && key(data, 10) === F.reserve.market && key(data, 42) === b.mint && key(data, 75) === b.supplyVault && avail === BigInt(b.available),
      `${fmt(avail, b.decimals)} ${b.symbol} in ${short(b.supplyVault)} (reserve ${short(b.reserve)}, same market), ${b.side} ${short(b.signature)}`);
  }
}

async function wave() {
  for (const w of F.wave) {
    const t = await tx(w.signature);
    const got = ownerDelta(t, F.incident.borrower, w.mint);
    check(`borrow ${w.symbol}`, t.meta.err == null && got === BigInt(w.amount) && t.slot === w.slot && iso(t.blockTime) === w.time,
      `${fmt(got, w.decimals)} ${w.symbol} to ${short(F.incident.borrower)} at ${w.time.slice(11, 19)}, ${short(w.signature)}`);
  }
}

function sources() {
  const s = F.sources[F.incident.badDebtSource];
  check("bad debt source", !!s && s.url.startsWith("https://"), `$${F.incident.badDebtUsd.toLocaleString("en-US")} cites ${s?.title ?? "nothing"} (a write-up: read, not fetched)`);
}

console.log(`Checking fixtures/replay/solend-usdh.json against mainnet (${new URL(RPC).host})\n`);
try {
  await pool();
  await attacker();
  await feed();
  await reserve();
  await borrowables();
  await wave();
  sources();
} catch (e) {
  failed++;
  console.log(`✗ ${(e as Error).message}`);
}
console.log(`\n${passed} of ${passed + failed} checks match.`);
process.exit(failed ? 1 : 0);
