import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { poLineView, sumByPoItem } from "../lib/poLines";
import {
  type PoItemBalance,
  getPoItemBalancesRemote,
} from "../lib/purchaseOrdersApi";
import { categoryLabel } from "../lib/workSpecs";
import { useStore } from "../store";
import {
  type InvLineItem,
  type InvoicePurchaseOrder,
  type MasterPO,
  REFERENCE_TYPES,
  type ReferenceType,
} from "../types";

/** Ordered / invoiced / remaining per Customer PO line, read from the
 * database (get_po_item_balances) whenever the linked POs or `refreshKey`
 * change. Never computed from a client counter. */
export function usePoBalances(masterPoIds: string[], refreshKey: unknown) {
  const [balances, setBalances] = useState<Record<string, PoItemBalance>>({});
  const idsKey = masterPoIds.join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on idsKey/refreshKey on purpose
  useEffect(() => {
    let cancelled = false;
    if (masterPoIds.length === 0) {
      setBalances({});
      return;
    }
    Promise.all(masterPoIds.map((id) => getPoItemBalancesRemote(id))).then(
      (results) => {
        if (cancelled) return;
        const merged: Record<string, PoItemBalance> = {};
        for (const r of results)
          if (r.status === "success" && r.data) Object.assign(merged, r.data);
        setBalances(merged);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [idsKey, refreshKey]);
  return balances;
}

interface Props {
  references: InvoicePurchaseOrder[];
  lineItems: InvLineItem[];
  customerId: string;
  masterPOs: MasterPO[];
  /** What the invoice being edited already has saved per PO line. */
  ownSaved: Record<string, number>;
  balances: Record<string, PoItemBalance>;
  onChange: (patch: {
    purchaseOrders?: InvoicePurchaseOrder[];
    lineItems?: InvLineItem[];
    projectId?: string;
  }) => void;
}

const selectCls =
  "h-8 rounded-md border border-input bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

const isBlankLine = (li: InvLineItem) =>
  !li.desc && !li.masterPoItemId && !li.amount && !li.rate;

export function InvoiceReferences({
  references,
  lineItems,
  customerId,
  masterPOs,
  ownSaved,
  balances,
  onChange,
}: Props) {
  const patchRef = (idx: number, patch: Partial<InvoicePurchaseOrder>) =>
    onChange({
      purchaseOrders: references.map((r, i) =>
        i === idx ? { ...r, ...patch } : r,
      ),
    });

  const available = masterPOs.filter(
    (po) =>
      po.customerId === customerId &&
      !references.some((r) => r.masterPoId === po.id),
  );

  const addCustomerPo = (poId: string) => {
    const po = masterPOs.find((p) => p.id === poId);
    if (!po) return;
    onChange({
      purchaseOrders: [
        ...references,
        {
          id: crypto.randomUUID(),
          poNumber: po.poNumber,
          poDate: po.poDate,
          refType: "Purchase Order",
          masterPoId: po.id,
        },
      ],
      projectId: po.projectId,
    });
  };

  const removeRef = (idx: number) => {
    const r = references[idx];
    const po = r.masterPoId
      ? masterPOs.find((p) => p.id === r.masterPoId)
      : undefined;
    const itemIds = new Set((po?.items ?? []).map((i) => i.id));
    onChange({
      purchaseOrders: references.filter((_, i) => i !== idx),
      // Removing the PO stops billing against it: unlink (not delete) its
      // lines so their quantity is released and the text stays editable.
      ...(itemIds.size > 0
        ? {
            lineItems: lineItems.map((li) =>
              li.masterPoItemId && itemIds.has(li.masterPoItemId)
                ? { ...li, masterPoItemId: undefined }
                : li,
            ),
          }
        : {}),
    });
  };

  const addLine = (po: MasterPO, itemId: string, remaining: number) => {
    const it = po.items?.find((i) => i.id === itemId);
    if (!it) return;
    const project = useStore
      .getState()
      .projects.find((x) => x.id === (it.projectId ?? po.projectId));
    const line: InvLineItem = {
      desc: it.description,
      secondaryDesc: (project && categoryLabel(project)) || undefined,
      hsn: it.hsn ?? "",
      qty: remaining,
      rate: it.unitPrice,
      amount: remaining * it.unitPrice,
      projectId: it.projectId ?? po.projectId,
      masterPoItemId: it.id,
    };
    const base =
      lineItems.length === 1 && isBlankLine(lineItems[0]) ? [] : lineItems;
    onChange({ lineItems: [...base, line] });
  };

  const current = sumByPoItem(lineItems);
  const linkedPOs = references
    .map((r) => masterPOs.find((p) => p.id === r.masterPoId))
    .filter((p): p is MasterPO => !!p && (p.items?.length ?? 0) > 0);

  return (
    <div className="col-span-3 space-y-2" data-ocid="invoices.form.references">
      <Label className="text-xs">
        Customer References{" "}
        <span className="font-normal text-muted-foreground">
          (PO / Order No. / Work Order … exactly as the customer wrote it —
          separate from FabFlow's invoice number, Invoice Date and Due Date)
        </span>
      </Label>

      <div className="space-y-1.5">
        {references.length === 0 && (
          <p className="text-xs italic text-muted-foreground">
            No customer references added.
          </p>
        )}
        {references.map((r, idx) => {
          const linked = !!r.masterPoId;
          return (
            <div key={r.id} className="flex flex-wrap items-center gap-2">
              <select
                className={selectCls}
                aria-label="Reference type"
                disabled={linked}
                value={r.refType ?? "Purchase Order"}
                onChange={(e) =>
                  patchRef(idx, { refType: e.target.value as ReferenceType })
                }
                data-ocid={`invoices.form.po.${idx}.type`}
              >
                {REFERENCE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              {r.refType === "Other" && (
                <Input
                  className="h-8 w-36 text-sm"
                  placeholder="Label, e.g. Indent No."
                  value={r.refLabel ?? ""}
                  onChange={(e) => patchRef(idx, { refLabel: e.target.value })}
                  data-ocid={`invoices.form.po.${idx}.label`}
                />
              )}
              <Input
                data-ocid={`invoices.form.po.${idx}.number`}
                className="h-8 min-w-40 flex-1 text-sm"
                placeholder="Customer reference (exact format)"
                readOnly={linked}
                value={r.poNumber}
                onChange={(e) => patchRef(idx, { poNumber: e.target.value })}
              />
              <Input
                data-ocid={`invoices.form.po.${idx}.date`}
                type="date"
                className="h-8 w-40 shrink-0 text-sm"
                aria-label="Reference date (PO Date)"
                title="PO Date"
                readOnly={linked}
                value={r.poDate ?? ""}
                onChange={(e) => patchRef(idx, { poDate: e.target.value })}
              />
              {linked && (
                <Badge variant="outline" className="text-[10px]">
                  Customer PO
                </Badge>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                onClick={() => removeRef(idx)}
                aria-label="Remove reference"
                data-ocid={`invoices.form.po.${idx}.remove`}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${selectCls} max-w-72`}
          aria-label="Add from Customer POs"
          value=""
          disabled={!customerId || available.length === 0}
          onChange={(e) => e.target.value && addCustomerPo(e.target.value)}
          data-ocid="invoices.form.po.pick"
        >
          <option value="">
            {!customerId
              ? "Select a customer first"
              : available.length === 0
                ? "No other Customer POs for this customer"
                : "Add from Customer POs…"}
          </option>
          {available.map((po) => (
            <option key={po.id} value={po.id}>
              {po.poNumber}
              {po.poDate ? ` · ${po.poDate}` : ""}
              {po.items?.length
                ? ` · ${po.items.length} line${po.items.length === 1 ? "" : "s"}`
                : ""}
              {po.quotationId ? "" : " · no quotation"}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 text-xs"
          onClick={() =>
            onChange({
              purchaseOrders: [
                ...references,
                {
                  id: crypto.randomUUID(),
                  poNumber: "",
                  poDate: "",
                  refType: "Purchase Order",
                },
              ],
            })
          }
          data-ocid="invoices.form.po.add"
        >
          <Plus className="mr-1 h-3.5 w-3.5" /> Add reference
        </Button>
      </div>

      {linkedPOs.map((po) => (
        <div
          key={po.id}
          className="overflow-x-auto rounded border"
          data-ocid={`invoices.form.polines.${po.id}`}
        >
          <p className="border-b bg-muted/40 px-2 py-1 text-xs font-semibold">
            Customer PO {po.poNumber} — lines
          </p>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="px-2 py-1 font-medium">Item</th>
                <th className="px-2 py-1 text-right font-medium">Ordered</th>
                <th className="px-2 py-1 text-right font-medium">
                  Previously invoiced
                </th>
                <th className="px-2 py-1 text-right font-medium">Remaining</th>
                <th className="px-2 py-1 text-right font-medium">
                  This invoice
                </th>
                <th className="px-2 py-1" />
              </tr>
            </thead>
            <tbody>
              {(po.items ?? []).map((it) => {
                const b = balances[it.id];
                const v = b
                  ? poLineView(
                      b.ordered,
                      b.invoiced,
                      ownSaved[it.id] ?? 0,
                      current[it.id] ?? 0,
                    )
                  : null;
                return (
                  <tr key={it.id} className="border-t">
                    <td className="px-2 py-1">{it.description}</td>
                    <td className="px-2 py-1 text-right tabular-nums">
                      {it.quantity}
                    </td>
                    <td className="px-2 py-1 text-right tabular-nums">
                      {v ? v.previous : "…"}
                    </td>
                    <td className="px-2 py-1 text-right tabular-nums">
                      {v ? v.remaining : "…"}
                    </td>
                    <td
                      className={`px-2 py-1 text-right tabular-nums ${v?.over ? "font-semibold text-destructive" : ""}`}
                    >
                      {v ? v.current : "…"}
                      {v?.over ? " — exceeds remaining" : ""}
                    </td>
                    <td className="px-2 py-1 text-right">
                      {v && v.current === 0 && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 text-[11px]"
                          disabled={v.remaining <= 0}
                          onClick={() => addLine(po, it.id, v.remaining)}
                          data-ocid={`invoices.form.polines.add.${it.id}`}
                        >
                          {v.remaining <= 0
                            ? "Fully invoiced"
                            : "Add to invoice"}
                        </Button>
                      )}
                      {v && v.current > 0 && (
                        <span className="text-muted-foreground">Added</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
