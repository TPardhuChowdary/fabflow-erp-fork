// Supabase calls behind the Share dialog. Permissions are enforced by the database (RPCs / RLS /
// storage policies); the UI only mirrors them. Nothing here records a channel as "sent" — history
// status is derived server-side from the real email send or link row.
import { getSupabase, supabasePublicUrl } from "@/lib/supabaseClient";
import { MAX_EMAIL_ATTACHMENT_BYTES } from "./capabilities";

export type ShareDocType =
  | "invoice"
  | "quotation"
  | "delivery_challan"
  | "company_po"
  | "customer_po"
  | "ewaybill"
  | "statement"
  | "drawing"
  | "project_report"
  | "payment_receipt"
  | "export_report"
  | "inspection_report";

export const SHARE_DOC_LABEL: Record<ShareDocType, string> = {
  invoice: "Invoice",
  quotation: "Quotation",
  delivery_challan: "Delivery Challan",
  company_po: "Purchase Order",
  customer_po: "Customer PO",
  ewaybill: "E-Way Bill",
  statement: "Statement",
  drawing: "Drawing",
  project_report: "Project Report",
  payment_receipt: "Payment Receipt",
  export_report: "Report",
  inspection_report: "Inspection Report",
};

export interface ShareFile {
  blob: Blob;
  fileName: string;
}

export interface ShareContact {
  name: string;
  email: string;
}

export interface ShareDoc {
  type: ShareDocType;
  id: string;
  number: string;
  /** e.g. "Invoice INV-2026-001" */
  title: string;
  fileName: string;
  /** Produces the file to share: a freshly generated PDF, or the original stored file. */
  getFile: () => Promise<ShareFile>;
  /** Only documents with a print layout. */
  print?: () => void | Promise<void>;
  customerName?: string;
  amountText?: string;
  contacts?: ShareContact[];
}

export type ShareMethod =
  | "whatsapp_link"
  | "whatsapp_pdf"
  | "whatsapp_download"
  | "native"
  | "email"
  | "email_reply"
  | "email_forward"
  | "download"
  | "print"
  | "reminder_whatsapp"
  | "reminder_email";

export type HistoryStatus =
  | "share_initiated"
  | "link_created"
  | "link_revoked"
  | "link_expired"
  | "draft"
  | "sending"
  | "sent"
  | "failed"
  | "unknown";

export const HISTORY_STATUS_LABEL: Record<HistoryStatus, string> = {
  share_initiated: "Share Initiated",
  link_created: "Link Created",
  link_revoked: "Link Revoked",
  link_expired: "Link Expired",
  draft: "Draft",
  sending: "Sending",
  sent: "Sent",
  failed: "Failed",
  unknown: "Unknown – needs review",
};

export interface ShareHistoryRow {
  id: string;
  docType: ShareDocType;
  docId: string;
  docNumber?: string;
  method: string;
  status: HistoryStatus;
  createdAt: string;
  createdByName?: string;
  recipient?: string;
  fileName?: string;
  attachments: { filename?: string; sizeBytes?: number }[];
  emailTo?: string[];
  emailCc?: string[];
  emailBcc?: string[];
  emailSubject?: string;
  emailError?: string;
  sharedLinkId?: string;
  linkExpiresAt?: string;
  linkAccessCount?: number;
}

