// SC6 (F15): the model in plain words with the assumptions that could make it err, and the guard a lending program
// calls: its program id, accounts, arguments, error codes, the report it reads and the sample vault's call.
import type { Metadata } from "next";
import Link from "next/link";
import { BRINELL_PROGRAM } from "@brinell/collect/vault-ix";
import { CopyButton } from "@/app/components/CopyButton";
import { PageHead } from "@/app/components/PageHead";

export const metadata: Metadata = { title: "Method and integration · Brinell" };

const REPO = "https://github.com/Ge0frey/Brinell";
const VAULT_SOURCE = `${REPO}/blob/main/programs/brinell_vault/src/lib.rs`;
const GUARD_SOURCE = `${REPO}/blob/main/programs/brinell/src/instructions/assert_safe.rs`;

export default function MethodPage() {
  const program = BRINELL_PROGRAM.toBase58();
  return (
    <div className="frame">
      <PageHead
        eyebrow="Learn"
        title="Method and integration"
        sub="How each reading is computed, the assumptions that could make it err, and the one call a lending program makes to enforce it."
      />
      <div className="method">
        <div>
          <p className="lede">Brinell asks one question of each collateral: what would it cost to make the reserve read a higher price, and what would that price let someone borrow?</p>
          <p>
            It follows the reserve&apos;s oracle through Scope to the pool the price is read from. It prices each push (+10%, +25%, +50%, the
            heuristic maximum, and every 1% up to the bound) as the loss of lifting that pool and unwinding, plus, when the reserve checks a
            TWAP, the cost of holding the price there while arbitrage from every other pool refills it and outside sellers trade against it.
          </p>
          <p>
            The gain is what the faked price would let a fresh deposit borrow, minus what the deposit cost, at the deposit that gains most
            within the reserve&apos;s room. If any push pays, the reserve is Unsafe. The safe cap is the largest deposit cap at which no push pays.
          </p>
          <p>
            A push Scope&apos;s guards or klend&apos;s heuristic bound refuse gains nothing. A reserve whose price no pool trade moves is Not
            pool-priced. A Live reserve that computes Unsafe is published as Under review, without figures, until Kamino has been told.
          </p>
          <table className="assume">
            <caption className="sr-only">Assumptions and how each could err</caption>
            <thead><tr><th scope="col">Assumption</th><th scope="col">What Brinell assumes</th><th scope="col">If it&apos;s wrong</th></tr></thead>
            <tbody>
              <tr><td>A4</td><td>With no TWAP check, an attacker can push, refresh Scope, borrow and unwind in one bundle.</td><td>The true cost is higher, so Brinell errs toward caution.</td></tr>
              <tr><td>A5</td><td>Outside selling during a hold matches Coingecko&apos;s 24 h sell volume, anomalous trades excluded.</td><td>The hold cost is off by that error; it is labeled an estimate.</td></tr>
              <tr><td>A10</td><td>The cheaper of a steady hold and short spikes is near the true cheapest hold.</td><td>Cost is overstated, so verdicts are too lenient.</td></tr>
            </tbody>
          </table>
        </div>
        <div>
          <h3>Call the guard</h3>
          <pre className="code-block" tabIndex={0} aria-label="The guard call">
            <span className="c">{"// in your deposit, before moving tokens"}</span>{"\n"}
            {"brinell::cpi::assert_safe(\n"}
            {"  ctx,               "}<span className="c">{"// config, report"}</span>{"\n"}
            {"  expected_reserve,  "}<span className="c">{"// the reserve you accept"}</span>{"\n"}
            {"  "}<span className="lit">15_000</span>{",            "}<span className="c">{"// min ratio, 1.50×"}</span>{"\n"}
            {"  "}<span className="lit">21_600</span>{",            "}<span className="c">{"// max age, 6 h"}</span>{"\n"}
            {")?;"}
          </pre>
          <p className="src">
            program id, devnet: <span className="mono">{program}</span> <CopyButton text={program} label="Copy the program id" />
          </p>
          <p className="src">
            The sample vault makes this call with these values: <a href={VAULT_SOURCE}>programs/brinell_vault/src/lib.rs</a>
          </p>
          <table className="layout-tbl acct-tbl">
            <caption>Accounts and arguments</caption>
            <tbody>
              <tr><td>config</td><td>Brinell&apos;s config, PDA [&quot;config&quot;]: names the keeper</td></tr>
              <tr><td>report</td><td>SafetyReport, PDA [&quot;report&quot;, market, reserve, [scenario]]; scenario 0 Live, 1 What-if, 2 Replay</td></tr>
              <tr><td>expected_reserve: Pubkey</td><td>the reserve your program accepts as collateral</td></tr>
              <tr><td>min_ratio_bps: u64</td><td>the least cost-to-gain ratio you accept, in basis points: 15,000 is 1.50×</td></tr>
              <tr><td>max_age_s: i64</td><td>the oldest report you accept, in seconds</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="integ">
        <div className="band-head"><h3>Integration</h3><p>The guard reads one account and returns an error a program can&apos;t ignore.</p></div>
        <div className="integ-grid">
          <div>
            <h4>Error codes</h4>
            <table className="errs">
              <tbody>
                <tr><td>6000</td><td>STALE</td><td>The report is older than your max age.</td></tr>
                <tr><td>6001</td><td>UNSAFE</td><td>A push pays, the cost ratio is below your minimum, or the report is under review.</td></tr>
                <tr><td>6002</td><td>UNTRUSTED_KEEPER</td><td>The report wasn&apos;t written by Brinell&apos;s keeper.</td></tr>
                <tr><td>6003</td><td>REPORT_MISMATCH</td><td>The report is for a different reserve than the one you expect.</td></tr>
              </tbody>
            </table>
            <p className="src">
              Checked in that order: reserve, keeper, age, then status (<a href={GUARD_SOURCE}>assert_safe.rs</a>). A reserve that pool trades
              can&apos;t move passes as Not pool-priced. 6004 NOT_KEEPER, 6005 SLOT_NOT_INCREASING and 6006 INVALID_FIGURES come only from
              publishing a report.
            </p>
          </div>
          <div>
            <h4>SafetyReport layout</h4>
            <table className="layout-tbl">
              <tbody>
                <tr><td>market · reserve · collateral_mint</td><td>what the report is for</td></tr>
                <tr><td>scenario</td><td>Live, What-if or Replay</td></tr>
                <tr><td>status</td><td>Safe, Unsafe, Under review, Not pool-priced</td></tr>
                <tr><td>oracle_kind</td><td>the pool the price is read from: 0 none, 1 Orca Whirlpool, 2 Raydium CLMM, 3 Meteora DLMM, 4 a pool Scope clamps to an off-chain feed, 5 a Saber pool read by Switchboard (the Solend replay), 6 a constant-product pool</td></tr>
                <tr><td>worst_move_bps</td><td>the push that profits most, in basis points</td></tr>
                <tr><td>cost_usd_micro · gain_usd_micro</td><td>at the worst move, micro-USD</td></tr>
                <tr><td>ratio_bps · margin_usd_micro</td><td>cost ÷ gain, and cost minus gain; u64::MAX when unbounded</td></tr>
                <tr><td>safe_cap · current_cap</td><td>token base units; u64::MAX when no cap is needed</td></tr>
                <tr><td>slot · published_at</td><td>when the inputs were read and published</td></tr>
                <tr><td>inputs_hash · engine_version</td><td>to recompute and match</td></tr>
                <tr><td>keeper · bump</td><td>who wrote it, and its PDA bump</td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <p className="acts method-acts">
          <Link className="go" href="/recompute">Recompute a report from your own machine →</Link>{" "}
          <Link className="go" href="/vault">See two vaults call it →</Link>
        </p>
      </div>
    </div>
  );
}
