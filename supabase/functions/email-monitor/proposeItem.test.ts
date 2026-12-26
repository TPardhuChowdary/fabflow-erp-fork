// Run: deno test --allow-all supabase/functions/email-monitor/proposeItem.test.ts
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { parseItemProposal, recordItem } from "./proposeItem.ts";

type Row = Record<string, unknown>;
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ORG = id(1), BOX = id(2), ACME = id(10), SUPPLIER = id(11), PROJ = id(20), THEIRS = id(21);
const account = { id: BOX, organization_id: ORG };

function db(tables: Record<string, Row[]>) {
  return {
    tables,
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
        limit: () => q,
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
}

const seed = () =>
  db({
    customers: [{ id: ACME, organization_id: ORG }],
    vendors: [{ id: SUPPLIER, organization_id: ORG }],
    projects: [
      { id: PROJ, organization_id: ORG, name: "Brackets", project_number: "P-1", customer_id: ACME },
      { id: THEIRS, organization_id: ORG, name: "Other", project_number: "P-2", customer_id: id(99) },
    ],
    payables: [{ id: id(30), organization_id: ORG, vendor_id: SUPPLIER, bill_number: "SS/26-27/001", total_amount: 500, paid_amount: 100 }],
    drawings: [{ id: id(40), organization_id: ORG, file_name: "BRKT-204 Rev A.pdf", project_id: PROJ }],
    invoices: [{ id: id(50), organization_id: ORG, inv_no: "SS/26-27/001", customer_id: ACME, total_amount: 1, paid_amount: 0 }],
    job_cards: [{ id: id(60), organization_id: ORG, job_no: "JC-7", status: "InProgress", project_id: PROJ }],
    email_messages: [
      { id: id(70), organization_id: ORG, conversation_id: id(80) },
      { id: id(71), organization_id: ORG, conversation_id: id(80) },
    ],
    email_operational_alerts: [],
    email_monitor_considered: [],
    assistant_action_events: [],
  });

const propose = (extra: Row) => parseItemProposal({ kind: "enquiry", summary: "s", ...extra })!;

Deno.test("nothing is filled in that the email did not say", () => {
  const item = propose({ amount: 0, dueDate: "soon", severity: "", customerName: "", lines: [{ description: "Panel", quantity: 0 }, {}] });
  assertEquals([item.amount, item.dueDate, item.severity, item.customerName, item.lines.length, item.lines[0].quantity], [null, null, null, null, 1, null]);
  assertEquals(parseItemProposal({ kind: "other", summary: "s" }), null);
});

Deno.test("invented ids and another customer's project are dropped", async () => {
  const client = seed();
  await recordItem(client, account, id(70), propose({
    customerId: ACME, vendorId: id(123),
    projectCandidates: [{ id: PROJ, reason: "a" }, { id: THEIRS, reason: "b" }, { id: id(124), reason: "c" }],
  }));
  const saved = client.tables.email_operational_alerts[0].details as { item: { vendorId: string | null; projectCandidates: Row[] } };
  assertEquals(saved.item.vendorId, null);
  assertEquals(saved.item.projectCandidates.map((c) => c.id), [PROJ]);
});

Deno.test("a supplier bill already entered is flagged, and our invoices are not matched to it", async () => {
  const client = seed();
  await recordItem(client, account, id(70), propose({ kind: "finance", vendorId: SUPPLIER, invoiceNumber: "ss-26-27-001" }));
  const row = client.tables.email_operational_alerts[0];
  assert(String(row.summary).startsWith("Already recorded: "));
  assertEquals(row.severity, "low");
  assertEquals((row.details as { matches: unknown[] }).matches, []);
});

Deno.test("a new revision of a filed drawing is urgent while work is open", async () => {
  const client = seed();
  await recordItem(client, account, id(70), propose({ kind: "drawing", lines: [{ description: "Bracket", drawingNumber: "BRKT-204", revision: "B" }] }));
  const row = client.tables.email_operational_alerts[0];
  const details = row.details as { drawingRelation: string; openJobs: string[] };
  assertEquals([details.drawingRelation, row.severity, details.openJobs], ["revision", "high", ["JC-7 (InProgress)"]]);
  assertEquals(client.tables.drawings.length, 1); // nothing filed or replaced
});

Deno.test("a second email in the conversation is added to the waiting item", async () => {
  const client = seed();
  assertEquals(await recordItem(client, account, id(70), propose({})), "created");
  assertEquals(await recordItem(client, account, id(71), propose({})), "merged");
  assertEquals(client.tables.email_operational_alerts.length, 1);
  assertEquals(client.tables.assistant_action_events.length, 1);
});
