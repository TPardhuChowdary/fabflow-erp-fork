import { ProjectCorrespondence } from "@/components/assistant/ProjectCorrespondence";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { canDoOnDoc } from "@/lib/share/access";
import {
  challanShareDoc,
  companyPOShareDoc,
  invoiceShareDoc,
  quotationShareDoc,
} from "@/lib/share/builders";
import { contactsFrom, refToBlob, storedShareDoc } from "@/lib/share/docs";
import type { ShareDoc } from "@/lib/share/shareApi";
import { openShare } from "@/lib/share/shareStore";
import { downloadAttachment, openAttachmentPreview } from "@/lib/utils";
import {
  Download,
  ExternalLink,
  Eye,
  Link2,
  Share2,
  Unlink,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "../AuthContext";
import {
  listCompanyPoLinksRemote,
  setCompanyPoLinkRemote,
} from "../lib/companyPoProjectsApi";
import { projectFinancials } from "../lib/invoiceFinancials";
import {
  DOC_KIND_LABEL,
  type DocAccess,
  type DocKind,
  type ProjectDocRow,
  buildProjectDocuments,
} from "../lib/projectDocuments";
import { canEdit, canView } from "../permissions";
import { useStore } from "../store";
import { CompanyPOPrintView } from "./CompanyPOPrintView";
import { DeliveryChallanPrintView } from "./DeliveryChallanPrintView";
import { DesignFilePreviewDialog } from "./DesignFilePreviewDialog";
import { InvoicePrintView } from "./InvoicePrintView";
import { QuotationPrintView } from "./QuotationPrintView";
import { StatusBadge } from "./StatusBadge";

const fmt = (n: number) =>
  `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface Props {
  projectId: string;
  onViewInvoice?: (id: string) => void;
  onViewQuotation?: (id: string) => void;
  onViewJobCard?: (id: string) => void;
  onViewPurchaseOrder?: (id: string) => void;
  onViewDeliveryChallan?: (id: string) => void;
}

/** One place for everything that belongs to a project: found through real
 *  relationships only, previewed with the app's own print views, and split
 *  into whole-document value vs this project's share so nothing is counted
 *  twice. */
export function ProjectDocumentsTab({
  projectId,
  onViewInvoice,
  onViewQuotation,
  onViewJobCard,
  onViewPurchaseOrder,
  onViewDeliveryChallan,
}: Props) {
  const store = useStore();
  const { currentUser } = useAuth();
  const project = (store.projects || []).find((p) => p.id === projectId);
  const [filter, setFilter] = useState<DocKind | "all">("all");
  const [links, setLinks] = useState<Record<string, string[]>>({});
  const [linksError, setLinksError] = useState("");
  const [linkPick, setLinkPick] = useState("");
  const [preview, setPreview] = useState<ProjectDocRow | null>(null);

  const access = useMemo<DocAccess>(
    () => ({
      quotation: canView(currentUser, "quotations"),
      customerPO: canView(currentUser, "purchase_orders"),
      companyPO: canView(currentUser, "company_po"),
      invoice: canView(currentUser, "invoices"),
      ewayBill: canView(currentUser, "invoices"),
      payment: canView(currentUser, "payments"),
      deliveryChallan: canView(currentUser, "delivery_challans"),
      other: true,
    }),
    [currentUser],
  );
  const pLink = canEdit(currentUser, "company_po") && !!access.companyPO;

  const loadLinks = async () => {
    const res = await listCompanyPoLinksRemote(projectId);
    if (res.ok) {
      setLinks(res.links);
      setLinksError("");
    } else setLinksError(res.error);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload per project / permission only
  useEffect(() => {
    if (access.companyPO) void loadLinks();
  }, [projectId, access.companyPO]);

  const invoices = store.invoices || [];
  const rows = useMemo(
    () =>
      buildProjectDocuments(
        projectId,
        {
          quotations: store.quotations || [],
          invoices,
          masterPOs: store.masterPOs || [],
          companyPOs: store.companyPOs || [],
          deliveryChallans: store.deliveryChallans || [],
          payments: store.payments || [],
          jobCards: canView(currentUser, "job_cards")
            ? store.jobCards || []
            : [],
          designFiles: store.designFiles || [],
          project,
          companyPoLinks: links,
        },
        access,
      ),
    [projectId, store, invoices, project, links, currentUser, access],
  );

  const counts = rows.reduce<Record<string, number>>((a, r) => {
    a[r.kind] = (a[r.kind] ?? 0) + 1;
    return a;
  }, {});
  const shown = filter === "all" ? rows : rows.filter((r) => r.kind === filter);
  const money = access.invoice
    ? projectFinancials(invoices, projectId).totals
    : null;

  const poById = (id: string) =>
    (store.masterPOs || []).find((p) => p.id === id);
  const invById = (id: string) => invoices.find((i) => i.id === id);
  const customerOf = (id?: string) =>
    (store.customers || []).find((c) => c.id === id) ?? null;
  const fileOf = (r: ProjectDocRow) =>
    r.source === "masterPO"
      ? poById(r.id)?.files?.[0]
      : r.source === "ewayBill"
        ? invById(r.id)?.ewayBillDocument
        : undefined;
  const payFile = (r: ProjectDocRow) =>
    r.source === "payment"
      ? (store.payments || []).find((p) => p.id === r.id)?.files?.[0]
      : undefined;

  // Sharing: invoices/quotations/challans/company POs are rendered like Print; stored files are shared as they are.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const shareDocFor = (r: ProjectDocRow): ShareDoc | undefined => {
    const settings = store.settings as unknown as Record<string, string>;
    if (r.source === "invoice") {
      const i = invById(r.id);
      return i
        ? invoiceShareDoc(i, customerOf(i.customerId), settings)
        : undefined;
    }
    if (r.source === "quotation") {
      const q = (store.quotations || []).find((x) => x.id === r.id);
      return q
        ? quotationShareDoc(q, customerOf(q.customerId), settings)
        : undefined;
    }
    if (r.source === "companyPO") {
      const po = (store.companyPOs || []).find((x) => x.id === r.id);
      return po ? companyPOShareDoc(po, settings) : undefined;
    }
    if (r.source === "deliveryChallan") {
      const dc = (store.deliveryChallans || []).find((x) => x.id === r.id);
      return dc
        ? challanShareDoc(
            dc,
            customerOf(dc.customerId),
            store.projects || [],
            settings,
          )
        : undefined;
    }
    if (r.source === "masterPO") {
      const po = poById(r.id);
      const f = po?.files?.[0];
      const c = customerOf(po?.customerId);
      return f
        ? storedShareDoc({
            type: "customer_po",
            id: r.id,
            number: r.number,
            fileName: f.name || r.number,
            load: () => refToBlob(f.ref),
            customerName: c?.name,
            contacts: contactsFrom([c]),
          })
        : undefined;
    }
    if (r.source === "ewayBill") {
      const i = invById(r.id);
      const f = i?.ewayBillDocument;
      const c = customerOf(i?.customerId);
      return f
        ? storedShareDoc({
            type: "ewaybill",
            id: r.id,
            number: r.number,
            fileName: f.name || r.number,
            load: () => refToBlob(f.ref),
            customerName: c?.name,
            contacts: contactsFrom([c]),
          })
        : undefined;
    }
    if (r.source === "designFile") {
      const d = (store.designFiles || []).find((x) => x.id === r.id);
      return d
        ? storedShareDoc({
            type: "drawing",
            id: r.id,
            number: r.number,
            fileName: d.fileName,
            load: () => refToBlob(d.fileData),
          })
        : undefined;
    }
    if (r.source === "payment") {
      const f = payFile(r);
      return f
        ? storedShareDoc({
            type: "payment_receipt",
            id: r.id,
            number: r.number,
            fileName: f.name || r.number,
            load: () => refToBlob(f.url),
          })
        : undefined;
    }
    return undefined;
  };
  const canShareRow = (r: ProjectDocRow) => {
    const d = shareDocFor(r);
    return !!d && canDoOnDoc(currentUser, d.type, "share");
  };

  const doPreview = (r: ProjectDocRow) => {
    const f = fileOf(r);
    if (f) {
      if (!openAttachmentPreview(f.ref)) toast.error("File not available");
      return;
    }
    const pf = payFile(r);
    if (pf) {
      window.open(pf.url, "_blank", "noopener,noreferrer");
      return;
    }
    setPreview(r);
  };
  const doDownload = (r: ProjectDocRow) => {
    const f = fileOf(r);
    if (f) downloadAttachment(f.ref, f.name || r.number);
    else if (r.source === "designFile") {
      const d = (store.designFiles || []).find((x) => x.id === r.id);
      if (d) downloadAttachment(d.fileData, d.fileName);
    }
  };
  const doOpen = (r: ProjectDocRow) =>
    ({
      invoice: onViewInvoice,
      ewayBill: onViewInvoice,
      quotation: onViewQuotation,
      jobCard: onViewJobCard,
      masterPO: onViewPurchaseOrder,
      deliveryChallan: onViewDeliveryChallan,
    })[r.source as string]?.(r.id);
  const canOpen = (r: ProjectDocRow) =>
    !!{
      invoice: onViewInvoice,
      ewayBill: onViewInvoice,
      quotation: onViewQuotation,
      jobCard: onViewJobCard,
      masterPO: onViewPurchaseOrder,
      deliveryChallan: onViewDeliveryChallan,
    }[r.source as string];
  const canPreview = (r: ProjectDocRow) =>
    [
      "invoice",
      "quotation",
      "companyPO",
      "deliveryChallan",
      "designFile",
    ].includes(r.source) ||
    !!fileOf(r) ||
    !!payFile(r);
  const canDownload = (r: ProjectDocRow) =>
    !!fileOf(r) || r.source === "designFile";

  const setLink = async (poId: string, linked: boolean) => {
    const res = await setCompanyPoLinkRemote(poId, projectId, linked);
    if (!res.ok) toast.error(res.error);
    else {
      toast.success(linked ? "Company PO linked" : "Company PO unlinked");
      setLinkPick("");
      await loadLinks();
    }
  };
  const linkable = (store.companyPOs || []).filter(
    (po) => !links[po.id]?.includes(projectId),
  );

  return (
    <div className="space-y-4" data-ocid="project-documents.panel">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Related Documents</CardTitle>
          <p className="text-xs text-muted-foreground">
            Every document linked to this project - directly, through its line
            items, or through another document. Each appears once.
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-1.5" role="tablist">
            {(["all", ...(Object.keys(DOC_KIND_LABEL) as DocKind[])] as const)
              .filter((k) => access[k as DocKind] ?? k === "all")
              .map((k) => (
                <Button
                  key={k}
                  size="sm"
                  type="button"
                  variant={filter === k ? "default" : "outline"}
                  className="h-7 text-xs"
                  onClick={() => setFilter(k)}
                  data-ocid={`project-documents.filter.${k}`}
                >
                  {k === "all" ? "All Documents" : DOC_KIND_LABEL[k]}
                  <span className="ml-1.5 opacity-70">
                    {k === "all" ? rows.length : (counts[k] ?? 0)}
                  </span>
                </Button>
              ))}
          </div>

          {selected.size > 0 && (
            <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 p-2 text-xs">
              <span>{selected.size} selected</span>
              <Button
                size="sm"
                className="h-7"
                onClick={() => {
                  const docs = rows
                    .filter((r) => selected.has(r.key))
                    .map(shareDocFor)
                    .filter((d): d is ShareDoc => !!d);
                  if (docs.length) openShare(docs);
                }}
                data-ocid="project-documents.share_selected"
              >
                <Share2 className="w-3.5 h-3.5 mr-1" /> Share selected
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7"
                onClick={() => setSelected(new Set())}
              >
                Clear
              </Button>
            </div>
          )}

          {pLink && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-border p-2">
              <Link2 className="w-4 h-4 text-muted-foreground" />
              <span className="text-xs text-muted-foreground">
                Company POs have no project of their own - link one to this
                project:
              </span>
              <SearchableSelect
                value={linkPick}
                onChange={setLinkPick}
                options={linkable.map((po) => ({
                  value: po.id,
                  label: `${po.cpoNumber} - ${po.vendorName}`,
                }))}
                placeholder="Choose a Company PO"
                searchPlaceholder="Search Company POs"
                emptyText="No Company PO left to link."
                className="h-8 text-xs w-64"
                data-ocid="project-documents.link_po.select"
              />
              <Button
                size="sm"
                className="h-8"
                disabled={!linkPick}
                onClick={() => setLink(linkPick, true)}
                data-ocid="project-documents.link_po.button"
              >
                Link
              </Button>
            </div>
          )}
          {linksError && (
            <p className="text-xs text-destructive" role="alert">
              Company PO links could not be loaded: {linksError}
            </p>
          )}

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8">
                    <Checkbox
                      aria-label="Select all shareable documents"
                      checked={
                        shown.filter(canShareRow).length > 0 &&
                        shown
                          .filter(canShareRow)
                          .every((r) => selected.has(r.key))
                      }
                      onCheckedChange={(c) =>
                        setSelected((cur) => {
                          const n = new Set(cur);
                          for (const r of shown.filter(canShareRow))
                            c ? n.add(r.key) : n.delete(r.key);
                          return n;
                        })
                      }
                    />
                  </TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Document</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Document value</TableHead>
                  <TableHead className="text-right">This project</TableHead>
                  <TableHead className="text-right sticky right-0 bg-card md:static md:bg-transparent">
                    Actions
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((r) => (
                  <TableRow
                    key={r.key}
                    data-ocid={`project-documents.row.${r.key}`}
                  >
                    <TableCell className="w-8">
                      {canShareRow(r) && (
                        <Checkbox
                          aria-label={`Select ${r.number}`}
                          checked={selected.has(r.key)}
                          onCheckedChange={(c) =>
                            setSelected((cur) => {
                              const n = new Set(cur);
                              c ? n.add(r.key) : n.delete(r.key);
                              return n;
                            })
                          }
                        />
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {DOC_KIND_LABEL[r.kind].replace(/s$/, "")}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium text-sm">{r.number}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {[r.detail, `via ${r.via}`].filter(Boolean).join(" · ")}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm whitespace-nowrap">
                      {r.date || "-"}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={r.status} />
                    </TableCell>
                    <TableCell className="text-right text-sm tabular-nums">
                      {r.fullValue === undefined ? "-" : fmt(r.fullValue)}
                    </TableCell>
                    <TableCell className="text-right text-sm tabular-nums">
                      {r.projectValue === undefined ? (
                        <span className="text-muted-foreground">
                          {r.sharedWith > 0 && r.fullValue !== undefined
                            ? "not split"
                            : "-"}
                        </span>
                      ) : (
                        <>
                          {fmt(r.projectValue)}
                          {r.sharedWith > 0 && (
                            <Badge
                              variant="outline"
                              className="ml-1.5 text-[10px] px-1"
                            >
                              shared +{r.sharedWith}
                            </Badge>
                          )}
                        </>
                      )}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap sticky right-0 bg-card md:static md:bg-transparent">
                      {canPreview(r) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title="Preview"
                          onClick={() => doPreview(r)}
                          data-ocid={`project-documents.preview.${r.key}`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </Button>
                      )}
                      {canDownload(r) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title="Download"
                          onClick={() => doDownload(r)}
                        >
                          <Download className="w-3.5 h-3.5" />
                        </Button>
                      )}
                      {canShareRow(r) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title="Share"
                          onClick={() => {
                            const d = shareDocFor(r);
                            if (d) openShare(d);
                          }}
                          data-ocid={`project-documents.share.${r.key}`}
                        >
                          <Share2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                      {canOpen(r) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title="Open original"
                          onClick={() => doOpen(r)}
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </Button>
                      )}
                      {r.source === "companyPO" && pLink && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title="Unlink from this project"
                          onClick={() => setLink(r.id, false)}
                          data-ocid={`project-documents.unlink.${r.key}`}
                        >
                          <Unlink className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {shown.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={8}
                      className="text-center py-8 text-sm text-muted-foreground"
                      data-ocid="project-documents.empty_state"
                    >
                      No documents in this view.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>

          {money && (
            <div
              className="flex flex-wrap gap-x-6 gap-y-1 border-t border-border pt-3 text-xs"
              data-ocid="project-documents.totals"
            >
              <span className="text-muted-foreground">
                Tax invoices, this project's share:
              </span>
              <span>Revenue ex-GST {fmt(money.taxable)}</span>
              <span>GST {fmt(money.gst)}</span>
              <span>Invoiced {fmt(money.gross)}</span>
              <span>Received {fmt(money.paid)}</span>
              <span>Outstanding {fmt(money.outstanding)}</span>
            </div>
          )}
        </CardContent>
      </Card>

      {preview?.source === "invoice" && invById(preview.id) && (
        <InvoicePrintView
          invoice={invById(preview.id) ?? null}
          customer={customerOf(invById(preview.id)?.customerId)}
          open
          onClose={() => setPreview(null)}
        />
      )}
      {preview?.source === "quotation" && (
        <QuotationPrintView
          quotation={
            (store.quotations || []).find((q) => q.id === preview.id) ?? null
          }
          customer={customerOf(
            (store.quotations || []).find((q) => q.id === preview.id)
              ?.customerId,
          )}
          open
          onClose={() => setPreview(null)}
        />
      )}
      {preview?.source === "companyPO" && (
        <CompanyPOPrintView
          po={(store.companyPOs || []).find((p) => p.id === preview.id) ?? null}
          open
          onClose={() => setPreview(null)}
        />
      )}
      {preview?.source === "deliveryChallan" && (
        <DeliveryChallanPrintView
          challan={
            (store.deliveryChallans || []).find((d) => d.id === preview.id) ??
            null
          }
          customer={customerOf(
            (store.deliveryChallans || []).find((d) => d.id === preview.id)
              ?.customerId,
          )}
          projects={store.projects || []}
          open
          onClose={() => setPreview(null)}
        />
      )}
      {preview?.source === "designFile" && (
        <DesignFilePreviewDialog
          file={
            (store.designFiles || []).find((f) => f.id === preview.id) ?? null
          }
          open
          onOpenChange={(o) => !o && setPreview(null)}
          onDownload={(f) => downloadAttachment(f.fileData, f.fileName)}
        />
      )}

      <ProjectCorrespondence projectId={projectId} />
    </div>
  );
}
