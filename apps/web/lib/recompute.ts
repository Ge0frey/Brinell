// Recompute (F14): the inputs stored under a report's onchain hash, re-hashed and re-run by the engine at the
// report's slot, compared with the report as it stands on devnet now. Server-side only.
import { devnetConnection, fetchReports, INPUTS_TTL_S, loadInputs } from "@brinell/collect";
import { Scenario, verifyReport } from "@brinell/engine";
import { listed, withTimeout, type ScenarioName } from "./data";

export type RecomputeOutcome =
  | { kind: "untracked" }
  | { kind: "no-inputs"; reason: "fixed" | "expired" }
  | {
      kind: "done";
      match: boolean;
      hashMatch: boolean;
      onchainHash: string;
      recomputedHash: string;
      withheld: boolean;
      differing: string[];
      /** The recomputed figures as decimal strings; null when the report withholds them. */
      figures: Record<string, string | number> | null;
      slot: string;
      storedAt: number;
      keptUntil: number;
      report: string;
    };

export async function recompute(reserve: string, scenario: ScenarioName): Promise<RecomputeOutcome> {
  const want = scenario === "whatif" ? Scenario.WhatIf : Scenario.Live;
  const reports = await withTimeout(fetchReports(devnetConnection()), 10_000, "devnet reports");
  const r = reports.filter(listed).find((x) => x.reserve === reserve && x.scenario === want);
  if (!r) return { kind: "untracked" };
  if (/^0+$/.test(r.inputsHash) || r.engineVersion === 0) return { kind: "no-inputs", reason: "fixed" };
  const stored = await withTimeout(loadInputs(r.inputsHash), 8_000, "input store");
  if (!stored) return { kind: "no-inputs", reason: "expired" };
  const v = verifyReport({ ...r, inputsHash: r.inputsHash }, stored.inputs);
  const figures = v.figures
    ? Object.fromEntries(Object.entries(v.figures).map(([k, x]) => [k, typeof x === "bigint" ? x.toString() : x]))
    : null;
  return {
    kind: "done",
    match: v.match,
    hashMatch: v.hashMatch,
    onchainHash: v.onchainHash,
    recomputedHash: v.recomputedHash,
    withheld: v.withheld,
    differing: v.differing,
    figures,
    slot: r.slot.toString(),
    storedAt: stored.storedAt,
    keptUntil: stored.storedAt + INPUTS_TTL_S,
    report: r.address,
  };
}