function friendly(error: { message: string; code?: string }): Error {
  if (error.code === "42501" || /permission/i.test(error.message))
    return new Error("You don't have permission to do this.");
  return new Error(error.message);
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await blob.arrayBuffer(),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export interface SecureLink {
  id: string;
  url: string;
  expiresAt: string;
}

/** Reserves a link, uploads the exact PDF snapshot, and returns the public URL (token shown once). */
export async function createSecureLink(
  doc: ShareDoc,
  file: ShareFile,
  expiryDays?: number,
): Promise<SecureLink> {
  if (file.blob.size > MAX_EMAIL_ATTACHMENT_BYTES)
    throw new Error("This file is too large to share as a link (20 MB limit).");
  const supa = getSupabase();
  const contentType = file.blob.type || "application/pdf";
  const { data, error } = await supa.rpc("create_shared_link", {
    p_doc_type: doc.type,
    p_doc_id: doc.id,
    p_doc_number: doc.number,
    p_file_name: file.fileName,
    p_content_type: contentType,
    p_size_bytes: file.blob.size,
    p_sha256: await sha256Hex(file.blob),
    p_expiry_days: expiryDays ?? null,
  });
  if (error) throw friendly(error);
  const link = data as {
    id: string;
    token: string;
    storage_path: string;
    expires_at: string;
  };
  const up = await supa.storage
    .from("shared-documents")
    .upload(link.storage_path, file.blob, { contentType, upsert: false });
  if (up.error) {
    // don't leave a live link that points at nothing
    await supa.rpc("revoke_shared_link", { p_id: link.id });
    throw new Error(`Could not store the document: ${up.error.message}`);
  }
  return {
    id: link.id,
    url: `${supabasePublicUrl}/functions/v1/share-link?t=${link.token}`,
    expiresAt: link.expires_at,
  };
}

export async function revokeSecureLink(id: string): Promise<void> {
  const { error } = await getSupabase().rpc("revoke_shared_link", { p_id: id });
  if (error) throw friendly(error);
}

/** Writes a history row. Never throws: a logging problem must not block the share itself. */
export async function recordShare(
  doc: Pick<ShareDoc, "type" | "id" | "number" | "fileName">,
  method: ShareMethod,
  extra: {
    recipient?: string;
    attachments?: unknown[];
    outboundSendId?: string;
  } = {},
): Promise<boolean> {
  try {
    const { error } = await getSupabase().rpc("record_document_share", {
      p_doc_type: doc.type,
      p_doc_id: doc.id,
      p_doc_number: doc.number,
      p_method: method,
      p_file_name: doc.fileName,
      p_recipient: extra.recipient ?? null,
      p_attachments: extra.attachments ?? [],
      p_outbound_send_id: extra.outboundSendId ?? null,
    });
    if (error) console.warn("share history not recorded:", error.message);
    return !error;
  } catch (e) {
    console.warn("share history not recorded:", e);
    return false;
  }
}

interface HistoryRow {
  id: string;
  doc_type: ShareDocType;
  doc_id: string;
  doc_number: string | null;
  method: string;
  status: HistoryStatus;
  created_at: string;
  created_by_name: string | null;
  recipient: string | null;
  file_name: string | null;
  attachments: { filename?: string; sizeBytes?: number }[] | null;
  email_to: string[] | null;
  email_cc: string[] | null;
  email_bcc: string[] | null;
  email_subject: string | null;
  email_error: string | null;
  shared_link_id: string | null;
  link_expires_at: string | null;
  link_access_count: number | null;
}

/** History for one or more documents, newest first. */
export async function listShareHistory(
  docs: Pick<ShareDoc, "type" | "id">[],
): Promise<ShareHistoryRow[]> {
  if (docs.length === 0) return [];
  const supa = getSupabase();
  const ids = [...new Set(docs.map((d) => d.id))];
  const { data, error } = await supa
    .from("document_share_history")
    .select("*")
    .in("doc_id", ids)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw friendly(error);
  const types = new Set(docs.map((d) => `${d.type}:${d.id}`));
  return ((data ?? []) as HistoryRow[])
    .filter((r) => types.has(`${r.doc_type}:${r.doc_id}`))
    .map((r) => ({
      id: r.id,
      docType: r.doc_type,
      docId: r.doc_id,
      docNumber: r.doc_number ?? undefined,
      method: r.method,
      status: r.status,
      createdAt: r.created_at,
      createdByName: r.created_by_name ?? undefined,
      recipient: r.recipient ?? undefined,
      fileName: r.file_name ?? undefined,
      attachments: r.attachments ?? [],
      emailTo: r.email_to ?? undefined,
      emailCc: r.email_cc ?? undefined,
      emailBcc: r.email_bcc ?? undefined,
      emailSubject: r.email_subject ?? undefined,
      emailError: r.email_error ?? undefined,
      sharedLinkId: r.shared_link_id ?? undefined,
      linkExpiresAt: r.link_expires_at ?? undefined,
      linkAccessCount: r.link_access_count ?? undefined,
    }));
}

// ---------------------------------------------------------------- settings & templates
export interface ShareSettings {
  linkExpiryDays: number;
  senderDefaults: Record<string, string>;
}
const DEFAULT_SETTINGS: ShareSettings = {
  linkExpiryDays: 7,
  senderDefaults: {},
};

export async function getShareSettings(): Promise<ShareSettings> {
  const { data, error } = await getSupabase()
    .from("share_settings")
    .select("link_expiry_days, sender_defaults")
    .maybeSingle();
  if (error || !data) return DEFAULT_SETTINGS;
  return {
    linkExpiryDays: data.link_expiry_days,
    senderDefaults: (data.sender_defaults ?? {}) as Record<string, string>,
  };
}

export async function saveShareSettings(s: ShareSettings): Promise<void> {
  const supa = getSupabase();
  const { data: org, error: orgErr } = await supa.rpc(
    "current_organization_id",
  );
  if (orgErr || !org) throw new Error("Could not determine your organisation.");
  const { error } = await supa.from("share_settings").upsert({
    organization_id: org,
    link_expiry_days: s.linkExpiryDays,
    sender_defaults: s.senderDefaults,
    updated_at: new Date().toISOString(),
  });
  if (error) throw friendly(error);
}

export interface CommunicationTemplate {
  id: string;
  name: string;
  docType?: string;
  subject: string;
  bodyText: string;
}

export async function listTemplates(): Promise<CommunicationTemplate[]> {
  const { data, error } = await getSupabase()
    .from("communication_templates")
    .select("id, name, doc_type, subject, body_text")
    .order("name");
  if (error) return [];
  return (data ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    docType: t.doc_type ?? undefined,
    subject: t.subject,
    bodyText: t.body_text,
  }));
}

