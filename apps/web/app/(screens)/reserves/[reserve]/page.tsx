import type { Metadata } from "next";
import Link from "next/link";
import { whatIfFor, type OraclePath, type StoredInputs } from "@brinell/collect";
import { Status, type Computed, type Move } from "@brinell/engine";
import { DEX_LABEL, loadReport, reserveMint, type ReportData, type ScenarioName } from "@/lib/data";
import {
  age, duration, explorerAddress, explorerTx, isUnbounded, pct, price, ratio, short, slot, tokens, usd, usdCompact, usdWhole, utc, utcDay,
} from "@/lib/format";
import { FIXED_NOTE } from "@/lib/labels";
import { benchData } from "@/lib/bench";
import { AttackBench } from "@/app/components/AttackBench";
import { LoadChart } from "@/app/components/Chart";
import { CopyButton } from "@/app/components/CopyButton";
import { Impression } from "@/app/components/Impression";
import { CapScale, Reading, StatusWord } from "@/app/components/Marks";
import { RetryButton } from "@/app/components/RetryButton";
import { PageHead } from "@/app/components/PageHead";
import { Recompute } from "./Recompute";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Reserve report · Brinell" };

const COINGECKO = "https://www.coingecko.com/en/api";
const Attribution = ({ lead }: { lead?: string }) => (
  <span className="attr">{lead}<a href={COINGECKO}>Powered by Coingecko</a></span>
);

/** The report's title, its actions, and the facts that place it: reserve, market, scenario, slot or status, age. */
function Head({ d }: { d: ReportData }) {
  return (
    <PageHead
      eyebrow={<>Reserve report · {d.scenario === "whatif" ? "What-if" : "Live"}</>}
      title={<>{d.token} <span className="title-dim">on {d.marketName}</span></>}
      actions={
        <>
          <Link className="btn btn-outline" href="/method">Integration</Link>
          <Link className="btn btn-primary" href={`/vault#${d.scenario}`}>Try it in a vault</Link>
        </>
      }
    />
  );
}

function Facts({ d, status }: { d: ReportData; status?: boolean }) {
  return (
    <dl className="fields rep-facts">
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
  );
}

/** How the push gets past the TWAP check, in a few words. */
function holdWords(m: Move, s: StoredInputs | null): string {
  const h = m.hold;
  if (h.path === "none") return s?.inputs.tokenInfo.twap === "off" ? "no TWAP check" : s?.inputs.tokenInfo.twap === "external" ? "within the TWAP limit" : "inside the TWAP band";
  if (h.path === "spikes") return `${duration(h.seconds)}, ${h.samples} spikes`;
  return `${duration(h.seconds)}, steady`;
}

function holdSentence(m: Move): string {
  const h = m.hold;
  if (h.path === "spikes") return ` held ${duration(h.seconds)} by ${h.samples} spikes, one every 30 s`;
  if (h.path === "steady") return ` held ${duration(h.seconds)}`;
  return " in one bundle";
}

