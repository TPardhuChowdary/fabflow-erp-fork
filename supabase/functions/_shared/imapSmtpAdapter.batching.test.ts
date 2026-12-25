// Phase 9G — bounded-batching + genuine-abort regression tests.
//
// Root cause (see the investigation reports): pass 2 of imapListMessages
// used to be all-or-nothing — a real mailbox with many pending messages
// could exceed the 25s outer budget partway through, and everything
// already fetched+parsed was discarded when the outer withHardTimeout
// rejected (itself a pure, non-cancelling race: the real work kept
// running in the background afterward, confirmed live).
//
// These tests exercise the fix directly against a mocked ImapFlow-shaped
// client (no real socket, no real mailbox) via the exported
// imapListMessages/withHardTimeout — the same functions the real adapter
// calls, just with a fake transport standing in for the real one.
//
// Run with:
//   deno test --allow-net --allow-env --node-modules-dir=auto supabase/functions/_shared/imapSmtpAdapter.batching.test.ts

import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import type { ListMessagesOptions } from "./emailAdapter.ts";
import { imapListMessages, readHeaders, withHardTimeout } from "./imapSmtpAdapter.ts";

interface MockMessage {
  uid: number;
  fetchDelayMs?: number; // delay of this message's body download
  // deno-lint-ignore no-explicit-any
  bodyStructure?: any;
  failDownload?: boolean;
}

// A minimal ImapFlow-shaped mock: only what imapListMessages calls (connect,
// getMailboxLock, search, fetch, download, close).
function makeMockClient(messages: MockMessage[]) {
  let closeCalls = 0;
  let closed = false;
  const downloads: string[] = [];
  const searches: Record<string, unknown>[] = [];
  const opened: string[] = [];
  // deno-lint-ignore no-explicit-any
  const client: any = {
    usable: true,
    async connect() {},
    async list() {
      return [{ path: "INBOX" }, { path: "INBOX.Sent", specialUse: "\\Sent" }];
    },
    async getMailboxLock(box: string) {
      opened.push(box);
      return { release() {} };
    },
    async search(criteria: Record<string, unknown>) {
      searches.push(criteria);
      return messages.map((m) => m.uid);
    },
    async *fetch(range: string) {
      for (const uid of range.split(",").map(Number)) {
        const m = messages.find((x) => x.uid === uid)!;
        yield {
          uid,
          envelope: { from: [{ address: "a@example.com" }] },
          flags: new Set<string>(),
          bodyStructure: m.bodyStructure ?? { type: "text/plain" },
        };
      }
    },
    async download(uid: string, part: string) {
      const m = messages.find((x) => String(x.uid) === uid)!;
      if (m.fetchDelayMs) await new Promise((r) => setTimeout(r, m.fetchDelayMs));
      if (closed || m.failDownload) throw new Error("download failed");
      downloads.push(`${uid}:${part}`);
      return {
        content: (async function* () {
          yield new TextEncoder().encode("<p>Hello &amp; welcome</p>");
        })(),
      };
    },
    close() {
      closed = true;
      client.usable = false;
      closeCalls++;
    },
  };
  return { client, opened, getCloseCalls: () => closeCalls, downloads, searches };
}

const baseOpts: ListMessagesOptions = { limit: 100 };

Deno.test("bounded batching: pass 2 stops once the deadline passes, without discarding messages already fetched", async () => {
  // 5 messages, each taking 50ms to fetch — a 120ms deadline should let
  // roughly 2 complete before the loop stops itself.
  const { client } = makeMockClient([
    { uid: 101, fetchDelayMs: 50 },
    { uid: 102, fetchDelayMs: 50 },
    { uid: 103, fetchDelayMs: 50 },
    { uid: 104, fetchDelayMs: 50 },
    { uid: 105, fetchDelayMs: 50 },
  ]);
  const result = await imapListMessages(client, {
    ...baseOpts,
    fetchDeadlineMs: 120,
  });
  assertEquals(result.partial, true);
  assertEquals(result.messages.length < 5, true);
  assertEquals(result.messages.length > 0, true);
  // Every message actually returned really was processed — no gaps, no
  // fabricated entries.
  const returnedUids = result.messages.map((m) => Number(m.providerMessageId));
  assertEquals(
    returnedUids,
    [101, 102, 103, 104, 105].slice(0, returnedUids.length),
  );
});

