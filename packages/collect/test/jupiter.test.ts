// The Jupiter cross-check is informational: when Jupiter can't be reached, can't route the pool or routes elsewhere,
// the report says "not cross-checked" with the reason and no figure changes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { inputs } from "../../engine/test/fixtures.ts";
import { crossCheck } from "../src/jupiter.ts";

const src = inputs({}).sourcePool!;

afterEach(() => vi.unstubAllGlobals());

describe("Jupiter cross-check", () => {
  it("says Jupiter didn't answer when the call fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    const x = await crossCheck(src);
    expect(x.ratio).toBeNull();
    expect(x.reason).toBe("Jupiter didn't answer");
    expect(BigInt(x.engineOut)).toBeGreaterThan(0n);
  });

  it("says Jupiter can't route the pool when it returns an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "No routes found" }), { status: 400 })));
    expect((await crossCheck(src)).reason).toBe("Jupiter can't route this pool");
  });

  it("refuses a quote routed through another pool", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ outAmount: "1000", routePlan: [{ swapInfo: { ammKey: "ANOTHER" } }] })));
    const x = await crossCheck(src);
    expect(x.ratio).toBeNull();
    expect(x.reason).toBe("Jupiter routed through another pool");
  });

  it("gives engine ÷ Jupiter when the quote comes from the source pool", async () => {
    let asked = "";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      asked = url;
      const out = new URLSearchParams(url.split("?")[1]).get("amount")!;
      return Response.json({ outAmount: out, routePlan: [{ swapInfo: { ammKey: src.address } }] });
    }));
    const x = await crossCheck(src);
    expect(x.reason).toBeNull();
    expect(x.ratio).toBeCloseTo(Number(x.engineOut) / Number(x.jupiterOut), 12);
    expect(asked).toContain("dexes=Whirlpool");
    expect(asked).toContain("onlyDirectRoutes=true");
  });
});
