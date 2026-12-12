// Canonical JSON for ReportInputs: object keys sorted at every depth, no whitespace, integers as decimal strings
// already, numbers as JavaScript prints them (the shortest form that reads back the same). Its SHA-256 is the
// inputs hash a report carries onchain, so anyone holding the inputs can check a report.
import { createHash } from "node:crypto";
import type { ReportInputs } from "./report.ts";

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("canonical JSON has no Infinity or NaN");
    if (typeof value === "bigint") throw new Error("store integers as decimal strings");
    if (value === undefined) throw new Error("canonical JSON has no undefined");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/** SHA-256 of the canonical JSON, as 32 bytes. */
export function inputsHash(inputs: ReportInputs): Uint8Array {
  return new Uint8Array(createHash("sha256").update(canonicalJson(inputs)).digest());
}

export const hashHex = (h: Uint8Array) => Buffer.from(h).toString("hex");

/** The top-level and nested fields where two sets of inputs differ, as dotted paths. */
export function differingFields(a: unknown, b: unknown, path = ""): string[] {
  if (canonicalJson(a) === canonicalJson(b)) return [];
  const isObj = (v: unknown) => v !== null && typeof v === "object";
  if (!isObj(a) || !isObj(b) || Array.isArray(a) !== Array.isArray(b)) return [path || "(root)"];
  if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return [path || "(root)"];
  const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
  return [...keys].sort().flatMap((k) =>
    differingFields((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path ? `${path}.${k}` : k),
  );
}
