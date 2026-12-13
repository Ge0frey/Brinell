// The map's treemap: tiles fill the rectangle exactly, never overlap, and each tile's area is its share of the total.
import { describe, expect, it } from "vitest";
import { squarify } from "../lib/treemap.ts";

const rect = { x: 0, y: 0, w: 860, h: 560 };
const values = [523, 149, 77.5, 69.7, 39.9, 30.3, 27.4, 21.1, 14.2, 11, 9.8, 7.5, 7, 5, 4.1, 3.8, 0.5, 0.01];

describe("squarify", () => {
  const tiles = squarify(values.map((v, i) => ({ v, d: i })), rect);
  const total = values.reduce((a, b) => a + b, 0);

  it("lays out one tile per positive value, each with its share of the area", () => {
    expect(tiles.length).toBe(values.length);
    for (const t of tiles) expect((t.r.w * t.r.h) / (rect.w * rect.h)).toBeCloseTo(values[t.d]! / total, 6);
  });

  it("keeps every tile inside the rectangle, with no overlap", () => {
    for (const t of tiles) {
      expect(t.r.x).toBeGreaterThanOrEqual(-1e-6);
      expect(t.r.y).toBeGreaterThanOrEqual(-1e-6);
      expect(t.r.x + t.r.w).toBeLessThanOrEqual(rect.w + 1e-6);
      expect(t.r.y + t.r.h).toBeLessThanOrEqual(rect.h + 1e-6);
    }
    for (let i = 0; i < tiles.length; i++)
      for (let j = i + 1; j < tiles.length; j++) {
        const a = tiles[i]!.r;
        const b = tiles[j]!.r;
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        expect(ox <= 1e-6 || oy <= 1e-6).toBe(true);
      }
  });

  it("drops zero values and handles an empty or zero-sized input", () => {
    expect(squarify([{ v: 0, d: "a" }, { v: 2, d: "b" }], rect).map((t) => t.d)).toEqual(["b"]);
    expect(squarify([], rect)).toEqual([]);
    expect(squarify([{ v: 1, d: 1 }], { x: 0, y: 0, w: 0, h: 10 })).toEqual([]);
  });
});
