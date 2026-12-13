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
import { Press, type PressStep } from "./components/LandingFigures";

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
    const tone: PressStep["tone"] = m.refused ? "refused" : m.pays ? "pays" : "safe";
    return { push: Math.round(m.x * 100), rows, verdict, src, tone };
  });
}

/**
 * The hero: one claim set large, bottom left; what Brinell does in a sentence, top right; one way in, bottom right.
 * The figures wait for the sections below.
 */
function Hero({ note }: { note?: string }) {
  return (
    <section className="hero" aria-labelledby="title">
      <div className="wrap hero-grid">
        <p className="hero-kicker">Oracle risk for<br />Kamino collateral</p>
        <h1 id="title" className="hero-title">
          <span className="hero-bar" aria-hidden="true" />
          <span className="hero-line">Know the cost</span> <span className="hero-line">of a fake price.</span>
        </h1>
        <div className="hero-lead">
          <p>
            For every Kamino collateral, Brinell weighs what it costs to push the pool its oracle reads against what the push would let an
            attacker borrow, and publishes the largest safe deposit cap onchain.
          </p>
          {note && <p className="hero-note">{note}</p>}
        </div>
        <div className="hero-side">
          <div className="hero-cta">
            <Link className="btn btn-primary btn-lg" href="/markets">Open the markets <span aria-hidden="true">→</span></Link>
            <a className="hero-more" href="#press"><span aria-hidden="true">↓</span> How it works</a>
          </div>
        </div>
      </div>
    </section>
  );
}

function Fallback({ noStore }: { noStore: boolean }) {
  return (
    <Hero
      note={
        noStore
          ? "This server has no input store, which the landing's figures come from. The markets read the reports from devnet on every visit."
          : "Brinell's figures couldn't be read from devnet just now. The markets read them on every visit."
      }
    />
  );
}