export async function saveTemplate(
  t: Omit<CommunicationTemplate, "id">,
): Promise<void> {
  const { error } = await getSupabase()
    .from("communication_templates")
    .insert({
      name: t.name,
      doc_type: t.docType ?? null,
      subject: t.subject,
      body_text: t.bodyText,
    });
  if (error) throw friendly(error);
}

export async function deleteTemplate(id: string): Promise<void> {
  const { error } = await getSupabase()
    .from("communication_templates")
    .delete()
    .eq("id", id);
  if (error) throw friendly(error);
}

// ---------------------------------------------------------------- email attachments
let orgIdCache: string | undefined;
async function orgId(): Promise<string> {
  if (orgIdCache) return orgIdCache;
  const { data, error } = await getSupabase().rpc("current_organization_id");
  if (error || !data) throw new Error("Could not determine your organisation.");
  orgIdCache = data as string;
  return orgIdCache;
}

export interface StagedAttachment {
  type: "stored_document";
  path: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

/** Stores a file in the private bucket (own organisation's email folder) for email-send to pick up. */
export async function stageEmailAttachment(
  file: ShareFile,
): Promise<StagedAttachment> {
  const safe = file.fileName.replace(/[^A-Za-z0-9._ -]+/g, "_");
  const path = `${await orgId()}/email/${crypto.randomUUID()}/${safe}`;
  const mimeType = file.blob.type || "application/octet-stream";
  const { error } = await getSupabase()
    .storage.from("shared-documents")
    .upload(path, file.blob, { contentType: mimeType, upsert: false });
  if (error) throw new Error(`Could not attach ${safe}: ${error.message}`);
  return {
    type: "stored_document",
    path,
    filename: safe,
    mimeType,
    sizeBytes: file.blob.size,
    sha256: await sha256Hex(file.blob),
  };
}
