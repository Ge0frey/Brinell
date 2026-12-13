"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Status } from "@brinell/engine";
import type { Collateral, MarketsData } from "@/lib/data";
import { age, isUnbounded, tokens, usd, utc } from "@/lib/format";
import { FIXED_NOTE, marketShort, ORACLE_LABEL } from "@/lib/labels";
import { Impression, specimenPush } from "@/app/components/Impression";
import { Reading, StatusWord } from "@/app/components/Marks";

const href = (c: Collateral) => `/reserves/${c.report.reserve}?scenario=${c.scenario}`;
const isPriced = (c: Collateral) => c.report.status !== Status.NotPoolPriced;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function byMargin(a: Collateral, b: Collateral) {
  // Not pool-priced and withheld figures go last; then the thinnest ratio first.
  const rank = (c: Collateral) => (!isPriced(c) ? 2 : c.report.status === Status.UnderReview ? 1 : 0);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  const ra = BigInt(a.report.ratioBps);
  const rb = BigInt(b.report.ratioBps);
  return ra === rb ? a.token.localeCompare(b.token) : ra < rb ? -1 : 1;
}

function LeadReading({ rows }: { rows: Collateral[] }) {
  const live = rows.filter((c) => c.scenario === "live" && isPriced(c) && c.report.status !== Status.UnderReview).sort(byMargin);
  const lead = live[0];
  if (!lead) return null;
  const stale = live.filter((c) => c.stale);
  const safe = live.filter((c) => c.report.status === Status.Safe && !c.stale).length;
  const n = live.length;
  const clamped = isUnbounded(lead.report.ratioBps);
  return (
    <p className="lead-reading">
      <Reading as="span" status={lead.report.status} stale={lead.stale} ratioBps={lead.report.ratioBps} />
      <span>
        {n === 1 ? "The one pool-priced collateral with a live report: " : `The thinnest margin of ${n} pool-priced collaterals: `}
        <Link href={href(lead)}>{lead.token}</Link>, {/market$/i.test(lead.marketName) ? lead.marketName : `${lead.marketName} market`}.{" "}
        {clamped
          ? "Scope clamps its pool to a price from outside the pool, so no push on the pool moves the price the reserve reads."
          : `${safe === n ? (n === 1 ? "It is Safe." : `All ${n} are Safe.`) : `${safe} of ${n} are Safe.`}`}
        {stale[0] && ` ${stale[0].token}'s report is ${age(stale[0].ageS).replace(" ago", "")} old.`}
      </span>
    </p>
  );
}

function Specimen({ c, kaminoDown }: { c: Collateral; kaminoDown: boolean }) {
  const r = c.report;
  const priced = isPriced(c);
  const withheld = r.status === Status.UnderReview;
  const unbounded = isUnbounded(r.ratioBps);
  const capText = c.cap == null ? (kaminoDown ? "unavailable" : "—") : tokens(c.cap, c.decimals);
  return (
    <li className="spec">
      {priced ? (
        <Impression className="spec-imp" kind="spec" width={320} height={168} poolKey={r.reserve} push={specimenPush(r.ratioBps, unbounded)} />
      ) : (
        <p className="spec-none">Pool trades can&apos;t move this feed</p>
      )}
      <h2 className="spec-tok">
        <Link href={href(c)}>{c.token}</Link>{" "}
        <small>{c.whatIf ? `What-if · ${c.poolLabel}` : `${marketShort(c.marketName)} · ${ORACLE_LABEL[r.oracleKind]}`}</small>
      </h2>
      <Reading status={r.status} stale={c.stale} ratioBps={r.ratioBps} />
      <dl className="spec-figs">
        <dt>status</dt>
        <dd><StatusWord status={r.status} stale={c.stale} /></dd>
        {priced && !withheld && (
          <>
            <dt>margin</dt>
            <dd>{unbounded ? "no push pays" : usd(r.marginUsdMicro)}</dd>
            <dt>safe cap</dt>
            <dd>
              {tokens(r.safeCap, c.decimals)} against{" "}
              {capText === "unavailable" ? <span className="st-stale">unavailable</span> : capText}
            </dd>
          </>
        )}
        {withheld && (
          <>
            <dt>figures</dt>
            <dd className="withheld">withheld</dd>
          </>
        )}
        {!c.whatIf && (
          <>
            <dt>deposited</dt>
            <dd>{c.deposited == null ? (kaminoDown ? <span className="st-stale">unavailable</span> : "—") : tokens(c.deposited, c.decimals)}</dd>
          </>
        )}
        {c.whatIf && (
          <>
            <dt>scenario</dt>
            <dd>published to devnet, not live</dd>
          </>
        )}
        <dt>read</dt>
        <dd>{age(c.ageS)}</dd>
        {c.fixed && (
          <>
            <dt>figures</dt>
            <dd>fixed, not yet computed</dd>
          </>
        )}
      </dl>
    </li>
  );
}

