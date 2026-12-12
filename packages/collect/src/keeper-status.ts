// What the keeper leaves for the web server: its last run, as counts only, and the private disclosure log.
// A disclosure entry is written when a Live reserve computes Unsafe: the report goes out Under review with its
// figures withheld, and the figures stay here, never on devnet or in a log, until the protocol has been told.
import { createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { redis } from "./redis.ts";
import { StoreUnavailable } from "./store.ts";

/** A keeper run, counts only: the keeper's logs and this record are public. */
export interface KeeperRun {
  startedAt: number;
  finishedAt: number;
  targets: number;
  published: number;
  unchanged: number;
  skipped: number;
  underReview: number;
  /** The run stopped early after repeated Coingecko 429s; the next run carries on. */
  endedEarly: boolean;
}

const LAST_RUN = "keeper:last-run";
const RUNS = "keeper:runs";

export async function saveKeeperRun(run: KeeperRun): Promise<void> {
  const r = redis();
  if (!r) throw new StoreUnavailable();
  await Promise.all([r.set(LAST_RUN, run), r.lpush(RUNS, run).then(() => r.ltrim(RUNS, 0, 199))]);
}

export async function loadKeeperRun(): Promise<KeeperRun | null> {
  const r = redis();
  if (!r) throw new StoreUnavailable();
  return (await r.get<KeeperRun>(LAST_RUN)) ?? null;
}

/** The last runs, newest first (up to 200, about two days at one every 15 minutes). */
export async function loadKeeperRuns(n = 200): Promise<KeeperRun[]> {
  const r = redis();
  if (!r) throw new StoreUnavailable();
  return (await r.lrange<KeeperRun>(RUNS, 0, n - 1)) ?? [];
}

export interface Disclosure {
  reserve: string;
  market: string;
  /** Brinell's withheld figures, as computed (strings for the u64 and i64 values). */
  figures: Record<string, string | number>;
  inputsHash: string;
  firstSeen: number;
  lastSeen: number;
  /** When the protocol was told, set by hand. */
  notified: number | null;
  /** When the reserve next computed anything but Unsafe. */
  cleared: number | null;
  /** Written by a forced run against a test reserve, not by a real reserve. */
  test: boolean;
}

const disclosureKey = (reserve: string) => `disclosure:${reserve}`;

/** Records (or refreshes) the disclosure entry for a reserve that computes Unsafe. No expiry. */
export async function recordDisclosure(d: Omit<Disclosure, "firstSeen" | "lastSeen" | "notified" | "cleared">, now: number): Promise<Disclosure> {
  const r = redis();
  if (!r) throw new StoreUnavailable();
  const prev = await r.get<Disclosure>(disclosureKey(d.reserve));
  const open = prev && prev.cleared == null ? prev : null;
  const entry: Disclosure = { ...d, firstSeen: open?.firstSeen ?? now, lastSeen: now, notified: open?.notified ?? null, cleared: null };
  await r.set(disclosureKey(d.reserve), entry);
  return entry;
}

/** Marks an open disclosure cleared when the reserve no longer computes Unsafe. */
export async function clearDisclosure(reserve: string, now: number): Promise<boolean> {
  const r = redis();
  if (!r) throw new StoreUnavailable();
  const prev = await r.get<Disclosure>(disclosureKey(reserve));
  if (!prev || prev.cleared != null) return false;
  await r.set(disclosureKey(reserve), { ...prev, cleared: now });
  return true;
}

export async function loadDisclosure(reserve: string): Promise<Disclosure | null> {
  const r = redis();
  if (!r) throw new StoreUnavailable();
  return (await r.get<Disclosure>(disclosureKey(reserve))) ?? null;
}

/**
 * The market that test reports are published under: a pseudo-address that is no Kamino market. The web never lists
 * its reports; they exist so the Under review path can be exercised on devnet without touching a real reserve.
 */
export const TEST_MARKET = new PublicKey(createHash("sha256").update("brinell test market").digest());
export const testReserve = (name: string) => new PublicKey(createHash("sha256").update(`brinell test reserve:${name}`).digest());
