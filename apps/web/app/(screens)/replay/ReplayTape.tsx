"use client";
// The attack, played: every swap, round and borrow of 2 November 2022 in order, with the pool's balances, Saber's
// price and the feed Solend read. Brinell's verdict on the pool before the push stays pinned above it all.
import { useCallback, useEffect, useRef, useState } from "react";
import type { TapeStep } from "@/lib/replay";
import { explorerTx, short } from "@/lib/format";

/** How long each kind of step holds while playing, in ms. */
const HOLD: Record<TapeStep["kind"], number> = { start: 2600, push: 700, unwind: 520, feed: 2200, borrow: 760, debt: 4000 };

const money = (v: number) => (v >= 100 ? `$${v.toFixed(2)}` : `$${v.toFixed(4)}`);
const whole = (v: number) => Math.round(v).toLocaleString("en-US");
const amount = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });

export interface TapeVerdict {
  ratio: string;
  unsafe: boolean;
  safeCap: string;
  cap: string;
  deposits: string;
  slot: string;
}

export function ReplayTape({ steps, verdict }: { steps: TapeStep[]; verdict: TapeVerdict }) {
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const last = steps.length - 1;

  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => {
    if (!playing || i >= last) return clear;
    timer.current = setTimeout(() => {
      const next = Math.min(last, i + 1);
      setI(next);
      // The last step ends the play: Play again starts from the top.
      if (next >= last) setPlaying(false);
    }, HOLD[steps[i]!.kind]);
    return clear;
  }, [playing, i, last, steps, clear]);

  const play = () => {
    if (i >= last) setI(0);
    setPlaying(true);
  };
  const seek = (v: number) => {
    setPlaying(false);
    setI(Math.max(0, Math.min(last, v)));
  };

  const s = steps[i]!;
  const peakUsdc = Math.max(...steps.map((x) => x.usdh + x.usdc));
  const saberHigh = s.saber != null && s.saber > 1.05;
  const feedHigh = s.feed > 1.05;
  const clock = s.t ? s.t.slice(11, 19) : "afterwards";
  const stables = s.borrowed.filter((b) => b.symbol === "USDC" || b.symbol === "UXD").reduce((a, b) => a + b.amount, 0);
  const lede =
    s.kind === "start"
      ? "Brinell's reading, on this pool, before the first swap."
      : s.kind === "push" || s.kind === "unwind"
        ? "The pool, swap by swap."
        : s.kind === "feed"
          ? "What Solend reads."
          : s.kind === "borrow"
            ? "Solend lends at the feed's price."
            : "The cost, counted afterwards.";

  return (
    <section className="tape" aria-labelledby="tape-h">
      <div className="band-head">
        <h2 id="tape-h">The attack, played</h2>
        <p>Each step is a transaction or a feed round, rebuilt from the amounts it recorded. Play it, or step through.</p>
      </div>

      <div className={`tape-stamp${verdict.unsafe ? " unsafe" : ""}`}>
        <p className="tape-stamp-k">Brinell, on the pool before the push · slot {verdict.slot}</p>
        <p className="tape-stamp-v">
          <b className="mono">{verdict.unsafe ? "Unsafe" : "Safe"} {verdict.ratio}</b>
          <span>safe cap {verdict.safeCap} USDH · the cap was {verdict.cap} · {verdict.deposits} deposited</span>
        </p>
      </div>

      <div className="tape-ctrl">
        <button type="button" className="btn btn-primary" onClick={playing ? () => setPlaying(false) : play}>
          {playing ? "Pause" : i >= last ? "Play again" : i === 0 ? "Play the attack" : "Play"}
        </button>
        <button type="button" className="btn btn-outline" onClick={() => seek(i - 1)} disabled={i === 0} aria-label="Previous step">←</button>
        <button type="button" className="btn btn-outline" onClick={() => seek(i + 1)} disabled={i === last} aria-label="Next step">→</button>
        <p className="tape-clock" aria-live="off"><span className="mono">{clock}</span>{s.t && <small>UTC, 2 Nov 2022</small>}</p>
        <label className="tape-scrub">
          <span className="sr-only">Step</span>
          <input type="range" min={0} max={last} value={i} onChange={(e) => seek(Number(e.target.value))} aria-valuetext={`${clock}: ${s.title}`} />
          <span className="tape-ticks" aria-hidden="true">
            {steps.map((x, k) => (
              <i key={k} className={`k-${x.kind}${k <= i ? " on" : ""}`} style={{ left: `${(k / last) * 100}%` }} />
            ))}
          </span>
        </label>
      </div>

      <div className="tape-stage">
        <div className="tape-panel">
          <p className="tape-k">Saber USDH / USDC</p>
          <div className="tape-pool" aria-hidden="true">
            <div className="tape-bar">
              <span className="tape-fill f-usdh" style={{ height: `${(s.usdh / peakUsdc) * 100}%` }} />
              <small>USDH</small>
            </div>
            <div className="tape-bar">
              <span className="tape-fill f-usdc" style={{ height: `${(s.usdc / peakUsdc) * 100}%` }} />
              <small>USDC</small>
            </div>
          </div>
          <p className="tape-bal mono">{whole(s.usdh)} USDH · {whole(s.usdc)} USDC</p>
          <p className="tape-k">USDH on Saber</p>
          <p className={`tape-big${saberHigh ? " hot" : ""}`}>{s.saber == null ? "n/a" : money(s.saber)}</p>
        </div>

        <div className="tape-panel">
          <p className="tape-k">The feed Solend reads</p>
          <p className={`tape-big tape-feed${feedHigh ? " hot" : ""}`}>{money(s.feed)}</p>
          <p className="src">Switchboard v1 aggregator, its last round</p>
          <div className="tape-now settle" key={i}>
            <p className="tape-lede">{lede}</p>
            <p className="tape-title">{s.title}</p>
            <p className="tape-detail">{s.detail}</p>
            {s.sig && <a className="mono src" href={explorerTx(s.sig, "mainnet")}>{short(s.sig)} ↗</a>}
            {s.href && <a className="src" href={s.href}>Source ↗</a>}
          </div>
        </div>

        <div className="tape-panel">
          <p className="tape-k">Borrowed against USDH</p>
          {s.borrowed.length === 0 ? (
            <p className="tape-empty">Nothing yet.</p>
          ) : (
            <ol className="tape-borrows">
              {s.borrowed.map((b, k) => (
                <li key={k} className={k === s.borrowed.length - 1 && s.kind === "borrow" ? "new" : undefined}>
                  <b className="mono">{amount(b.amount)} {b.symbol}</b>
                  <small>{b.market}</small>
                </li>
              ))}
            </ol>
          )}
          {s.borrowed.length > 0 && <p className="src">{whole(stables)} in USDC and UXD, plus the rest, in {s.borrowed.length} borrows</p>}
          {s.kind === "debt" && <p className="tape-debt">{s.title}</p>}
        </div>
      </div>
    </section>
  );
}
