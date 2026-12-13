import { PageHead } from "@/app/components/PageHead";
export default function Loading() {
  return (
    <div className="frame">
      <PageHead
        eyebrow="Monitor"
        title="Markets overview"
        sub="Every Kamino collateral Brinell reports on, thinnest margin first: what faking its price would cost against what it would pay."
      />
      <div className="skel-tray" aria-hidden="true"><div /><div /><div /></div>
      <p className="state-note" role="status"><span>Reading reports from devnet and caps from Kamino…</span></p>
    </div>
  );
}
