// Run: npx tsx src/lib/invoicePrint.test.tsx
// Renders the real InvoiceDocContent (the print/PDF path) to static HTML.
import { renderToStaticMarkup } from "react-dom/server";
import type { Customer, Invoice, Quotation } from "../types";
import { InvoiceDocContent, QuotationDocContent } from "./documentRenderers";

let fail = 0;
const has = (name: string, html: string, needle: string, want = true) => {
  const ok = html.includes(needle) === want;
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
};

const customer = {
  id: "c1",
  name: "Acme Ltd",
  address: "CUSTOMER MASTER ADDR",
} as Customer;
const base = {
  id: "i1",
  invNo: "INV-X",
  invoiceDate: "2026-12-01",
  dueDate: "2026-12-31",
  lineItems: [],
  buyerAddress: "BILL ADDR LINE1\nLINE2",
  deliveryDestination: "SHIP ADDR WAREHOUSE",
  purchaseOrders: [{ id: "p1", poNumber: "PO-77", poDate: "2026-11-15" }],
} as unknown as Invoice;

const html = renderToStaticMarkup(
  <InvoiceDocContent id="t" invoice={base} customer={customer} settings={{}} />,
);
has("PO No printed", html, "PO-77");
has("PO Date printed as its own label", html, "PO Date:");
has("PO Date value", html, "2026-11-15");
has("Invoice date unaffected", html, "2026-12-01");
has("Bill To label", html, "Bill To");
has("Ship To label", html, "Ship To");
has("Bill address", html, "BILL ADDR LINE1");
has("Ship address differs", html, "SHIP ADDR WAREHOUSE");
has(
  "customer master address NOT used when snapshot exists",
  html,
  "CUSTOMER MASTER ADDR",
  false,
);

// no PO date -> no "PO Date:" label; no ship saved -> falls back to bill
const noDate = renderToStaticMarkup(
  <InvoiceDocContent
    id="t"
    invoice={
      {
        ...base,
        purchaseOrders: [{ id: "p1", poNumber: "PO-1" }],
        deliveryDestination: "",
      } as unknown as Invoice
    }
    customer={customer}
    settings={{}}
  />,
);
has("optional: no PO Date label when blank", noDate, "PO Date:", false);
has(
  "ship falls back to bill when blank",
  noDate.split("Ship To")[1] ?? "",
  "BILL ADDR LINE1",
);

// ---- Q3 highlighted notes + Q4/Q5 T&C snapshot ----
const withNotes = renderToStaticMarkup(
  <InvoiceDocContent
    id="t"
    invoice={
      {
        ...base,
        notes: "Deliver before 5pm",
        termsAndConditions: "1. Snapshot cond A\n2. Snapshot cond B",
      } as unknown as Invoice
    }
    customer={customer}
    settings={{ companyTerms: "1. COMPANY LIBRARY NOW" }}
  />,
);
has("invoice: notes box heading", withNotes, "NOTE:-");
has("invoice: old heading gone", withNotes, "Special Instructions", false);
has("invoice: note text", withNotes, "Deliver before 5pm");
has("invoice: snapshot terms printed", withNotes, "Snapshot cond B");
has(
  "invoice: company edit does NOT rewrite issued doc",
  withNotes,
  "COMPANY LIBRARY NOW",
  false,
);
has("invoice: no notes -> no box", html, "NOTE:-", false);
const blankNote = renderToStaticMarkup(
  <InvoiceDocContent
    id="t"
    invoice={{ ...base, notes: "  \n " } as unknown as Invoice}
    customer={customer}
    settings={{}}
  />,
);
has("invoice: whitespace-only note -> no box", blankNote, "NOTE:-", false);
has(
  "invoice: NULL terms print fallback",
  html,
  "Goods once sold are not returnable",
);

const qt = {
  id: "q1",
  qtNo: "QT-1",
  lineItems: [],
  terms: "1. Valid 30 days",
  notes: "Customer wants matt finish",
} as unknown as Quotation;
const qHtml = renderToStaticMarkup(
  <QuotationDocContent
    id="q"
    quotation={qt}
    customer={customer}
    settings={{}}
  />,
);
has("quotation: notes box", qHtml, "Customer wants matt finish");
has("quotation: notes box heading", qHtml, "NOTE:-");
has("quotation: old heading gone", qHtml, "Special Instructions", false);
has("quotation: terms printed", qHtml, "Valid 30 days");
const legacy = renderToStaticMarkup(
  <QuotationDocContent
    id="q"
    quotation={{ ...qt, notes: "1. Valid 30 days" } as unknown as Quotation}
    customer={customer}
    settings={{}}
  />,
);
has("quotation: legacy notes==terms not highlighted", legacy, "NOTE:-", false);

// ── Monthly export: each invoice keeps its own layout inside ONE document ──
import { consolidatedPrintHtml } from "./monthlyInvoices";

const mk = (n: number, o: Record<string, unknown>) =>
  ({
    ...base,
    id: `m${n}`,
    invNo: `INV-M${n}`,
    cgstAmt: 9,
    sgstAmt: 9,
    igstAmt: 0,
    ...o,
  }) as unknown as Invoice;
const render = (inv: Invoice) =>
  renderToStaticMarkup(
    <InvoiceDocContent
      id={`x${inv.id}`}
      invoice={inv}
      customer={customer}
      settings={{}}
    />,
  );
const a = mk(1, {
  buyerAddress: "ALPHA BILL",
  deliveryDestination: "ALPHA SHIP",
  termsAndConditions: "1. ALPHA TERM ONLY",
  purchaseOrders: [{ id: "p", poNumber: "ALPHA-PO", refType: "Work Order" }],
});
const b = mk(2, {
  cgstAmt: 0,
  sgstAmt: 0,
  igstAmt: 18,
  buyerAddress: "BETA BILL",
  deliveryDestination: "",
  termsAndConditions: "1. BETA TERM ONLY",
  notes: "BETA PRIORITY NOTE",
  purchaseOrders: [],
});
const merged = consolidatedPrintHtml([render(a), render(b)], "Invoices");
has("export: both invoice numbers present", merged, "INV-M1");
has("export: second invoice present", merged, "INV-M2");
has("export: two pages", merged, '<section class="inv">'.repeat(1));
has("export: A keeps its own ship-to", merged, "ALPHA SHIP");
has("export: A keeps its own terms", merged, "ALPHA TERM ONLY");
has("export: A reference label preserved", merged, "Work Order:");
has("export: B keeps its own terms", merged, "BETA TERM ONLY");
has("export: B notes box preserved", merged, "BETA PRIORITY NOTE");
has(
  "export: B (IGST) not given A's terms",
  merged.split("BETA TERM ONLY")[0].split("<section").pop() ?? "",
  "ALPHA TERM ONLY",
  false,
);
has("export: IGST invoice still shows IGST", render(b), "IGST");
has("export: original single render unchanged by merging", merged, render(a));

if (fail) process.exit(1);
console.log("all passed");
