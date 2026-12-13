// What the recompute command prints when it stops: the variable to set, the plan it needs, or the error with any key
// in a URL masked.
import { CoingeckoError } from "@brinell/collect";

/** An error the command raised itself, with the words to print. */
export class Fail extends Error {}

/** Never print a key: RPC URLs carry theirs in the query. */
export const masked = (s: string) => s.replace(/(api-key|apikey|key|token)=[^&\s"]+/gi, "$1=***");

export function failureText(e: unknown): string {
  if (e instanceof Fail) return e.message;
  if (e instanceof CoingeckoError && e.code === "10005") return "Coingecko returned 10005: this command needs an Analyst key.";
  if (e instanceof CoingeckoError && e.status === 401) return "Coingecko refused the key (401): check COINGECKO_API_KEY.";
  return masked((e as Error)?.message ?? String(e));
}
