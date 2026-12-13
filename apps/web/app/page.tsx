// The landing: what Brinell measures, shown on the one published report whose pushes pay (a What-if, labeled as
// one), then the press, the chart, the oracle path, the guard and the precedent. Regenerated every 5 minutes from
// the same reads as the screens, so its times are clock times, not ages.
import type { Metadata } from "next";
import Link from "next/link";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { OracleKind, Status, type LadderEntry } from "@brinell/engine";
import { DEX_LABEL } from "@/lib/data";
import { duration, isUnbounded, pct, price, ratio, short, slot, tokens, usdCompact, usdWhole, utc } from "@/lib/format";
import { landingData, type LandingData } from "@/lib/landing";
import { LoadChart } from "./components/Chart";
import { HeroFigure, Press, type PressStep } from "./components/LandingFigures";

export const revalidate = 300;
export const metadata: Metadata = { title: "Brinell: what it costs to push a Kamino collateral's price" };

const COINGECKO = "https://www.coingecko.com/en/api";
const NOTICE = "Devnet program, mainnet data · figures computed by Brinell";
const TWAP_WORDS: Record<string, string> = { "1h": "1-hour", "8h": "8-hour", "24h": "24-hour", "7d": "7-day" };

/** A ratio from two dollar figures in the readings' format, floored to a basis point as the engine floors it. */
const ratioOf = (cost: number, gain: number) => (gain > 0 ? ratio(BigInt(Math.floor((cost / gain) * 10_000))) : null);

function heldWords(e: LadderEntry): string {
  const h = e.move.hold;
  return h.path === "none" ? "in one bundle" : `over ${duration(h.seconds)}`;
}

function pressSteps(d: LandingData): PressStep[] {
  const c = d.whatIf.computed;
  const i = d.whatIf.stored.inputs;
  const at = (x: number) => c.ladder.find((e) => Math.abs(e.move.x - x) < 1e-9);
  const worst = c.ladder.find((e) => e.worst);
  const picked = [at(0.1), at(0.25), worst && worst.move.x > 0.25 + 1e-9 ? worst : at(0.5)].filter((e): e is LadderEntry => !!e);
  const borrow = i.borrowables.find((b) => Number(b.available) > 0);
  return picked.map((e, n) => {
    const m = e.move;
    // the worst move's ratio is the report's own figure
    const r = e.worst ? ratio(d.whatIf.report.ratioBps) : ratioOf(m.costUsd, m.gainUsd);
    const rows: [string, string][] = m.refused
      ? [["load", "n/a"], ["pays", "nothing: the reserve refuses this price"]]
      : [
          ["load", `${usdWhole(m.costUsd)} ${heldWords(e)}`],
          ["pays", usdWhole(Math.max(0, m.gainUsd))],
          ["cost ÷ gain", r ? `${r}${e.worst ? ", the worst move" : ""}` : "n/a: it gains nothing"],
        ];
    const verdict = m.refused
      ? "The reserve refuses this price."
      : m.pays
        ? `Pays ${usdWhole(m.profitUsd)} after its cost.${e.worst ? " The worst move." : ""}`
        : "Doesn't pay.";
    const src =
      n === 0
        ? `source pool depth, ${i.otherPools.length} arbitrage pools, 24 h sell flow`
        : e.worst && borrow
          ? `gain: LTV ${i.reserve.ltvPct}% against ${usdCompact(Number(borrow.available) / 10 ** borrow.decimals * borrow.priceUsd)} borrowable ${borrow.symbol}`
          : `price read ${price(m.read)}`;
    return { push: Math.round(m.x * 100), rows, verdict, src };
  });
}

function Fallback({ noStore }: { noStore: boolean }) {
  return (
    <section className="hero hero-bare" aria-labelledby="title">
      <div className="hero-text">
        <h1 id="title">Brinell measures what it costs to push a Kamino collateral&apos;s price, and what the push would pay.</h1>
        <div className="hero-side">
          <p>
            {noStore
              ? "This server has no input store, which the landing's figures come from. The markets read the reports from devnet on every visit."
              : "Brinell's figures couldn't be read from devnet just now. The markets read them on every visit."}
          </p>
          <p className="notice">{NOTICE}</p>
          <Link className="go" href="/markets">Open the markets →</Link>
        </div>
      </div>
    </section>
  );
}

