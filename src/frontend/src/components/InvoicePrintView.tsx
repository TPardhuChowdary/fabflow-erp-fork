import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { X } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";

import {
  type RelatedDocument,
  getInvoiceRelatedDocumentsRemote,
} from "../lib/documentConversionApi";
import { HighlightedNotes } from "../lib/documentRenderers";
import { referenceDateLabel, referenceLabel } from "../lib/invoiceReferences";
import { effectiveInvoiceTerms } from "../lib/termsConditions";
import { useStore } from "../store";
import type { Customer, Invoice } from "../types";
import { EwayBillIndicator } from "./EwayBillIndicator";
import type { RelatedDocumentGroup } from "./RelatedDocuments";
import { RelatedDocuments } from "./RelatedDocuments";

interface Props {
  invoice: Invoice | null;
  customer: Customer | null;
  open: boolean;
  onClose: () => void;
  /** Universal cross-module linking (Master ERP Architecture, Phase 2).
   * Optional: callers that don't have anywhere to navigate to (e.g. a
   * page that only shows the print preview standalone) simply omit
   * these and the buttons don't render — never a dead/fake link. */
  onViewProject?: (projectId: string) => void;
  onViewCustomer?: (customerId: string) => void;
  /** Phase 4 — Related Documents. Same optional-callback rule as
   * onViewProject/onViewCustomer above. */
  onViewQuotation?: (quotationId: string) => void;
  onViewDeliveryChallan?: (dcId: string) => void;
}

const fmt = (n: number) => `₹${n.toLocaleString("en-IN")}`;

function amountToWords(amount: number): string {
  const ones = [
    "",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
  ];
  const tens = [
    "",
    "",
    "Twenty",
    "Thirty",
    "Forty",
    "Fifty",
    "Sixty",
    "Seventy",
    "Eighty",
    "Ninety",
  ];

  function toWords(n: number): string {
    if (n === 0) return "";
    if (n < 20) return `${ones[n]} `;
    if (n < 100)
      return `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ""} `;
    if (n < 1000)
      return `${ones[Math.floor(n / 100)]} Hundred ${toWords(n % 100)}`;
    if (n < 100000)
      return `${toWords(Math.floor(n / 1000))}Thousand ${toWords(n % 1000)}`;
    if (n < 10000000)
      return `${toWords(Math.floor(n / 100000))}Lakh ${toWords(n % 100000)}`;
    return `${toWords(Math.floor(n / 10000000))}Crore ${toWords(n % 10000000)}`;
  }

  const rupees = Math.floor(amount);
  const paise = Math.round((amount - rupees) * 100);
  let words = toWords(rupees).trim();
  if (!words) words = "Zero";
  words =
    words.charAt(0).toUpperCase() +
    words
      .slice(1)
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  if (paise > 0) {
    words += ` and ${toWords(paise).trim()} Paise`;
  }
  return `${words} Only`;
}

