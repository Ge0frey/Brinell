// Recompute and verify (F14): re-hash a report's inputs and re-run the engine on them at the report's slot, then
// compare both with what was published. The onchain inputs hash is the root of trust: inputs that hash to it are
// exactly the ones the keeper computed from, and the figures they give must equal the onchain figures.
import { computeReport } from "./attack.ts";
import { differingFields, hashHex, inputsHash } from "./canonical.ts";
import { Status, type ReportFigures, type ReportInputs } from "./report.ts";

/** A published report: its figures and the hash of the inputs it was computed from. */
export interface PublishedReport extends ReportFigures {
  inputsHash: string;
}

export interface Verification {
  /** The hash matches and every figure matches. */
  match: boolean;
  hashMatch: boolean;
  onchainHash: string;
  recomputedHash: string;
  /** True when the report withholds its figures (Under review): only the hash and the status are compared. */
  withheld: boolean;
  /** The recomputed figures; null when the report withholds them, so a check never reveals them. */
  figures: ReportFigures | null;
  /** What differs: `inputs.<path>` for each input changed from the published inputs (when given), else
   * `inputs hash`; then each figure by name. */
  differing: string[];
}

/** The figures compared, in the order they are named. */
export const COMPARED_FIGURES = [
  "status",
  "oracleKind",
  "worstMoveBps",
  "costUsdMicro",
  "gainUsdMicro",
  "marginUsdMicro",
  "ratioBps",
  "safeCap",
  "currentCap",
  "engineVersion",
] as const satisfies readonly (keyof ReportFigures)[];

/**
 * Verifies `inputs` against a published report. Pass `publishedInputs` (the inputs stored under the onchain hash)
 * to have a mismatch name the input fields that changed.
 */
export function verifyReport(published: PublishedReport, inputs: ReportInputs, publishedInputs?: ReportInputs): Verification {
  const recomputedHash = hashHex(inputsHash(inputs));
  const hashMatch = recomputedHash === published.inputsHash;
  const figures = computeReport(inputs, published.slot).figures;
  const withheld = published.status === Status.UnderReview;

  const differing: string[] = [];
  if (!hashMatch) {
    const paths = publishedInputs ? differingFields(publishedInputs, inputs) : [];
    differing.push(...(paths.length > 0 ? paths.map((p) => `inputs.${p}`) : ["inputs hash"]));
  }
  if (withheld) {
    // A Live report that computes Unsafe is published Under review with its figures withheld.
    if (figures.status !== Status.Unsafe) differing.push("status");
  } else {
    for (const k of COMPARED_FIGURES) if (figures[k] !== published[k]) differing.push(k);
  }
  return {
    match: differing.length === 0,
    hashMatch,
    onchainHash: published.inputsHash,
    recomputedHash,
    withheld,
    figures: withheld ? null : figures,
    differing,
  };
}