export function MarketsView({ data }: { data: MarketsData }) {
  const now = data.readAt;
  const router = useRouter();
  const [poolOnly, setPoolOnly] = useState(true);
  const [sort, setSort] = useState<"ratio" | "token">("ratio");
  const [mint, setMint] = useState("");
  const [mintMsg, setMintMsg] = useState("");
  const [untracked, setUntracked] = useState<string | null>(null);

  const shown = useMemo(() => {
    const rows = data.rows.filter((c) => !poolOnly || isPriced(c));
    return rows.sort(sort === "ratio" ? byMargin : (a, b) => a.token.localeCompare(b.token) || a.scenario.localeCompare(b.scenario));
  }, [data.rows, poolOnly, sort]);

  function openMint() {
    const m = mint.trim();
    if (!BASE58.test(m)) {
      setMintMsg("That isn't a token mint address.");
      setUntracked(null);
      return;
    }
    const tracked = data.rows.filter((c) => c.report.collateralMint === m).sort((a) => (a.scenario === "live" ? -1 : 1))[0];
    if (tracked) {
      setMintMsg("");
      setUntracked(null);
      router.push(href(tracked));
    } else {
      setMintMsg("Brinell doesn't track this mint yet.");
      setUntracked(m);
    }
  }

  const fixedCount = data.rows.filter((c) => c.fixed).length;
  const retry = <button className="btn btn-outline" type="button" onClick={() => router.refresh()}>Retry</button>;

  return (
    <>
      {data.devnetError && (
        <p className="state-note" role="alert">
          <span>
            <span className="status st-unsafe"><span className="mark" aria-hidden="true" />{data.devnetError}</span>{" "}
            {data.rows.length ? `Showing the readings from ${utc(data.readAt)}.` : "No earlier readings are kept on this server."}
          </span>{" "}
          {retry}
        </p>
      )}
      {data.kaminoError && !data.devnetError && (
        <p className="state-note" role="alert">
          <span>
            <span className="status st-stale"><span className="mark mark-open" aria-hidden="true" />{data.kaminoError}</span> The readings are current; today&apos;s caps are unavailable.
          </span>{" "}
          {retry}
        </p>
      )}

      {shown.length > 0 && <LeadReading rows={data.rows} />}

      <form className="sc1-controls" onSubmit={(e) => { e.preventDefault(); openMint(); }}>
        <label className="switch">
          <input type="checkbox" checked={poolOnly} onChange={(e) => setPoolOnly(e.target.checked)} /> Pool-priced only
        </label>
        <label className="field-ctl">
          <span>Sort</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as "ratio" | "token")}>
            <option value="ratio">Thinnest margin first</option>
            <option value="token">Token, A to Z</option>
          </select>
        </label>
        <div className="mint-form">
          <label className="field-ctl">
            <span>Paste a mint</span>
            <input className="mono-in" type="text" placeholder="Token mint address" autoComplete="off" spellCheck={false} value={mint} onChange={(e) => setMint(e.target.value)} />
          </label>
          <button className="btn btn-outline" type="submit">Open</button>
          <p className="mint-msg" aria-live="polite">
            {mintMsg}
            {untracked && <> <Link className="go" href={`/what-if?mint=${untracked}`}>Check it as a what-if →</Link></>}
          </p>
        </div>
      </form>

      {fixedCount > 0 && (
        <p className="state-note" role="status">
          <span>
            <strong>{FIXED_NOTE}.</strong> {fixedCount === data.rows.length ? (fixedCount === 1 ? "This report was" : "These reports were") : `${fixedCount} of these reports were`} published
            to devnet by hand with engine version 0. The oracle paths, caps and deposits beside them are read from mainnet now.
          </span>
        </p>
      )}

      {data.rows.length === 0 && !data.devnetError && (
        <div className="empty-box">
          <h2>No reports yet</h2>
          <p>The keeper hasn&apos;t published a report to devnet. The replay works without one.</p>
          <p className="acts"><Link className="go" href="/replay">Open the Solend replay →</Link> <Link className="go" href="/what-if">Check a listing as a what-if →</Link></p>
        </div>
      )}
      {data.rows.length > 0 && shown.length === 0 && (
        <div className="empty-box">
          <h2>No Kamino collateral is priced from a pool right now</h2>
          <p>Every tracked reserve reads a feed that pool trades can&apos;t move.</p>
          <p className="acts"><button className="btn btn-outline" type="button" onClick={() => setPoolOnly(false)}>Show all collateral</button></p>
        </div>
      )}
      {shown.length > 0 && (
        <ol className="mk-list tray" aria-label="Kamino collateral, one specimen each">
          {shown.map((c) => <Specimen key={c.report.address} c={c} kaminoDown={data.kaminoError != null} />)}
        </ol>
      )}

      <div className="sc1-foot">
        <p>
          {data.lastPublishedAt
            ? `Last report published at ${utc(data.lastPublishedAt)}, ${age(now - data.lastPublishedAt)} · ${data.rows.length} report${data.rows.length === 1 ? "" : "s"} on devnet`
            : data.devnetError ? "The last publish can't be read from devnet right now" : "No report published yet"}
        </p>
        <p>
          {data.keeperRun
            ? `Keeper last ran at ${utc(data.keeperRun.finishedAt)}, ${age(now - data.keeperRun.finishedAt)}: ${data.keeperRun.published} published, ${data.keeperRun.unchanged} unchanged${data.keeperRun.skipped ? `, ${data.keeperRun.skipped} skipped` : ""}`
            : "The keeper's last run is unavailable"}
        </p>
        <p className="later"><Link href="/what-if">What-if check</Link><Link href="/replay">Solend replay</Link><Link href="/method">Method and integration</Link></p>
        <p className="attr">Pools and trades behind these figures: <a href="https://www.coingecko.com/en/api">Powered by Coingecko</a></p>
      </div>
    </>
  );
}
