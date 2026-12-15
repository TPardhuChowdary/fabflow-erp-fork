// Run: npx tsx src/lib/invoiceCreate.test.ts
// Invoice creation is ONE database transaction (create_invoice) and the billing guard lives in the
// database, not in the browser. Source-level checks of the client contract and the two migrations;
// the behaviour itself is proven against a real database (see the DB test logs in the release folder).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

let fail = 0;
const has = (name: string, ok: boolean) => {
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
};
const src = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
// supabase/ sits next to src/ (…/src/frontend/src/lib -> …/supabase is a sibling of src/frontend, 3 levels up)
const sql = (f: string) =>
  readFileSync(
    resolve(
      new URL(".", import.meta.url).pathname,
      "../../../../supabase/migrations",
      f,
    ),
    "utf8",
  );

const api = src("./invoicesApi.ts");
const start = api.indexOf("export async function createInvoiceRemote(");
const create = api.slice(
  start,
  api.indexOf("export async function updateInvoiceRemote(", start),
);

// ---- client contract
has(
  "createInvoiceRemote makes one create_invoice call per attempt",
  /client\.rpc\("create_invoice"/.test(create),
);
has(
  "it no longer inserts invoice rows itself, or deletes invoices to compensate",
  !/\.from\("invoices"\)/.test(create) &&
    !/\.from\("invoice_items"\)/.test(create) &&
    !/\.delete\(\)/.test(create),
);
has(
  "payload = the same row mappers as before (invoice, lines, PO refs)",
  /toInvoiceFields\(candidate\)/.test(create) &&
    /toInvoiceItemFields\(i\)/.test(create) &&
    /toInvoicePOFields\(p\)/.test(create),
);
has(
  "quotation lineage is sent in the same call",
  /p_quotation_id: options\?\.quotationLink\?\.quotationId/.test(create),
);
has(
  "a server-allocated number is requested via allocateNumber",
  /p_allocate_number: allocateNumber/.test(create),
);
has(
  "callers that pass their own number (AI Agent) keep the collision retry by default",
  /options\?\.autoRenumberOnConflict \?\?\s*!allocateNumber/.test(create),
);
has(
  "the number-conflict message and fresh-number retry are kept",
  /isInvNumberConflict\(error\)/.test(create) &&
    /computeNextInvNumber\(freshNumbers\)/.test(create),
);
const agent = src("../agent/actions.ts");
has(
  "the AI Agent call site is unchanged (passes no options, keeps its own number)",
  /createInvoiceRemote\(\{\s*invNo,/.test(agent) &&
    !/allocateNumber/.test(agent),
);

// ---- migrations
const guard = sql("20261212110000_quotation_dc_billing_guard.sql");
has(
  "both remaining-quantity checks run as the owner (lock and sums are not filtered by RLS)",
  (guard.match(/security definer/g) ?? []).length === 2 &&
    /function public\.check_quotation_remaining\(\)[\s\S]*?security definer/.test(
      guard,
    ) &&
    /function public\.check_dc_remaining\(\)[\s\S]*?security definer/.test(
      guard,
    ),
);
has(
  "triggers also fire when a lineage row is re-pointed",
  /update of quantity, quotation_id on public\.quotation_invoices/.test(
    guard,
  ) &&
    /update of quantity, quotation_id on public\.delivery_challan_quotations/.test(
      guard,
    ) &&
    /update of quantity, delivery_challan_id on public\.invoice_delivery_challans/.test(
      guard,
    ),
);
has("the row lock is kept", (guard.match(/for update;/g) ?? []).length === 2);

const atomic = sql("20261212130000_create_invoice_atomic.sql");
const fn = atomic.slice(
  atomic.indexOf("create or replace function public.create_invoice("),
);
has(
  "create_invoice is SECURITY INVOKER (RLS and triggers apply exactly as before)",
  !/security definer/i.test(fn.slice(0, fn.indexOf("revoke all"))),
);
has(
  "the number is allocated inside the same function",
  /allocate_document_number\('INV'\)/.test(fn),
);
has(
  "anon cannot execute either function",
  (atomic.match(/from public, anon;/g) ?? []).length === 2,
);
has(
  "insert helper is limited to the three invoice tables",
  /p_table not in \('invoices', 'invoice_items', 'invoice_purchase_orders'\)/.test(
    atomic,
  ),
);
has(
  "column names are quoted (no SQL injection through payload keys)",
  /quote_ident\(k\)/.test(atomic),
);
has(
  "the quotation permission gate matches convert_quotation_to_invoice",
  /has_permission\('quotations', 'view'\) and has_permission\('invoices', 'create'\)/.test(
    fn,
  ),
);
has(
  "lineage is recorded last so a rejection rolls everything back",
  fn.indexOf("insert into public.quotation_invoices") >
    fn.indexOf("'invoice_purchase_orders'"),
);

console.log(fail ? `\n${fail} FAILED` : "\nall ok");
process.exit(fail ? 1 : 0);