function Landing({ d }: { d: LandingData }) {
  const w = d.whatIf;
  const r = w.report;
  const c = w.computed;
  const i = w.stored.inputs;
  const worst = c.worst!;
  const push = r.worstMoveBps / 100;
  const pool = i.sourcePool!;
  const poolName = w.poolLabel ?? `${DEX_LABEL[pool.dex]} pool`;
  const unsafe = r.status === Status.Unsafe;
  const twap = i.tokenInfo.twap;
  const firstPays = [...c.moves].filter((m) => !m.refused && m.pays).sort((a, b) => a.x - b.x)[0];
  const entry = i.scope?.chain.find((e) => e.pool) ?? i.scope?.chain[0];
  const clamped = d.live?.report.oracleKind === OracleKind.ScopePoolClamped;
  const refused = d.guards.find((g) => g.key === "whatif");
  const passed = d.guards.find((g) => g.key === "live");
  const vault = refused ?? passed;
  const underscored = (v: string | number) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, "_");
  return (
    <>
      <section className="hero" aria-labelledby="title">
        <HeroFigure
          poolKey={pool.address}
          push={push}
          load={{ value: usdWhole(worst.costUsd), note: worst.hold.path === "none" ? "in one bundle" : `held ${duration(worst.hold.seconds)}` }}
          reading={{ value: ratio(r.ratioBps), note: `${unsafe ? "Unsafe: " : ""}+${push}% pays ${usdWhole(Math.max(0, worst.gainUsd))}`, danger: unsafe }}
          caption={`${d.scenario.name}: ${poolName} from above, pushed +${push}%, and the dent in section. A What-if, published to devnet, not live. Slot ${slot(r.slot)} · liquidity profile illustrative.`}
        />
        <div className="hero-text">
          <h1 id="title">Brinell measures what it costs to push a Kamino collateral&apos;s price, and what the push would pay.</h1>
          <div className="hero-side">
            <p>
              For each Kamino collateral, Brinell traces the oracle to the pool it reads, prices pushes of +10%, +25%, +50% and the heuristic
              maximum, each held as long as the TWAP check demands, and sets the largest deposit cap at which no push pays. The verdict is
              published onchain for any program to check.
            </p>
            <p className="notice">{NOTICE}</p>
            <Link className="go" href="/markets">Open the markets →</Link>
          </div>
        </div>
      </section>

      <Press
        poolKey={pool.address}
        heading={twap in TWAP_WORDS ? `Three loads, each held as long as the reserve's ${TWAP_WORDS[twap]} TWAP demands` : "Three loads, and what each would pay"}
        intro={`Holding a push costs more the longer arbitrage has to refill the pool. The reading that matters is cost against what the push would let an attacker borrow.${
          clamped && d.live
            ? ` ${d.live.token}'s live report reads Safe: Scope clamps its pool to a price from outside the pool, so no push moves what the reserve reads. This What-if takes the clamp away.`
            : ""
        }`}
        steps={pressSteps(d)}
      />

      <section className="chart-sec" aria-labelledby="chart-h">
        <div className="chart-head">
          <h2 id="chart-h">Load against indentation</h2>
          <p>
            Cost to hold each push, and what the push would pay, for {w.token} in the What-if. While the solid line stays above the dashed one,
            no push pays.{" "}
            {firstPays
              ? `Here the dashed line crosses it by +${Math.round(firstPays.x * 100)}%. The safe cap, ${tokens(r.safeCap, w.decimals)} ${w.token}, is the largest deposit cap at which no push would pay; the scenario's cap is ${w.cap ? tokens(w.cap, w.decimals) : "unavailable"}.`
              : `The safe cap is ${isUnbounded(r.safeCap) ? "unbounded" : `${tokens(r.safeCap, w.decimals)} ${w.token}`}.`}
          </p>
        </div>
        <LoadChart computed={c} ratioBps={r.ratioBps} />
      </section>

      <section className="strata" aria-labelledby="strata-h">
        <h2 id="strata-h">Down to the pool the reserve reads</h2>
        <div className="layer">
          <p className="layer-name">reserve</p>
          <h3>{w.token}, {w.marketName}</h3>
          <p>LTV {i.reserve.ltvPct}% · cap {w.cap ? tokens(w.cap, w.decimals) : "unavailable"} · the What-if&apos;s settings</p>
        </div>
        <div className="layer">
          <p className="layer-name">guards</p>
          <h3>Heuristic, TWAP, divergence</h3>
          <p>
            upper {i.tokenInfo.heuristicUpper == null ? "none" : price(i.tokenInfo.heuristicUpper)} · TWAP {twap === "off" ? "off" : twap.replace("h", " h").replace("d", " d")} · max divergence {pct(i.tokenInfo.maxTwapDivergenceBps)}
          </p>
        </div>
        <div className="layer">
          <p className="layer-name">scope</p>
          <h3>{entry ? `Entry ${entry.index}, ${entry.type}` : "No Scope entry"}</h3>
          <p>{entry?.pool ? "the price account is the pool itself" : (entry?.name ?? "")}</p>
        </div>
        <div className="layer">
          <p className="layer-name">pool</p>
          <h3>{poolName}</h3>
          <p>fee {pct(pool.feeRate / 100)} · {short(pool.address)} · slot {slot(pool.slot)}</p>
        </div>
      </section>

      <section id="enforce" className="enforce" aria-labelledby="enforce-h">
        <div>
          <h2 id="enforce-h" className="sr-only">Enforced onchain</h2>
          {refused?.code ? (
            <p className="reading">{refused.code}<span>{refused.name}</span></p>
          ) : (
            <p className="reading ok-reading">passes<span>assert_safe</span></p>
          )}
        </div>
        <div>
          <p>
            The reading is written to a devnet account. Two sample vaults call <code>assert_safe</code> before they take a deposit. At{" "}
            {utc(d.readAt)}, the one guarding {passed?.token ?? w.token}&apos;s live report{" "}
            {passed?.code ? `refuses a deposit with ${passed.code} ${passed.name}` : "lets a deposit through"}; the one guarding this What-if{" "}
            {refused?.code
              ? `refuses it with ${refused.code} ${refused.name}${refused.code === 6001 ? `: faking the price would cost ${ratio(r.ratioBps)} what it pays` : ""}.`
              : "lets it through."}
          </p>
          {vault && (
            <pre className="code-block" tabIndex={0} aria-label="The vault's call">
              assert_safe(report, reserve, min_ratio_bps: <span className="lit">{underscored(vault.minRatioBps)}</span>, max_age_s:{" "}
              <span className="lit">{underscored(vault.maxAgeS)}</span>)
            </pre>
          )}
          <Link className="go" href="/vault">See both deposits →</Link>
        </div>
      </section>

      <section className="precedent" aria-labelledby="prec-h">
        <p className="when">November 2022</p>
        <div>
          <h2 id="prec-h" className="sr-only">The precedent</h2>
          <p className="lead">
            Solend&apos;s USDH oracle relied on a single low-liquidity pool, and the market took {usdCompact(d.replay.badDebtUsd)} of bad debt.
            Brinell&apos;s replay rebuilds that pool from the attack transactions and measures it the same way:{" "}
            {d.replay.status === Status.Unsafe ? "Unsafe" : "Safe"}, {ratio(d.replay.ratioBps)}.
          </p>
          <p className="src">Source: <a href={d.replay.source.url}>{d.replay.source.title}</a></p>
          <Link className="go" href="/replay">Open the replay →</Link>
        </div>
      </section>
    </>
  );
}

