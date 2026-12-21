// ShareDoc builders for the rendered business documents. They reuse the SAME renderers as Print and
// Download (lib/documentRenderers.tsx), so the shared PDF is the approved layout.
import { useStore } from "@/store";
import type {
  CompanyPO,
  Customer,
  DeliveryChallan,
  Invoice,
  Project,
  Quotation,
} from "@/types";
import {
  ChallanDocContent,
  CompanyPODocContent,
  InvoiceDocContent,
  QuotationDocContent,
} from "../documentRenderers";
import { contactsFrom, renderedShareDoc } from "./docs";
import type { ShareDoc } from "./shareApi";

type Settings = Record<string, string>;
const rupees = (n?: number) =>
  n === undefined
    ? undefined
    : `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function invoiceShareDoc(
  inv: Invoice,
  customer: Customer | null,
  settings: Settings,
): ShareDoc {
  return renderedShareDoc({
    type: "invoice",
    id: inv.id,
    number: inv.invNo,
    customerName: customer?.name,
    amountText: rupees(inv.totalAmount),
    contacts: contactsFrom([customer], [inv.selectedEmail]),
    element: () => (
      <InvoiceDocContent
        id="share-doc"
        invoice={inv}
        customer={customer}
        settings={settings}
      />
    ),
  });
}

export function quotationShareDoc(
  q: Quotation,
  customer: Customer | null,
  settings: Settings,
  revision?: number,
): ShareDoc {
  return renderedShareDoc({
    type: "quotation",
    id: q.id,
    number: q.qtNo,
    fileNumber: revision && revision > 1 ? `${q.qtNo}-REV${revision}` : q.qtNo,
    customerName: customer?.name,
    amountText: rupees(q.totalAmount),
    contacts: contactsFrom([customer]),
    element: () => (
      <QuotationDocContent
        id="share-doc"
        quotation={q}
        customer={customer}
        settings={settings}
      />
    ),
  });
}

export function challanShareDoc(
  dc: DeliveryChallan,
  customer: Customer | null,
  projects: Project[],
  settings: Settings,
): ShareDoc {
  return renderedShareDoc({
    type: "delivery_challan",
    id: dc.id,
    number: dc.dcNo,
    label: "Delivery-Challan",
    customerName: customer?.name,
    contacts: contactsFrom([customer]),
    element: () => (
      <ChallanDocContent
        id="share-doc"
        challan={dc}
        customer={customer}
        projects={projects}
        settings={settings}
      />
    ),
  });
}

export function companyPOShareDoc(po: CompanyPO, settings: Settings): ShareDoc {
  const vendor = useStore.getState().vendors?.find((v) => v.id === po.vendorId);
  return renderedShareDoc({
    type: "company_po",
    id: po.id,
    number: po.cpoNumber,
    label: "Purchase-Order",
    customerName: po.vendorName,
    amountText: rupees(po.grandTotal),
    contacts: contactsFrom([
      vendor ? { name: vendor.name, email: vendor.email } : null,
    ]),
    element: () => (
      <CompanyPODocContent id="share-doc" po={po} settings={settings} />
    ),
  });
}
