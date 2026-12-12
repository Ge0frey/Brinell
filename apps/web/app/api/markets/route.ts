import { NextResponse } from "next/server";
import { OracleKind, Status } from "@brinell/engine";
import { loadMarkets } from "@/lib/data";

export const dynamic = "force-dynamic";

/** SC1's rows: every listed report joined with its Kamino reserve. 502 names the source that failed. */
export async function GET() {
  const data = await loadMarkets();
  if (data.devnetError) return NextResponse.json({ error: data.devnetError, source: "devnet" }, { status: 502 });
  return NextResponse.json({
    readAt: data.readAt,
    kaminoError: data.kaminoError,
    keeperRun: data.keeperRun,
    rows: data.rows.map((c) => ({
      reserve: c.report.reserve,
      report: c.report.address,
      scenario: c.scenario,
      token: c.token,
      market: c.marketName,
      status: Status[c.report.status],
      marginUsdMicro: c.report.marginUsdMicro,
      ratioBps: c.report.ratioBps,
      safeCap: c.report.safeCap,
      cap: c.cap,
      deposited: c.deposited,
      oracleKind: OracleKind[c.report.oracleKind] ?? c.report.oracleKind,
      publishedAt: c.report.publishedAt,
      ageS: c.ageS,
      stale: c.stale,
    })),
  });
}