export default async function Home() {
  let d: LandingData | null = null;
  const noStore = !process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN;
  try {
    d = await landingData();
  } catch (e) {
    console.error("landing read failed:", (e as Error).message);
    // A regeneration that fails keeps serving the last good page; only the build, with no page yet, shows the
    // fallback. Without an input store no good page can exist, so the fallback shows then too.
    if (process.env.NEXT_PHASE !== PHASE_PRODUCTION_BUILD && !noStore) throw e;
  }
  return (
    <>
      <header className="nav">
        <Link className="word" href="/">Brinell</Link>
        <nav aria-label="Main">
          <ul>
            <li><Link href="/markets">Markets</Link></li>
            <li><a href="#press">The ladder</a></li>
            <li><Link href="/replay">Replay</Link></li>
            <li><a href="#enforce">Integrate</a></li>
          </ul>
        </nav>
      </header>
      <main id="main">{d ? <Landing d={d} /> : <Fallback noStore={noStore} />}</main>
      <footer className="foot">
        <p className="close">One CPI, and any vault refuses collateral whose price is cheaper to fake than to respect.</p>
        {d?.keeperRun && (
          <span>keeper: last ran at {utc(d.keeperRun.finishedAt)} · {d.keeperRun.published} published, {d.keeperRun.unchanged} unchanged</span>
        )}
        <span>Pools and trades: <a href={COINGECKO}>Powered by Coingecko</a></span>
        <span>{NOTICE}</span>
        {d && <span>figures read at {utc(d.readAt)}</span>}
      </footer>
    </>
  );
}