function Landing({ d }: { d: LandingData }) {
  const w = d.whatIf;
  const r = w.report;
  const c = w.computed;
  const i = w.stored.inputs;
  const pool = i.sourcePool!;
  const poolName = w.poolLabel ?? `${DEX_LABEL[pool.dex]} pool`;
  const twap = i.tokenInfo.twap;
  const firstPays = [...c.moves].filter((m) => !m.refused && m.pays).sort((a, b) => a.x - b.x)[0];
  const entry = i.scope?.chain.find((e) => e.pool) ?? i.scope?.chain[0];
  const clamped = d.live?.report.oracleKind === OracleKind.ScopePoolClamped;
  const refused = d.guards.find((g) => g.key === "whatif");
  const passed = d.guards.find((g) => g.key === "live");
  const vault = refused ?? passed;
  const underscored = (v: string | number) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, "_");
  const steps = pressSteps(d);
  return (
    <>
      <Hero />

      <Press
        poolKey={pool.address}
        eyebrow="01 · The ladder"
        heading={twap in TWAP_WORDS ? `Three loads, each held as long as the reserve's ${TWAP_WORDS[twap]} TWAP demands` : "Three loads, and what each would pay"}
        intro={`Each push costs more the longer it's held, against what it lets an attacker borrow.${
          clamped && d.live ? ` Scope's clamp keeps ${d.live.token}'s live report Safe; this What-if lifts it.` : ""
        }`}
        steps={steps}
      />

      <section className="chart-sec" aria-labelledby="chart-h">
        <div className="wrap">
          <div className="sec-head">
            <p className="eyebrow">02 · Load against indentation</p>
            <h2 id="chart-h">Cost against gain, across every push</h2>
            <p className="sec-intro">
              Cost to hold each push, and what the push would pay, for {w.token} in the What-if. While the solid line stays above the dashed one,
              no push pays.
            </p>
          </div>
          <dl className="chart-figs">
            <div>
              <dt>{firstPays ? "A push starts paying at" : "No push pays"}</dt>
              <dd className={`reading${firstPays ? " unsafe" : ""}`}>{firstPays ? `+${Math.round(firstPays.x * 100)}%` : "∞"}</dd>
              <dd className="chart-fig-note">where the dashed line crosses the solid one</dd>
            </div>
            <div>
              <dt>Safe cap</dt>
              <dd className="reading">{isUnbounded(r.safeCap) ? "unbounded" : tokens(r.safeCap, w.decimals)}</dd>
              <dd className="chart-fig-note">{w.token}: the largest deposit cap at which no push would pay</dd>
            </div>
            <div>
              <dt>The scenario&apos;s cap</dt>
              <dd className="reading">{w.cap ? tokens(w.cap, w.decimals) : "unavailable"}</dd>
              <dd className="chart-fig-note">{w.token}, as the What-if sets it</dd>
            </div>
          </dl>
          <div className="chart-plot">
            <LoadChart computed={c} ratioBps={r.ratioBps} />
          </div>
        </div>
      </section>

      <section className="strata" aria-labelledby="strata-h">
        <div className="wrap">
          <div className="sec-head sec-head-center">
            <p className="eyebrow">03 · The oracle path</p>
            <h2 id="strata-h">Down to the pool the reserve reads</h2>
            <p className="sec-intro">
              Before pricing anything, Brinell follows the price a reserve reads through klend&apos;s guards and Scope&apos;s entries to the one pool a
              push would move.
            </p>
          </div>
          <ol className="descent">
            <li className="layer">
              <p className="layer-name"><span>01</span>reserve</p>
              <h3>{w.token}, {w.marketName}</h3>
              <p>LTV {i.reserve.ltvPct}% · cap {w.cap ? tokens(w.cap, w.decimals) : "unavailable"} · the What-if&apos;s settings</p>
            </li>
            <li className="layer">
              <p className="layer-name"><span>02</span>guards</p>
              <h3>Heuristic, TWAP, divergence</h3>
              <p>
                upper {i.tokenInfo.heuristicUpper == null ? "none" : price(i.tokenInfo.heuristicUpper)} · TWAP {twap === "off" ? "off" : twap.replace("h", " h").replace("d", " d")} · max divergence {pct(i.tokenInfo.maxTwapDivergenceBps)}
              </p>
            </li>
            <li className="layer">
              <p className="layer-name"><span>03</span>scope</p>
              <h3>{entry ? `Entry ${entry.index}, ${entry.type}` : "No Scope entry"}</h3>
              <p>{entry?.pool ? "the price account is the pool itself" : (entry?.name ?? "")}</p>
            </li>
            <li className="layer layer-pool">
              <p className="layer-name"><span>04</span>pool</p>
              <h3>{poolName}</h3>
              <p>fee {pct(pool.feeRate / 100)} · {short(pool.address)} · slot {slot(pool.slot)}</p>
            </li>
          </ol>
        </div>
      </section>

      <section id="enforce" className="enforce" aria-labelledby="enforce-h">
        <div className="wrap">
          <div className="sec-head">
            <p className="eyebrow">04 · Enforced onchain</p>
            <h2 id="enforce-h">One call, and a vault refuses the deposit</h2>
          </div>
          {vault && (
            <pre className="enforce-call" tabIndex={0} aria-label="The vault's call">
              <span className="c">{"$ "}</span>assert_safe(report, reserve, min_ratio_bps: <span className="lit">{underscored(vault.minRatioBps)}</span>, max_age_s:{" "}
              <span className="lit">{underscored(vault.maxAgeS)}</span>)
            </pre>
          )}
          <div className="enforce-answer">
            {refused?.code ? (
              <p className="reading enforce-code">{refused.code}</p>
            ) : (
              <p className="reading enforce-code ok-reading">passes</p>
            )}
            <div className="enforce-meta">
              <p className="enforce-name">{refused?.code ? refused.name : "assert_safe"}</p>
              <p className="enforce-k">{refused?.code ? "The What-if vault's answer: deposit refused." : "The vault's answer: deposit accepted."}</p>
            </div>
          </div>
          <div className="enforce-foot">
            <p className="sec-intro">
              The reading is written to a devnet account. Two sample vaults call <code>assert_safe</code> before they take a deposit. At{" "}
              {utc(d.readAt)}, the one guarding {passed?.token ?? w.token}&apos;s live report{" "}
              {passed?.code ? `refuses a deposit with ${passed.code} ${passed.name}` : "lets a deposit through"}; the one guarding this What-if{" "}
              {refused?.code
                ? `refuses it with ${refused.code} ${refused.name}${refused.code === 6001 ? `: faking the price would cost ${ratio(r.ratioBps)} what it pays` : ""}.`
                : "lets it through."}
            </p>
            <div className="sec-acts">
              <Link className="btn btn-outline" href="/vault">See both deposits <span aria-hidden="true">→</span></Link>
              <Link className="btn btn-ghost" href="/method">Read the integration</Link>
            </div>
          </div>
        </div>
      </section>

      <section className="precedent" aria-labelledby="prec-h">
        <div className="wrap">
          <div className="prec-top">
            <p className="eyebrow">05 · The precedent</p>
            <h2 id="prec-h" className="when">November 2022</h2>
          </div>
          <blockquote className="prec-quote">
            <p>
              Solend&apos;s USDH oracle relied on a single low-liquidity pool, and the market took {usdCompact(d.replay.badDebtUsd)} of bad debt.
              Brinell&apos;s replay rebuilds that pool from the attack transactions and measures it the same way:{" "}
              <span className={d.replay.status === Status.Unsafe ? "st-unsafe" : "st-safe"}>
                {d.replay.status === Status.Unsafe ? "Unsafe" : "Safe"}, {ratio(d.replay.ratioBps)}
              </span>.
            </p>
          </blockquote>
          <div className="prec-foot">
            <p className="src">Source: <a href={d.replay.source.url}>{d.replay.source.title}</a></p>
            <Link className="go" href="/replay">Open the replay <span aria-hidden="true">→</span></Link>
          </div>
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
        <div className="wrap nav-in">
          <Link className="word" href="/"><span className="word-mark" aria-hidden="true" />Brinell</Link>
          <nav aria-label="Main">
            <ul>
              <li><a href="#press">How it works</a></li>
              <li><a href="#enforce">Integrate</a></li>
              <li><Link href="/replay">Replay</Link></li>
              <li><Link href="/method">Method</Link></li>
            </ul>
          </nav>
          <Link className="btn btn-primary btn-sm" href="/markets">Open the app</Link>
        </div>
      </header>
      <main id="main">{d ? <Landing d={d} /> : <Fallback noStore={noStore} />}</main>
      <footer className="foot">
        <div className="wrap">
          <div className="foot-cta">
            <p className="close">One CPI, and any vault refuses collateral whose price is cheaper to fake than to respect.</p>
            <div className="hero-cta">
              <Link className="btn btn-primary btn-lg" href="/markets">Open the markets <span aria-hidden="true">→</span></Link>
              <Link className="btn btn-ghost btn-lg" href="/method">Read the method</Link>
            </div>
          </div>
          <div className="foot-meta">
            <Link className="word" href="/"><span className="word-mark" aria-hidden="true" />Brinell</Link>
            <ul className="foot-links">
              <li><Link href="/markets">Markets</Link></li>
              <li><Link href="/map">Kamino map</Link></li>
              <li><Link href="/what-if">What-if</Link></li>
              <li><Link href="/vault">Vault check</Link></li>
              <li><Link href="/recompute">Recompute CLI</Link></li>
            </ul>
            <div className="foot-fine">
              {d?.keeperRun && (
                <span>keeper: last ran at {utc(d.keeperRun.finishedAt)} · {d.keeperRun.published} published, {d.keeperRun.unchanged} unchanged</span>
              )}
              <span>Pools and trades: <a href={COINGECKO}>Powered by Coingecko</a></span>
              <span>{NOTICE}</span>
              {d && <span>figures read at {utc(d.readAt)}</span>}
            </div>
          </div>
        </div>
      </footer>
    </>
  );
}
