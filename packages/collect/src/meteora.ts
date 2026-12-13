// Meteora DLMM: the pair account and its bin arrays, decoded from their bytes. A pair keeps its active bin, its bin
// step and its two mints; each bin array holds 70 consecutive bins, and each bin its X and Y balances.
import { address, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress, type Address } from "@solana/kit";
import type { DlmmState } from "@brinell/engine";
import type { MainnetRpc } from "./rpc.ts";

export const DLMM_PROGRAM = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
export const BINS_PER_ARRAY = 70;
const BIN_SIZE = 144;
const BINS_OFFSET = 56;
/** Meteora's fee precision: a base fee of 10⁹ is 100%. */
const FEE_PRECISION = 1_000_000_000;

export interface DlmmPair {
  activeId: number;
  binStep: number;
  /** The base fee, in millionths of the input. */
  feeRate: number;
  status: number;
  mintX: Address;
  mintY: Address;
  reserveX: Address;
  reserveY: Address;
}

const key = (b: Uint8Array, o: number) => getAddressDecoder().decode(b.subarray(o, o + 32));

/** The pair's state, from the account's bytes (discriminator included). */
export function decodePair(b: Uint8Array): DlmmPair {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const baseFactor = v.getUint16(8, true);
  const powerFactor = b[34]!;
  const binStep = v.getUint16(80, true);
  const baseFee = baseFactor * binStep * 10 * 10 ** powerFactor;
  return {
    activeId: v.getInt32(76, true),
    binStep,
    feeRate: Math.round((baseFee / FEE_PRECISION) * 1_000_000),
    status: b[82]!,
    mintX: key(b, 88),
    mintY: key(b, 120),
    reserveX: key(b, 152),
    reserveY: key(b, 184),
  };
}

/** A bin array's index and its bins' balances, from the account's bytes. */
export function decodeBinArray(b: Uint8Array): { index: number; bins: [number, bigint, bigint][] } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const index = Number(v.getBigInt64(8, true));
  const bins: [number, bigint, bigint][] = [];
  for (let i = 0; i < BINS_PER_ARRAY; i++) {
    const o = BINS_OFFSET + i * BIN_SIZE;
    if (o + 16 > b.length) break;
    bins.push([index * BINS_PER_ARRAY + i, v.getBigUint64(o, true), v.getBigUint64(o + 8, true)]);
  }
  return { index, bins };
}

/** The bin array holding a bin: floor division, so bin −1 is in array −1. */
export const binArrayIndex = (binId: number) => Math.floor(binId / BINS_PER_ARRAY);

export async function binArrayAddress(pair: Address, index: number): Promise<Address> {
  const le = new Uint8Array(8);
  new DataView(le.buffer).setBigInt64(0, BigInt(index), true);
  const [pda] = await getProgramDerivedAddress({
    programAddress: address(DLMM_PROGRAM),
    seeds: [new TextEncoder().encode("bin_array"), getAddressEncoder().encode(pair), le],
  });
  return pda;
}

export interface DlmmSnapshot {
  address: Address;
  pair: DlmmPair;
  decimalsX: number;
  decimalsY: number;
  slot: bigint;
  state: DlmmState;
}

type Raw = { data: [string, string]; owner: string } | null;
const bytes = (a: NonNullable<Raw>) => Buffer.from(a.data[0], "base64");

async function accounts(rpc: MainnetRpc, addrs: Address[], minContextSlot?: bigint) {
  const out: Raw[] = [];
  let slot = 0n;
  for (let i = 0; i < addrs.length; i += 100) {
    const res = await rpc
      .getMultipleAccounts(addrs.slice(i, i + 100), { encoding: "base64", ...(minContextSlot ? { minContextSlot } : {}) })
      .send();
    slot = res.context.slot;
    out.push(...(res.value as unknown as Raw[]));
  }
  return { accounts: out, slot };
}

/** A DLMM pair with every bin within a (1 + maxMove) price move either way. */
export async function readMeteoraDlmm(rpc: MainnetRpc, pool: Address, maxMove = 1): Promise<DlmmSnapshot> {
  const { accounts: [acc], slot } = await accounts(rpc, [pool]);
  if (!acc) throw new Error(`DLMM pair ${pool} not found`);
  if (acc.owner !== DLMM_PROGRAM) throw new Error(`${pool} isn't a Meteora DLMM pair`);
  const pair = decodePair(bytes(acc));
  const d = Math.ceil(Math.log(1 + maxMove) / Math.log(1 + pair.binStep / 10_000)) + 1;
  const first = binArrayIndex(pair.activeId - d);
  const last = binArrayIndex(pair.activeId + d);
  const indexes = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const addrs = await Promise.all(indexes.map((i) => binArrayAddress(pool, i)));
  const [{ accounts: arrays }, { accounts: mints }] = await Promise.all([accounts(rpc, addrs, slot), accounts(rpc, [pair.mintX, pair.mintY])]);
  const bins: DlmmState["bins"] = [];
  for (const a of arrays) {
    if (!a) continue; // never initialized: no liquidity in it
    for (const [id, x, y] of decodeBinArray(bytes(a)).bins) if (x > 0n || y > 0n) bins.push([id, x.toString(), y.toString()]);
  }
  bins.sort((a, b) => a[0] - b[0]);
  if (!mints[0] || !mints[1]) throw new Error(`a mint of DLMM pair ${pool} wasn't found`);
  return {
    address: pool,
    pair,
    decimalsX: bytes(mints[0])[44]!,
    decimalsY: bytes(mints[1])[44]!,
    slot,
    state: {
      kind: "dlmm",
      binStep: pair.binStep,
      activeId: pair.activeId,
      bins,
      coveredFrom: first * BINS_PER_ARRAY,
      coveredTo: (last + 1) * BINS_PER_ARRAY - 1,
    },
  };
}
