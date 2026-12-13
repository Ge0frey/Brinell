"use client";
// The impression: a pool's liquidity as a field of cells, pressed by the push. Cells thin out where liquidity
// thins, the dent widens with the push, and the rim around it is lit. A flat specimen with cut edges.
import { useEffect, useRef } from "react";

export interface PoolProfile {
  c: number;
  w: number;
  lo: number;
  hi: number;
  seed: number;
  floor: number;
}

/**
 * A pool's liquidity profile: where its core sits, how wide, the range of its shelf. Until a pool's ticks are
 * decoded for the drawing, the profile is seeded from the pool's address, so no two specimens look alike.
 */
export function profileFor(key: string): PoolProfile {
  let h = 7;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  const f = (n: number) => {
    h = (Math.imul(h, 1103515245) + 12345) >>> 0;
    return (((h >>> 8) % 1000) / 1000) * n;
  };
  return { c: f(0.5) - 0.25, w: 0.14 + f(0.28), lo: -0.25 - f(0.5), hi: 0.2 + f(0.5), seed: f(100), floor: 0.04 + f(0.08) };
}

function liquidity(u: number, p: PoolProfile) {
  const core = Math.exp(-Math.pow((u - p.c) / p.w, 2));
  const shelf = u > p.lo && u < p.hi ? 0.32 : 0.12;
  const step = Math.floor((u + 1) * 23);
  let jitter = (Math.sin(step * 12.9898 + p.seed) * 43758.5453) % 1;
  jitter = jitter < 0 ? -jitter : jitter;
  return Math.min(1, p.floor + 0.62 * core + shelf + 0.14 * jitter * (1 - core));
}

function rand(i: number, j: number) {
  const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

export interface DrawOpts {
  cell?: number;
  base?: number;
  k?: number;
  thin?: number;
  reticle?: boolean;
  /** Boxes kept free of cells, in the canvas's CSS pixels: the hero's reading tags sit on solid ground. */
  clear?: { left: number; right: number; top: number; bottom: number }[];
}

/** Variants by use: specimens draw a smaller dent that grows faster with the push. */
export const KIND: Record<"spec" | "report" | "replay", DrawOpts> = {
  spec: { base: 0.04, k: 0.018 },
  report: {},
  // the replay's pool is drawn thinned, with a smaller dent, so thin material stays visible around the push
  replay: { base: 0.06, k: 0.008, thin: 0.8 },
};

export function drawImpression(canvas: HTMLCanvasElement, push: number, pool: PoolProfile, opts: DrawOpts) {
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  if (!cw || !ch) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  const css = getComputedStyle(document.documentElement);
  const ink = css.getPropertyValue("--color-dot").trim();
  const light = css.getPropertyValue("--color-reading").trim();
  const cell = opts.cell || Math.max(3, Math.round(Math.min(cw, ch) / 52));
  const cx = cw / 2;
  const cy = ch / 2;
  const field = Math.min(cw, ch) * 0.5;
  // The dent grows with the push; past about +75% it would outgrow the specimen, so it stops at 0.9 of the field.
  const r = field * Math.min(0.9, (opts.base ?? 0.16) + (opts.k ?? 0.011) * push);
  const rim = cell * 3.2;
  const thin = opts.thin || 1;
  const clear = opts.clear ?? [];
  for (let y = cell / 2; y < ch; y += cell) {
    for (let x = cell / 2; x < cw; x += cell) {
      if (y < cell || y > ch - cell || x < cell || x > cw - cell) continue;
      if (clear.some((b) => x > b.left - cell && x < b.right + cell && y > b.top - cell && y < b.bottom + cell)) continue;
      const L = liquidity((x - cx) / (cw * 0.5), pool) * thin;
      const dist = Math.hypot(x - cx, y - cy);
      let f: number;
      let lit = false;
      if (dist < r) f = 0.08 + 0.35 * Math.pow(dist / r, 4);
      else if (dist < r + rim) {
        f = 1 + 0.75 * Math.exp(-Math.pow((dist - r) / (rim * 0.45), 2));
        lit = dist < r + rim * 0.55;
      } else f = 1;
      // where liquidity thins, the material breaks up
      if (rand(x, y) > 0.35 + L * 0.75) continue;
      const sz = cell * 0.82 * Math.min(1, L * f);
      if (sz < 0.6) continue;
      ctx.fillStyle = lit ? light : ink;
      ctx.globalAlpha = lit ? 1 : 0.35 + 0.65 * L;
      ctx.fillRect(Math.round(x - sz / 2), Math.round(y - sz / 2), sz, sz);
    }
  }
  ctx.globalAlpha = 1;
  if (opts.reticle !== false) {
    // the reading line: the dent's width, with its scale
    ctx.strokeStyle = light;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - r, cy + 0.5);
    ctx.lineTo(cx + r, cy + 0.5);
    ctx.moveTo(cx - r + 0.5, cy - 9);
    ctx.lineTo(cx - r + 0.5, cy + 10);
    ctx.moveTo(cx + r - 0.5, cy - 9);
    ctx.lineTo(cx + r - 0.5, cy + 10);
    for (let tk = 1; tk < 10; tk++) {
      const tx = cx - r + (2 * r * tk) / 10;
      ctx.moveTo(tx, cy - 3);
      ctx.lineTo(tx, cy + 4);
    }
    ctx.stroke();
  }
}

