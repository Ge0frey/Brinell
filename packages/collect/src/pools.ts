import { address, type Address } from "@solana/kit";
import { PublicKey } from "@solana/web3.js";
import {
  DYNAMIC_TICK_ARRAY_DISCRIMINATOR,
  consolidateTick,
  getDynamicTickArrayDecoder,
  getFixedTickArrayDecoder,
  getTickArrayAddress,
  getWhirlpoolDecoder,
} from "@orca-so/whirlpools-client";
import {
  CLMM_PROGRAM_ID,
  ClmmConfigLayout,
  PoolInfoLayout,
  TickArrayLayout,
  getPdaTickArrayAddress,
} from "@raydium-io/raydium-sdk-v2";
import type { ClmmPool } from "@brinell/engine";
import type { MainnetRpc } from "./rpc.ts";

const ORCA_TICKS_PER_ARRAY = 88;
const RAYDIUM_TICKS_PER_ARRAY = 60;
/** ln(1.0001): ticks per unit of log-price. */
const LN_TICK = Math.log(1.0001);

export interface PoolSnapshot {
  dex: "orca" | "raydium";
  address: Address;
  mintA: Address;
  mintB: Address;
  decimalsA: number;
  decimalsB: number;
  tickSpacing: number;
  slot: bigint;
  clmm: ClmmPool;
  /** Resting limit orders inside the covered ticks (Raydium only), in raw units; the depth maths ignores them. */
  limitOrderTicks: number;
}

type Raw = { data: [string, string] } | null;

async function getAccounts(rpc: MainnetRpc, addrs: Address[], minContextSlot?: bigint) {
  const out: Raw[] = [];
  let slot = 0n;
  for (let i = 0; i < addrs.length; i += 100) {
    const res = await rpc
      .getMultipleAccounts(addrs.slice(i, i + 100), { encoding: "base64", ...(minContextSlot ? { minContextSlot } : {}) })
      .send();
    slot = res.context.slot;
    out.push(...(res.value as Raw[]));
  }
  return { accounts: out, slot };
}

const bytes = (a: Raw) => Buffer.from(a!.data[0], "base64");

async function mintDecimals(rpc: MainnetRpc, mints: Address[]): Promise<number[]> {
  const { accounts } = await getAccounts(rpc, mints);
  return accounts.map((a, i) => {
    if (!a) throw new Error(`mint ${mints[i]} not found`);
    return bytes(a)[44]!; // SPL Token and Token-2022 mints keep decimals at byte 44
  });
}

/** Tick-array start indexes covering [lowTick, highTick]. */
function arrayStarts(lowTick: number, highTick: number, span: number): number[] {
  const first = Math.floor(lowTick / span) * span;
  const out: number[] = [];
  for (let s = first; s <= highTick; s += span) out.push(s);
  return out;
}

/** The tick range a price move by factor (1 + maxMove) either way can reach. */
function reach(tickCurrent: number, maxMove: number) {
  const d = Math.ceil(Math.log(1 + maxMove) / LN_TICK) + 1;
  return { low: tickCurrent - d, high: tickCurrent + d };
}

