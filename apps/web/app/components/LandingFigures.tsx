"use client";
// The landing's two drawn figures. The hero: the source pool from above with the worst push's dent, its section
// below, and the reading tags on ground cleared of cells. The press: as each step of the ladder scrolls into view,
// the dent widens to that push, holds, and only then does the step's push light. Reduced motion draws each at once.
import { Fragment, useEffect, useRef, useState } from "react";
import { drawImpression, drawSection, profileFor } from "./Impression";

export function HeroFigure({
  poolKey,
  push,
  load,
  reading,
  caption,
}: {
  poolKey: string;
  push: number;
  load: { value: string; note: string };
  reading: { value: string; note: string; danger: boolean };
  caption: string;
}) {
  const fig = useRef<HTMLElement>(null);
  const plan = useRef<HTMLCanvasElement>(null);
  const section = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const f = fig.current;
    const p = plan.current;
    const s = section.current;
    if (!f || !p || !s) return;
    const pool = profileFor(poolKey);
    const redraw = () => {
      const cr = p.getBoundingClientRect();
      // tags over the plan keep their ground clear; on phones they sit under it and clear nothing
      const clear = [...f.querySelectorAll<HTMLElement>(".reading-tag")]
        .filter((el) => getComputedStyle(el).position === "absolute")
        .map((el) => {
          const b = el.getBoundingClientRect();
          return { left: b.left - cr.left, right: b.right - cr.left, top: b.top - cr.top, bottom: b.bottom - cr.top };
        });
      drawImpression(p, push, pool, { clear });
      drawSection(s, push, pool, p.clientWidth, p.clientHeight);
    };
    redraw();
    const ro = new ResizeObserver(redraw);
    ro.observe(p);
    document.fonts?.ready.then(redraw);
    return () => ro.disconnect();
  }, [poolKey, push]);
  return (
    <figure className="imp" ref={fig}>
      <div className="plan">
        <canvas ref={plan} width={760} height={420} aria-hidden="true" />
        <p className="reading-tag left">load<b>{load.value}</b>{load.note}</p>
        <p className="reading-tag right">reading<b className={reading.danger ? "no" : undefined}>{reading.value}</b>{reading.note}</p>
      </div>
      <canvas ref={section} className="section" width={760} height={110} aria-hidden="true" />
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

export interface PressStep {
  /** The push in percent. */
  push: number;
  rows: [string, string][];
  verdict: string;
  src: string;
}

const msVar = (name: string, fallback: number) => {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(v) ? v : fallback;
};

export function Press({ poolKey, heading, intro, steps }: { poolKey: string; heading: string; intro: string; steps: PressStep[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState<number | null>(null);
  useEffect(() => {
    const c = canvas.current;
    const l = list.current;
    if (!c || !l) return;
    const pool = profileFor(poolKey);
    const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let push = steps[0]?.push ?? 10;
    let raf = 0;
    let timer = 0;
    const draw = () => drawImpression(c, push, pool, {});
    // the load goes on (300 ms, ease out), holds 120 ms, and only then does the step's push light
    const press = (i: number) => {
      const target = steps[i]!.push;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      if (still()) {
        push = target;
        draw();
        setOn(i);
        return;
      }
      const from = push;
      const dur = msVar("--duration-press", 300);
      const dwell = msVar("--duration-dwell", 120);
      let start: number | null = null;
      const tick = (ts: number) => {
        start ??= ts;
        const k = Math.min(1, (ts - start) / dur);
        push = from + (target - from) * (1 - Math.pow(1 - k, 3));
        draw();
        if (k < 1) raf = requestAnimationFrame(tick);
        else timer = window.setTimeout(() => setOn(i), dwell);
      };
      raf = requestAnimationFrame(tick);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    const io = new IntersectionObserver(
      (entries) => entries.forEach((en) => en.isIntersecting && press(Number((en.target as HTMLElement).dataset.i))),
      { rootMargin: "-40% 0px -40% 0px" },
    );
    l.querySelectorAll(".step").forEach((s) => io.observe(s));
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      ro.disconnect();
      io.disconnect();
    };
  }, [poolKey, steps]);
  return (
    <section id="press" className="press" aria-labelledby="press-h">
      <div className="press-fig">
        <canvas ref={canvas} width={560} height={560} aria-hidden="true" />
        <p>The dent widens as the push grows. Cells are the pool&apos;s liquidity across its price range; larger cells hold more. Liquidity profile illustrative.</p>
      </div>
      <div ref={list}>
        <h2 id="press-h">{heading}</h2>
        <p className="intro">{intro}</p>
        {steps.map((s, i) => (
          <article key={s.push} className={on === i ? "step is-on" : "step"} data-i={i}>
            <p className="push reading">+{s.push}%</p>
            <dl>
              {s.rows.map(([dt, dd]) => (
                <Fragment key={dt}><dt>{dt}</dt><dd>{dd}</dd></Fragment>
              ))}
            </dl>
            <p className="verdict-line">{s.verdict}</p>
            <p className="src">{s.src}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
