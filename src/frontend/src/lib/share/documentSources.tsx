// Browser side: turn "document X" into the same ShareDoc the Share button uses.
import { LedgerDocContent } from "@/components/LedgerDocContent";
import { consolidatedReport } from "@/components/ProjectStructureCards";
import { todayIST } from "@/lib/businessDate";
import * as hydration from "@/lib/hydration";
import {
  buildCustomerLedgerEntries,
  buildVendorLedgerEntries,
  computeLedger,
  resolveDateRange,
} from "@/lib/ledger";
import { descendantIds } from "@/lib/projectHierarchy";
import { useStore } from "@/store";
import {
  challanShareDoc,
  companyPOShareDoc,
  invoiceShareDoc,
  quotationShareDoc,
} from "./builders";
import { renderedShareDoc } from "./docs";
import type { ShareDoc, ShareDocType } from "./shareApi";

// what a printed document is drawn from
const PRINTED_DATA = [
  "Customers",
  "Vendors",
  "Invoices",
  "Payments",
  "Quotations",
  "DeliveryChallans",
  "CompanyPOs",
  "Payables",
  "PayablePayments",
  "Projects",
];

/** Read it all again: this tab may have been open for hours. */
export async function refreshDocumentData(): Promise<void> {
  const load = hydration as unknown as Record<
    string,
    () => Promise<{ status: string; data?: unknown }>
  >;
  const sets = [
    ...PRINTED_DATA.map((n) => [n, `set${n}FromServer`]),
    ["CompanySettings", "setCompanySettingsFromServer"],
  ];
  await Promise.all(
    sets.map(async ([name, setter]) => {
      const r = await load[`hydrate${name}`]();
      if (r.status !== "success" || r.data === undefined)
        throw new Error(`Could not read ${name} again`);
      (useStore.getState() as unknown as Record<string, (d: unknown) => void>)[
        setter
      ](r.data);
    }),
  );
}

export function shareDocFor(
  type: ShareDocType,
  id: string,
  params: Record<string, string>,
): ShareDoc {
  const s = useStore.getState();
  const settings = s.settings as unknown as Record<string, string>;
  const customer = (cid?: string) =>
    s.customers.find((c) => c.id === cid) ?? null;
  const missing = () => new Error("The document was not found.");

  if (type === "invoice") {
    const inv = s.invoices.find((r) => r.id === id);
    if (!inv) throw missing();
    return invoiceShareDoc(inv, customer(inv.customerId), settings);
  }
  if (type === "quotation") {
    const q = s.quotations.find((r) => r.id === id);
    if (!q) throw missing();
    // the current revision, as the Quotations page picks it
    const own = (s.quotationRevisions ?? []).filter(
      (r) => r.quotationId === id,
    );
    const revision = (
      own.find((r) => r.isCurrent) ??
      own.sort((a, b) => b.revisionNumber - a.revisionNumber)[0]
    )?.revisionNumber;
    return quotationShareDoc(q, customer(q.customerId), settings, revision);
  }
  if (type === "delivery_challan") {
    const dc = s.deliveryChallans.find((r) => r.id === id);
    if (!dc) throw missing();
    return challanShareDoc(dc, customer(dc.customerId), s.projects, settings);
  }
  if (type === "company_po") {
    const po = s.companyPOs.find((r) => r.id === id);
    if (!po) throw missing();
    return companyPOShareDoc(po, settings);
  }
  if (type === "project_report") {
    const root = s.projects.find((p) => p.id === id);
    if (!root) throw missing();
    const rows = [
      root,
      ...descendantIds(root.id, s.projects).flatMap((c) =>
        s.projects.filter((p) => p.id === c),
      ),
    ];
    // no money columns: the stored PDF is readable by anyone who may share
    // project reports, including people who may not see amounts
    return renderedShareDoc({
      type,
      id,
      number: root.projectNo,
      label: "Project-Report",
      element: () => consolidatedReport(root, rows),
    });
  }
  if (type === "statement") {
    const vendor = params.accountType === "vendor";
    const account = vendor
      ? s.vendors.find((v) => v.id === id)
      : s.customers.find((c) => c.id === id);
    if (!account) throw missing();
    const entries = vendor
      ? buildVendorLedgerEntries({
          vendorId: id,
          vendorName: account.name,
          payables: s.payables,
          payablePayments: s.payablePayments,
          companyPOs: s.companyPOs,
        })
      : buildCustomerLedgerEntries({
          customerId: id,
          quotations: s.quotations,
          invoices: s.invoices,
          payments: s.payments,
        });
    const range =
      params.from || params.to
        ? resolveDateRange("custom", params.from, params.to)
        : resolveDateRange("all", "", "");
    const c = computeLedger(entries, range);
    const period =
      params.from || params.to
        ? `${params.from || "…"} to ${params.to || "…"}`
        : "All Time";
    const a = account as unknown as Record<string, string | undefined>;
    return renderedShareDoc({
      type,
      id,
      number: `${account.name} (${period})`,
      fileNumber: `${account.name}_${todayIST()}`,
      customerName: account.name,
      element: () => (
        <LedgerDocContent
          id="share-doc"
          accountType={vendor ? "Vendor" : "Customer"}
          accountLabel={account.name}
          accountDetails={{
            phone: a.phone,
            email: a.email,
            address: a.address,
            gstin: vendor ? a.gstNumber : a.gstin,
          }}
          periodLabel={period}
          openingBalance={c.openingBalance}
          closingBalance={c.closingBalance}
          totalDebit={c.totalDebit}
          totalCredit={c.totalCredit}
          outstanding={c.outstanding}
          rows={c.rows}
          settings={settings}
        />
      ),
    });
  }
  throw new Error("That kind of document cannot be made here.");
}
