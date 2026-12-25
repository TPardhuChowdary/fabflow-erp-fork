// Run: deno test --allow-all supabase/functions/email-monitor/customerPo.test.ts
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { parsePoProposal } from "./customerPo.ts";
import { processMailbox } from "./runner.ts";

type Row = Record<string, unknown>;
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ORG = id(1), BOX = id(2), ACME = id(10), OTHER = id(11), PROJ = id(20), THEIRS = id(21);

/** Enough of the client for the runner: eq / in filters, insert, update. */
function db(tables: Record<string, Row[]>) {
  const client = {
    tables,
    rpc: () => {
      const done = new Set([...tables.email_operational_alerts, ...tables.email_monitor_considered].map((r) => r.email_message_id));
      return Promise.resolve({ data: tables.email_messages.filter((m) => !done.has(m.id)), error: null });
    },
    from(name: string) {
      const rows = () => (tables[name] ??= []);
      const tests: Array<(r: Row) => boolean> = [];
      let patch: Row | null = null;
      const run = () => {
        const found = rows().filter((r) => tests.every((t) => t(r)));
        if (patch) found.forEach((r) => Object.assign(r, patch));
        return found;
      };
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
        in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), q),
        update: (p: Row) => ((patch = p), q),
        insert: (row: Row) => (rows().push({ id: id(900 + rows().length), status: "new", ...row }), Promise.resolve({ data: row, error: null })),
        maybeSingle: () => Promise.resolve({ data: run()[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(ok),
      };
      return q;
    },
  };
  return client;
}

const mail = (n: number): Row => ({ id: id(100 + n), email_account_id: BOX, subject: "Purchase Order", from_address: "buyer@acme.test", body_text: "PFA our PO" });
const world = (messages: Row[], extra: Record<string, Row[]> = {}) => db({
  email_messages: messages,
  email_operational_alerts: [],
  email_monitor_considered: [],
  assistant_action_events: [],
  customers: [{ id: ACME, organization_id: ORG, name: "Acme" }, { id: OTHER, organization_id: ORG, name: "Other" }],
  projects: [{ id: PROJ, organization_id: ORG, customer_id: ACME, name: "Casing", project_number: "PRJ-1" }, { id: THEIRS, organization_id: ORG, customer_id: OTHER, name: "Not theirs" }],
  quotations: [],
  master_pos: [],
  master_po_items: [],
  ...extra,
});

const order = (quantity: number, extra: Row = {}): Row => ({
  summary: "Acme ordered casings.", customerName: "Acme", customerId: ACME, poNumber: "PO/77", poDate: "2026-12-20",
  items: [{ description: "Casing", quantity, unitPrice: 250 }],
  projectCandidates: [{ id: PROJ, reason: "same product" }, { id: THEIRS, reason: "?" }, { id: id(99), reason: "invented" }],
  ...extra,
});

/** Calls read_attachments first, then proposes. */
function model(proposals: Row[], seen: string[] = []) {
  let turn = 0;
  return {
    complete: ({ messages }: { messages: Array<{ content: Row[] }> }) => {
      seen.push(JSON.stringify(messages.at(-1)!.content));
      const reading = turn++ % 2 === 0;
      return Promise.resolve({
        content: [{ type: "tool_use", id: `t${turn}`, name: reading ? "read_attachments" : "propose_customer_po", input: reading ? {} : proposals.shift()! }],
      });
    },
  };
}
const files = {
  list: () => Promise.resolve([{ filename: "po.pdf", mime_type: "application/pdf" }]),
  open: () => Promise.resolve({ blocks: [{ type: "document" as const, url: "https://files/po.pdf", mimeType: "application/pdf", fileName: "po.pdf" }], read: ["po.pdf"], notRead: [] }),
};
const account = { id: BOX, organization_id: ORG };
// deno-lint-ignore no-explicit-any
const run = (client: any, provider: any) => processMailbox(client, provider, account, "r", { attachments: files });

