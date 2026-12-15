// Monthly Invoice Export — pick a month, tick invoices, get ONE print/PDF
// document with each invoice's original layout (InvoiceDocContent, the same
// renderer Invoices uses for print/download) on its own page. Nothing is
// created, changed or stored: it only reads invoices already in the store,
// which Supabase RLS has already limited to what this user may see.
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { FileDown, Loader2, ShieldOff } from "lucide-react";
import { useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { useAuth } from "../AuthContext";
import { InvoiceDocContent } from "../lib/documentRenderers";
import {
  consolidatedPrintHtml,
  invoiceGst,
  invoiceYears,
  invoicesInMonth,
  totalsOf,
} from "../lib/monthlyInvoices";
import {
  invoiceProjectNames,
  invoiceReferenceSummary,
} from "../lib/projectCommercial";
import { canView } from "../permissions";
import { useStore } from "../store";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
// Rendering is synchronous per invoice; past this many the print dialog itself
// gets slow, so ask first rather than silently freezing the tab.
const LARGE_SELECTION = 100;

const inr = (n: number) =>
  `₹${(n ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const nextFrame = () => new Promise<void>((r) => setTimeout(r, 0));

export function MonthlyInvoiceExport({
  embedded = false,
}: { embedded?: boolean } = {}) {
  const { currentUser } = useAuth();
  const { invoices, customers, projects, settings } = useStore();
  const thisYear = new Date().getFullYear();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<number | null>(null);

  const rows = useMemo(
    () => invoicesInMonth(invoices || [], year, month),
    [invoices, year, month],
  );
  const years = useMemo(
    () => invoiceYears(invoices || [], thisYear),
    [invoices, thisYear],
  );
  // Selection only ever counts invoices currently listed for this month.
  const selected = rows.filter((r) => picked.has(r.id));
  const monthTotals = totalsOf(rows);
  const selectedTotals = totalsOf(selected);
  const allChecked = rows.length > 0 && selected.length === rows.length;

  if (!canView(currentUser, "invoices")) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <ShieldOff className="h-8 w-8 text-destructive" />
        <p className="text-sm text-muted-foreground">
          You do not have permission to view invoices.
        </p>
      </div>
    );
  }

  const changeMonth = (y: number, m: number) => {
    setYear(y);
    setMonth(m);
    setPicked(new Set());
  };
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const exportSelected = async () => {
    if (selected.length === 0 || progress !== null) return;
    if (
      selected.length > LARGE_SELECTION &&
      !window.confirm(
        `${selected.length} invoices will go into one document. This can take a while and the print dialog may be slow. Continue?`,
      )
    )
      return;
    // Must open synchronously from the click, before any await, or the popup
    // blocker refuses it.
    const win = window.open("", "_blank");
    if (!win) {
      toast.error("Allow pop-ups for this site to export the PDF.");
      return;
    }
    win.document.write("<p style='font-family:Arial'>Preparing invoices…</p>");

    const container = document.createElement("div");
    container.style.cssText =
      "position:fixed;top:0;left:-9999px;width:800px;background:#fff";
    document.body.appendChild(container);
    const root = createRoot(container);
    const parts: string[] = [];
    const failed: string[] = [];
    try {
      setProgress(0);
      for (const [n, inv] of selected.entries()) {
        try {
          const docId = `monthly-export-${inv.id}`;
          flushSync(() =>
            root.render(
              <InvoiceDocContent
                id={docId}
                invoice={inv}
                customer={
                  (customers || []).find((c) => c.id === inv.customerId) ?? null
                }
                settings={settings as unknown as Record<string, string>}
              />,
            ),
          );
          const html = document.getElementById(docId)?.innerHTML;
          if (html) parts.push(html);
          else failed.push(inv.invNo);
        } catch {
          failed.push(inv.invNo);
        }
        setProgress(n + 1);
        await nextFrame(); // let the progress paint and keep the tab alive
      }
    } finally {
      root.unmount();
      container.remove();
      setProgress(null);
    }

    if (parts.length === 0) {
      win.close();
      toast.error("None of the selected invoices could be rendered.");
      return;
    }
    win.document.open();
    win.document.write(
      consolidatedPrintHtml(parts, `Invoices ${MONTHS[month - 1]} ${year}`),
    );
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 400);
    if (failed.length)
      toast.warning(
        `${parts.length} exported. Could not render: ${failed.join(", ")}`,
      );
    else
      toast.success(
        `${parts.length} invoice${parts.length === 1 ? "" : "s"} combined — choose “Save as PDF”.`,
      );
  };

  return (
    <div className="space-y-4" data-ocid="monthly-export.page">
      <div>
        {!embedded && (
          <h1 className="text-xl font-bold">Monthly Invoice Export</h1>
        )}
        <p className="text-sm text-muted-foreground">
          Combine a month's tax invoices into one PDF. Each keeps its original
          layout on its own page; proforma invoices are not included.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs">
          Month
          <select
            className="mt-1 flex h-8 rounded-md border border-input bg-background px-2 text-sm"
            value={month}
            onChange={(e) => changeMonth(year, Number(e.target.value))}
            data-ocid="monthly-export.month"
          >
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs">
          Year
          <select
            className="mt-1 flex h-8 rounded-md border border-input bg-background px-2 text-sm"
            value={year}
            onChange={(e) => changeMonth(Number(e.target.value), month)}
            data-ocid="monthly-export.year"
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={rows.length === 0}
            onClick={() => setPicked(new Set(rows.map((r) => r.id)))}
            data-ocid="monthly-export.select_all"
          >
            Select all
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={selected.length === 0}
            onClick={() => setPicked(new Set())}
            data-ocid="monthly-export.clear"
          >
            Clear
          </Button>
        </div>
        <div
          className="ml-auto text-right text-sm"
          data-ocid="monthly-export.summary"
        >
          <div>
            <span className="font-medium">{selected.length}</span> of{" "}
            {rows.length} selected · {inr(selectedTotals.total)}
          </div>
          <Button
            type="button"
            size="sm"
            className="mt-1"
            disabled={selected.length === 0 || progress !== null}
            onClick={exportSelected}
            data-ocid="monthly-export.export"
          >
            {progress !== null ? (
              <>
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                {progress} / {selected.length}
              </>
            ) : (
              <>
                <FileDown className="mr-1 h-4 w-4" /> Export Selected Invoices
                as PDF
              </>
            )}
          </Button>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-lg border bg-muted/20 py-16 text-center text-sm text-muted-foreground">
          No tax invoices in {MONTHS[month - 1]} {year}.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table data-ocid="monthly-export.table">
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">
                  <Checkbox
                    checked={allChecked}
                    onCheckedChange={(v) =>
                      setPicked(v ? new Set(rows.map((r) => r.id)) : new Set())
                    }
                    aria-label="Select all invoices"
                  />
                </TableHead>
                <TableHead>Invoice No.</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Customer PO / Ref</TableHead>
                <TableHead>Project</TableHead>
                <TableHead className="text-right">Taxable</TableHead>
                <TableHead className="text-right">GST</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((inv) => (
                <TableRow
                  key={inv.id}
                  data-state={picked.has(inv.id) ? "selected" : undefined}
                  data-ocid="monthly-export.row"
                >
                  <TableCell>
                    <Checkbox
                      checked={picked.has(inv.id)}
                      onCheckedChange={() => toggle(inv.id)}
                      aria-label={`Select ${inv.invNo}`}
                    />
                  </TableCell>
                  <TableCell className="font-mono font-medium">
                    {inv.invNo}
                  </TableCell>
                  <TableCell>{inv.invoiceDate}</TableCell>
                  <TableCell>
                    {(customers || []).find((c) => c.id === inv.customerId)
                      ?.name || "—"}
                  </TableCell>
                  <TableCell className="max-w-48 truncate text-xs">
                    {invoiceReferenceSummary(inv) || "—"}
                  </TableCell>
                  <TableCell>
                    {invoiceProjectNames(inv, projects || []).join(", ") || "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {inr(inv.subtotal)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {inr(invoiceGst(inv))}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {inr(inv.totalAmount)}
                  </TableCell>
                  <TableCell>{inv.status}</TableCell>
                </TableRow>
              ))}
              <TableRow className="bg-muted/40 font-semibold">
                <TableCell />
                <TableCell colSpan={5}>
                  {MONTHS[month - 1]} {year} — {rows.length} invoice
                  {rows.length !== 1 ? "s" : ""}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {inr(monthTotals.taxable)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {inr(monthTotals.gst)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {inr(monthTotals.total)}
                </TableCell>
                <TableCell />
              </TableRow>
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
