import type { Metadata } from "next";
import { loadMarkets } from "@/lib/data";
import { MarketsView } from "./MarketsView";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Markets overview · Brinell" };

export default async function MarketsPage() {
  const data = await loadMarkets();
  return (
    <div className="frame">
      <div className="frame-head"><h1>Markets overview</h1></div>
      <p className="notice">Devnet program, mainnet data · figures computed by Brinell</p>
      <MarketsView data={data} />
    </div>
  );
}
