"use client";
// The landing's drawn figure, the press. The stage pins while the reader scrolls through it; the scroll drives the
// dent continuously, holding at each push of the ladder and easing to the next, and each push's figures come in as
// the dent arrives. Reduced motion shows every push at once, with the dent at the last.
import { Fragment, useEffect, useRef, useState } from "react";
import { drawImpression, profileFor } from "./Impression";

export interface PressStep {
  /** The push in percent. */
  push: number;
  rows: [string, string][];
  verdict: string;
  /** Whether this push pays, doesn't, or is refused: the verdict line's mark. */
  tone: "pays" | "safe" | "refused";
  src: string;
}

/** Where the dent stands at u, the scroll through the ladder in steps (0 to n): each push holds, then eases to the next. */
function pushAt(u: number, steps: PressStep[]): number {
  const n = steps.length;
  const i = Math.min(n - 1, Math.max(0, Math.floor(u)));
  const here = steps[i]!.push;
  const next = steps[i + 1]?.push;
  const t = u - i;
  if (next == null || t <= HOLD) return here;
  const k = Math.min(1, (t - HOLD) / (1 - HOLD));
  const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
  return here + (next - here) * e;
}
/** The share of each step the dent holds still before it moves on. */
const HOLD = 0.6;

export function Press({ poolKey, eyebrow, heading, intro, steps }: { poolKey: string; eyebrow: string; heading: string; intro: string; steps: PressStep[] }) {
  const track = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const readout = useRef<HTMLSpanElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const [on, setOn] = useState(0);

  useEffect(() => {
    const tr = track.current;
    const st = stage.current;
    const c = canvas.current;
    if (!tr || !st || !c || steps.length === 0) return;
    const pool = profileFor(poolKey);
    const n = steps.length;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let shown = -1;
    let u = 0;
    let target = 0;
    let raf = 0;
    let visible = false;

    const render = () => {
      const push = still.matches ? steps[n - 1]!.push : pushAt(u, steps);
      drawImpression(c, push, pool, {});
      if (readout.current) readout.current.textContent = `+${Math.round(push)}%`;
      if (fill.current) fill.current.style.transform = `scaleX(${Math.min(1, u / Math.max(1, n - 1 + HOLD))})`;
      // the figures change hands halfway through the move, so they always name the push nearest the dent
      const i = still.matches ? n - 1 : Math.min(n - 1, Math.floor(u + (1 - HOLD) / 2));
      if (i !== shown) {
        shown = i;
        setOn(i);
      }
    };
    // Scroll sets where the ladder should be; each frame the dent closes a share of the gap, so a jumpy wheel still
    // reads as one smooth press.
    const measure = () => {
      const r = tr.getBoundingClientRect();
      const top = parseFloat(getComputedStyle(st).top) || 0;
      const room = r.height - st.offsetHeight;
      const p = room > 0 ? Math.min(1, Math.max(0, (top - r.top) / room)) : 0;
      target = p * n;
    };
    const frame = () => {
      measure();
      const d = target - u;
      const was = u;
      u = Math.abs(d) < 0.0005 ? target : u + d * 0.14;
      if (u !== was) render();
      raf = visible && !still.matches ? requestAnimationFrame(frame) : 0;
    };
    const io = new IntersectionObserver(([en]) => {
      visible = !!en?.isIntersecting;
      if (visible && !raf && !still.matches) raf = requestAnimationFrame(frame);
    });
    io.observe(tr);
    const ro = new ResizeObserver(render);
    ro.observe(c);
    measure();
    u = target;
    render();
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
    };
  }, [poolKey, steps]);

  /** Scroll to where step i's push has gone on and holds. */
  const goTo = (i: number) => {
    const tr = track.current;
    const st = stage.current;
    if (!tr || !st) return;
    const top = parseFloat(getComputedStyle(st).top) || 0;
    const room = tr.offsetHeight - st.offsetHeight;
    const y = tr.getBoundingClientRect().top + window.scrollY - top + room * ((i + HOLD / 2) / steps.length);
    window.scrollTo({ top: y, behavior: "smooth" });
  };

  return (
    <section id="press" className="press" aria-labelledby="press-h">
      {/* on a phone the stage has no room for the head: it sits above, in the flow */}
      <div className="wrap press-lead">
        <p className="eyebrow">{eyebrow}</p>
        <h2>{heading}</h2>
        <p className="sec-intro">{intro}</p>
      </div>
      <div ref={track} className="press-track" style={{ ["--n" as string]: steps.length }}>
        <div ref={stage} className="press-stage">
          <div className="wrap press-frame">
            <header className="press-head">
              <div className="press-title">
                <p className="eyebrow">{eyebrow}</p>
                <h2 id="press-h">{heading}</h2>
              </div>
              <p className="press-intro">{intro}</p>
            </header>
            <div className="press-body">
              <figure className="press-fig">
                <canvas ref={canvas} width={680} height={520} aria-hidden="true" />
              </figure>
              <div className="press-side">
                <div className="press-rail">
                  <span className="press-rail-track" aria-hidden="true"><span ref={fill} className="press-rail-fill" /></span>
                  <ol>
                    {steps.map((s, i) => (
                      <li key={s.push}>
                        <button type="button" className={i === on ? "is-on" : i < on ? "is-past" : undefined} aria-current={i === on ? "step" : undefined} onClick={() => goTo(i)}>
                          +{s.push}%
                        </button>
                      </li>
                    ))}
                  </ol>
                </div>
                <div className="press-cards">
                  {steps.map((s, i) => (
                    <article key={s.push} className={`press-card${i === on ? " is-on" : i < on ? " is-past" : ""}`}>
                      <p className="push reading">+{s.push}%</p>
                      <dl>
                        {s.rows.map(([dt, dd]) => (
                          <Fragment key={dt}><dt>{dt}</dt><dd>{dd}</dd></Fragment>
                        ))}
                      </dl>
                      <p className={`verdict-line v-${s.tone}`}><span className="mark" aria-hidden="true" />{s.verdict}</p>
                      <p className="src">{s.src}</p>
                    </article>
                  ))}
                </div>
                <div className="press-foot">
                  <p className="press-now"><span className="press-now-k">Pressed to</span><span ref={readout} className="press-readout">+{steps[0]?.push ?? 0}%</span></p>
                  <p className="press-cap">The source pool from above; larger cells hold more liquidity. Profile illustrative.</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
