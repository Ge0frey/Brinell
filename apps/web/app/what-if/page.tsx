// SC3, the what-if check (F13): a curator prices a proposed listing with the parameters they choose. The same engine
// as a published report runs on the server; nothing is published.
import type { Metadata } from "next";
import { WhatIfCheck } from "./WhatIfCheck";

export const metadata: Metadata = { title: "What-if check · Brinell" };

export default async function WhatIfPage({ searchParams }: PageProps<"/what-if">) {
  const sp = await searchParams;
  const mint = typeof sp.mint === "string" ? sp.mint.trim() : "";
  return (
    <div className="frame">
      <div className="frame-head"><h1>What-if check</h1></div>
      <p className="notice">Runs the engine on parameters you choose. Nothing is published.</p>
      <WhatIfCheck initialMint={mint} />
    </div>
  );
}