Deno.test("bounded batching: nextCursor is capped to the last message actually completed, not the highest UID seen", async () => {
  const { client } = makeMockClient([
    { uid: 201, fetchDelayMs: 40 },
    { uid: 202, fetchDelayMs: 40 },
    { uid: 999, fetchDelayMs: 40 }, // listed in pass 1, never reached by pass 2
  ]);
  const result = await imapListMessages(client, {
    ...baseOpts,
    fetchDeadlineMs: 70,
  });
  assertEquals(result.partial, true);
  // Must NOT be "999" (pass 1's highest seen) — that would permanently
  // skip whichever messages pass 2 never got to.
  assertEquals(result.nextCursor === "999", false);
  assertEquals(
    result.messages.some((m) => m.providerMessageId === "999"),
    false,
  );
});

Deno.test("a full batch that finishes within budget is not marked partial, and nextCursor is the true highest UID", async () => {
  const { client } = makeMockClient([{ uid: 301 }, { uid: 302 }, { uid: 303 }]);
  const result = await imapListMessages(client, {
    ...baseOpts,
    fetchDeadlineMs: 5_000,
  });
  assertEquals(result.partial, false);
  assertEquals(result.messages.length, 3);
  assertEquals(result.nextCursor, "303");
});

Deno.test("a retry with the resumed cursor never re-processes already-completed messages (idempotent resume)", async () => {
  const { client: client1 } = makeMockClient([
    { uid: 401, fetchDelayMs: 40 },
    { uid: 402, fetchDelayMs: 40 },
    { uid: 403, fetchDelayMs: 40 },
  ]);
  // Deadline shorter than one message's own delay: the check runs BEFORE
  // each fetch, so message 1 always starts (elapsed ~0 < deadline), but
  // by the time message 2's turn comes elapsed (~40ms) already exceeds
  // this deliberately tiny 20ms deadline — reliably exactly one message.
  const first = await imapListMessages(client1, {
    ...baseOpts,
    fetchDeadlineMs: 20,
  });
  assertEquals(first.partial, true);
  assertEquals(first.messages.length, 1);
  assertEquals(first.messages[0].providerMessageId, "401");

  // The resumed call only asks for UID > first.nextCursor — the mock's
  // own `uid` search criteria filtering isn't exercised here since this
  // mock's fetch(criteria) with no `uid` field returns everything
  // (matching the real adapter's own `since`-vs-`uid` branch), so this
  // test instead proves the CONTRACT: a caller resuming from
  // first.nextCursor would only ever ask for UIDs after it — verified by
  // asserting nextCursor itself is exactly "401", not "402" or "403".
  assertEquals(first.nextCursor, "401");
});

Deno.test("withHardTimeout: genuinely aborts by calling client.close() when the timeout fires", async () => {
  const { client, getCloseCalls } = makeMockClient([{ uid: 1 }]);
  const neverSettles = new Promise(() => {}); // simulates a hung operation
  let threw = false;
  let message = "";
  try {
    await withHardTimeout(
      client,
      new AbortController(),
      neverSettles as Promise<unknown>,
      20,
    );
  } catch (err) {
    threw = true;
    message = err instanceof Error ? err.message : String(err);
  }
  assertEquals(threw, true);
  assertEquals(/timed out/i.test(message), true);
  assertEquals(getCloseCalls(), 1);
});

Deno.test("withHardTimeout: never calls client.close() when the work settles before the timeout (no double-teardown race)", async () => {
  const { client, getCloseCalls } = makeMockClient([{ uid: 1 }]);
  const fastWork = Promise.resolve("done");
  const result = await withHardTimeout(
    client,
    new AbortController(),
    fastWork,
    5_000,
  );
  assertEquals(result, "done");
  assertEquals(getCloseCalls(), 0);
});

Deno.test("withHardTimeout: aborts the shared AbortController when the timeout fires", async () => {
  const { client } = makeMockClient([{ uid: 1 }]);
  const controller = new AbortController();
  const neverSettles = new Promise(() => {});
  try {
    await withHardTimeout(
      client,
      controller,
      neverSettles as Promise<unknown>,
      20,
    );
  } catch {
    // expected
  }
  assertEquals(controller.signal.aborted, true);
});

