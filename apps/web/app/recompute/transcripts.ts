// Real runs of the recompute command (apps/cli), captured in color from a terminal: the command, when it ran, and
// everything it printed, escape codes included. The page turns the codes into the terminal's colors.

export interface Transcript {
  command: string;
  /** When the run started, ISO 8601 UTC. */
  at: string;
  output: string;
}

export const WHAT_IF: Transcript = {
  command: "pnpm recompute --reserve GCYuMBJhtA6EgDddNfabBohT8Gif5ySJYrGmc2WKTmjj --scenario whatif --api http://localhost:3210",
  at: "2026-12-13T00:08:49Z",
  output: "\u001b[2m\u2192\u001b[0m reading the onchain report from devnet\n\u001b[32m\u2713\u001b[0m report AACC\u2026H4Cc: \u001b[31mUnsafe\u001b[0m, slot 480,774,147, inputs hash 1fcf5ad1\u2026a80e\n\u001b[2m\u2192\u001b[0m rebuilding the inputs now: the reserve, its Scope chain and source pool from mainnet;\n  pools and trades from Coingecko\n\u001b[32m\u2713\u001b[0m inputs built at slot 480,801,163, hash c98060c7\u20262cb0\n\u001b[2m\u2192\u001b[0m fetching the inputs Brinell published for this report from http://localhost:3210\n\u001b[32m\u2713\u001b[0m published inputs received\n\npath     reserve PST GCYu\u2026Tmjj \u2192 PST in USD from Orca PST\u2013USDC (OrcaWhirlpoolAtoB) \u2192\n         orca pool FCdB\u2026rQJE\n         \u001b[2mno heuristic bound \u00b7 TWAP 1h, max divergence 3.00% \u00b7 LTV 84%\u001b[0m\nladder   +10%   cost $23       gain $0        doesn't pay\n         +25%   cost $47       gain $89,649   \u001b[31mpays\u001b[0m\n         +50%   cost $85       gain $388,478  \u001b[31mpays\u001b[0m\n         +300%  cost $1,523    gain $1.32M    \u001b[31mpays\u001b[0m\u001b[2m   the worst move\u001b[0m\nverdict  \u001b[31mUnsafe\u001b[0m  \u001b[1m0.0011\u00d7\u001b[0m = $1,523 \u00f7 $1.32M at +300%\n         margin \u2212$1.32M \u00b7 safe cap 18.3M PST \u00b7 cap 27.5M PST\nonchain  AACC\u2026H4Cc at slot 480,774,147: \u001b[32mmatch\u001b[0m, inputs hash 1fcf5ad1\u2026a80e\n         \u001b[2mthe published inputs, hashed and re-run here, against the report on devnet\u001b[0m\ndrift    since slot 480,774,147 (27,016 slots): the borrowable balances, outside\n         selling, the arbitrage pools, the Scope chain and the source pool moved\n         the verdict holds: \u001b[31mUnsafe\u001b[0m, reading 0.0011\u00d7 then, 0.0011\u00d7 now",
};

export const REPLAY: Transcript = {
  command: "pnpm recompute --fixture replay",
  at: "2026-12-13T00:08:17Z",
  output: "\u001b[32m\u2713\u001b[0m fixture fixtures/replay/solend-usdh.json: Solend Stable pool, Before the push (slot\n  158,759,041)\npath     reserve USDH NoTf\u2026oBhM \u2192 Switchboard v1 USDH/USD (SwitchboardV1) \u2192 saber pool\n         MARp\u2026LzgA\n         \u001b[2mno heuristic bound \u00b7 no TWAP check \u00b7 LTV 95%\u001b[0m\nladder   +10%   cost $518      gain $9,090    \u001b[31mpays\u001b[0m\n         +25%   cost $566      gain $33,331   \u001b[31mpays\u001b[0m\n         +50%   cost $634      gain $62,959   \u001b[31mpays\u001b[0m\n         +300%  cost $1,289    gain $155,547  \u001b[31mpays\u001b[0m\u001b[2m   the worst move\u001b[0m\nverdict  \u001b[31mUnsafe\u001b[0m  \u001b[1m0.0082\u00d7\u001b[0m = $1,289 \u00f7 $155,547 at +300%\n         margin \u2212$154,258 \u00b7 safe cap 472.7K USDH \u00b7 cap 5.0M USDH\ninputs   hash f662a8824b84645f208903caee1e98f45036ddb793f7241b735debc447fb14e9\n         \u001b[2mthe replay report on devnet, 8ha8gYd5RioLbwWRkwqFqxqipEoEkpNewRUijNf666Vz,\n         carries the same hash when it is current\u001b[0m",
};

export const NO_KEY: Transcript = {
  command: "COINGECKO_API_KEY= pnpm recompute --reserve GCYuMBJhtA6EgDddNfabBohT8Gif5ySJYrGmc2WKTmjj --scenario whatif",
  at: "2026-12-13T00:08:22Z",
  output: "\u001b[31merror\u001b[0m  COINGECKO_API_KEY is not set. Put your key in .env or the environment.",
};
