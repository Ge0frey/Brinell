// The Kamino map's layout: a squarified treemap, rows of tiles kept as close to square as the values allow.

export type Rect = { x: number; y: number; w: number; h: number };

/** Squarified treemap: rows of tiles kept as close to square as the values allow. */
export function squarify<T>(items: { v: number; d: T }[], rect: Rect): { d: T; r: Rect }[] {
  const out: { d: T; r: Rect }[] = [];
  const total = items.reduce((s, i) => s + i.v, 0);
  if (total <= 0 || rect.w <= 0 || rect.h <= 0) return out;
  const scale = (rect.w * rect.h) / total;
  let rest = items.filter((i) => i.v > 0).map((i) => ({ d: i.d, a: i.v * scale })).sort((a, b) => b.a - a.a);
  let { x, y, w, h } = rect;
  const worst = (row: { a: number }[], s: number) => {
    const sum = row.reduce((t, r) => t + r.a, 0);
    const max = Math.max(...row.map((r) => r.a));
    const min = Math.min(...row.map((r) => r.a));
    return Math.max((s * s * max) / (sum * sum), (sum * sum) / (s * s * min));
  };
  while (rest.length) {
    const s = Math.min(w, h);
    const row = [rest[0]!];
    let i = 1;
    while (i < rest.length && worst([...row, rest[i]!], s) <= worst(row, s)) row.push(rest[i++]!);
    rest = rest.slice(i);
    const sum = row.reduce((t, r) => t + r.a, 0);
    if (w >= h) {
      const cw = sum / h;
      let cy = y;
      for (const r of row) {
        const rh = r.a / cw;
        out.push({ d: r.d, r: { x, y: cy, w: cw, h: rh } });
        cy += rh;
      }
      x += cw;
      w -= cw;
    } else {
      const rh = sum / w;
      let cx = x;
      for (const r of row) {
        const rw = r.a / rh;
        out.push({ d: r.d, r: { x: cx, y, w: rw, h: rh } });
        cx += rw;
      }
      y += rh;
      h -= rh;
    }
  }
  return out;
}

