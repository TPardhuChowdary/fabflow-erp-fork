import { isRetryDue, MAX_RETRIES, pickNextMailbox } from "./syncRetry.ts";
const assert = (ok: boolean, msg: string) => { if (!ok) throw new Error("FAIL " + msg); console.log("ok  " + msg); };
const now = Date.UTC(2026, 11, 21, 12);
const min = 60_000;
assert(isRetryDue(0, 0, now), "never-failed (stuck 'syncing') mailbox is retried");
assert(!isRetryDue(1, now - 10 * min, now), "1 failure: wait 30 min");
assert(isRetryDue(1, now - 31 * min, now), "1 failure: due after 30 min");
assert(!isRetryDue(3, now - 119 * min, now) && isRetryDue(3, now - 121 * min, now), "3 failures: 2 h");
assert(isRetryDue(MAX_RETRIES - 1, now - 9 * 60 * min, now), "wait is capped at 8 h");
assert(!isRetryDue(MAX_RETRIES, 0, now), "gives up after MAX_RETRIES");

// one mailbox per run, longest-waiting first
const iso = (ms: number) => new Date(ms).toISOString();
const boxes = [
  { id: "a", status: "connected" },
  { id: "b", status: "sync_failed" },
  { id: "c", status: "connected" },
];
const state = new Map([
  ["a", { updated_at: iso(now - 30 * min) }],
  ["b", { updated_at: iso(now - 90 * min), consecutive_failures: 1 }],
  ["c", { updated_at: iso(now - 60 * min) }],
]);
assert(pickNextMailbox(boxes, state, now)?.id === "b", "longest-waiting due mailbox goes first");
state.set("b", { updated_at: iso(now - 90 * min), consecutive_failures: MAX_RETRIES });
assert(pickNextMailbox(boxes, state, now)?.id === "c", "a mailbox out of retries is passed over");
state.set("c", { updated_at: iso(now - 60 * min), locked_until: iso(now + min) } as never);
assert(pickNextMailbox(boxes, state, now)?.id === "a", "a locked mailbox is passed over");
state.delete("c");
assert(pickNextMailbox(boxes, state, now)?.id === "c", "never attempted goes first");
assert(pickNextMailbox([], state, now) === null, "nothing to do");

// every mailbox gets a turn
const turns = new Map<string, { updated_at: string }>();
const order: string[] = [];
for (let i = 0; i < 6; i++) {
  const t = now + i * 15 * min;
  const id = pickNextMailbox(boxes.map((b) => ({ ...b, status: "connected" })), turns, t)!.id;
  order.push(id);
  turns.set(id, { updated_at: iso(t) });
}
assert(order.join("") === "abcabc", "round robin across mailboxes");
console.log("all ok");
