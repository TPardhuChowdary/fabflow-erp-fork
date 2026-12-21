// Shared PDF helpers: one pipeline for Download, email attachments, native
// share, secure links and the "download & open WhatsApp" fallback.
import { createElement } from "react";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { htmlToPdf } from "./pdf/domToPdf";

export interface PdfFile {
  blob: Blob;
  fileName: string;
  pages: number;
}

export function ensurePdfName(fileName: string): string {
  return /\.pdf$/i.test(fileName) ? fileName : `${fileName}.pdf`;
}

/** "Invoice_INV-2026-001.pdf": document type + reference number, filesystem-safe. */
export function pdfFileName(label: string, reference: string): string {
  const safe = (s: string) =>
    s.replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "");
  return `${safe(label)}_${safe(reference) || "document"}.pdf`;
}

export async function htmlToPdfFile(
  html: string,
  fileName: string,
): Promise<PdfFile> {
  const name = ensurePdfName(fileName);
  const { blob, pages } = await htmlToPdf(html, name.replace(/\.pdf$/i, ""));
  return { blob, fileName: name, pages };
}

/** Renders a React element offscreen and returns its inner HTML (what Print uses). */
export function renderToHtml(node: ReactElement): string {
  const container = document.createElement("div");
  container.style.cssText =
    "position:fixed;top:0;left:-9999px;width:800px;background:#fff;";
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    flushSync(() => root.render(createElement("div", { id: "pdf-src" }, node)));
    // the document renderers wrap their content in one root div; Print uses its innerHTML
    const first = container.firstElementChild
      ?.firstElementChild as HTMLElement | null;
    const html =
      (first ?? (container.firstElementChild as HTMLElement | null))
        ?.innerHTML ?? "";
    // flushSync is skipped when React is mid-commit (e.g. called from an effect): never turn that into a blank PDF.
    if (!html.trim()) throw new Error("The document rendered empty.");
    return html;
  } finally {
    root.unmount();
    container.remove();
  }
}

export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function downloadHtmlAsPdf(
  html: string,
  fileName: string,
): Promise<void> {
  try {
    const file = await htmlToPdfFile(html, fileName);
    saveBlob(file.blob, file.fileName);
  } catch (e) {
    console.error("PDF generation failed", e);
    toast.error("Could not create the PDF. Please try again.");
  }
}
