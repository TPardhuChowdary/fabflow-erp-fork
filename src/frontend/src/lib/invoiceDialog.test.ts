// Run: npx tsx src/lib/invoiceDialog.test.ts
// Regression for "Cancel -> New Invoice -> Save overwrites the edited invoice".
// 1) the reducer: every closing method and New Invoice end with NO editing target;
// 2) wiring: the real Invoices.tsx routes every close path through that reducer.
import { readFileSync } from "node:fs";
import {
  type InvoiceDialogAction,
  type InvoiceDialogState,
  closedInvoiceDialog,
  invoiceDialogReducer,
} from "./invoiceDialog";

type Inv = { id: string };
let fail = 0;
const check = (name: string, ok: boolean) => {
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
};
const run = (...actions: InvoiceDialogAction<Inv>[]) =>
  actions.reduce<InvoiceDialogState<Inv>>(
    invoiceDialogReducer,
    closedInvoiceDialog,
  );
const INV191: Inv = { id: "inv-191" };
const edit = { type: "edit", invoice: INV191 } as const;

// ---- 1. reducer: each way of closing, then New Invoice -> fresh, no target
// Cancel button, X, Escape, overlay click and "after save" all dispatch "close".
for (const how of [
  "Cancel",
  "X button",
  "Escape",
  "overlay click",
  "after save",
]) {
  const closed = run(edit, { type: "close" });
  check(
    `${how}: dialog closed, editing target cleared`,
    !closed.open && closed.editing === null,
  );
  const next = run(edit, { type: "close" }, { type: "new" });
  check(
    `${how} then New Invoice: open, creating (editing null)`,
    next.open && next.editing === null,
  );
}
check(
  "New Invoice straight after Edit (no close) never keeps the target",
  run(edit, { type: "new" }).editing === null,
);
check(
  "Edit opens with its invoice",
  run(edit).editing === INV191 && run(edit).open,
);
check(
  "Edit A -> close -> Edit B edits B",
  run(edit, { type: "close" }, { type: "edit", invoice: { id: "b" } }).editing
    ?.id === "b",
);
check(
  "close is idempotent (Escape then overlay)",
  JSON.stringify(run(edit, { type: "close" }, { type: "close" })) ===
    JSON.stringify(closedInvoiceDialog),
);
check(
  "refresh updates the open edit target",
  run(edit, { type: "refresh", invoice: { id: "fresh" } }).editing?.id ===
    "fresh",
);
check(
  "late refresh after close does NOT reopen or re-target",
  JSON.stringify(
    run(edit, { type: "close" }, { type: "refresh", invoice: INV191 }),
  ) === JSON.stringify(closedInvoiceDialog),
);

