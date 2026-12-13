// A deposit is sent once and watched; while devnet hasn't seen it, the same signed bytes go out again, so a dropped
// transaction still lands, and a seen one is never sent twice more.
import { describe, expect, it, vi } from "vitest";
import { sendAndWatch } from "../src/devnet.ts";

const RAW = Uint8Array.from([1, 2, 3]);
const seen = (err: unknown = null) => ({ value: [{ confirmationStatus: "confirmed", err }] });
const unseen = { value: [null] };

function fake(statuses: unknown[], logs: string[] = []) {
  return {
    sendRawTransaction: vi.fn(async () => "SIG"),
    getSignatureStatuses: vi.fn(async () => statuses.shift() ?? unseen),
    getTransaction: vi.fn(async () => ({ meta: { logMessages: logs } })),
  };
}

describe("sendAndWatch", () => {
  it("resends the same bytes while devnet hasn't seen the transaction, then reports it accepted", async () => {
    const c = fake([unseen, unseen, unseen, seen()]);
    const out = await sendAndWatch(c as never, RAW, 5_000, 0, 1);
    expect(out).toEqual({ signature: "SIG", state: "accepted", errorCode: null });
    expect(c.sendRawTransaction.mock.calls.length).toBe(4);
    for (const [bytes] of c.sendRawTransaction.mock.calls) expect(bytes).toBe(RAW);
  });

  it("reports a refusal with the program's error number", async () => {
    const c = fake([seen({ InstructionError: [0, { Custom: 6001 }] })], ["Program log: AnchorError occurred. Error Code: UNSAFE. Error Number: 6001. Error Message: x."]);
    expect(await sendAndWatch(c as never, RAW, 5_000, 0, 1)).toEqual({ signature: "SIG", state: "refused", errorCode: 6001 });
    expect(c.sendRawTransaction).toHaveBeenCalledTimes(1);
  });

  it("stops resending once devnet has seen it, while it waits for confirmation", async () => {
    const processed = { value: [{ confirmationStatus: "processed", err: null }] };
    const c = fake([processed, processed, processed, seen()]);
    await sendAndWatch(c as never, RAW, 5_000, 0, 1);
    expect(c.sendRawTransaction).toHaveBeenCalledTimes(1);
  });

  it("says pending, with the signature, when nothing confirms in time", async () => {
    const c = fake([]);
    expect(await sendAndWatch(c as never, RAW, 30, 10, 5)).toEqual({ signature: "SIG", state: "pending", errorCode: null });
    expect(c.sendRawTransaction.mock.calls.length).toBeGreaterThan(1);
  });
});
