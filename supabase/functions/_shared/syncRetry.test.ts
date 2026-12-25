import { dueMailboxes, isRetryDue } from "./syncRetry.ts";
const assert = (ok: boolean, msg: string) => { if (!ok) throw new Error("FAIL " + msg); console.log("ok  " + msg); };
const now = Date.UTC(2026, 11, 21, 12);
const min = 60_000;
assert(isRetryDue(0, 0, now), "never-failed (stuck 'syncing') mailbox is retried");
assert(!isRetryDue(1, now - 2 * min, now) && isRetryDue(1, now - 4 * min, now), "1 failure: wait 3 min");
assert(!isRetryDue(3, now - 11 * min, now) && isRetryDue(3, now - 13 * min, now), "3 failures: 12 min");
assert(!isRetryDue(50, now - 29 * min, now) && isRetryDue(50, now - 31 * min, now), "never gives up: every 30 min");

// every due mailbox, longest-waiting first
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
const ids = () => dueMailboxes(boxes, state, now).map((b) => b.id).join("");
assert(ids() === "bca", "all due mailboxes, longest waiting first");
state.set("b", { updated_at: iso(now - 2 * min), consecutive_failures: 1 });
assert(ids() === "ca", "a mailbox still backing off is passed over");
state.set("c", { updated_at: iso(now - 60 * min), locked_until: iso(now + min) } as never);
assert(ids() === "a", "a locked mailbox is passed over");
state.delete("c");
assert(ids() === "ca", "never attempted goes first");
assert(dueMailboxes([], state, now).length === 0, "nothing to do");
console.log("all ok");