export function Impression({
  push,
  poolKey,
  kind,
  className,
  width,
  height,
}: {
  push: number;
  poolKey: string;
  kind: keyof typeof KIND;
  className?: string;
  width: number;
  height: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const pool = profileFor(poolKey);
    const redraw = () => drawImpression(canvas, push, pool, KIND[kind]);
    redraw();
    const ro = new ResizeObserver(redraw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [push, poolKey, kind]);
  return <canvas ref={ref} className={className} width={width} height={height} aria-hidden="true" />;
}

/**
 * The section: the same pool cut through its middle at the plan's scale, so the dent reads as depth. Columns of
 * cells as tall as the liquidity, the dent cut into them with its floor lit, and the surface before the push as a
 * dotted lit line. planW and planH are the plan canvas's size, so both drawings share one dent.
 */
export function drawSection(canvas: HTMLCanvasElement, push: number, pool: PoolProfile, planW: number, planH: number) {
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  if (!cw || !ch || !planW || !planH) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  const css = getComputedStyle(document.documentElement);
  const ink = css.getPropertyValue("--color-dot").trim();
  const light = css.getPropertyValue("--color-reading").trim();
  const cell = Math.max(3, Math.round(Math.min(planW, planH) / 52));
  const r = Math.min(planW, planH) * 0.5 * Math.min(0.9, 0.16 + 0.011 * push) * (cw / planW);
  const rimW = cell * 3.2;
  const cx = cw / 2;
  const base = ch - cell / 2;
  const thick = ch * 0.7;
  const sz = cell * 0.82;
  let surface0 = 0;
  for (let x = cell / 2; x < cw; x += cell) {
    const L = liquidity((x - cx) / (cw * 0.5), pool);
    const t = thick * (0.3 + 0.7 * L);
    const dist = Math.abs(x - cx);
    const d = dist < r ? Math.min(t - cell, thick * 0.62 * (1 - (dist / r) * (dist / r))) : 0;
    const bump = dist >= r && dist < r + rimW ? cell * 1.6 * Math.exp(-Math.pow((dist - r) / (rimW * 0.45), 2)) : 0;
    const top = base - t + d - bump;
    if (dist < cell) surface0 = base - t;
    for (let y = base; y >= top - 0.5; y -= cell) {
      const lit = y - top < cell && (d > 0 || bump > cell * 0.6);
      ctx.fillStyle = lit ? light : ink;
      ctx.globalAlpha = lit ? 1 : 0.3 + 0.6 * L;
      ctx.fillRect(Math.round(x - sz / 2), Math.round(y - sz / 2), sz, sz);
    }
  }
  // where the surface stood before the push
  ctx.globalAlpha = 1;
  ctx.strokeStyle = light;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 3]);
  ctx.beginPath();
  ctx.moveTo(cx - r, Math.round(surface0) + 0.5);
  ctx.lineTo(cx + r, Math.round(surface0) + 0.5);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** The dent a specimen shows: the thinner the margin, the larger the dent. */
export function specimenPush(ratioBps: string, unbounded: boolean): number {
  if (unbounded) return 0;
  const ratio = Number(ratioBps) / 10_000;
  return Math.min(40, Math.max(2, 40 / Math.max(ratio, 0.5)));
}
