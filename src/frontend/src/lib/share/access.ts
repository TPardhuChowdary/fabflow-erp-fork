// Client-side mirror of the database's share_doc_module / share_allowed. The database is the real gate
// (RPCs, RLS, storage policies); this only decides which buttons to show.
import { hasPermission } from "@/permissions";
import type { ShareDocType } from "./shareApi";

type User = { role?: string; permissions?: Record<string, boolean> } | null;

export const SHARE_MODULE: Record<ShareDocType, string> = {
  invoice: "invoices",
  ewaybill: "invoices",
  quotation: "quotations",
  delivery_challan: "delivery_challans",
  company_po: "company_po",
  customer_po: "projects",
  project_report: "projects",
  payment_receipt: "payments",
  statement: "ledger",
  drawing: "drawing_editor",
  export_report: "export_engine",
  inspection_report: "inspection_sheets",
};

// Which of share/download/print/export each module actually defines (the rest fall back to 'view').
const ACTIONS: Record<string, string[]> = {
  company_po: ["download", "print", "share"],
  delivery_challans: ["download", "print", "share"],
  invoices: ["download", "print", "share"],
  quotations: ["download", "print", "share"],
  export_engine: ["download", "print"],
  ledger: ["export", "print"],
  drawing_editor: ["export"],
  inspection_sheets: ["print"],
};

export type ShareAction = "share" | "download" | "print";

export function requiredAction(module: string, wanted: ShareAction): string {
  const has = ACTIONS[module] ?? [];
  if (has.includes(wanted)) return wanted;
  if (wanted !== "share" && has.includes("export")) return "export";
  return "view";
}

export function canDoOnDoc(
  user: User,
  type: ShareDocType,
  wanted: ShareAction,
): boolean {
  const m = SHARE_MODULE[type];
  return hasPermission(user, `${m}.${requiredAction(m, wanted)}`);
}

export interface ShareAccess {
  download: boolean;
  print: boolean;
  /** WhatsApp / native share */
  share: boolean;
  link: boolean;
  email: boolean;
  history: boolean;
}

export function shareAccess(user: User, type: ShareDocType): ShareAccess {
  const share = canDoOnDoc(user, type, "share");
  return {
    download: canDoOnDoc(user, type, "download"),
    print: canDoOnDoc(user, type, "print"),
    share,
    link: share && hasPermission(user, "document_sharing.link_create"),
    email: share && hasPermission(user, "email.send"),
    history: hasPermission(user, "document_sharing.history_view"),
  };
}
