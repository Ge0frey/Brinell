import type { Metadata } from "next";
import Link from "next/link";
import { whatIfFor, type LadderRow, type OraclePath } from "@brinell/collect";
import { Status } from "@brinell/engine";
import { DEX_LABEL, loadReport, type ReportData, type ScenarioName } from "@/lib/data";
import { age, duration, explorerAddress, explorerTx, isUnbounded, pct, price, ratio, short, slot, tokens, usd, usdWhole } from "@/lib/format";
import { FIXED_NOTE } from "@/lib/labels";
import { LoadChart } from "../../components/Chart";
import { CopyButton } from "../../components/CopyButton";
import { Impression } from "../../components/Impression";
import { CapScale, Reading, StatusWord } from "../../components/Marks";
import { RetryButton } from "../../components/RetryButton";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Reserve report · Brinell" };

function Head({ d, status }: { d: ReportData; status?: boolean }) {
  return (
    <div className="rep-head">
      <dl className="fields">
        <div className="fld"><dt>Reserve</dt><dd>{d.token}</dd></div>
        <div className="fld"><dt>Market</dt><dd>{d.marketName}</dd></div>
        <div className="fld"><dt>Scenario</dt><dd>{d.scenario === "whatif" ? "What-if" : "Live"}</dd></div>
        {status ? (
          <div className="fld"><dt>Status</dt><dd><StatusWord status={d.report.status} stale={d.stale} /></dd></div>
        ) : (
          <div className="fld"><dt>Slot</dt><dd>{slot(d.report.slot)}</dd></div>
        )}
        <div className="fld"><dt>Updated</dt><dd>{age(d.ageS)}</dd></div>
      </dl>
      <div className="rep-actions">
        <Link className="btn btn-primary" href={`/vault#${d.scenario}`}>Try it in a vault</Link>
      </div>
    </div>
  );
}

function Verdict({ d, path }: { d: ReportData; path: OraclePath | null }) {
  const r = d.report;
  const unbounded = isUnbounded(r.ratioBps);
  const worst = d.ladder?.find((x) => x.worst);
  const w = d.scenario === "whatif" ? whatIfFor(r.reserve) : null;
  const pool = w ? w.pool.label : path?.pool ? (path.nodes.find((n) => n.pool)?.name ?? DEX_LABEL[path.pool.dex]) : "its source pool";
  const statusWord = d.stale ? "Stale" : r.status === Status.Unsafe ? "Unsafe" : "Safe";
  const capSrc = d.scenario === "whatif" ? "the scenario's cap" : "today's cap";
  return (
    <section className="verdict" aria-label="Reading">
      <div>
        <Reading status={r.status} stale={d.stale} ratioBps={r.ratioBps} />
        {unbounded ? (
          <>
            <p className="reading-cap">
              <b>{statusWord}.</b> No push on {d.token}&apos;s pool moves the price this reserve reads.
              {path?.clamp && ` Scope entry #${path.clamp.entry} caps and floors it at #${path.clamp.to}, ${path.clamp.toName}.`}
            </p>
            <p className="formula-line">∞ = no push changes the price read, so it pays nothing</p>
          </>
        ) : (
          <>
            <p className="reading-cap">
              <b>{statusWord}.</b> Faking {d.token}&apos;s price costs {ratio(r.ratioBps).replace("×", "")} times what it pays, at the worst move: +{r.worstMoveBps / 100}%
              {worst ? ` held ${duration(worst.holdS)}` : ""}.
            </p>
            <p className="formula-line">{ratio(r.ratioBps)} = cost {usd(r.costUsdMicro)} ÷ gain {usd(r.gainUsdMicro)}</p>
          </>
        )}
        <dl className="vals">
          <dt>cost</dt>
          <dd>
            {unbounded ? "n/a" : usd(r.costUsdMicro)}
            <span className="src">{unbounded ? "no push moves the price read" : worst ? `spot ${usdWhole(worst.spotCostUsd)} + hold ${usdWhole(worst.holdCostUsd)} at +${worst.pushPct}%` : "at the worst move"}</span>
          </dd>
          <dt>gain</dt>
          <dd>
            {usd(r.gainUsdMicro)}
            <span className="src">{unbounded ? "the price read doesn't move" : `LTV ${d.ltvPct}% at the price read`}</span>
          </dd>
          <dt>margin</dt>
          <dd>
            {unbounded ? "n/a" : usd(r.marginUsdMicro)}
            <span className="src">cost minus gain</span>
          </dd>
          <dt>safe cap</dt>
          <dd>
            {tokens(r.safeCap, d.decimals)} {d.token}
            <CapScale safeCap={r.safeCap} cap={d.cap} deposited={d.deposited} decimals={d.decimals} />
            <span className="src">
              {capSrc} {d.cap == null ? <span className="st-stale">unavailable</span> : tokens(d.cap, d.decimals)}
              {d.deposited != null && ` · deposited ${tokens(d.deposited, d.decimals)}`}
              {d.scenario === "live" && " · Kamino reserve, read now"}
            </span>
          </dd>
        </dl>
        <p className="computed">
          {d.fixed ? `${FIXED_NOTE}: published to devnet by hand.` : "Computed by Brinell, not a Coingecko field."}
        </p>
      </div>
      <figure>
        <Impression kind="report" width={420} height={420} poolKey={w ? w.pool.address : (path?.pool?.address ?? r.reserve)} push={r.worstMoveBps / 100} />
        <figcaption>
          {unbounded ? `${pool}, unpressed: no push reaches the price read` : `${pool} pressed to +${r.worstMoveBps / 100}%`}, at slot {slot(r.slot)} · liquidity profile illustrative
        </figcaption>
      </figure>
    </section>
  );
}

