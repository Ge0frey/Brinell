// SC4, the incident replay (F10): Solend's USDH loss of 2 November 2022, rebuilt from the attack transactions and
// priced by the same engine as a live reserve. The fixture renders at once; the price path loads after.
import type { Metadata } from "next";
import Link from "next/link";
import { explorerAddress, explorerTx, price, ratio, short, slot, tokens, usd, usdCompact, usdWhole } from "@/lib/format";
import { FIXTURE as F, PATH_FROM, PATH_TO, replayBench, replayOnchain, replayTape, replayVerdict, type TapeStep } from "@/lib/replay";
import { ReplayTape } from "./ReplayTape";
import { AttackBench } from "@/app/components/AttackBench";
import { Status } from "@brinell/engine";
import { Impression } from "@/app/components/Impression";
import { Reading } from "@/app/components/Marks";
import { PricePath, type FeedMark } from "./PricePath";
import { PageHead } from "@/app/components/PageHead";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Incident replay · Brinell" };

const THE_BLOCK = F.sources[F.incident.badDebtSource]!;
const at = (iso: string) => Date.parse(iso) / 1000;
const time = (iso: string) => iso.slice(11, 19);
const units = (raw: string, decimals = 6) => Number(raw) / 10 ** decimals;
const whole = (v: number) => Math.round(v).toLocaleString("en-US");
const Tx = ({ sig }: { sig: string }) => <a className="mono" href={explorerTx(sig, "mainnet")}>{short(sig)}</a>;

