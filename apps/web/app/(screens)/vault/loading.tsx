import { PageHead } from "@/app/components/PageHead";
export default function Loading() {
  return (
    <div className="frame">
      <PageHead
        eyebrow="Check"
        title="Vault check"
        sub={<>Two devnet vaults, each calling <code>assert_safe</code> before it accepts a deposit. Deposit into both and watch one refuse.</>}
      />
      <p className="state-note" role="status"><span>Reading the vaults and their reports from devnet…</span></p>
    </div>
  );
}
