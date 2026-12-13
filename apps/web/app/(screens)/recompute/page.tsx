// SC7 (F14): the recompute command, shown through real runs of it. A reader recomputes any report from the repo with
// their own Coingecko key and RPC; the replay runs offline from the fixture.
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { utcDay } from "@/lib/format";
import { NO_KEY, REPLAY, WHAT_IF, type Transcript } from "./transcripts";
import { PageHead } from "@/app/components/PageHead";

export const metadata: Metadata = { title: "Recompute CLI · Brinell" };

const REPO = "https://github.com/Ge0frey/Brinell";

// The command's escape codes, mapped to the terminal's classes: green ok, red no, dim muted, bold the lit reading.
const CLASS: Record<string, string> = { "32": "ok", "31": "no", "2": "c", "1": "lit" };

function painted(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\u001b\[(\d+)m([\s\S]*?)\u001b\[0m/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const cls = CLASS[m[1]!];
    out.push(cls ? <span key={m.index} className={cls}>{m[2]}</span> : m[2]);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Run({ run, label, role }: { run: Transcript; label: string; role?: "alert" }) {
  return (
    <figure className="term-run">
      <div className="term">
        <p className="term-bar"><span>terminal</span><span>brinell recompute</span></p>
        {/* Focusable: on a phone the transcript scrolls sideways to keep the terminal's columns. */}
        <pre className="code-block" role={role} tabIndex={0} aria-label={label}>
          <span className="c">$</span> {run.command}
          {"\n"}
          {painted(run.output)}
        </pre>
      </div>
      <figcaption className="notice">{label}, {utcDay(Date.parse(run.at) / 1000)}.</figcaption>
    </figure>
  );
}

export default function RecomputePage() {
  return (
    <div className="frame recompute-cli">
      <PageHead
        eyebrow="Learn"
        title="Recompute from your own machine"
        sub={<>Check any published report with your own Coingecko key and RPC. <code>recompute --fixture replay</code> runs offline.</>}
      />

      <Run run={WHAT_IF} label="A run against the PST what-if report" />

      <section className="cli-notes" aria-labelledby="cli-what">
        <h2 id="cli-what">What it checks</h2>
        <ul>
          <li>It reads the report from devnet, then rebuilds the reserve&apos;s inputs now: the reserve and its Scope chain and source pool from your mainnet RPC, the pools and 24 h trades from Coingecko with your key.</li>
          <li>It prints the oracle path, the ladder of pushes and the verdict from those inputs, with the same engine the site and the keeper use.</li>
          <li>It fetches the inputs Brinell published for the report, hashes them, checks the hash against the one onchain and re-runs the engine at the report&apos;s slot. A field that differs is named.</li>
          <li>Drift says which inputs moved since that slot and whether the verdict still holds. Published inputs are kept 24 hours, so an older report gets the drift check only.</li>
        </ul>
      </section>

      <section className="cli-notes" aria-labelledby="cli-offline">
        <h2 id="cli-offline">Offline</h2>
        <p>The Solend USDH replay needs no key and no network: the fixture holds every value it reads.</p>
      </section>
      <Run run={REPLAY} label="The replay from the fixture" />

      <section className="cli-notes" aria-labelledby="cli-run">
        <h2 id="cli-run">Run it</h2>
        <p>
          From a clone of the <a href={REPO}>repository</a>, with Node 22 and pnpm. The key must be an Analyst-plan
          Coingecko key; any mainnet RPC works.
        </p>
      </section>
      <pre className="code-block cli-steps" tabIndex={0} aria-label="Commands to run it">
        <span className="c">$</span> pnpm install{"\n"}
        <span className="c">$</span> cp .env.example .env   <span className="c"># set COINGECKO_API_KEY and MAINNET_RPC_URL</span>{"\n"}
        <span className="c">$</span> pnpm recompute --reserve <span className="lit">ADDRESS</span>   <span className="c"># add --scenario whatif for a what-if report</span>{"\n"}
        <span className="c">$</span> pnpm recompute --fixture replay
      </pre>

      <section className="cli-notes" aria-labelledby="cli-errors">
        <h2 id="cli-errors">When it can&apos;t run</h2>
        <p>A missing variable is named. A key on a plan without Coingecko&apos;s onchain endpoints gets error 10005, which the command words as below.</p>
      </section>
      <Run run={NO_KEY} label="A run without a key" role="alert" />
      <pre className="code-block cli-steps" role="note" tabIndex={0} aria-label="The plan error">
        <span className="no">error</span>  Coingecko returned 10005: this command needs an Analyst key.
      </pre>
      <p className="notice cli-foot">
        The Recompute button on a <Link href="/report">report</Link> runs the same check on Brinell&apos;s server while the inputs are kept.
      </p>
    </div>
  );
}
