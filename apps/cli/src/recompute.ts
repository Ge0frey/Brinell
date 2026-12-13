// SC7 (F14): recompute a report from your own machine, with your own Coingecko key and RPC.
//
//   pnpm --filter @brinell/cli recompute --reserve ADDRESS [--scenario live|whatif] [--api URL]
//   pnpm --filter @brinell/cli recompute --fixture replay
//   either with --color or --no-color to force color on or off
//
// --reserve reads the report from devnet, rebuilds its inputs now from mainnet and Coingecko, and prints the oracle
// path, the ladder and the verdict. It then fetches the inputs Brinell published for the report (kept 24 hours),
// checks that they hash to the onchain inputs hash and give the onchain figures, and names what has drifted since.
// --fixture replay prices the Solend USDH replay from the repo's fixture, offline.
//
// Needs COINGECKO_API_KEY (an Analyst key) and MAINNET_RPC_URL; DEVNET_RPC_URL is optional.
import {
  CoingeckoError,
  SOLEND_USDH,
  buildLiveInputs,
  buildWhatIfInputs,
  devnetConnection,
  fetchReports,
  mainnetRpc,
  replayInputs,
  replayReportAddress,
  replayStart,
  whatIfFor,
  type Built,
  type OnchainReport,
} from "@brinell/collect";
import {
  Scenario,
  Status,
  U64_MAX,
  computeReport,
  differingFields,
  hashHex,
  inputsHash,
  verifyReport,
  type Computed,
  type ReportInputs,
} from "@brinell/engine";
import { Fail, failureText, masked } from "./messages.ts";

// A recompute reads everything itself: never Brinell's shared input store or Coingecko cache.
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;

const DEFAULT_API = "https://brinell.vercel.app";