export function InvoicePrintView({
  invoice,
  customer,
  open,
  onClose,
  onViewProject,
  onViewCustomer,
  onViewQuotation,
  onViewDeliveryChallan,
}: Props) {
  const { settings } = useStore();

  // Phase 4 — Related Documents. Fetched fresh via the lineage tables
  // every time this preview opens on a different invoice — never
  // cached, never derived from doc numbers/customer/dates/quantities.
  // invoice.dcId (legacy single-DC field) is passed through as a
  // fallback for invoices created before the lineage tables existed —
  // see getInvoiceRelatedDocumentsRemote's own comment.
  const [relatedDocsLoading, setRelatedDocsLoading] = useState(false);
  const [relatedDocGroups, setRelatedDocGroups] = useState<
    RelatedDocumentGroup[]
  >([]);
  useEffect(() => {
    if (!open || !invoice) {
      setRelatedDocGroups([]);
      return;
    }
    let cancelled = false;
    setRelatedDocsLoading(true);
    getInvoiceRelatedDocumentsRemote(invoice.id, invoice.dcId).then((res) => {
      if (cancelled) return;
      setRelatedDocsLoading(false);
      if (res.status === "success" && res.data) {
        setRelatedDocGroups([
          { label: "Source Quotations", docs: res.data.quotations },
          {
            label: "Source Delivery Challans",
            docs: res.data.deliveryChallans,
          },
        ]);
      } else {
        setRelatedDocGroups([]);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, invoice]);

  function openRelatedDocument(doc: RelatedDocument) {
    if (doc.type === "quotation") onViewQuotation?.(doc.id);
    else if (doc.type === "delivery_challan") onViewDeliveryChallan?.(doc.id);
  }

  if (!invoice) return null;

  // Bank details: prefer company settings, fall back to per-invoice bankDetails
  const bankDetails = invoice.bankDetails;
  const bankName = settings.bankName || bankDetails?.bankName || "";
  const accountName = settings.accountName || bankDetails?.accountName || "";
  const accountNumber = settings.accountNumber || bankDetails?.accountNo || "";
  const ifscCode = settings.ifscCode || bankDetails?.ifsc || "";
  const bankBranch = settings.bankBranch || bankDetails?.branch || "";
  const terms = effectiveInvoiceTerms(
    invoice.termsAndConditions,
    settings.companyTerms,
  );
  const declaration =
    settings.companyDeclaration ||
    "We declare that this invoice shows the actual price of the goods/services described and that all particulars are true and correct.";

  // Buyer details — prefer snapshot on invoice, fall back to live customer data
  const buyerGstin = invoice.buyerGstin || customer?.gstin || "";
  const buyerAddress = invoice.buyerAddress || customer?.address || "";
  const buyerStateName = invoice.buyerStateName || customer?.stateName || "";
  const buyerStateCode = invoice.buyerStateCode || customer?.stateCode || "";

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent size="preview" data-ocid="invoice-print.dialog">
        <DialogHeader className="no-print">
          <DialogTitle className="flex items-center gap-2 flex-wrap">
            Invoice Preview
            {invoice && (
              <EwayBillIndicator
                invoiceId={invoice.id}
                totalAmount={invoice.totalAmount ?? 0}
                ewayBillDocument={invoice.ewayBillDocument}
              />
            )}
          </DialogTitle>
        </DialogHeader>

        {/* Action buttons — hidden during PDF capture */}
        <div
          id="action-buttons"
          className="hidden sm:flex gap-3 no-print justify-end mt-2 mb-2 items-center"
        >
          {onViewProject && invoice.projectId && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onViewProject(invoice.projectId as string)}
              data-ocid="invoice-print.open_project_button"
            >
              Open Project
            </Button>
          )}
          {onViewCustomer && customer && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onViewCustomer(customer.id)}
              data-ocid="invoice-print.open_customer_button"
            >
              Open Customer
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={onClose}
            className="ml-2"
            data-ocid="invoice-print.close_button"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        {/* Phase 4 — Related Documents (read-only, never printed) */}
        <div className="no-print px-1 pb-2">
          <RelatedDocuments
            loading={relatedDocsLoading}
            groups={relatedDocGroups}
            onOpen={
              onViewQuotation || onViewDeliveryChallan
                ? openRelatedDocument
                : undefined
            }
          />
        </div>

        {/* ===== PRINT AREA ===== */}
        <div
          id={`pdf-content-${invoice?.id}`}
          className="print-area bg-white text-black pb-20 sm:pb-0"
          style={{ fontFamily: "'Arial', sans-serif", fontSize: "13px" }}
        >
          <style>{`
            @media print {
              .no-print { display: none !important; }
              @page { size: A4; margin: 15mm; }
              body.print-mode > *:not(.print-area-wrapper) { display: none !important; }
              body.print-mode .print-area-wrapper { display: block !important; }
            }
          `}</style>

          {/* ===== HEADER: Seller (left) + TAX INVOICE (right) ===== */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              borderBottom: "2px solid #1a1a1a",
              paddingBottom: "12px",
              marginBottom: "14px",
            }}
          >
            {/* Seller / Company Info — logo + details */}
            <div
              style={{ display: "flex", alignItems: "flex-start", gap: "16px" }}
            >
              {settings.companyLogo && (
                <img
                  src={settings.companyLogo}
                  alt="logo"
                  style={{
                    maxHeight: "60px",
                    maxWidth: "120px",
                    objectFit: "contain",
                  }}
                />
              )}
              <div>
                <div
                  style={{
                    fontSize: "20px",
                    fontWeight: "800",
                    letterSpacing: "-0.3px",
                    color: "#111",
                  }}
                >
                  {settings.companyName || "YOUR COMPANY NAME"}
                </div>
                {settings.companyAddress && (
                  <div
                    style={{
                      fontSize: "11px",
                      color: "#555",
                      marginTop: "3px",
                    }}
                  >
                    {settings.companyAddress}
                  </div>
                )}
                {settings.companyGstin && (
                  <div style={{ fontSize: "11px", color: "#555" }}>
                    GSTIN: {settings.companyGstin}
                  </div>
                )}
                {(settings.companyStateName || settings.companyStateCode) && (
                  <div style={{ fontSize: "11px", color: "#555" }}>
                    State: {settings.companyStateName || "\u2014"}
                    {settings.companyStateCode
                      ? ` | Code: ${settings.companyStateCode}`
                      : ""}
                  </div>
                )}
                {settings.companyPhone && (
                  <div style={{ fontSize: "11px", color: "#555" }}>
                    Ph: {settings.companyPhone}
                  </div>
                )}
                {settings.companyEmail && (
                  <div style={{ fontSize: "11px", color: "#555" }}>
                    {settings.companyEmail}
                  </div>
                )}
              </div>
            </div>
            {/* Invoice Meta */}
            <div style={{ textAlign: "right" }}>
              <div
                style={{
                  fontSize: "18px",
                  fontWeight: "700",
                  color: "#1a1a1a",
                  letterSpacing: "1px",
                  textTransform: "uppercase",
                }}
              >
                {invoice.invoiceType === "proforma"
                  ? "PROFORMA INVOICE"
                  : "TAX INVOICE"}
              </div>
              <div
                style={{ fontSize: "11px", color: "#444", marginTop: "4px" }}
              >
                <strong>Invoice No:</strong> {invoice.invNo}
              </div>
              <div style={{ fontSize: "11px", color: "#444" }}>
                <strong>Date:</strong> {invoice.invoiceDate || "\u2014"}
              </div>
              {/* Invoice multi-PO feature (see chat) — every real linked
                  PO, one line each. Falls back to the legacy single
                  poNumber/poDate pair only for an invoice with neither
                  (shouldn't happen for real data post-Phase-48 backfill,
                  kept as defensive belt-and-suspenders). */}
              {invoice.purchaseOrders && invoice.purchaseOrders.length > 0
                ? invoice.purchaseOrders.map((po) => (
                    <div
                      key={po.id}
                      style={{ fontSize: "11px", color: "#444" }}
                    >
                      <strong>{referenceLabel(po)}:</strong> {po.poNumber}
                      {po.poDate && (
                        <>
                          {" | "}
                          <strong>{referenceDateLabel(po)}:</strong> {po.poDate}
                        </>
                      )}
                    </div>
                  ))
                : invoice.poNumber && (
                    <div style={{ fontSize: "11px", color: "#444" }}>
                      <strong>PO No:</strong> {invoice.poNumber}
                      {invoice.poDate && (
                        <>
                          {" | "}
                          <strong>PO Date:</strong> {invoice.poDate}
                        </>
                      )}
                    </div>
                  )}
              {invoice.deliveryVehicleNo && (
                <div style={{ fontSize: "11px", color: "#444" }}>
                  <strong>Vehicle No:</strong> {invoice.deliveryVehicleNo}
                </div>
              )}
            </div>
          </div>

          {/* ===== BILL TO + DELIVERY ===== */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "16px",
              marginBottom: "16px",
              border: "1px solid #ddd",
              borderRadius: "4px",
              overflow: "hidden",
            }}
          >
            <div
              style={{ padding: "10px 14px", borderRight: "1px solid #ddd" }}
            >
              <div
                style={{
                  fontSize: "10px",
                  fontWeight: "700",
                  color: "#777",
                  textTransform: "uppercase",
                  letterSpacing: "0.8px",
                  marginBottom: "6px",
                }}
              >
                Bill To
              </div>
              <div
                style={{ fontWeight: "700", fontSize: "13px", color: "#111" }}
              >
                {customer?.name || "\u2014"}
              </div>
              {buyerAddress && (
                <div
                  style={{
                    fontSize: "11px",
                    color: "#555",
                    marginTop: "3px",
                    lineHeight: "1.5",
                    whiteSpace: "pre-line",
                  }}
                >
                  {buyerAddress}
                </div>
              )}
              {customer?.phone && (
                <div
                  style={{ fontSize: "11px", color: "#555", marginTop: "3px" }}
                >
                  Ph: {customer.phone}
                </div>
              )}
              {buyerGstin && (
                <div
                  style={{ fontSize: "11px", color: "#555", marginTop: "2px" }}
                >
                  GSTIN: {buyerGstin}
                </div>
              )}
              {(buyerStateName || buyerStateCode) && (
                <div
                  style={{ fontSize: "11px", color: "#555", marginTop: "2px" }}
                >
                  State: {buyerStateName || "\u2014"}
                  {buyerStateCode ? ` | Code: ${buyerStateCode}` : ""}
                </div>
              )}
              {/* Additional details merged inline into Bill To */}
              {(customer?.additionalDetails || []).map((d) => (
                <div
                  key={d.key}
                  style={{ fontSize: "11px", color: "#555", marginTop: "2px" }}
                >
                  <strong>{d.key}:</strong> {d.value}
                </div>
              ))}
            </div>
            <div style={{ padding: "10px 14px" }}>
              <div
                style={{
                  fontSize: "10px",
                  fontWeight: "700",
                  color: "#777",
                  textTransform: "uppercase",
                  letterSpacing: "0.8px",
                  marginBottom: "6px",
                }}
              >
                Ship To
              </div>
              <div
                style={{ fontWeight: "700", fontSize: "13px", color: "#111" }}
              >
                {customer?.name || "\u2014"}
              </div>
              <div
                style={{
                  fontSize: "11px",
                  color: "#555",
                  marginTop: "3px",
                  lineHeight: "1.5",
                  whiteSpace: "pre-line",
                }}
              >
                {invoice.deliveryDestination || buyerAddress || "\u2014"}
              </div>
            </div>
          </div>

          {/* ===== ITEMS TABLE ===== */}
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              marginBottom: "16px",
              fontSize: "12px",
            }}
          >
            <thead>
              <tr style={{ background: "#1a1a1a", color: "#fff" }}>
                <th
                  style={{
                    padding: "8px 10px",
                    textAlign: "left",
                    width: "30px",
                  }}
                >
                  #
                </th>
                <th style={{ padding: "8px 10px", textAlign: "left" }}>
                  Description
                </th>
                <th
                  style={{
                    padding: "8px 10px",
                    textAlign: "center",
                    width: "70px",
                  }}
                >
                  HSN
                </th>
                <th
                  style={{
                    padding: "8px 10px",
                    textAlign: "right",
                    width: "50px",
                  }}
                >
                  Qty
                </th>
                <th
                  style={{
                    padding: "8px 10px",
                    textAlign: "right",
                    width: "90px",
                  }}
                >
                  Unit Price
                </th>
                <th
                  style={{
                    padding: "8px 10px",
                    textAlign: "right",
                    width: "90px",
                  }}
                >
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {(invoice.lineItems || []).length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    style={{
                      padding: "16px",
                      textAlign: "center",
                      color: "#aaa",
                      fontSize: "12px",
                    }}
                  >
                    No items
                  </td>
                </tr>
              )}
              {(invoice.lineItems || []).map((item, i) => (
                <tr
                  key={`${item.desc}-${i}`}
                  style={{
                    borderBottom: "1px solid #eee",
                    background: i % 2 === 0 ? "#fff" : "#fafafa",
                  }}
                >
                  <td style={{ padding: "7px 10px", color: "#888" }}>
                    {i + 1}
                  </td>
                  <td style={{ padding: "7px 10px" }}>{item.desc}</td>
                  <td
                    style={{
                      padding: "7px 10px",
                      textAlign: "center",
                      fontFamily: "monospace",
                      color: "#666",
                    }}
                  >
                    {item.hsn || "\u2014"}
                  </td>
                  <td style={{ padding: "7px 10px", textAlign: "right" }}>
                    {item.qty}
                  </td>
                  <td style={{ padding: "7px 10px", textAlign: "right" }}>
                    {fmt(item.rate)}
                  </td>
                  <td
                    style={{
                      padding: "7px 10px",
                      textAlign: "right",
                      fontWeight: "600",
                    }}
                  >
                    {fmt(item.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* ===== TOTALS ===== */}
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              marginBottom: "16px",
            }}
          >
            <div
              style={{
                width: "260px",
                border: "1px solid #ddd",
                borderRadius: "4px",
                overflow: "hidden",
                fontSize: "12px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  padding: "7px 12px",
                  borderBottom: "1px solid #eee",
                }}
              >
                <span style={{ color: "#666" }}>Subtotal</span>
                <span>{fmt(invoice.subtotal ?? 0)}</span>
              </div>
              {(invoice.cgstAmt ?? 0) > 0 && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    padding: "7px 12px",
                    borderBottom: "1px solid #eee",
                  }}
                >
                  <span style={{ color: "#666" }}>
                    CGST ({invoice.cgstRate}%)
                  </span>
                  <span>{fmt(invoice.cgstAmt ?? 0)}</span>
                </div>
              )}
              {(invoice.sgstAmt ?? 0) > 0 && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    padding: "7px 12px",
                    borderBottom: "1px solid #eee",
                  }}
                >
                  <span style={{ color: "#666" }}>
                    SGST ({invoice.sgstRate}%)
                  </span>
                  <span>{fmt(invoice.sgstAmt ?? 0)}</span>
                </div>
              )}
              {(invoice.igstAmt ?? 0) > 0 && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    padding: "7px 12px",
                    borderBottom: "1px solid #eee",
                  }}
                >
                  <span style={{ color: "#666" }}>
                    IGST ({invoice.igstRate}%)
                  </span>
                  <span>{fmt(invoice.igstAmt ?? 0)}</span>
                </div>
              )}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  padding: "9px 12px",
                  background: "#1a1a1a",
                  color: "#fff",
                  fontWeight: "700",
                  fontSize: "13px",
                }}
              >
                <span>Grand Total</span>
                <span>{fmt(invoice.totalAmount ?? 0)}</span>
              </div>
            </div>
          </div>

          {/* ===== AMOUNT IN WORDS ===== */}
          <div
            style={{
              border: "1px solid #ddd",
              borderRadius: "4px",
              padding: "8px 14px",
              marginBottom: "14px",
              fontSize: "12px",
            }}
          >
            <span style={{ fontWeight: "700", color: "#444" }}>
              Amount in Words:{" "}
            </span>
            <span style={{ fontStyle: "italic" }}>
              {amountToWords(invoice.totalAmount ?? 0)}
            </span>
          </div>

          <HighlightedNotes text={invoice.notes?.trim()} />

          {/* ===== BANK DETAILS + TERMS ===== */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "0",
              border: "1px solid #ddd",
              borderRadius: "4px",
              overflow: "hidden",
              marginBottom: "14px",
              fontSize: "11px",
            }}
          >
            <div
              style={{ padding: "10px 14px", borderRight: "1px solid #ddd" }}
            >
              <div
                style={{
                  fontSize: "10px",
                  fontWeight: "700",
                  color: "#777",
                  textTransform: "uppercase",
                  letterSpacing: "0.8px",
                  marginBottom: "7px",
                }}
              >
                Bank Details
              </div>
              <div style={{ lineHeight: "1.8", color: "#444" }}>
                <div>
                  <strong>Bank:</strong> {bankName || "\u2014"}
                </div>
                <div>
                  <strong>A/C Name:</strong> {accountName || "\u2014"}
                </div>
                <div>
                  <strong>A/C No:</strong> {accountNumber || "\u2014"}
                </div>
                <div>
                  <strong>IFSC:</strong> {ifscCode || "\u2014"}
                </div>
                <div>
                  <strong>Branch:</strong> {bankBranch || "\u2014"}
                </div>
              </div>
            </div>
            <div style={{ padding: "10px 14px" }}>
              <div
                style={{
                  fontSize: "10px",
                  fontWeight: "700",
                  color: "#777",
                  textTransform: "uppercase",
                  letterSpacing: "0.8px",
                  marginBottom: "7px",
                }}
              >
                Terms &amp; Conditions
              </div>
              <div
                style={{
                  color: "#555",
                  lineHeight: "1.7",
                  whiteSpace: "pre-line",
                }}
              >
                {terms}
              </div>
            </div>
          </div>

          {/* ===== DECLARATION ===== */}
          <div
            style={{
              border: "1px solid #ddd",
              borderRadius: "4px",
              padding: "8px 14px",
              marginBottom: "14px",
              fontSize: "11px",
              color: "#555",
            }}
          >
            <div
              style={{
                fontWeight: "700",
                fontSize: "10px",
                textTransform: "uppercase",
                letterSpacing: "0.5px",
                color: "#777",
                marginBottom: "4px",
              }}
            >
              Declaration
            </div>
            <div style={{ whiteSpace: "pre-line" }}>{declaration}</div>
          </div>

          {/* ===== FOOTER / SIGNATURE ===== */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-end",
              borderTop: "1px solid #ddd",
              paddingTop: "12px",
              fontSize: "11px",
              color: "#777",
            }}
          >
            <div>This is a computer generated invoice.</div>
            <div style={{ textAlign: "center" }}>
              <div
                style={{
                  marginBottom: "30px",
                  fontSize: "11px",
                  color: "#555",
                }}
              >
                For {settings.companyName || "Company"}
              </div>
              <div
                style={{
                  width: "140px",
                  borderTop: "1px solid #aaa",
                  paddingTop: "4px",
                  textAlign: "center",
                  fontSize: "10px",
                }}
              >
                Authorised Signatory
              </div>
            </div>
          </div>
        </div>

        {/* Mobile sticky bottom */}
        <div className="fixed bottom-0 left-0 right-0 flex sm:hidden bg-background border-t border-border p-3 gap-2 z-50 no-print print:hidden justify-center">
          <button
            type="button"
            onClick={onClose}
            className="flex items-center justify-center gap-2 px-4 py-3 rounded-lg border border-border text-sm font-medium min-h-[48px] text-muted-foreground"
            data-ocid="invoice-print.mobile.close_button"
          >
            <X className="w-4 h-4" /> Close
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