// ---- 2. wiring in the real page
const src = readFileSync(
  new URL("../pages/Invoices.tsx", import.meta.url),
  "utf8",
);
const around = (marker: string, before: number, after = 0) => {
  const i = src.indexOf(marker);
  return i < 0
    ? ""
    : src.slice(Math.max(0, i - before), i + marker.length + after);
};
check(
  "page has no raw setOpen / setEditingInvoice left",
  !/\bsetOpen\(|\bsetEditingInvoice\(/.test(src),
);
check(
  "Cancel button closes through closeDialog",
  /onClick=\{closeDialog\}\s*data-ocid="invoices\.form\.cancel_button"/.test(
    src,
  ),
);
const dialogOpen = around("<Dialog\n        open={open}", 0, 220);
check(
  "X / Escape / overlay (onOpenChange false) close through closeDialog",
  /onOpenChange=\{\(o\) => \{\s*if \(!o\) closeDialog\(\);/.test(dialogOpen),
);
check(
  "after-save closes through closeDialog",
  /const handleAfterSave = \(\) => \{\s*closeDialog\(\);/.test(src),
);
check(
  "closeDialog resets editing target AND form",
  /const closeDialog = \(\) => \{\s*dispatchDialog\(\{ type: "close" \}\);\s*setForm\(emptyForm\(\)\);/.test(
    src,
  ),
);
// New Invoice: the button just calls openNewInvoice (also used by "Create Invoice"
// on a quotation), so the checks read that function's body.
const newBtn = around('data-ocid="invoices.create.primary_button"', 120);
const openNewStart = src.indexOf("const openNewInvoice = () => {");
const openNew =
  openNewStart < 0
    ? ""
    : src.slice(openNewStart, src.indexOf("};", openNewStart));
check(
  "the New Invoice button calls openNewInvoice",
  /onClick=\{openNewInvoice\}/.test(newBtn),
);
check(
  "New Invoice starts from a fresh emptyForm(...) (default HSN passed in)",
  /\.\.\.emptyForm\(resolveHsn\(null, settings\)\)/.test(openNew),
);
check(
  "New Invoice dispatches 'new' (clears editing target)",
  /dispatchDialog\(\{ type: "new" \}\)/.test(openNew),
);
check(
  "Edit dispatches 'edit' with the chosen invoice",
  /dispatchDialog\(\{ type: "edit", invoice: inv \}\)/.test(src),
);
check(
  "dialog title/button derive from editing target",
  src.includes('editingInvoice ? "Edit Invoice" : "New GST Invoice"'),
);

// numbering + existing edit path untouched
check(
  "the browser never allocates an INV number (the server does, inside create_invoice, at save)",
  !/allocateDocumentNumber/.test(src) &&
    /allocateNumber: usingAutoNumber/.test(src),
);
check(
  "edit save still updates the edited invoice by its id",
  /if \(editingInvoice\) \{\s*const result = await updateInvoiceRemote\(\{\s*id: editingInvoice\.id,/.test(
    src,
  ),
);

// ---- 3. Duplicate Invoice: an UNSAVED new draft that cannot overwrite the source
const dupStart = src.indexOf("const openDuplicate = (inv: Invoice) => {");
const dup =
  dupStart < 0 ? "" : src.slice(dupStart, src.indexOf("\n  };", dupStart));
check("openDuplicate exists", dup.length > 0);
check(
  "Duplicate seeds from handleEdit (copies every commercial field)",
  /handleEdit\(inv\);/.test(dup),
);
check(
  "Duplicate ends with NO editing target (dispatch 'new')",
  /dispatchDialog\(\{ type: "new" \}\)/.test(dup),
);
check(
  "Duplicate resets number/date/due date/DC",
  /invoiceNumber: previewInvNo\(\)/.test(dup) &&
    /invoiceDate: todayStr\(\)/.test(dup) &&
    /dueDate: ""/.test(dup) &&
    /dcId: ""/.test(dup),
);
check(
  "Duplicate allocates no number and copies no quotation lineage",
  !/allocateDocumentNumber|quotation/i.test(dup.replace(/^\s*\/\/.*$/gm, "")),
);
check(
  "Duplicate is gated by create permission",
  /label: "Duplicate"/.test(src) &&
    /pCreate\s*\? \[\s*\{\s*label: "Duplicate"/.test(src),
);

// ---- 4. Draft-first quotation billing
check(
  "the picker and 'Create Invoice' share applyQuotation",
  /onValueChange=\{applyQuotation\}/.test(src) &&
    /openNewInvoice\(\);\s*applyQuotation\(draftFromQuotationId\)/.test(src),
);
check(
  "draft opens once per quotation id (ref guard)",
  /draftAppliedFor\.current === draftFromQuotationId/.test(src),
);
// (handleSave takes an optional "the user confirmed no-GST" argument since the GST safeguard)
const saveStart = src.search(/const handleSave = async \([^)]*\) => \{/);
const save = src.slice(saveStart, src.indexOf("const updateStatus", saveStart));
const iPre = save.indexOf("getQuotationRemainingRemote(selectedQuotationId)");
const iCreate = save.indexOf("createInvoiceRemote(");
check(
  "quotation quantity is pre-checked before the create call",
  iPre > 0 && iCreate > iPre,
);
check(
  "quotation billing applies to NEW invoices only",
  /!editingInvoice && selectedQuotationId/.test(save),
);
check(
  "the lineage is passed to the create call",
  /\{ allocateNumber: usingAutoNumber, quotationLink \}/.test(save),
);

// ---- 5. Converted invoices use the COMPANY invoice terms (decision: not the quotation's T&C)
const applyStart = src.indexOf("const applyQuotation = ");
const apply =
  applyStart < 0
    ? ""
    : src.slice(applyStart, src.indexOf("\n  };", applyStart));
check("applyQuotation exists", apply.length > 0);
check(
  "a quotation draft never copies the quotation's terms (only lines, taxes, notes, projects)",
  !/termsAndConditions|\.terms\b/.test(apply.replace(/^\s*\/\/.*$/gm, "")),
);
check(
  "new drafts (incl. from a quotation) start from the company invoice terms",
  /termsAndConditions: effectiveInvoiceTerms\("", settings\.companyTerms\)/.test(
    openNew,
  ),
);

console.log(fail ? `\n${fail} FAILED` : "\nall ok");
process.exit(fail ? 1 : 0);