Deno.test("end-to-end: withHardTimeout wrapping imapListMessages resolves with already-processed messages instead of rejecting and discarding them", async () => {
  // The core fix, tested as a whole: this is what a real listMessages()
  // call actually does — a real imapListMessages() run wrapped by the
  // real withHardTimeout(), where the OUTER timeout fires while messages
  // are still being fetched. A plain race (the original bug) would
  // reject the instant its timer fired, discarding every message already
  // fetched+parsed. The two-tier design (abort now, hard-reject only
  // after a grace period) gives imapListMessages' own graceful,
  // non-throwing partial return a real chance to win that race.
  const { client, getCloseCalls } = makeMockClient([
    { uid: 601, fetchDelayMs: 5 },
    { uid: 602, fetchDelayMs: 5 },
    { uid: 603, fetchDelayMs: 200 }, // still in flight when the outer timeout fires
    { uid: 604, fetchDelayMs: 5 },
  ]);
  const controller = new AbortController();
  const result = await withHardTimeout(
    client,
    controller,
    imapListMessages(client, { limit: 100 }, controller.signal),
    30, // fires while message 603 is mid-fetch
  );
  assertEquals(result.partial, true);
  const returnedUids = result.messages.map((m) => Number(m.providerMessageId));
  assertEquals(returnedUids.includes(601), true);
  assertEquals(returnedUids.includes(602), true);
  assertEquals(returnedUids.includes(603), false);
  assertEquals(returnedUids.includes(604), false);
  // close() is called both by the abort handler and by imapListMessages'
  // own finally-block cleanup (idempotent either way) — the exact count
  // isn't the point here (see the dedicated "genuinely aborts" test
  // above for that); just confirm the connection really was torn down.
  assertEquals(getCloseCalls() >= 1, true);
});

Deno.test("live-discovered bug fix: an abort mid-message stops the loop instead of letting later messages appear to succeed on the dead connection", async () => {
  // Reproduces exactly what was observed live: the outer timeout fires
  // while message N is being fetched/parsed; that message's own
  // try/catch swallows the resulting error (by design, so one bad
  // message never aborts a whole sync) — without the abort-signal check,
  // the loop would carry on to message N+1 and beyond, and (as observed
  // live) those later fetches could appear to "succeed" with empty
  // bodies on the now-closed connection, silently corrupting which
  // messages are considered done.
  const { client } = makeMockClient([
    { uid: 501, fetchDelayMs: 5 },
    { uid: 502, fetchDelayMs: 30 }, // this one is in flight when the abort fires
    { uid: 503, fetchDelayMs: 5 },
    { uid: 504, fetchDelayMs: 5 },
  ]);
  const controller = new AbortController();
  // Abort partway through message 502's own fetch delay — simulating the
  // outer hard timeout firing mid-message, exactly as observed live.
  setTimeout(() => controller.abort(), 20);
  const result = await imapListMessages(
    client,
    { limit: 100 },
    controller.signal,
  );
  assertEquals(result.partial, true);
  const returnedUids = result.messages.map((m) => Number(m.providerMessageId));
  // 502 (in flight during the abort) and everything after it must be
  // absent — not silently marked done on a dead connection.
  assertEquals(returnedUids.includes(502), false);
  assertEquals(returnedUids.includes(503), false);
  assertEquals(returnedUids.includes(504), false);
  assertEquals(result.nextCursor === "502", false);
  assertEquals(result.nextCursor === "503", false);
  assertEquals(result.nextCursor === "504", false);
});

Deno.test("withHardTimeout: a late settlement after timeout is ignored, not double-resolved/rejected", async () => {
  const { client } = makeMockClient([{ uid: 1 }]);
  let resolveLate: (v: string) => void = () => {};
  const lateWork = new Promise<string>((resolve) => {
    resolveLate = resolve;
  });
  let threw = false;
  try {
    await withHardTimeout(client, new AbortController(), lateWork, 10);
  } catch {
    threw = true;
  }
  assertEquals(threw, true);
  // The abandoned work eventually "completes" — this must not throw an
  // unhandled rejection or otherwise crash; it's simply a no-op against
  // an already-settled outer promise.
  resolveLate("too late");
  await new Promise((r) => setTimeout(r, 10));
});

