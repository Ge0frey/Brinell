import { address, type Address } from "@solana/kit";
import { LendingMarket, Reserve } from "@kamino-finance/klend-sdk/dist/@codegen/klend/accounts/index.js";
import { base64, type MainnetRpc } from "./rpc.ts";

export const KLEND_PROGRAM = address("KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD");
const NULL_ADDRESS = "11111111111111111111111111111111";
const U16_MAX = 65535;

/** The fields of a klend reserve that the oracle path and the profit calculation read. Amounts are base units. */
export interface KaminoReserve {
  address: Address;
  market: Address;
  mint: Address;
  symbol: string;
  decimals: number;
  status: number; // 0 active, 1 obsolete, 2 hidden
  ltvPct: number;
  liquidationThresholdPct: number;
  borrowFactorPct: number;
  depositLimit: bigint;
  borrowLimit: bigint;
  availableAmount: bigint;
  borrowedAmount: bigint; // floor of the scaled borrowed amount
  collateralMintSupply: bigint;
  marketPriceUsd: number; // the price klend last stored, as a float
  elevationGroups: number[];
  oracle: {
    scopeFeed: Address | null;
    priceChain: number[]; // padding removed
    twapChain: number[];
    heuristic: { lower: number; upper: number }; // 0 = unset
    maxTwapDivergenceBps: number;
    maxAgePriceSeconds: number;
    maxAgeTwapSeconds: number;
    pythPrice: Address | null;
    switchboardPrice: Address | null;
    switchboardTwap: Address | null;
  };
}

/** klend stores some fractions scaled by 2^60. */
const SF = 2n ** 60n;
const sfToNumber = (v: bigint) => Number(v / SF) + Number(v % SF) / Number(SF);

const bytesToName = (b: number[]) =>
  Buffer.from(b).toString("utf8").replace(/\0+$/, "").trim();

const toAddr = (a: Address | string) => (a.toString() === NULL_ADDRESS ? null : address(a.toString()));

/** PriceHeuristic is { lower, upper, exp }: value = raw / 10^exp. */
const heuristicValue = (raw: bigint, exp: bigint) => (raw === 0n ? 0 : Number(raw) / 10 ** Number(exp));

export function decodeReserve(addr: Address, data: Uint8Array): KaminoReserve {
  const r = Reserve.decode(Buffer.from(data));
  const ti = r.config.tokenInfo;
  const h = ti.heuristic;
  const borrowedSf = BigInt(r.liquidity.borrowedAmountSf.toString());
  return {
    address: addr,
    market: address(r.lendingMarket.toString()),
    mint: address(r.liquidity.mintPubkey.toString()),
    symbol: bytesToName(ti.name),
    decimals: Number(r.liquidity.mintDecimals.toString()),
    status: r.config.status,
    ltvPct: r.config.loanToValuePct,
    liquidationThresholdPct: r.config.liquidationThresholdPct,
    borrowFactorPct: Number(r.config.borrowFactorPct.toString()),
    depositLimit: BigInt(r.config.depositLimit.toString()),
    borrowLimit: BigInt(r.config.borrowLimit.toString()),
    availableAmount: BigInt(r.liquidity.totalAvailableAmount.toString()),
    borrowedAmount: borrowedSf / SF,
    collateralMintSupply: BigInt(r.collateral.mintTotalSupply.toString()),
    marketPriceUsd: sfToNumber(BigInt(r.liquidity.marketPriceSf.toString())),
    elevationGroups: r.config.elevationGroups.filter((g) => g !== 0),
    oracle: {
      scopeFeed: toAddr(ti.scopeConfiguration.priceFeed),
      priceChain: ti.scopeConfiguration.priceChain.filter((i) => i !== U16_MAX),
      twapChain: ti.scopeConfiguration.twapChain.filter((i) => i !== U16_MAX),
      heuristic: {
        lower: heuristicValue(BigInt(h.lower.toString()), BigInt(h.exp.toString())),
        upper: heuristicValue(BigInt(h.upper.toString()), BigInt(h.exp.toString())),
      },
      maxTwapDivergenceBps: Number(ti.maxTwapDivergenceBps.toString()),
      maxAgePriceSeconds: Number(ti.maxAgePriceSeconds.toString()),
      maxAgeTwapSeconds: Number(ti.maxAgeTwapSeconds.toString()),
      pythPrice: toAddr(ti.pythConfiguration.price),
      switchboardPrice: toAddr(ti.switchboardConfiguration.priceAggregator),
      switchboardTwap: toAddr(ti.switchboardConfiguration.twapAggregator),
    },
  };
}

/** Every reserve owned by klend on mainnet. */
export async function fetchAllReserves(rpc: MainnetRpc): Promise<KaminoReserve[]> {
  const accounts = await rpc
    .getProgramAccounts(KLEND_PROGRAM, {
      encoding: "base64",
      filters: [
        { dataSize: BigInt(Reserve.layout.span + 8) },
        { memcmp: { offset: 0n, bytes: base64(Reserve.discriminator) as never, encoding: "base64" } },
      ],
    })
    .send();
  return accounts.map((a) => decodeReserve(a.pubkey, Buffer.from(a.account.data[0], "base64")));
}

export interface KaminoMarket {
  address: Address;
  name: string;
}

export async function fetchMarkets(rpc: MainnetRpc, addresses: (Address | string)[]): Promise<KaminoMarket[]> {
  const out: KaminoMarket[] = [];
  for (let i = 0; i < addresses.length; i += 100) {
    const batch = addresses.slice(i, i + 100).map((a) => address(a.toString()));
    const res = await rpc.getMultipleAccounts(batch, { encoding: "base64" }).send();
    res.value.forEach((acc, j) => {
      if (!acc) return;
      const m = LendingMarket.decode(Buffer.from(acc.data[0], "base64"));
      out.push({ address: batch[j]!, name: bytesToName(m.name) });
    });
  }
  return out;
}

/** Specific reserves by address; a missing or closed account is left out. */
export async function fetchReserves(rpc: MainnetRpc, addresses: (Address | string)[]): Promise<KaminoReserve[]> {
  const out: KaminoReserve[] = [];
  for (let i = 0; i < addresses.length; i += 100) {
    const batch = addresses.slice(i, i + 100).map((a) => address(a.toString()));
    const res = await rpc.getMultipleAccounts(batch, { encoding: "base64" }).send();
    res.value.forEach((acc, j) => {
      if (acc) out.push(decodeReserve(batch[j]!, Buffer.from(acc.data[0], "base64")));
    });
  }
  return out;
}

/** Tokens deposited in a reserve, in base units: what is available plus what is borrowed. */
export const totalDeposits = (r: KaminoReserve) => r.availableAmount + r.borrowedAmount;