function Verdict({ d, path }: { d: ReportData; path: OraclePath | null }) {
  const r = d.report;
  const unbounded = isUnbounded(r.ratioBps);
  const worst = d.computed?.worst ?? null;
  const w = d.scenario === "whatif" ? whatIfFor(r.reserve) : null;
  const pool = w ? w.pool.label : path?.pool ? (path.nodes.find((n) => n.pool)?.name ?? DEX_LABEL[path.pool.dex]) : "its source pool";
  const statusWord = d.stale ? "Stale" : r.status === Status.Unsafe ? "Unsafe" : "Safe";
  const capSrc = d.scenario === "whatif" ? "the scenario's cap" : "today's cap";
  const pays = BigInt(r.ratioBps) < 10_000n;
  const borrowSymbol = d.stored?.inputs.borrowables.find((b) => Number(b.available) > 0)?.symbol;
  return (
    <section className="verdict" aria-label="Reading">
      <div>
        <Reading status={r.status} stale={d.stale} ratioBps={r.ratioBps} />
        {unbounded ? (
          <>
            {d.computed?.moves.some((m) => !m.refused) ? (
              <>
                <p className="reading-cap">
                  <b>{statusWord}.</b> No push the reserve accepts gains anything: each lets a deposit borrow less than it is worth.
                </p>
                <p className="formula-line">∞ = no push gains anything</p>
              </>
            ) : (
              <>
                <p className="reading-cap">
                  <b>{statusWord}.</b> No push on {d.token}&apos;s pool moves the price this reserve reads.
                  {path?.clamp && ` Scope entry #${path.clamp.entry} caps and floors it at #${path.clamp.to}, ${path.clamp.toName}.`}
                </p>
                <p className="formula-line">∞ = no push changes the price read, so it pays nothing</p>
              </>
            )}
          </>
        ) : (
          <>
            <p className="reading-cap">
              <b>{statusWord}.</b>{" "}
              {pays
                ? `Faking ${d.token}'s price pays: it costs ${usd(r.costUsdMicro)} and returns ${usd(r.gainUsdMicro)} at the worst move, +${r.worstMoveBps / 100}%`
                : `Faking ${d.token}'s price costs ${ratio(r.ratioBps).replace("×", "")} times what it pays, at the worst move: +${r.worstMoveBps / 100}%`}
              {worst ? holdSentence(worst) : ""}.
            </p>
            <p className="formula-line">{ratio(r.ratioBps)} = cost {usd(r.costUsdMicro)} ÷ gain {usd(r.gainUsdMicro)}</p>
          </>
        )}
        <dl className="vals">
          <dt>cost</dt>
          <dd>
            {unbounded ? "n/a" : usd(r.costUsdMicro)}
            <span className="src">
              {unbounded ? "no push moves the price read" : worst ? `round trip ${usdWhole(worst.srcUsd)} + hold ${usdWhole(worst.hold.costUsd)} at +${Math.round(worst.x * 100)}%` : "at the worst move"}
            </span>
          </dd>
          <dt>gain</dt>
          <dd>
            {usd(r.gainUsdMicro)}
            <span className="src">
              {unbounded
                ? "the price read doesn't move"
                : worst
                  ? `borrow ${usdCompact(worst.borrowedUsd)}${borrowSymbol ? ` ${borrowSymbol}` : ""} against ${tokens(BigInt(Math.round(worst.depositTokens * 10 ** d.decimals)), d.decimals)} ${d.token} at LTV ${d.ltvPct}%`
                  : `LTV ${d.ltvPct}% at the price read`}
            </span>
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

/** Why the reserve can't read a push, in a sentence. */
function refusalWords(m: Move, d: ReportData, path: OraclePath | null): string {
  const s = d.stored?.inputs;
  const p0 = d.computed?.p0 ?? path?.priceNow ?? null;
  const keeps = p0 == null ? "its last price" : price(p0);
  if (m.refused === "heuristic") {
    const upper = s?.tokenInfo.heuristicUpper;
    return `The reserve refuses this price: ${price(m.read)} is above klend's heuristic bound${upper ? ` of ${price(upper)}` : ""}, so no borrow goes through at it. Nothing to gain.`;
  }
  if (m.refused === "twap") {
    const twapName = path?.twapNodes[0] ? `#${path.twapNodes[0].index} ${path.twapNodes[0].name}` : "an average the pool doesn't feed";
    return `klend refuses this price: ${price(m.read)} strays more than ${pct(s?.tokenInfo.maxTwapDivergenceBps ?? 0)} from the reserve's TWAP, ${twapName}, which no pool push moves. Nothing to gain.`;
  }
  const traced = path?.pushes.find((p) => Math.abs(p.pct - m.x * 100) < 1e-6)?.refusedBy;
  if (traced) return `Scope refuses the update: entry #${traced.index}, ${traced.name}${traced.guard ? ` (${traced.guard})` : ""}, rejects a pool price this far off, so the reserve keeps reading ${keeps}. Nothing to gain.`;
  if (path?.clamp) return `Scope entry #${path.clamp.entry} clamps the pushed price to #${path.clamp.to}, ${path.clamp.toName}, so the reserve keeps reading ${keeps}. Nothing to gain.`;
  return `Scope's guards stop this push before the reserve reads it. Nothing to gain.`;
}

function Ladder({ c, d, path }: { c: Computed; d: ReportData; path: OraclePath | null }) {
  const s = d.stored?.inputs;
  const twap = s?.tokenInfo.twap ?? "off";
  const allRefused = c.ladder.every((r) => r.move.refused);
  const lead = allRefused
    ? `What ${d.token}'s reserve reads when its pool is pushed, through Scope's guards and klend's heuristic bound.`
    : twap === "off"
      ? "Each push made on the source pool and unwound in one bundle: the reserve has no TWAP check."
      : twap === "external"
        ? "Each push made on the source pool and unwound in one bundle; klend refuses a price too far from its TWAP, which the pool doesn't feed."
        : `Each push made on the source pool and held past the reserve's ${twap.replace("h", " h").replace("d", " d")} TWAP check: the cheaper of a steady hold and 30-second spikes.`;
  return (
    <section className="rep-sec rep-ladder" aria-labelledby="ladder-h">
      <div className="band-head">
        <h2 id="ladder-h">The ladder</h2>
        <p>{lead}</p>
      </div>
      <table className="ladder">
        <thead>
          <tr><th scope="col">Push</th><th scope="col">Price read</th><th scope="col">Held for</th><th scope="col">Spot cost</th><th scope="col">Hold cost</th><th scope="col">Gain</th><th scope="col">Net profit</th><th scope="col">Pays?</th></tr>
        </thead>
        <tbody>
          {c.ladder.map((row) => {
            const m = row.move;
            return (
              <tr key={row.label} className={row.worst ? "worst" : undefined}>
                <td className="push">{row.label}{(row.worst || row.note) && <small>{row.worst ? "the worst move" : row.note}</small>}</td>
                {/* Scope keeps its last price when it refuses an update, so the reserve reads P0; klend reads a price, then refuses it. */}
                <td data-l="Price read">{price(m.refused === "scope" ? c.p0 : m.read)}</td>
                {m.refused ? (
                  <td colSpan={6} className="refused">{refusalWords(m, d, path)}</td>
                ) : (
                  <>
                    <td data-l="Held for">{holdWords(m, d.stored)}</td>
                    <td data-l="Spot cost">{usdWhole(m.srcUsd)}{m.outOfRange && <span className="tag">past the depth read</span>}</td>
                    <td data-l="Hold cost">{usdWhole(m.hold.costUsd)}</td>
                    <td data-l="Gain">{usdWhole(m.gainUsd)}</td>
                    <td data-l="Net profit">{usdWhole(m.profitUsd)}</td>
                    <td data-l="Pays?">{m.pays ? "Yes" : "No"}</td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {c.heuristicMaxX == null && !allRefused && (
        <p className="ladder-note">No heuristic bound: Brinell searches every push to +{Math.round(c.moves.at(-1)!.x * 100)}% in 1% steps, and larger pushes keep paying.</p>
      )}
    </section>
  );
}

function Pools({ d }: { d: ReportData }) {
  const s = d.stored;
  if (!s) return null;
  const fetched = s.inputs.coingeckoFetchedAt;
  const shown = [...s.meta.pools]
    .filter((p) => p.role === "source" || p.reserveUsd >= 100)
    .sort((a, b) => (a.role === b.role ? b.reserveUsd - a.reserveUsd : a.role === "source" ? -1 : 1));
  const hidden = s.meta.pools.length - shown.length;
  const src = s.inputs.sourcePool;
  return (
    <section className="rep-sec" aria-labelledby="pools-h">
      <div className="band-head">
        <h2 id="pools-h">Coingecko&apos;s pools for {d.token}</h2>
        <p>The source pool sets the price; the others drain a held price through arbitrage.</p>
      </div>
      {shown.length === 0 ? (
        <p className="state-note"><span>Coingecko lists no Solana pool for {d.token}.</span></p>
      ) : (
        <table className="pools">
          <caption>
            <Attribution lead={`${s.meta.coingeckoFromFallback ? "Coingecko didn't answer; its last values, fetched" : "Fetched"} ${fetched ? utc(fetched) : "—"}${hidden > 0 ? ` · ${hidden} pool${hidden === 1 ? "" : "s"} under $100 not shown` : ""} · `} />
          </caption>
          <thead>
            <tr><th scope="col">Pool</th><th scope="col">Liquidity</th><th scope="col">Composition</th><th scope="col">Fee</th><th scope="col">Role</th></tr>
          </thead>
          <tbody>
            {shown.map((p) => {
              const total = p.baseLiquidityUsd + p.quoteLiquidityUsd;
              const [base, quote] = p.name.split(" / ");
              const basePct = total > 0 ? Math.round((p.baseLiquidityUsd / total) * 100) : null;
              const isSource = src != null && p.address === src.address;
              return (
                <tr key={p.address}>
                  <td>{p.name} <small className="muted">{p.dex}</small><br /><a href={explorerAddress(p.address, "mainnet")} className="mono-s">{short(p.address)}</a></td>
                  <td data-l="Liquidity">{usdCompact(p.reserveUsd)}</td>
                  <td data-l="Composition">{basePct == null ? "—" : `${basePct}% ${base} · ${100 - basePct}% ${quote ?? ""}`}</td>
                  <td data-l="Fee">{isSource ? `${(src.feeRate / 10_000).toFixed(2)}%` : "—"}</td>
                  <td data-l="Role">{p.role}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Inputs({ d }: { d: ReportData }) {
  const r = d.report;
  const s = d.stored;
  const i = s?.inputs;
  const c = d.computed;
  const worst = c?.worst ?? null;
  const unbounded = isUnbounded(r.ratioBps);
  const cgAt = i?.coingeckoFetchedAt ? `, ${utc(i.coingeckoFetchedAt)}` : "";
  const kaminoAt = i ? `Kamino reserve, slot ${slot(i.reserve.slot)}` : "Kamino reserve, read now";
  const rows: [string, string, string][] = [];
  if (i && c) {
    const t = i.tokenInfo;
    rows.push(["Price now, P0", price(c.p0), i.scope?.feed ? "Scope chain, as the reserve reads it" : `${d.whatIf ? "the scenario: " : ""}pool price × ${i.sourcePool?.paidUsdSource ?? "quote price"}`]);
    rows.push(["LTV", `${i.reserve.ltvPct}%`, d.whatIf ? "the scenario" : kaminoAt]);
    rows.push(["Deposit cap · deposits", `${tokens(i.reserve.depositLimit, i.reserve.decimals)} · ${tokens(i.reserve.totalDeposits, i.reserve.decimals)} ${d.token}`, kaminoAt]);
    rows.push(["Heuristic bound", t.heuristicUpper ? `${price(t.heuristicLower ?? 0)}–${price(t.heuristicUpper)}` : "none", d.whatIf ? "the scenario" : "Kamino token info"]);
    const twapText = t.twap === "off" ? "off" : t.twap === "external" ? `an average the pool doesn't feed · max divergence ${pct(t.maxTwapDivergenceBps)}` : `${t.twap} EMA of the pool · max divergence ${pct(t.maxTwapDivergenceBps)}`;
    rows.push(["TWAP check", twapText, d.whatIf ? "the scenario, at today's divergence" : "Kamino token info, Scope"]);
    if (i.sourcePool) {
      const sp = i.sourcePool;
      const ticks = sp.state.kind === "clmm" ? `${sp.state.ticks.length} initialized ticks` : sp.state.kind;
      rows.push(["Source pool depth", `${DEX_LABEL[sp.dex] ?? sp.dex} ${short(sp.address)} · fee ${(sp.feeRate / 10_000).toFixed(2)}% · ${ticks}`, `mainnet, slot ${slot(sp.slot)}`]);
      rows.push(["Price of the token a push pays", price(sp.paidUsd), sp.paidUsdSource]);
    }
    const drain = i.otherPools.reduce((a, p) => a + p.otherSideUsd, 0);
    rows.push(["Arbitrage pools", `${i.otherPools.length} pools · ${usdCompact(drain)} on their other side`, `Coingecko pools${cgAt}`]);
    rows.push(["Outside selling", i.flow ? `$${i.flow.sellUsdPerSecond.toFixed(4)}/s · ${i.flow.trades} trades, ${i.flow.anomalousExcluded} anomalous left out` : "none", `Coingecko trades, 24 h${cgAt}`]);
    for (const b of i.borrowables) {
      const left = BigInt(b.borrowLimitLeft) < BigInt(b.available) ? b.borrowLimitLeft : b.available;
      rows.push([`Borrowable ${b.symbol}`, `${tokens(left, b.decimals)} of ${tokens(b.available, b.decimals)} available · borrow factor ${b.borrowFactorPct}%`, `Kamino reserve ${short(b.reserve)}`]);
    }
    const x = s.meta.crossCheck;
    if (x) rows.push(["Depth check at +25%", x.ratio != null ? `engine ÷ Jupiter = ${x.ratio.toFixed(4)}` : `not cross-checked: ${x.reason}`, `Jupiter quote pinned to the pool, ${utc(x.checkedAt)}`]);
  }
  return (
    <section className="rep-sec" aria-labelledby="formula-h">
      <div className="band-head">
        <h2 id="formula-h">How this was computed</h2>
        <p>Every input, its value, and where it was read. {i && i.coingeckoFetchedAt && <Attribution lead="Coingecko values: " />}</p>
      </div>
      <div className="formula">
        {unbounded || !worst ? (
          <>
            <p>price read(+10%, +25%, +50%) = price now: the reserve&apos;s guards stop every push</p>
            <p>gain = $0 at every push</p>
            <p>cost ÷ gain = <span className="reading">∞</span></p>
          </>
        ) : (
          <>
            <p>P0 = {price(c!.p0)}; the push reads P0 × {(1 + worst.x).toFixed(2)} = {price(worst.read)}</p>
            <p>
              cost(+{Math.round(worst.x * 100)}%) = round trip {usdWhole(worst.srcUsd)} + hold {usdWhole(worst.hold.costUsd)}
              {worst.hold.path === "spikes" && ` (${worst.hold.samples} spikes to ${price(c!.p0 * worst.hold.spikeLevel!)} × ${usdWhole(worst.hold.spikesUsd / worst.hold.samples)})`}
              {worst.hold.path === "steady" && ` (arbitrage ${usdWhole(worst.hold.leakUsd)} + selling ${usdWhole(worst.hold.flowUsd)})`} = {usd(r.costUsdMicro)}
            </p>
            <p>gain(+{Math.round(worst.x * 100)}%) = borrowed {usdWhole(worst.borrowedUsd)} − deposit {tokens(BigInt(Math.round(worst.depositTokens * 10 ** d.decimals)), d.decimals)} {d.token} × P0 = {usd(r.gainUsdMicro)}</p>
            <p>cost ÷ gain = <span className="reading">{ratio(r.ratioBps)}</span></p>
          </>
        )}
      </div>
      {i ? (
        <table className="inputs">
          <caption className="sr-only">Inputs</caption>
          <tbody>
            {rows.map(([name, v, from]) => (
              <tr key={name}><td>{name}</td><td className="v">{v}</td><td className="from">{from}</td></tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="state-note"><span>{d.inputsNote ?? (d.fixed ? `${FIXED_NOTE}: there are no inputs behind them.` : "No inputs are stored for this report.")}</span></p>
      )}
      <Recompute
        reserve={r.reserve}
        scenario={d.scenario}
        ready={d.stored ? { kind: "ready", keptUntil: utcDay(d.stored.storedAt + 86_400) } : d.inputsState === "expired" ? { kind: "expired" } : d.inputsState === "store" ? { kind: "store" } : { kind: "fixed" }}
      />
      {s && s.meta.depthNotes.length > 0 && <p className="ladder-note">{s.meta.depthNotes.join(". ")}.</p>}
      {s && s.meta.coingeckoFromFallback && <p className="ladder-note">Coingecko didn&apos;t answer when these inputs were built; its values are the last it gave, with their fetch time.</p>}
    </section>
  );
}

function PathPanel({ d, path, error }: { d: ReportData; path: OraclePath | null; error: string | null }) {
  const w = d.scenario === "whatif" ? whatIfFor(d.report.reserve) : null;
  if (w) {
    const sp = d.stored?.inputs.sourcePool;
    const t = d.stored?.inputs.tokenInfo;
    return (
      <section className="rep-sec" aria-labelledby="path-h">
        <h2 id="path-h">Oracle path</h2>
        <ol className="path">
          <li><span className="layer-name">reserve</span><b>{w.symbol}, what-if</b><span className="d">LTV {w.ltvPct}% · cap {tokens(w.depositLimit, d.decimals)}</span></li>
          <li><span className="layer-name">guards</span><b>TWAP only</b><span className="d">{w.twap.replace("h", " h")} TWAP check kept{t ? ` (max divergence ${pct(t.maxTwapDivergenceBps)})` : ""} · no heuristic bound · no Pyth clamp</span></li>
          <li><span className="layer-name">scope</span><b>One entry</b><span className="d">{sp?.aToB === false ? "OrcaWhirlpoolBtoA" : "OrcaWhirlpoolAtoB"}, the pool alone</span></li>
          <li>
            <span className="layer-name">pool</span><b>{w.pool.label}</b>
            <span className="d">
              <a href={explorerAddress(w.pool.address, "mainnet")}>{short(w.pool.address)}</a>
              {sp && ` · fee ${(sp.feeRate / 10_000).toFixed(2)}%`}
            </span>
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
            {g.heuristicUpper ? `${price(g.heuristicLower ?? 0)}–${price(g.heuristicUpper)}` : "no heuristic"} · {g.twapChain.length ? `TWAP #${g.twapChain.join(", #")}${path.twapPeriod ? ` (${path.twapPeriod} EMA of the pool)` : path.twapExternal ? ` (${path.twapNodes[0]?.type ?? "external"}: the pool doesn't feed it)` : ""}` : "no TWAP"} · {pct(g.maxTwapDivergenceBps)} · max age {g.maxAgePriceS} s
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
          <dd className="src">
            engine version {r.engineVersion}
            {d.fixed ? `: ${FIXED_NOTE.toLowerCase()}` : d.stored ? ` · inputs kept until ${utc(d.stored.storedAt + 86_400)}` : ""}
          </dd>
          {d.match != null && (
            <dd className={`src ${d.match ? "st-safe" : "st-unsafe"}`}>
              {d.match ? "The engine, re-run on the stored inputs, gives these figures." : "The engine, re-run on the stored inputs, gives different figures."}
            </dd>
          )}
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
        <PageHead eyebrow="Report" title="Reserve report" />
        <p className="state-note" role="alert">
          <span><span className="status st-unsafe"><span className="mark" aria-hidden="true" />Devnet couldn&apos;t be read.</span> The report can&apos;t be shown right now.</span> <RetryButton />
        </p>
      </div>
    );
  }
  if (!d) {
    const mint = await reserveMint(reserve);
    return (
      <div className="frame">
        <PageHead eyebrow="Report" title="Reserve report" />
        <div className="empty-box">
          <h2>Brinell doesn&apos;t track this reserve yet</h2>
          <p>Reserve <span className="mono">{short(reserve)}</span> has no published {scenario === "whatif" ? "what-if" : "live"} report.</p>
          <p className="acts">
            <Link className="go" href={mint ? `/what-if?mint=${mint}` : "/what-if"}>Check it as a what-if →</Link>{" "}
            <Link className="go" href="/markets">See the tracked collateral →</Link>
          </p>
        </div>
      </div>
    );
  }
  const r = d.report;
  const path = d.path;
  // The bench re-runs the engine's gain search in the browser: only for figures the stored inputs reproduce.
  let bench = null;
  try {
    bench = d.stored && d.computed && d.match !== false ? benchData(d.stored.hash, d.stored.inputs, d.computed) : null;
  } catch (e) {
    console.error("bench data failed:", (e as Error).message);
  }
  return (
    <div className="frame">
      <Head d={d} />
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
          <Facts d={d} status />
          <div className="empty-box">
            <h2>Brinell found a potential issue and has told the protocol privately</h2>
            <p>The ladder and figures are withheld until the protocol responds. Until then, <code>assert_safe</code> refuses deposits against this report.</p>
            <p className="withheld">Cost, gain, margin and safe cap: withheld.</p>
          </div>
        </>
      ) : r.status === Status.NotPoolPriced ? (
        <>
          <Facts d={d} status />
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
          <Facts d={d} />
          <Verdict d={d} path={path} />
          {bench ? (
            <AttackBench data={bench} capLabel={d.scenario === "whatif" ? "the scenario's cap" : "today's cap"} />
          ) : (
            d.computed && <LoadChart computed={d.computed} ratioBps={r.ratioBps} />
          )}
          {d.computed && d.computed.ladder.length > 0 && <Ladder c={d.computed} d={d} path={path} />}
          {!d.computed && d.inputsNote && (
            <p className="state-note" role="status"><span>{d.inputsNote} The figures above are the onchain report&apos;s.</span></p>
          )}
          <div className="rep-body">
            <div className="rep-main">
              <Pools d={d} />
              <Inputs d={d} />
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
