// SC3 (F13): a what-if on the curator's parameters, priced by the same engine as a published report. Nothing is
// published or stored. Each run counts against the visitor's hour, since it spends the server's Coingecko key and RPC.
import { NextResponse } from "next/server";
import { paramsProblem, type CheckParams } from "@brinell/collect";
import { visitorId } from "@/lib/demo-signer";
import { RUNS_PER_HOUR, runWhatIf, takeRun, whatIfError } from "@/lib/what-if";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Body = { mint?: unknown; pool?: unknown; ltv?: unknown; cap?: unknown; twap?: unknown; divergence?: unknown; heuristicUpper?: unknown };

const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.replace(/,/g, "")) : NaN);

function paramsOf(b: Body): CheckParams {
  const upper = b.heuristicUpper == null || b.heuristicUpper === "" ? null : num(b.heuristicUpper);
  return {
    mint: String(b.mint ?? "").trim(),
    pool: String(b.pool ?? "").trim(),
    ltvPct: num(b.ltv),
    capTokens: num(b.cap),
    twap: String(b.twap ?? "") as CheckParams["twap"],
    maxDivergenceBps: Math.round(num(b.divergence) * 100),
    heuristicUpper: upper,
  };
}

export async function POST(req: Request) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "The request isn't JSON.", code: "bad-request" }, { status: 400 });
  }
  const params = paramsOf(body);
  const problem = paramsProblem(params);
  if (problem) return NextResponse.json({ error: problem, code: "bad-params" }, { status: 400 });
  if (!(await takeRun(await visitorId()))) {
    return NextResponse.json({ error: `You've run ${RUNS_PER_HOUR} what-ifs this hour. Try again later.`, code: "limited" }, { status: 429 });
  }
  try {
    return NextResponse.json(await runWhatIf(params));
  } catch (e) {
    const out = whatIfError(e);
    if (out.status >= 500) console.error("what-if failed:", (e as Error).message);
    return NextResponse.json({ error: out.error, code: out.code }, { status: out.status });
  }
}
