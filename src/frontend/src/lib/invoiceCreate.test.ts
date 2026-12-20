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
const agentCreate = agent.slice(
  agent.indexOf("export const createInvoice: AgentAction"),
  agent.indexOf("export const createQuotation: AgentAction"),
);
has(
  "the AI Agent lets create_invoice allocate the number (allocateNumber: true)",
  /\{\s*allocateNumber:\s*true\s*\}/.test(agentCreate),
);
has(
  "the AI Agent keeps no private number counter, pre-allocation or browser-year number",
  !/function computeNextInvNumber/.test(agent) &&
    !/allocateDocumentNumber\(\s*"INV"/.test(agent) &&
    !/getFullYear/.test(agentCreate),
);
has(
  "the AI Agent defaults the invoice date to the IST business date and rejects invalid dates",
  /invoiceDate = \(p\.invoiceDate as string\) \|\| todayIST\(\)/.test(
    agentCreate,
  ) &&
    /isIsoDate\(v\)/.test(agentCreate) &&
    !/invoiceDate: \(p\.invoiceDate as string\) \|\| ""/.test(agentCreate),
);
has(
  "the AI Agent adds payment-term days on the calendar (UTC), not in browser local time",
  /setUTCDate\(d\.getUTCDate\(\) \+ days\)/.test(agentCreate) &&
    !/\.setDate\(/.test(agentCreate),
);

// ---- an invoice with no GST at all is never created by accident
const form = src("../pages/Invoices.tsx");
const save = form.slice(
  form.indexOf("const handleSave = async"),
  form.indexOf("const handleSave = async") + 2400,
);
has(
  "the invoice form asks before saving a NEW invoice with no GST (not when editing, not for proforma)",
  /!editingInvoice\s*&&\s*form\.invoiceType !== "proforma"\s*&&\s*subtotal > 0\s*&&\s*basis\.needsConfirmation\s*&&\s*!confirmedZeroTax/.test(
    save,
  ) && /setZeroTaxPrompt\(basis\.text\)/.test(save),
);
has(
  "the confirmation saves again with the answer, and any rate edit withdraws it",
  /handleSave\(true\)/.test(form) &&
    (form.match(/zeroTaxConfirmed: false/g) ?? []).length >= 6,
);
has(
  "the form shows where the tax came from",
  /data-ocid="invoices\.form\.tax_basis"/.test(form),
);
has(
  "the AI Agent refuses invalid GST splits and zero GST that the user has not confirmed",
  /regime === "mixed"/.test(agentCreate) &&
    /cgstRate !== sgstRate/.test(agentCreate) &&
    /regime === "none" && subtotal > 0 && !p\.confirmZeroTax/.test(
      agentCreate,
    ) &&
    /confirmZeroTax: p\.confirmZeroTax === true/.test(agentCreate),
);
has(
  "the DC conversion dialog still refuses a tax invoice when the rates cannot be chosen",
  /invoiceType === "tax" && !tax\.rates/.test(
    src("../components/ConversionDialogs.tsx"),
  ),
);

// ---- every way an invoice gets created goes through the one numbering authority
import { readdirSync, statSync } from "node:fs";
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const f = `${d}/${n}`;
    return statSync(f).isDirectory()
      ? n === "node_modules"
        ? []
        : walk(f)
      : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n)
        ? [f]
        : [];
  });
const root = resolve(new URL(".", import.meta.url).pathname, "..");
const files = walk(root).map(
  (f) => [f.slice(root.length + 1), readFileSync(f, "utf8")] as const,
);
const usedIn = (re: RegExp) =>
  files
    .filter(([, t]) => re.test(t))
    .map(([f]) => f)
    .sort();
has(
  "createInvoiceRemote (defined in invoicesApi) is called only by the invoice form and the AI Agent",
  JSON.stringify(usedIn(/createInvoiceRemote\(\s*[{\w]/)) ===
    JSON.stringify([
      "agent/actions.ts",
      "lib/invoicesApi.ts",
      "pages/Invoices.tsx",
    ]),
);
has(
  "the only code that calls the create_invoice RPC is createInvoiceRemote",
  JSON.stringify(usedIn(/rpc\(\s*"create_invoice"/)) ===
    JSON.stringify(["lib/invoicesApi.ts"]),
);
has(
  "the only code that inserts into invoices from the browser is none (RPCs only)",
  usedIn(/from\(\s*"invoices"\s*\)\s*\.insert/).length === 0,
);
has(
  "the DC and quotation conversions are server functions that allocate the number themselves",
  JSON.stringify(usedIn(/rpc\(\s*"convert_(dc|quotation)_to_invoice"/)) ===
    JSON.stringify(["lib/documentConversionApi.ts"]),
);
has(
  "the invoice form requests a server number whenever the user left the suggestion alone",
  /\{\s*allocateNumber:\s*usingAutoNumber,\s*quotationLink\s*\}/.test(
    src("../pages/Invoices.tsx"),
  ),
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