Deno.test("what is not stated stays empty", () => {
  const po = parsePoProposal({ summary: "s", poDate: "2026-02-30", deliveryDate: "next week", items: [{ description: "A", quantity: "1,500", unitPrice: -4 }] })!;
  assertEquals([po.poNumber, po.poDate, po.deliveryDate, po.customerId], [null, null, null, null]);
  assertEquals([po.items[0].quantity, po.items[0].unitPrice, po.items[0].hsn], [1500, null, null]);
  assertEquals(parsePoProposal({ items: [] }), null);
  const [line] = parsePoProposal({ summary: "s", items: [{ description: "x", quantity: null, unitPrice: 0 }] })!.items;
  assertEquals([line.quantity, line.unitPrice], [null, null]);
  assertEquals(["Rs", "₹", "rs.", "USD"].map((currency) => parsePoProposal({ summary: "s", currency })!.currency), ["INR", "INR", "INR", "USD"]);
});

Deno.test("a new order becomes one pending action with checked suggestions", async () => {
  const client = world([mail(1)]);
  const seen: string[] = [];
  await run(client, model([order(10)], seen));
  const [action] = client.tables.email_operational_alerts;
  assertEquals([action.kind, action.issue_type, action.severity, action.confidence], ["customer_po", "customer_po", "high", "possible_match"]);
  // deno-lint-ignore no-explicit-any
  const d = action.details as any;
  assertEquals(d.relation, "new");
  assertEquals(d.po.projectCandidates.map((c: { id: string }) => c.id), [PROJ]); // other customer's and invented ids dropped
  assertEquals(d.attachmentsRead, ["po.pdf"]);
  assert(seen[0].includes("po.pdf") && seen[1].includes("https://files/po.pdf"), "the file reached the model");
  assertEquals(client.tables.master_pos, []); // nothing recorded without a person
});

Deno.test("the same order again is noted, a changed one is a revision", async () => {
  const client = world([mail(1)]);
  await run(client, model([order(10)]));
  client.tables.email_messages.push(mail(2));
  await run(client, model([order(10, { poNumber: "po-77" })]));
  assertEquals(client.tables.email_operational_alerts.length, 1);
  assertEquals(client.tables.assistant_action_events[0].event, "also_received");
  assertEquals(client.tables.email_monitor_considered.length, 1);
  client.tables.email_messages.push(mail(3));
  await run(client, model([order(12)]));
  assertEquals(client.tables.email_operational_alerts.length, 2);
  assertEquals((client.tables.email_operational_alerts[1].details as Row).relation, "revision");
});

Deno.test("an order already recorded is a duplicate or a revision", async () => {
  const recorded = { master_pos: [{ id: id(30), organization_id: ORG, customer_id: ACME, po_number: "PO-77" }], master_po_items: [{ master_po_id: id(30), quantity: 10, unit_price: 250 }] };
  for (const [qty, relation, severity] of [[10, "duplicate", "low"], [11, "revision", "high"]] as const) {
    const client = world([mail(1)], structuredClone(recorded));
    await run(client, model([order(qty)]));
    const [action] = client.tables.email_operational_alerts;
    assertEquals([(action.details as Row).relation, (action.details as Row).existingPoId, action.severity], [relation, id(30), severity]);
  }
});

Deno.test("an unreachable AI service is retried; an unusable answer is counted", async () => {
  const client = world([mail(1)]);
  await processMailbox(client, { complete: () => Promise.reject(new Error("down")) } as never, account, "r", {});
  assertEquals(client.tables.email_messages[0].analysis_attempts, undefined);
  await processMailbox(client, { complete: () => Promise.resolve({ content: [] }) } as never, account, "r", {});
  assertEquals(client.tables.email_messages[0].analysis_attempts, 1);
});

Deno.test("an email the model cannot read is handed to a person on the third try", async () => {
  const client = world([mail(1)]);
  for (let i = 0; i < 3; i++) await run(client, model([{}]));
  assertEquals(client.tables.email_operational_alerts.map((a: Row) => [a.issue_type, a.severity]), [["other", "medium"]]);
  assertEquals(client.tables.email_messages[0].analysis_attempts, 3);
});

Deno.test("nothing new is started after the time budget", async () => {
  const client = world([mail(1)]);
  await processMailbox(client, model([order(1)]) as never, account, "r", { deadline: Date.now() - 1 });
  assertEquals(client.tables.email_operational_alerts, []);
});
