// The rail's "Report": the Live report with the thinnest margin, or the first report when none is Live.
import { redirect } from "next/navigation";
import { Status } from "@brinell/engine";
import { loadMarkets } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function ThinnestReport() {
  const { rows } = await loadMarkets();
  const priced = rows.filter((r) => r.report.status !== Status.NotPoolPriced);
  const live = priced.filter((r) => r.scenario === "live").sort((a, b) => (BigInt(a.report.ratioBps) < BigInt(b.report.ratioBps) ? -1 : 1));
  const pick = live[0] ?? priced[0] ?? rows[0];
  redirect(pick ? `/reserves/${pick.report.reserve}?scenario=${pick.scenario}` : "/markets");
}
