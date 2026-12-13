"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { slot } from "@/lib/format";

/** Whether the inputs behind the report can be recomputed here, and if not, why. */
export type RecomputeReady = { kind: "ready"; keptUntil: string } | { kind: "expired" } | { kind: "store" } | { kind: "fixed" };

type Outcome =
  | { state: "idle" }
  | { state: "busy" }
  | { state: "done"; match: boolean; hashMatch: boolean; onchainHash: string; recomputedHash: string; differing: string[]; slot: string }
  | { state: "expired" }
  | { state: "error"; message: string };

const FIELD: Record<string, string> = {
  status: "status",
  oracleKind: "oracle kind",
  worstMoveBps: "worst move",
  costUsdMicro: "cost",
  gainUsdMicro: "gain",
  marginUsdMicro: "margin",
  ratioBps: "reading",
  safeCap: "safe cap",
  currentCap: "cap",
  engineVersion: "engine version",
  "inputs hash": "inputs hash",
};
const field = (f: string) => FIELD[f] ?? (f.startsWith("inputs.") ? `input ${f.slice(7)}` : f);
const hash = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;

const EXPIRED = "The inputs expired: Coingecko's caching terms let Brinell keep them 24 hours.";

function Expired() {
  return (
    <>{EXPIRED} <Link href="/recompute">Recompute from your own machine</Link>.</>
  );
}

export function Recompute({ reserve, scenario, ready }: { reserve: string; scenario: string; ready: RecomputeReady }) {
  const [out, setOut] = useState<Outcome>({ state: "idle" });
  const busyRef = useRef(false);

  async function run() {
    if (busyRef.current) return;
    busyRef.current = true;
    setOut({ state: "busy" });
    try {
      const res = await fetch(`/api/reserves/${reserve}/recompute`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ scenario }) });
      const body = await res.json();
      if (res.status === 409 && body.reason === "expired") setOut({ state: "expired" });
      else if (!res.ok) setOut({ state: "error", message: body.error ?? "Nothing was recomputed." });
      else setOut({ state: "done", ...body });
    } catch {
      setOut({ state: "error", message: "The server didn't answer. Nothing was recomputed." });
    } finally {
      busyRef.current = false;
    }
  }

  const disabled = ready.kind !== "ready" || out.state === "busy" || out.state === "expired";
  let cls = "recompute-result";
  let text: React.ReactNode;
  if (out.state === "done" && out.match) {
    cls += " match";
    text = (
      <>
        Match: the recomputed inputs hash, <span className="mono">{hash(out.recomputedHash)}</span>, equals the onchain one, and the engine re-run at slot {slot(out.slot)} gives the published figures.
      </>
    );
  } else if (out.state === "done") {
    cls += " mismatch";
    text = (
      <>
        Mismatch: {out.differing.map(field).join(", ")} differ{out.differing.length === 1 ? "s" : ""}.
        {!out.hashMatch && <> Recomputed hash <span className="mono">{hash(out.recomputedHash)}</span>, onchain <span className="mono">{hash(out.onchainHash)}</span>.</>}
      </>
    );
  } else if (out.state === "expired" || ready.kind === "expired") {
    text = <Expired />;
  } else if (out.state === "error") {
    cls += " mismatch";
    text = out.message;
  } else if (out.state === "busy") {
    text = "Re-hashing the stored inputs and re-running the engine…";
  } else if (ready.kind === "store") {
    text = "Recompute is off: the input store can't be read right now.";
  } else if (ready.kind === "fixed") {
    text = "Fixed figures: there are no inputs to recompute.";
  } else {
    text = `Inputs kept until ${ready.keptUntil}.`;
  }

  return (
    <div className="recompute">
      <button className="btn btn-outline" type="button" onClick={run} disabled={disabled}>
        {out.state === "busy" ? "Recomputing…" : "Recompute"}
      </button>
      <p className={cls} aria-live="polite">{text}</p>
    </div>
  );
}