// ---- output ---------------------------------------------------------------------------------------------------
// Color on a terminal; --color keeps it when the output is piped, --no-color turns it off.
const color = (process.stdout.isTTY || process.argv.includes("--color")) && !process.argv.includes("--no-color");
const paint = (code: string) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const ok = paint("32");
const no = paint("31");
const dim = paint("2");
const bold = paint("1");
// Lines wrap at 88 columns, continuing under the text they belong to.
const WIDTH = 88;
const visible = (s: string) => s.replace(/\x1b\[\d+m/g, "").length;
function wrap(text: string, first: string, rest: string): string {
  const lines: string[] = [];
  let cur = first;
  let len = visible(first);
  let fresh = true;
  for (const word of text.split(" ")) {
    const w = visible(word);
    if (!fresh && w > 0 && len + 1 + w > WIDTH) {
      lines.push(cur);
      cur = rest + word;
      len = visible(rest) + w;
    } else {
      cur += (fresh ? "" : " ") + word;
      len += (fresh ? 0 : 1) + w;
    }
    fresh = false;
  }
  return [...lines, cur].join("\n");
}
const INDENT = " ".repeat(9);
const line = (label: string, text: string) => console.log(wrap(text, `${label.padEnd(8)} `, INDENT));
const more = (text: string) => console.log(wrap(text, INDENT, INDENT));
const step = (text: string) => console.log(wrap(text, `${dim("→")} `, "  "));
const done = (text: string) => console.log(wrap(text, `${ok("✓")} `, "  "));

const fail = (text: string): never => {
  throw new Fail(text);
};

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const hash = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;
const slot = (s: bigint | number | string) => Number(s).toLocaleString("en-US");
const pct = (x: number) => `+${Math.round(x * 100)}%`;

function usd(v: number): string {
  const sign = v < 0 ? "−" : "";
  const a = Math.abs(v);
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  return `${sign}$${Math.round(a).toLocaleString("en-US")}`;
}
const usdMicro = (m: bigint) => usd(Number(m) / 1e6);

function ratio(bps: bigint): string {
  if (bps === U64_MAX) return "∞";
  const r = Number(bps) / 10_000;
  return `${r >= 1 ? r.toFixed(2) : r.toPrecision(2)}×`;
}

function tokens(base: bigint, decimals: number): string {
  if (base === U64_MAX) return "no limit";
  const t = Number(base) / 10 ** decimals;
  if (t >= 1e6) return `${(t / 1e6).toFixed(1)}M`;
  if (t >= 1e3) return `${(t / 1e3).toFixed(1)}K`;
  return t.toFixed(2);
}

const statusWord = (s: Status) => ({ [Status.Safe]: ok("Safe"), [Status.Unsafe]: no("Unsafe"), [Status.UnderReview]: "Under review", [Status.NotPoolPriced]: "Not pool-priced" })[s];

// ---- the report's maths, printed ------------------------------------------------------------------------------
function printPath(i: ReportInputs, built: Built | null) {
  const p = built?.path;
  const parts = [`reserve ${i.reserve.symbol} ${short(i.reserve.address)}`];
  const scope = i.scope;
  const chain = p ? p.nodes.map((n) => `Scope #${n.index} ${n.type}`) : (scope?.chain ?? []).map((e) => `${e.name} (${e.type})`);
  parts.push(...chain);
  if (i.sourcePool) parts.push(`${i.sourcePool.dex} pool ${short(i.sourcePool.address)}`);
  line("path", parts.join(" → "));
  const t = i.tokenInfo;
  const guards = [
    t.heuristicUpper != null ? `heuristic upper $${t.heuristicUpper}` : "no heuristic bound",
    t.twap === "off" ? "no TWAP check" : t.twap === "external" ? "TWAP of a feed the pool doesn't move" : `TWAP ${t.twap}, max divergence ${(t.maxTwapDivergenceBps / 100).toFixed(2)}%`,
    `LTV ${i.reserve.ltvPct}%`,
  ];
  more(dim(guards.join(" · ")));
}

function printLadder(c: Computed) {
  if (c.ladder.length === 0) {
    line("ladder", "no push reaches the reserve: its guards stop every one");
    return;
  }
  c.ladder.forEach((e, k) => {
    const m = e.move;
    const what = m.refused
      ? `refused by the ${m.refused === "scope" ? "Scope chain's guard" : m.refused === "twap" ? "TWAP check" : "heuristic bound"}`
      : `cost ${usd(m.costUsd).padEnd(9)} gain ${usd(m.gainUsd).padEnd(9)} ${m.pays ? no("pays") : "doesn't pay"}`;
    const text = `${e.label.padEnd(6)} ${what}${e.note ? dim(`   ${e.note}`) : ""}`;
    if (k === 0) line("ladder", text);
    else more(text);
  });
}

function printVerdict(c: Computed, i: ReportInputs) {
  const f = c.figures;
  if (f.status === Status.NotPoolPriced) return line("verdict", `${statusWord(f.status)}: no pool trade moves this feed`);
  const reading = bold(ratio(f.ratioBps));
  const terms = f.ratioBps === U64_MAX ? "no push pays" : `${usdMicro(f.costUsdMicro)} ÷ ${usdMicro(f.gainUsdMicro)} at ${pct(f.worstMoveBps / 10_000)}`;
  line("verdict", `${statusWord(f.status)}  ${reading} = ${terms}`);
  const safeCap = f.safeCap === U64_MAX ? "none needed" : `${tokens(f.safeCap, i.reserve.decimals)} ${i.reserve.symbol}`;
  more(`margin ${usdMicro(f.marginUsdMicro)} · safe cap ${safeCap} · cap ${tokens(f.currentCap, i.reserve.decimals)} ${i.reserve.symbol}`);
}

/** The inputs that moved between two builds, in words; the fetch time and the reserve's slot always move, so they're left out. */
const GROUP_WORDS: Record<string, string> = {
  version: "the input format",
  scenario: "the scenario",
  market: "the market",
  reserve: "the reserve",
  tokenInfo: "the reserve's price guards",
  scope: "the Scope chain",
  sourcePool: "the source pool",
  otherPools: "the arbitrage pools",
  flow: "outside selling",
  borrowables: "the borrowable balances",
};
function changedGroups(a: ReportInputs, b: ReportInputs): string[] {
  const keys = differingFields(a, b)
    .filter((p) => p !== "coingeckoFetchedAt" && p !== "reserve.slot")
    .map((p) => p.split(".")[0]!);
  return [...new Set(keys)].map((k) => GROUP_WORDS[k] ?? k);
}

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

// ---- --fixture replay -----------------------------------------------------------------------------------------
function fixtureReplay() {
  const f = SOLEND_USDH;
  const i = replayInputs(f);
  const start = replayStart(f);
  done(`fixture fixtures/replay/solend-usdh.json: ${f.reserve.marketName}, ${start.label} (slot ${slot(start.slot)})`);
  const c = computeReport(i, BigInt(start.slot));
  printPath(i, null);
  printLadder(c);
  printVerdict(c, i);
  line("inputs", `hash ${hashHex(inputsHash(i))}`);
  more(dim(`the replay report on devnet, ${replayReportAddress(f)}, carries the same hash when it is current`));
}

// ---- --reserve ------------------------------------------------------------------------------------------------
async function reserveRecompute(reserve: string, scenario: "live" | "whatif", api: string) {
  if (!process.env.COINGECKO_API_KEY) fail("COINGECKO_API_KEY is not set. Put your key in .env or the environment.");
  if (!process.env.MAINNET_RPC_URL) fail("MAINNET_RPC_URL is not set. Put a mainnet RPC URL in .env or the environment.");
  const want = scenario === "whatif" ? Scenario.WhatIf : Scenario.Live;
  const w = scenario === "whatif" ? whatIfFor(reserve) : null;
  if (scenario === "whatif" && !w) fail(`${reserve} is not one of Brinell's what-if reserves.`);

  step("reading the onchain report from devnet");
  const reports = await fetchReports(devnetConnection()).catch((e: Error) => fail(`devnet didn't answer (${masked(e.message)}). Set DEVNET_RPC_URL to another devnet RPC, or try again.`));
  const r: OnchainReport | undefined = reports.find((x) => x.reserve === reserve && x.scenario === want);
  if (!r) fail(`Brinell has no ${scenario === "whatif" ? "what-if" : "live"} report for ${reserve} on devnet.`);
  const report = r!;
  done(`report ${short(report.address)}: ${statusWord(report.status)}, slot ${slot(report.slot)}, inputs hash ${hash(report.inputsHash)}`);

  step(`rebuilding the inputs now: the reserve, its Scope chain and source pool from mainnet; pools and trades from Coingecko`);
  const rpc = mainnetRpc();
  const built = await (w ? buildWhatIfInputs(rpc, w) : buildLiveInputs(rpc, reserve)).catch((e: unknown) => {
    if (e instanceof CoingeckoError) throw e;
    return fail(`the inputs couldn't be rebuilt: ${masked((e as Error).message)}`);
  });
  const live = built.inputs;
  done(`inputs built at slot ${slot(live.reserve.slot)}, hash ${hash(hashHex(inputsHash(live)))}`);

  step(`fetching the inputs Brinell published for this report from ${api}`);
  let published: ReportInputs | null = null;
  let publishedNote = "";
  try {
    const res = await fetch(`${api}/api/reserves/${reserve}?scenario=${scenario}`, { signal: AbortSignal.timeout(60_000) });
    const body = (await res.json()) as { inputs?: ReportInputs | null; inputsNote?: string | null; error?: string };
    if (!res.ok) publishedNote = body.error ?? `HTTP ${res.status}`;
    else if (body.inputs) published = body.inputs;
    else publishedNote = body.inputsNote ?? "no inputs are stored for it";
  } catch (e) {
    publishedNote = `the request failed (${masked((e as Error).message)})`;
  }
  if (published) done("published inputs received");
  else console.log(`${dim("·")} published inputs unavailable: ${publishedNote}`);

  const withheld = report.status === Status.UnderReview;
  const c = computeReport(live, BigInt(live.reserve.slot));
  console.log("");
  printPath(live, built);
  if (withheld) {
    line("verdict", "withheld: the onchain report is under review, so Brinell keeps its figures private until the protocol responds");
  } else {
    printLadder(c);
    printVerdict(c, live);
  }

  // The onchain check: Brinell's published inputs, re-hashed and re-run at the report's slot.
  if (published) {
    const v = verifyReport({ ...report, inputsHash: report.inputsHash }, published);
    const what = v.match ? ok("match") : no(`mismatch: ${v.differing.join(", ")}`);
    line("onchain", `${short(report.address)} at slot ${slot(report.slot)}: ${what}, inputs hash ${hash(v.recomputedHash)}`);
    more(dim("the published inputs, hashed and re-run here, against the report on devnet"));
  } else {
    line("onchain", `${short(report.address)} at slot ${slot(report.slot)}: not checked; ${publishedNote}`);
  }

  // Drift: what changed between the report's slot and now.
  const since = `since slot ${slot(report.slot)} (${slot(BigInt(live.reserve.slot) - report.slot)} slots)`;
  const groups = published ? changedGroups(published, live) : [];
  const fieldsText = !published ? "inputs not compared" : groups.length ? `${list(groups)} moved` : "no input moved";
  if (withheld) {
    const same = c.figures.status === Status.Unsafe;
    line("drift", `${since}: ${fieldsText}; ${same ? "it still computes Unsafe" : "it no longer computes Unsafe"}`);
  } else {
    const verdict = c.figures.status === report.status
      ? `the verdict holds: ${statusWord(report.status)}, reading ${ratio(report.ratioBps)} then, ${ratio(c.figures.ratioBps)} now`
      : `the verdict changed: ${statusWord(report.status)} then, ${statusWord(c.figures.status)} now`;
    line("drift", `${since}: ${fieldsText}`);
    more(verdict);
  }
}

// ---- main -----------------------------------------------------------------------------------------------------
function arg(name: string): string | undefined {
  const k = process.argv.indexOf(`--${name}`);
  return k >= 0 ? process.argv[k + 1] : undefined;
}

async function main() {
  const fixture = arg("fixture");
  const reserve = arg("reserve");
  if (fixture) {
    if (fixture !== "replay") fail(`unknown fixture "${fixture}": the one fixture is "replay".`);
    return fixtureReplay();
  }
  if (!reserve) fail("usage: recompute --reserve ADDRESS [--scenario live|whatif] [--api URL] | recompute --fixture replay");
  const scenario = arg("scenario") === "whatif" ? "whatif" : "live";
  await reserveRecompute(reserve!, scenario, (arg("api") ?? DEFAULT_API).replace(/\/$/, ""));
}

main().catch((e: unknown) => {
  console.error(`${no("error")}  ${failureText(e)}`);
  process.exit(1);
});
