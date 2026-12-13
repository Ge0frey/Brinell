// SC3, the what-if check (F13): a curator prices a proposed listing with the parameters they choose. The same engine
// as a published report runs on the server; nothing is published.
import type { Metadata } from "next";
import { WhatIfCheck } from "./WhatIfCheck";
import { PageHead } from "@/app/components/PageHead";

export const metadata: Metadata = { title: "What-if check · Brinell" };

export default async function WhatIfPage({ searchParams }: PageProps<"/what-if">) {
  const sp = await searchParams;
  const mint = typeof sp.mint === "string" ? sp.mint.trim() : "";
  return (
    <div className="frame">
      <PageHead
        eyebrow="Check"
        title="What-if check"
        sub="Price a proposed listing: any mint, any pool Coingecko lists, at the LTV and cap you choose. The same engine runs; nothing is published."
      />
      <WhatIfCheck initialMint={mint} />
    </div>
  );
}
