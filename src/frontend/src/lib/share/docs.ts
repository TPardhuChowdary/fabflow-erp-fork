// Builders that turn a record into a ShareDoc. Each reuses the SAME renderer as Print/Download, so the
// shared PDF is the approved layout — no second template.
import type { ReactElement } from "react";
import { htmlToPdfFile, pdfFileName, renderToHtml } from "../documentPdf";
import { printHtml } from "../documentUtils";
import { loadRecordNotes } from "../recordNotes";
import {
  SHARE_DOC_LABEL,
  type ShareContact,
  type ShareDoc,
  type ShareDocType,
} from "./shareApi";

interface Rendered {
  type: ShareDocType;
  id: string;
  number: string;
  element: () => ReactElement;
  customerName?: string;
  amountText?: string;
  contacts?: ShareContact[];
  /** filename prefix, defaults to the type's label */
  label?: string;
  /** reference used in the file name when it differs from the number (e.g. quotation revision) */
  fileNumber?: string;
}

/** A document drawn by one of the React renderers (invoice, quotation, challan, PO, statement ...). */
export function renderedShareDoc(r: Rendered): ShareDoc {
  const label = r.label ?? SHARE_DOC_LABEL[r.type];
  const fileName = pdfFileName(label, r.fileNumber ?? r.number);
  return {
    type: r.type,
    id: r.id,
    number: r.number,
    title: `${SHARE_DOC_LABEL[r.type]} ${r.number}`,
    fileName,
    customerName: r.customerName,
    amountText: r.amountText,
    contacts: r.contacts,
    getFile: async () => {
      await loadRecordNotes();
      const f = await htmlToPdfFile(renderToHtml(r.element()), fileName);
      return { blob: f.blob, fileName: f.fileName };
    },
    print: () => printHtml(renderToHtml(r.element())),
  };
}

interface Stored {
  type: ShareDocType;
  id: string;
  number: string;
  fileName: string;
  /** Loads the ORIGINAL stored file (drawing, customer PO scan, E-Way Bill PDF ...): never re-generated. */
  load: () => Promise<Blob>;
  customerName?: string;
  contacts?: ShareContact[];
}

export function storedShareDoc(s: Stored): ShareDoc {
  return {
    type: s.type,
    id: s.id,
    number: s.number,
    title: `${SHARE_DOC_LABEL[s.type]} ${s.number}`,
    fileName: s.fileName,
    customerName: s.customerName,
    contacts: s.contacts,
    getFile: async () => ({ blob: await s.load(), fileName: s.fileName }),
  };
}

/** Customer/vendor email suggestions from the records the document is already linked to. */
export function contactsFrom(
  sources: Array<
    | {
        name?: string;
        emails?: Array<{ email: string }>;
        primaryEmail?: string;
        email?: string;
      }
    | null
    | undefined
  >,
  extra: Array<string | undefined> = [],
): ShareContact[] {
  const seen = new Set<string>();
  const out: ShareContact[] = [];
  const add = (name: string, email?: string) => {
    const e = email?.trim();
    if (!e || seen.has(e.toLowerCase())) return;
    seen.add(e.toLowerCase());
    out.push({ name, email: e });
  };
  for (const s of sources) {
    if (!s) continue;
    add(s.name ?? "", s.primaryEmail);
    for (const e of s.emails ?? []) add(s.name ?? "", e.email);
    add(s.name ?? "", s.email);
  }
  for (const e of extra) add("", e);
  return out;
}

/** The bytes behind a stored attachment reference (a data: URI or a signed URL). */
export async function refToBlob(ref: string): Promise<Blob> {
  const res = await fetch(ref);
  if (!res.ok) throw new Error("The stored file could not be read.");
  return res.blob();
}

/** A report that is already built as an HTML string (Export Engine): converted to a real PDF like the others. */
export function htmlShareDoc(r: {
  type: ShareDocType;
  id: string;
  number: string;
  label?: string;
  html: () => string;
  customerName?: string;
}): ShareDoc {
  const fileName = pdfFileName(r.label ?? SHARE_DOC_LABEL[r.type], r.number);
  return {
    type: r.type,
    id: r.id,
    number: r.number,
    title: `${SHARE_DOC_LABEL[r.type]} ${r.number}`,
    fileName,
    customerName: r.customerName,
    getFile: async () => {
      const f = await htmlToPdfFile(r.html(), fileName);
      return { blob: f.blob, fileName: f.fileName };
    },
  };
}
