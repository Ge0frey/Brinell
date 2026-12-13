import { NextResponse } from "next/server";
import { INPUTS_TTL_S } from "@brinell/collect";
import { Status } from "@brinell/engine";
import { loadReport } from "@/lib/data";
import { explorerAddress, explorerTx } from "@/lib/format";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * SC2's data: the onchain report, the oracle path traced from mainnet, and the inputs behind its hash while they are
 * kept (24 hours). An Under review report's inputs are withheld with its figures.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/reserves/[reserve]">) {
  const { reserve } = await ctx.params;
  const scenario = new URL(req.url).searchParams.get("scenario") === "whatif" ? "whatif" : "live";
  try {
    const d = await loadReport(reserve, scenario);
    if (!d) return NextResponse.json({ error: "Brinell doesn't track this reserve." }, { status: 404 });
    const withheld = d.report.status === Status.UnderReview;
    const inputs = withheld || !d.stored ? null : d.stored.inputs;
    return NextResponse.json({
      report: d.report,
      status: Status[d.report.status],
      scenario: d.scenario,
      token: d.token,
      market: d.marketName,
      ageS: d.ageS,
      stale: d.stale,
      path: d.path,
      pathError: d.pathError,
      inputsHash: d.report.inputsHash,
      inputs,
      inputsNote: withheld ? "Withheld with the figures while the report is under review." : d.inputsNote,
      keptUntil: inputs && d.stored ? d.stored.storedAt + INPUTS_TTL_S : null,
      match: withheld ? null : d.match,
      links: {
        report: explorerAddress(d.report.address),
        lastPublish: d.lastPublish ? explorerTx(d.lastPublish) : null,
        page: `/reserves/${reserve}?scenario=${scenario}`,
      },
    });
  } catch (e) {
    console.error("reserve read failed:", (e as Error).message);
    return NextResponse.json({ error: "Devnet didn't answer.", source: "devnet" }, { status: 502 });
  }
}
