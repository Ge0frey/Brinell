import type { Metadata } from "next";
import { loadMarkets } from "@/lib/data";
import { MarketsView } from "./MarketsView";
import { PageHead } from "@/app/components/PageHead";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Markets overview · Brinell" };

export default async function MarketsPage() {
  const data = await loadMarkets();
  return (
    <div className="frame">
      <PageHead
        eyebrow="Monitor"
        title="Markets overview"
        sub="Every Kamino collateral Brinell reports on, thinnest margin first: what faking its price would cost against what it would pay."
      />
      <MarketsView data={data} />
    </div>
  );
}