export default async function ReplayPage() {
  const c = replayVerdict();
  const f = c.figures;
  const worst = c.worst!;
  const onchain = await replayOnchain();
  const bench = replayBench();
  let tape: TapeStep[] | null = null;
  try {
    tape = replayTape();
  } catch (e) {
    console.error("replay tape failed:", (e as Error).message);
  }
  const start = F.pool.moments[0]!;
  const r = F.reserve;
  const attackerUsd = units(F.attackerCost.usdcRaw);
  const read0216 = F.feed.wave0216.price;
  const read0253 = F.feed.wave0253.price;
  const p0 = F.feed.before.price;
  const pushPct = (v: number) => `+${Math.round((v / p0 - 1) * 100).toLocaleString("en-US")}%`;
  const marks: FeedMark[] = [
    { t: at(F.feed.wave0216.time), price: read0216, label: `the feed at ${F.feed.wave0216.time.slice(11, 16)}` },
    { t: at(F.feed.wave0253.time), price: read0253, label: `at ${F.feed.wave0253.time.slice(11, 16)}` },
  ];
  const borrowable = F.borrowables[0]!;
  const stables = F.wave.filter((w) => w.symbol === "USDC" || w.symbol === "UXD").reduce((s, w) => s + units(w.amount, w.decimals), 0);

  return (
    <div className="frame replay">
      <PageHead
        eyebrow="Learn · November 2022"
        title="Incident replay: Solend USDH"
        sub="The attack that left Solend with bad debt, rebuilt from its mainnet transactions and measured by the same engine as a live reserve."
      />
      <p className="replay-banner">
        <b>Replay, rebuilt from onchain history.</b> The pool&apos;s balances, the feed&apos;s readings and the reserve&apos;s settings come from the
        transactions each one links.
      </p>

      <dl className="fields facts">
        <div className="fld">
          <dt>When</dt>
          <dd>2 Nov 2022, {start.time.slice(11, 16)} UTC</dd>
          <dd className="src">the push, <Tx sig={start.signature} /> · <a href={THE_BLOCK.url}>The Block</a></dd>
        </div>
        <div className="fld">
          <dt>Collateral</dt>
          <dd>USDH, in three Solend pools</dd>
          <dd className="src">Stable pool reserve <a className="mono" href={explorerAddress(r.address, "mainnet")}>{short(r.address)}</a> · <a href={THE_BLOCK.url}>The Block</a></dd>
        </div>
        <div className="fld">
          <dt>What the oracle read</dt>
          <dd>{price(read0216)} for USDH</dd>
          <dd className="src">Switchboard v1 round at slot {slot(F.feed.wave0216.slot)}, <Tx sig={F.feed.wave0216.signature} /></dd>
        </div>
        <div className="fld">
          <dt>Bad debt</dt>
          <dd>{usd(BigInt(F.incident.badDebtUsd) * 1_000_000n)}</dd>
          <dd className="src"><a href={THE_BLOCK.url}>{THE_BLOCK.title}</a></dd>
        </div>
      </dl>

      {tape && (
        <ReplayTape
          steps={tape}
          verdict={{
            ratio: ratio(f.ratioBps),
            unsafe: f.status === Status.Unsafe,
            safeCap: tokens(f.safeCap, r.decimals),
            cap: tokens(f.currentCap, r.decimals),
            deposits: tokens(r.deposits.value, r.decimals),
            slot: slot(start.slot),
          }}
        />
      )}

      <section className="verdict" aria-label="Reading before the attack">
        <div>
          <Reading status={f.status} stale={false} ratioBps={f.ratioBps.toString()} />
          <p className="reading-cap">
            <b>{f.status === Status.Unsafe ? "Unsafe, before the loss." : "Safe."}</b> On the Saber pool as it stood before the push, faking USDH&apos;s price
            cost {usd(f.costUsdMicro)} and paid {usd(f.gainUsdMicro)} at the worst move, +{f.worstMoveBps / 100}%, in one bundle: the reserve had no
            TWAP check and no heuristic bound.
          </p>
          <p className="formula-line">{ratio(f.ratioBps)} = cost {usd(f.costUsdMicro)} ÷ gain {usd(f.gainUsdMicro)}, at +{f.worstMoveBps / 100}% in one bundle</p>
          <dl className="vals">
            <dt>cost</dt>
            <dd>
              {usd(f.costUsdMicro)}
              <span className="src">push and unwind on Saber at its {F.pool.feeRate / 100} bp fee. The attacker&apos;s own wallet lost {usdWhole(attackerUsd)}: <Tx sig={F.attackerCost.push} />, <Tx sig={F.attackerCost.unwind} /></span>
            </dd>
            <dt>gain</dt>
            <dd>
              {usd(f.gainUsdMicro)}
              <span className="src">borrow {whole(worst.borrowedUsd)} {borrowable.symbol} against {whole(worst.depositTokens)} USDH at LTV {r.ltvPct}%</span>
            </dd>
            <dt>margin</dt>
            <dd>
              {usd(f.marginUsdMicro)}
              <span className="src">cost minus gain</span>
            </dd>
            <dt>safe cap</dt>
            <dd>
              {tokens(f.safeCap, r.decimals)} USDH
              <span className="src">the cap was {tokens(f.currentCap, r.decimals)}; the reserve held {tokens(r.deposits.value, r.decimals)}, so any deposit past {whole(c.safeCapTokens ?? 0)} more paid</span>
            </dd>
            <dt>then</dt>
            <dd>
              {usd(BigInt(F.incident.badDebtUsd) * 1_000_000n)} of bad debt
              <span className="src">documented after the attack, <a href={THE_BLOCK.url}>The Block</a></span>
            </dd>
          </dl>
          <p className="computed">
            Computed by Brinell on the rebuilt pool, with the engine every report uses.
            {onchain && (
              <>
                {" "}Published to devnet as a replay report, <a className="mono" href={explorerAddress(onchain.address)}>{short(onchain.address)}</a>
                {onchain.hashMatches ? ", its inputs hash equal to this fixture's." : "."}
              </>
            )}
          </p>
        </div>
        <figure>
          <Impression kind="replay" width={420} height={420} poolKey={F.pool.address} push={f.worstMoveBps / 100} />
          <figcaption>
            Saber USDH/USDC pressed to +{f.worstMoveBps / 100}%, from its balances at slot {slot(start.slot)} · liquidity profile illustrative
          </figcaption>
        </figure>
      </section>

      {bench && <AttackBench data={bench} capLabel="the cap then" replay />}

      <div className="replay-grid">
        <section aria-labelledby="sc4-pool-h">
          <h2 id="sc4-pool-h">The pool before the attack</h2>
          <table className="pools">
            <caption>
              <span className="attr">Saber StableSwap, amp {F.pool.amp}, {F.pool.feeRate / 100} bp fee: from the token balances in each transaction</span>
            </caption>
            <thead>
              <tr><th scope="col">Moment</th><th scope="col">USDH</th><th scope="col">USDC</th><th scope="col">Transaction</th></tr>
            </thead>
            <tbody>
              {F.pool.moments.map((m) => (
                <tr key={m.label}>
                  <td>{m.label}<small className="mono">{time(m.time)} UTC</small></td>
                  <td data-l="USDH">{whole(units(m.usdh))}</td>
                  <td data-l="USDC">{whole(units(m.usdc))}</td>
                  <td data-l="Transaction"><Tx sig={m.signature} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="ladder-note">
            Three seconds after the unwind, the borrows began: {whole(stables)} USDC and UXD, plus 5 soBTC, 1,000 mSOL and 37.5 ETH, across the three
            pools in {F.wave.length} transactions (first, <Tx sig={F.wave[0]!.signature} />).
          </p>
        </section>
        <section aria-labelledby="sc4-path-h">
          <h2 id="sc4-path-h">The price path</h2>
          <PricePath marks={marks} from={PATH_FROM} to={PATH_TO} />
        </section>
      </div>

      <section className="rep-sec rep-ladder" aria-labelledby="sc4-ladder-h">
        <div className="band-head">
          <h2 id="sc4-ladder-h">The ladder on that pool</h2>
          <p>No TWAP check: each push, refresh, borrow and unwind fits one bundle, so nothing is held.</p>
        </div>
        <table className="ladder">
          <thead>
            <tr><th scope="col">Push</th><th scope="col">Price read</th><th scope="col">Held for</th><th scope="col">Spot cost</th><th scope="col">Gain</th><th scope="col">Net profit</th><th scope="col">Pays?</th></tr>
          </thead>
          <tbody>
            {c.ladder.map((row) => (
              <tr key={row.label} className={row.worst ? "worst" : undefined}>
                <td className="push">{row.label}{(row.worst || row.note) && <small>{row.worst ? "the worst move" : row.note}</small>}</td>
                <td data-l="Price read">{price(row.move.read)}</td>
                <td data-l="Held for">none</td>
                <td data-l="Spot cost">{usdWhole(row.move.srcUsd)}</td>
                <td data-l="Gain">{usdWhole(row.move.gainUsd)}</td>
                <td data-l="Net profit">{usdWhole(row.move.profitUsd)}</td>
                <td data-l="Pays?">{row.move.pays ? "Yes" : "No"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="ladder-note">
          No heuristic bound: Brinell searches every push to +{Math.round(c.moves.at(-1)!.x * 100)}% in 1% steps. The feed read {pushPct(read0216)} at
          02:16 and {pushPct(read0253)} at 02:53.
        </p>
      </section>

      <section className="notes" aria-labelledby="sc4-notes-h">
        <h2 id="sc4-notes-h">How it was rebuilt, and its limits</h2>
        <ul>
          <li>The pool&apos;s balances are the token balances the attack transactions recorded, not an archive of pool state.</li>
          <li>
            Every one of the {F.pool.swaps.length} Saber swaps in the push and the unwind matches the StableSwap maths with the pool&apos;s {F.pool.feeRate / 100} bp
            fee kept in it, so the replay uses that fee.
          </li>
          <li>
            The feed, a Switchboard v1 aggregator over several jobs, read {price(read0216)} while Saber&apos;s own price went far higher. Brinell takes the feed as
            reading the pool one to one. The attacker&apos;s wallet bears the cost out: {usdWhole(attackerUsd)} lost across the push and the unwind, against
            Brinell&apos;s {usd(f.costUsdMicro)}.
          </li>
          <li>
            The gain counts only the Stable pool&apos;s {borrowable.symbol}, {usdCompact(units(borrowable.available, borrowable.decimals))} as the attackers&apos; borrow
            found it (<Tx sig={borrowable.signature} />). Its other reserves could only have raised it. USDC is taken at $1, the fixture&apos;s one assumed price.
          </li>
          <li>The reserve&apos;s deposits are the USDH in its supply vault before the push (<Tx sig={r.deposits.signature} />); USDH lent out isn&apos;t counted.</li>
          <li>Coingecko&apos;s price is its hourly aggregate across USDH&apos;s markets: it holds no history for the Saber pool.</li>
          <li>
            Every value can be checked again: <code>pnpm --filter @brinell/cli verify-replay</code> fetches each cited transaction and account from mainnet.
          </li>
        </ul>
        <p className="acts"><Link className="go" href="/report">See a live reserve: the thinnest margin today →</Link></p>
      </section>
    </div>
  );
}