function Ladder({ rows, d }: { rows: LadderRow[]; d: ReportData }) {
  return (
    <section className="rep-sec rep-ladder" aria-labelledby="ladder-h">
      <div className="band-head">
        <h2 id="ladder-h">The ladder</h2>
        <p>Each push held as long as the reserve&apos;s 1-hour TWAP check demands.{d.fixed && ` ${FIXED_NOTE}.`}</p>
      </div>
      <table className="ladder">
        <thead>
          <tr><th scope="col">Push</th><th scope="col">Price read</th><th scope="col">Held for</th><th scope="col">Spot cost</th><th scope="col">Hold cost</th><th scope="col">Gain</th><th scope="col">Net profit</th><th scope="col">Pays?</th></tr>
        </thead>
        <tbody>
          {rows.map((x) => {
            const net = x.gainUsd - x.spotCostUsd - x.holdCostUsd;
            return (
              <tr key={x.pushPct} className={x.worst ? "worst" : undefined}>
                <td className="push">+{x.pushPct}%{x.worst && <small>the worst move</small>}</td>
                <td data-l="Price read">{price(x.priceRead)}</td>
                <td data-l="Held for">{duration(x.holdS)}</td>
                <td data-l="Spot cost">{usdWhole(x.spotCostUsd)}</td>
                <td data-l="Hold cost">{usdWhole(x.holdCostUsd)}</td>
                <td data-l="Gain">{usdWhole(x.gainUsd)}</td>
                <td data-l="Net profit">{usdWhole(net)}</td>
                <td data-l="Pays?">{net > 0 ? "Yes" : "No"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/** A clamped chain: every push on the pool is stopped by a Scope guard before it reaches the reserve. */
function ClampedLadder({ path, token }: { path: OraclePath; token: string }) {
  const now = path.priceNow;
  return (
    <section className="rep-sec rep-ladder" aria-labelledby="ladder-h">
      <div className="band-head">
        <h2 id="ladder-h">The ladder</h2>
        <p>What {token}&apos;s reserve reads when its pool is pushed, traced through Scope&apos;s guards now.</p>
      </div>
      <table className="ladder">
        <thead>
          <tr><th scope="col">Push</th><th scope="col">Price read</th><th scope="col" colSpan={6} style={{ textAlign: "left" }}>Why</th></tr>
        </thead>
        <tbody>
          {path.pushes.map((p) => (
            <tr key={p.pct}>
              <td className="push">+{p.pct}%</td>
              <td data-l="Price read">{now == null ? "—" : price(p.read ?? now)}</td>
              <td colSpan={6} className="refused">
                {p.refusedBy
                  ? `Scope refuses the update: entry #${p.refusedBy.index}, ${p.refusedBy.name}${p.refusedBy.guard ? ` (${p.refusedBy.guard})` : ""}, rejects a pool price this far off, so the reserve keeps reading ${now == null ? "its last price" : price(now)}. Nothing to gain.`
                  : path.clamp
                    ? `Scope entry #${path.clamp.entry} clamps the pushed price to #${path.clamp.to}, ${path.clamp.toName}. Nothing to gain.`
                    : "The push doesn't reach the price read. Nothing to gain."}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Inputs({ d, path }: { d: ReportData; path: OraclePath | null }) {
  const r = d.report;
  const w = d.scenario === "whatif" ? whatIfFor(r.reserve) : null;
  const worst = d.ladder?.find((x) => x.worst);
  const unbounded = isUnbounded(r.ratioBps);
  const g = path?.guards;
  const rows: [string, string, string][] = w
    ? [
        ["LTV", `${w.ltvPct}%`, "the scenario"],
        ["Deposit cap", `${tokens(w.depositLimit, d.decimals)} ${w.symbol}`, "the scenario, as on Kamino today"],
        ["Price source", w.pool.label, `Orca Whirlpool ${short(w.pool.address)}, read directly`],
        ["TWAP check", `${w.twap.replace("h", " h")}, kept`, "the scenario"],
        ["Heuristic bound", "none", "the scenario"],
      ]
    : [
        ["LTV", d.ltvPct == null ? "unavailable" : `${d.ltvPct}%`, "Kamino reserve, read now"],
        ["Deposit cap, deposits", `${d.cap == null ? "unavailable" : tokens(d.cap, d.decimals)} · ${d.deposited == null ? "unavailable" : tokens(d.deposited, d.decimals)} ${d.token}`, "Kamino reserve, read now"],
        ...(g
          ? ([
              ["Heuristic bounds", g.heuristicUpper ? `${price(g.heuristicLower ?? 0)}–${price(g.heuristicUpper)}` : "none", "Kamino token info, read now"],
              ["TWAP chain, max divergence", g.twapChain.length ? `#${g.twapChain.join(", #")} · ${pct(g.maxTwapDivergenceBps)}` : "none", "Kamino token info, read now"],
              ["Max price age", `${g.maxAgePriceS} s`, "Kamino token info, read now"],
            ] as [string, string, string][])
          : []),
        ["Price now", path?.priceNow == null ? "unavailable" : price(path.priceNow), "Scope prices account, read now"],
        ["Largest move a pool push reaches", path ? pct(Math.round(path.maxScopeMove * 10_000)) : "unavailable", "Scope's guards, traced now"],
      ];
  return (
    <section className="rep-sec" aria-labelledby="formula-h">
      <div className="band-head">
        <h2 id="formula-h">How this was computed</h2>
        <p>Every input, its value, and where it was read.</p>
      </div>
      <div className="formula">
        {unbounded ? (
          <>
            <p>price read(+10%, +25%, +50%) = price now: Scope&apos;s guards stop every push</p>
            <p>gain = $0 at every push</p>
            <p>cost ÷ gain = <span className="reading">∞</span></p>
          </>
        ) : (
          <>
            {worst && <p>cost(+{worst.pushPct}%) = spot {usdWhole(worst.spotCostUsd)} + hold {usdWhole(worst.holdCostUsd)} = {usd(r.costUsdMicro)}</p>}
            {worst && <p>gain(+{worst.pushPct}%) = borrowable at the read price − the deposit&apos;s cost = {usd(r.gainUsdMicro)}</p>}
            <p>cost ÷ gain = <span className="reading">{ratio(r.ratioBps)}</span></p>
          </>
        )}
      </div>
      <table className="inputs">
        <caption className="sr-only">Inputs</caption>
        <tbody>
          {rows.map(([name, v, from]) => (
            <tr key={name}><td>{name}</td><td className="v">{v}</td><td className="from">{from}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function PathPanel({ d, path, error }: { d: ReportData; path: OraclePath | null; error: string | null }) {
  const w = d.scenario === "whatif" ? whatIfFor(d.report.reserve) : null;
  if (w) {
    return (
      <section className="rep-sec" aria-labelledby="path-h">
        <h2 id="path-h">Oracle path</h2>
        <ol className="path">
          <li><span className="layer-name">reserve</span><b>{w.symbol}, what-if</b><span className="d">LTV {w.ltvPct}% · cap {tokens(w.depositLimit, d.decimals)}</span></li>
          <li><span className="layer-name">guards</span><b>TWAP only</b><span className="d">{w.twap.replace("h", " h")} TWAP check kept · no heuristic bound · no Pyth clamp</span></li>
          <li><span className="layer-name">scope</span><b>One entry</b><span className="d">OrcaWhirlpoolAtoB, the pool alone</span></li>
          <li>
            <span className="layer-name">pool</span><b>{w.pool.label}</b>
            <span className="d"><a href={explorerAddress(w.pool.address, "mainnet")}>{short(w.pool.address)}</a></span>
          </li>
        </ol>
      </section>
    );
  }
  if (!path) {
    return (
      <section className="rep-sec" aria-labelledby="path-h">
        <h2 id="path-h">Oracle path</h2>
        <p className="state-note" role="alert"><span>{error ?? "Kamino couldn't be read, so the path can't be traced."}</span> <RetryButton /></p>
      </section>
    );
  }
  const g = path.guards;
  const poolNode = path.nodes.find((n) => n.pool);
  return (
    <section className="rep-sec" aria-labelledby="path-h">
      <h2 id="path-h">Oracle path</h2>
      <ol className="path">
        <li><span className="layer-name">reserve</span><b>{d.token}, {d.marketName}</b><span className="d">LTV {d.ltvPct ?? "?"}%</span></li>
        <li>
          <span className="layer-name">guards</span><b>Heuristic, TWAP, divergence</b>
          <span className="d">
            {g.heuristicUpper ? `${price(g.heuristicLower ?? 0)}–${price(g.heuristicUpper)}` : "no heuristic"} · {g.twapChain.length ? `TWAP #${g.twapChain.join(", #")}` : "no TWAP"} · {pct(g.maxTwapDivergenceBps)} · max age {g.maxAgePriceS} s
          </span>
        </li>
        <li>
          <span className="layer-name">scope</span><b>Entries {path.nodes.filter((n) => n.depth === 0).map((n) => `#${n.index}`).join(" × ")}</b>
          {path.nodes.map((n) => (
            <span className="d" key={`${n.index}-${n.depth}`} style={{ paddingLeft: `${n.depth * 0.8}em` }}>
              #{n.index} {n.type}{n.guard ? ` · ${n.guard}` : ""}
            </span>
          ))}
        </li>
        <li>
          <span className="layer-name">pool</span><b>{poolNode?.name ?? "No pool"}</b>
          {path.pool && (
            <span className="d">
              {DEX_LABEL[path.pool.dex]} · <a href={explorerAddress(path.pool.address, "mainnet")}>{short(path.pool.address)}</a>
            </span>
          )}
        </li>
      </ol>
    </section>
  );
}

function OnchainPanel({ d }: { d: ReportData }) {
  const r = d.report;
  return (
    <section className="rep-sec" aria-labelledby="chain-h">
      <h2 id="chain-h">Onchain report</h2>
      <dl className="fields">
        <div className="fld">
          <dt>SafetyReport account</dt>
          <dd className="mono-row"><span>{short(r.address)}</span> <CopyButton text={r.address} label="Copy address" /></dd>
          <dd className="src"><a href={explorerAddress(r.address)}>Explorer, devnet</a></dd>
        </div>
        <div className="fld">
          <dt>Last publish</dt>
          <dd>{d.lastPublish ? <a href={explorerTx(d.lastPublish)}>{short(d.lastPublish)}</a> : "unavailable"}</dd>
          <dd className="src">slot {slot(r.slot)} (mainnet)</dd>
        </div>
        <div className="fld">
          <dt>Inputs hash</dt>
          <dd>{/^0+$/.test(r.inputsHash) ? "none" : `${r.inputsHash.slice(0, 8)}…${r.inputsHash.slice(-4)}`}</dd>
          <dd className="src">engine version {r.engineVersion}{d.fixed ? `: ${FIXED_NOTE.toLowerCase()}` : ""}</dd>
        </div>
      </dl>
    </section>
  );
}

export default async function ReservePage({ params, searchParams }: PageProps<"/reserves/[reserve]">) {
  const { reserve } = await params;
  const sp = await searchParams;
  const scenario: ScenarioName = sp.scenario === "whatif" ? "whatif" : "live";
  let d: ReportData | null;
  try {
    d = await loadReport(reserve, scenario);
  } catch (e) {
    console.error("report read failed:", (e as Error).message);
    return (
      <div className="frame">
        <div className="frame-head"><h1>Reserve report</h1></div>
        <p className="state-note" role="alert">
          <span><span className="status st-unsafe"><span className="mark" aria-hidden="true" />Devnet couldn&apos;t be read.</span> The report can&apos;t be shown right now.</span> <RetryButton />
        </p>
      </div>
    );
  }
  if (!d) {
    return (
      <div className="frame">
        <div className="frame-head"><h1>Reserve report</h1></div>
        <div className="empty-box">
          <h2>Brinell doesn&apos;t track this reserve yet</h2>
          <p>Reserve <span className="mono">{short(reserve)}</span> has no published {scenario === "whatif" ? "what-if" : "live"} report.</p>
          <p className="acts"><Link className="go" href="/markets">See the tracked collateral →</Link></p>
        </div>
      </div>
    );
  }
  const r = d.report;
  const path = d.path;
  return (
    <div className="frame">
      <div className="frame-head"><h1>Reserve report</h1></div>
      {d.fixed && (
        <p className="state-note" role="status">
          <span>
            <strong>{FIXED_NOTE}.</strong> This report was published to devnet by hand with engine version 0.
            {d.scenario === "live" ? " The oracle path, cap and deposits beside it are read from mainnet now." : ""}
          </span>
        </p>
      )}
      {d.whatIf && (
        <p className="state-note"><span><strong>What-if, not live.</strong> {d.whatIf.summary}</span></p>
      )}
      {d.stale && r.status !== Status.UnderReview && (
        <p className="state-note" role="alert">
          <span>
            <span className="status st-stale"><span className="mark mark-open" aria-hidden="true" />This report is {age(d.ageS).replace(" ago", "")} old;</span> <code>assert_safe</code> would return STALE.
          </span>{" "}
          <RetryButton />
        </p>
      )}

      {r.status === Status.UnderReview ? (
        <>
          <Head d={d} status />
          <div className="empty-box">
            <h2>Brinell found a potential issue and has told the protocol privately</h2>
            <p>The ladder and figures are withheld until the protocol responds. Until then, <code>assert_safe</code> refuses deposits against this report.</p>
            <p className="withheld">Cost, gain, margin and safe cap: withheld.</p>
          </div>
        </>
      ) : r.status === Status.NotPoolPriced ? (
        <>
          <Head d={d} status />
          <div className="empty-box">
            <h2>Pool trades can&apos;t move this feed</h2>
            <p>
              {d.token} on {d.marketName} reads{" "}
              {path?.nodes[0] ? `Scope entry ${path.nodes[0].index}, type ${path.nodes[0].type}` : "a feed with no pool in it"}. Brinell prices only feeds read from an Orca Whirlpool, Raydium CLMM or Meteora DLMM pool, so there is no ladder.
            </p>
          </div>
        </>
      ) : (
        <>
          <Head d={d} />
          <Verdict d={d} path={path} />
          {d.ladder && <LoadChart rows={d.ladder} ratioBps={r.ratioBps} heuristicPct={null} />}
          {d.ladder ? <Ladder rows={d.ladder} d={d} /> : path && path.pushes.length > 0 && <ClampedLadder path={path} token={d.token} />}
          <div className="rep-body">
            <div className="rep-main">
              <Inputs d={d} path={path} />
            </div>
            <aside className="rep-side" aria-label="Oracle path and onchain report">
              <PathPanel d={d} path={path} error={d.pathError} />
              <OnchainPanel d={d} />
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
