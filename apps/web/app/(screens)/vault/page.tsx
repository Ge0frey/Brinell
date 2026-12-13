import type { Metadata } from "next";
import { loadVaults, type VaultView } from "@/lib/data";
import { RetryButton } from "@/app/components/RetryButton";
import { VaultCheck } from "./VaultCheck";
import { PageHead } from "@/app/components/PageHead";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Vault check · Brinell" };

export default async function VaultPage() {
  let vaults: VaultView[] | null = null;
  try {
    vaults = await loadVaults();
  } catch (e) {
    console.error("vault read failed:", (e as Error).message);
  }
  return (
    <div className="frame">
      <PageHead
        eyebrow="Check"
        title="Vault check"
        sub={<>Two devnet vaults, each calling <code>assert_safe</code> before it accepts a deposit. Deposit into both and watch one refuse.</>}
      />
      {vaults == null ? (
        <p className="state-note" role="alert">
          <span><strong>Devnet isn&apos;t responding.</strong> The vaults can&apos;t be read right now.</span> <RetryButton />
        </p>
      ) : vaults.length === 0 ? (
        <div className="empty-box">
          <h2>No sample vaults on this server</h2>
          <p>The vault addresses aren&apos;t configured here.</p>
        </div>
      ) : (
        <VaultCheck vaults={vaults} />
      )}
    </div>
  );
}
