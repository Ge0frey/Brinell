// F14: Recompute says Match on the published inputs; an edited input gives Mismatch naming the field.
import { describe, expect, it } from "vitest";
import { Status, computeReport, hashHex, inputsHash, verifyReport, type PublishedReport, type ReportInputs } from "../src/index.ts";
import { inputs } from "./fixtures.ts";

const SLOT = 400_000_000n;

/** What the keeper publishes for these inputs; a Live Unsafe report goes out Under review with zero figures. */
function publish(i: ReportInputs, holdUnsafe = false): PublishedReport {
  const f = computeReport(i, SLOT).figures;
  const base = { ...f, inputsHash: hashHex(inputsHash(i)) };
  if (!(holdUnsafe && f.status === Status.Unsafe)) return base;
  return { ...base, status: Status.UnderReview, worstMoveBps: 0, costUsdMicro: 0n, gainUsdMicro: 0n, marginUsdMicro: 0n, ratioBps: 0n, safeCap: 0n };
}

const clone = (i: ReportInputs): ReportInputs => structuredClone(i);

describe("verifyReport (F14.1)", () => {
  it("says Match on the inputs the report was published from", () => {
    const i = inputs({ ltvPct: 70, sellUsdPerSecond: 2 });
    const v = verifyReport(publish(i), clone(i), i);
    expect(v).toMatchObject({ match: true, hashMatch: true, withheld: false, differing: [] });
    expect(v.recomputedHash).toBe(v.onchainHash);
    expect(v.figures?.status).toBe(computeReport(i, SLOT).figures.status);
  });

  it("names the edited input, and the figures it changes", () => {
    const i = inputs({ ltvPct: 70 });
    const edited = clone(i);
    edited.reserve.ltvPct = 90;
    const v = verifyReport(publish(i), edited, i);
    expect(v.match).toBe(false);
    expect(v.hashMatch).toBe(false);
    expect(v.differing[0]).toBe("inputs.reserve.ltvPct");
    expect(v.differing).toContain("gainUsdMicro");
  });

  it("names an edited input that leaves the figures unchanged", () => {
    const i = inputs();
    const edited = clone(i);
    edited.reserve.symbol = "OTHER";
    const v = verifyReport(publish(i), edited, i);
    expect(v.differing).toEqual(["inputs.reserve.symbol"]);
  });

  it("names nested and array fields by their path", () => {
    const i = inputs();
    const edited = clone(i);
    edited.borrowables[0]!.priceUsd = 1.01;
    expect(verifyReport(publish(i), edited, i).differing[0]).toBe("inputs.borrowables.0.priceUsd");
  });

  it("without the published inputs, a mismatch names the inputs hash", () => {
    const i = inputs();
    const edited = clone(i);
    edited.reserve.totalDeposits = "1";
    expect(verifyReport(publish(i), edited).differing[0]).toBe("inputs hash");
  });

  it("names a published figure that the inputs don't give", () => {
    const i = inputs();
    const tampered = { ...publish(i), safeCap: 1n };
    const v = verifyReport(tampered, i, i);
    expect(v).toMatchObject({ match: false, hashMatch: true, differing: ["safeCap"] });
  });

  it("checks an Under review report by its hash and status, and never reveals its figures", () => {
    const i = inputs({ ltvPct: 95, liquidity: 10n ** 9n });
    expect(computeReport(i, SLOT).figures.status).toBe(Status.Unsafe);
    const v = verifyReport(publish(i, true), clone(i), i);
    expect(v).toMatchObject({ match: true, withheld: true, figures: null, differing: [] });
  });
});
