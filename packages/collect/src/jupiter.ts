// Cross-check: Jupiter's keyless quote for the engine's +25% push, pinned to the source pool (its DEX only, direct
// routes). Informational: it never changes a figure. At most one call every 2 s.
import { sourcePush, type SourcePool } from "@brinell/engine";

const QUOTE = "https://lite-api.jup.ag/swap/v1/quote";
const DEX_LABEL: Record<string, string> = { orca: "Whirlpool", raydium: "Raydium CLMM", meteora: "Meteora DLMM" };
let lastCall = 0;

export interface CrossCheck {
  /** Engine output ÷ Jupiter output for the same input: 1 is exact. Null when not cross-checked. */
  ratio: number | null;
  pushPct: number;
  amountIn: string;
  engineOut: string;
  jupiterOut: string | null;
  /** Why there is no ratio: Jupiter can't route the pool, or the call failed. */
  reason: string | null;
  checkedAt: number;
}

export async function crossCheck(src: SourcePool, pushPct = 25): Promise<CrossCheck> {
  const push = sourcePush(src, 1 + pushPct / 100);
  const base = { pushPct, amountIn: push.amountIn.toString(), engineOut: push.amountOut.toString(), checkedAt: Math.floor(Date.now() / 1000) };
  const dex = DEX_LABEL[src.dex];
  if (!dex) return { ...base, ratio: null, jupiterOut: null, reason: `Jupiter has no route type for ${src.dex} pools` };
  const wait = lastCall + 2100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  const params = new URLSearchParams({
    inputMint: push.inMint, outputMint: push.outMint, amount: push.amountIn.toString(), dexes: dex, onlyDirectRoutes: "true", slippageBps: "50",
  });
  try {
    const res = await fetch(`${QUOTE}?${params}`, { signal: AbortSignal.timeout(15_000) });
    const q = (await res.json()) as { outAmount?: string; routePlan?: { swapInfo: { ammKey: string } }[]; error?: string };
    if (!res.ok || !q.outAmount) return { ...base, ratio: null, jupiterOut: null, reason: q.error ? "Jupiter can't route this pool" : `Jupiter returned ${res.status}` };
    if (!q.routePlan?.every((r) => r.swapInfo.ammKey === src.address)) return { ...base, ratio: null, jupiterOut: q.outAmount, reason: "Jupiter routed through another pool" };
    return { ...base, ratio: Number(push.amountOut) / Number(q.outAmount), jupiterOut: q.outAmount, reason: null };
  } catch {
    return { ...base, ratio: null, jupiterOut: null, reason: "Jupiter didn't answer" };
  }
}
