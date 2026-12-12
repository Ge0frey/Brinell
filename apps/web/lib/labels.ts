import { OracleKind } from "@brinell/engine";

/** The oracle type in a word or two, as SC1's specimens name it. */
export const ORACLE_LABEL: Record<number, string> = {
  [OracleKind.NotPoolPriced]: "not pool-priced",
  [OracleKind.ScopeOrcaWhirlpool]: "Orca Whirlpool",
  [OracleKind.ScopeRaydiumClmm]: "Raydium CLMM",
  [OracleKind.ScopeMeteoraDlmm]: "Meteora DLMM",
  [OracleKind.ScopePoolClamped]: "clamped pool",
  [OracleKind.SwitchboardStableSwap]: "Saber StableSwap",
  [OracleKind.ScopeConstantProduct]: "constant-product pool",
};

export const FIXED_NOTE = "Fixed figures, not yet computed";

/** A market name without a trailing "Market", for tight labels. */
export const marketShort = (name: string) => name.replace(/\s+market$/i, "");
