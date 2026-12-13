import { PageHead } from "@/app/components/PageHead";
export default function Loading() {
  return (
    <div className="frame replay">
      <PageHead
        eyebrow="Learn · November 2022"
        title="Incident replay: Solend USDH"
        sub="The attack that left Solend with bad debt, rebuilt from its mainnet transactions and measured by the same engine as a live reserve."
      />
      <p className="replay-banner"><b>Replay, rebuilt from onchain history.</b> Pricing the rebuilt pool…</p>
    </div>
  );
}