/** An Orca Whirlpool with every initialized tick within a (1 + maxMove) price move either way. */
export async function readOrcaPool(rpc: MainnetRpc, pool: Address, maxMove = 1): Promise<PoolSnapshot> {
  const { accounts, slot } = await getAccounts(rpc, [pool]);
  if (!accounts[0]) throw new Error(`Whirlpool ${pool} not found`);
  const w = getWhirlpoolDecoder().decode(bytes(accounts[0]));
  const span = ORCA_TICKS_PER_ARRAY * w.tickSpacing;
  const { low, high } = reach(w.tickCurrentIndex, maxMove);
  const starts = arrayStarts(low, high, span);
  const addrs = await Promise.all(starts.map(async (s) => (await getTickArrayAddress(pool, s))[0]));
  const { accounts: arrays } = await getAccounts(rpc, addrs, slot);
  const ticks: ClmmPool["ticks"] = [];
  arrays.forEach((a) => {
    if (!a) return; // never initialized: no liquidity changes in it
    const raw = bytes(a);
    const dynamic = raw.subarray(0, 8).equals(Buffer.from(DYNAMIC_TICK_ARRAY_DISCRIMINATOR));
    const ta = dynamic ? getDynamicTickArrayDecoder().decode(raw) : getFixedTickArrayDecoder().decode(raw);
    ta.ticks.forEach((tick, j) => {
      const t = consolidateTick(tick);
      if (t.initialized && t.liquidityNet !== 0n) ticks.push({ index: ta.startTickIndex + j * w.tickSpacing, liquidityNet: t.liquidityNet });
    });
  });
  ticks.sort((a, b) => a.index - b.index);
  const [decimalsA, decimalsB] = await mintDecimals(rpc, [w.tokenMintA, w.tokenMintB]);
  return {
    dex: "orca",
    address: pool,
    mintA: w.tokenMintA,
    mintB: w.tokenMintB,
    decimalsA: decimalsA!,
    decimalsB: decimalsB!,
    tickSpacing: w.tickSpacing,
    slot,
    clmm: {
      sqrtPriceX64: w.sqrtPrice,
      liquidity: w.liquidity,
      tickCurrent: w.tickCurrentIndex,
      feeRate: w.feeRate,
      ticks,
      coveredFrom: starts[0]!,
      coveredTo: starts[starts.length - 1]! + span,
    },
    limitOrderTicks: 0,
  };
}

/** A Raydium CLMM pool with every initialized tick within a (1 + maxMove) price move either way. */
export async function readRaydiumPool(rpc: MainnetRpc, pool: Address, maxMove = 1): Promise<PoolSnapshot> {
  const { accounts, slot } = await getAccounts(rpc, [pool]);
  if (!accounts[0]) throw new Error(`Raydium CLMM pool ${pool} not found`);
  const p = PoolInfoLayout.decode(bytes(accounts[0]));
  const { accounts: cfg } = await getAccounts(rpc, [address(p.configId.toBase58())]);
  const config = ClmmConfigLayout.decode(bytes(cfg[0]!));
  const span = RAYDIUM_TICKS_PER_ARRAY * p.tickSpacing;
  const { low, high } = reach(p.tickCurrent, maxMove);
  const starts = arrayStarts(low, high, span);
  const poolKey = new PublicKey(pool);
  const addrs = starts.map((s) => address(getPdaTickArrayAddress(CLMM_PROGRAM_ID, poolKey, s).publicKey.toBase58()));
  const { accounts: arrays } = await getAccounts(rpc, addrs, slot);
  const ticks: ClmmPool["ticks"] = [];
  let limitOrderTicks = 0;
  for (const a of arrays) {
    if (!a) continue;
    const ta = TickArrayLayout.decode(bytes(a));
    for (const t of ta.ticks) {
      const net = BigInt(t.liquidityNet.toString());
      if (BigInt(t.liquidityGross.toString()) > 0n && net !== 0n) ticks.push({ index: t.tick, liquidityNet: net });
      if (BigInt((t as { ordersAmount?: { toString(): string } }).ordersAmount?.toString() ?? "0") > 0n) limitOrderTicks++;
    }
  }
  ticks.sort((a, b) => a.index - b.index);
  return {
    dex: "raydium",
    address: pool,
    mintA: address(p.mintA.toBase58()),
    mintB: address(p.mintB.toBase58()),
    decimalsA: p.mintDecimalsA,
    decimalsB: p.mintDecimalsB,
    tickSpacing: p.tickSpacing,
    slot,
    clmm: {
      sqrtPriceX64: BigInt(p.sqrtPriceX64.toString()),
      liquidity: BigInt(p.liquidity.toString()),
      tickCurrent: p.tickCurrent,
      feeRate: config.tradeFeeRate,
      ticks,
      coveredFrom: starts[0]!,
      coveredTo: starts[starts.length - 1]! + span,
    },
    limitOrderTicks,
  };
}