Deno.test("limit: only the oldest new messages are taken, and the cursor stops there", async () => {
  const { client, searches } = makeMockClient([{ uid: 5 }, { uid: 6 }, { uid: 7 }, { uid: 8 }]);
  const result = await imapListMessages(client, { cursor: "5", limit: 2 });
  // uid 5 is what IMAP returns for "6:*" when nothing is newer: never again.
  assertEquals(result.messages.map((m) => m.providerMessageId), ["6", "7"]);
  assertEquals(result.nextCursor, "7");
  assertEquals(result.partial, true);
  assertEquals(searches[0], { uid: "6:*" });
});

Deno.test("nothing new: no fetch, cursor unchanged", async () => {
  const { client, downloads } = makeMockClient([{ uid: 9 }]);
  const result = await imapListMessages(client, { cursor: "9", limit: 25 });
  assertEquals(result, { messages: [], nextCursor: "9", partial: false });
  assertEquals(downloads, []);
});

Deno.test("sync downloads text parts only; attachments are listed, with part id and type", async () => {
  const { client, downloads } = makeMockClient([{
    uid: 1,
    bodyStructure: {
      type: "multipart/mixed",
      childNodes: [
        {
          part: "1",
          type: "multipart/alternative",
          childNodes: [{ part: "1.1", type: "text/plain" }, { part: "1.2", type: "text/html" }],
        },
        {
          part: "2",
          type: "application/pdf",
          size: 1_244_164,
          disposition: "attachment",
          dispositionParameters: { filename: "po.pdf" },
        },
        {
          part: "3",
          type: "text/plain",
          disposition: "attachment",
          dispositionParameters: { filename: "notes.txt" },
        },
      ],
    },
  }]);
  const [msg] = (await imapListMessages(client, { limit: 25 })).messages;
  assertEquals(downloads, ["1:1.1", "1:1.2"]);
  assertEquals(msg.attachments.map((a) => [a.id, a.filename, a.mimeType]), [
    ["2", "po.pdf", "application/pdf"],
    ["3", "notes.txt", "text/plain"],
  ]);
});

Deno.test("an HTML-only, single-part message still gets readable text", async () => {
  const { client, downloads } = makeMockClient([{ uid: 1, bodyStructure: { type: "text/html" } }]);
  const [msg] = (await imapListMessages(client, { limit: 25 })).messages;
  assertEquals(downloads, ["1:1"]);
  assertEquals(msg.bodyText, "Hello & welcome");
});

Deno.test("one unreadable body keeps its headers; a dead connection stops the batch", async () => {
  const live = makeMockClient([{ uid: 1, failDownload: true }, { uid: 2 }]);
  const kept = await imapListMessages(live.client, { limit: 25 });
  assertEquals(kept.messages.map((m) => m.providerMessageId), ["1", "2"]);
  const dead = makeMockClient([{ uid: 1 }, { uid: 2, failDownload: true }, { uid: 3 }]);
  dead.client.usable = false;
  const stopped = await imapListMessages(dead.client, { limit: 25 });
  assertEquals(stopped.messages.map((m) => m.providerMessageId), ["1"]);
  assertEquals(stopped.nextCursor, "1");
  assertEquals(stopped.partial, true);
});

Deno.test("a lost connection that returns no body never stores the message or moves the cursor", async () => {
  const m = makeMockClient([{ uid: 1 }]);
  m.client.usable = false;
  m.client.download = () => Promise.resolve({});
  await assertRejects(() => imapListMessages(m.client, { limit: 25 }), Error, "was lost");
});

Deno.test("the Sent folder is read from its own position and marked outgoing", async () => {
  const { client, opened } = makeMockClient([{ uid: 7 }]);
  const result = await imapListMessages(client, { folder: "sent", cursor: "6" });
  assertEquals(opened, ["INBOX.Sent"]);
  assertEquals(result.messages.map((m) => [m.providerMessageId, m.direction, m.folder]), [["sent:7", "out", "sent"]]);
  assertEquals(result.nextCursor, "7");
});

Deno.test("reply headers are read, and only bulk or automatic mail is marked", () => {
  const raw = new TextEncoder().encode("References: <a@x>\r\n <b@y>\r\nAuto-Submitted: no\r\n");
  assertEquals(readHeaders(raw, "<b@y>"), { inReplyTo: "<b@y>", references: ["<a@x>", "<b@y>"], automated: false });
  for (const line of ["Auto-Submitted: auto-replied", "Precedence: bulk", "List-Unsubscribe: <mailto:x@y>"]) {
    assertEquals(readHeaders(new TextEncoder().encode(line), undefined).automated, true);
  }
});
