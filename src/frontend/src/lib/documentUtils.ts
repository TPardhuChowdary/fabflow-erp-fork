import { toast } from "sonner";
import { downloadHtmlAsPdf } from "./documentPdf";

/** Opens a print window for already-rendered document HTML (same template as printDocument). */
export function printHtml(content: string): void {
  const win = window.open("", "_blank", "width=900,height=650");
  if (!win) {
    document.body.classList.add("print-mode");
    window.print();
    document.body.classList.remove("print-mode");
    return;
  }

  win.document.write(`
    <html>
      <head>
        <title>Document</title>
        <style>
          body {
            font-family: Arial, sans-serif;
            padding: 20px;
            color: #000;
            background: #fff;
          }
          table { border-collapse: collapse; width: 100%; }
          img { max-width: 100%; height: auto; }
          @page { size: A4; margin: 15mm; }
          @media print { body { padding: 0; } }
        </style>
      </head>
      <body>${content}</body>
    </html>
  `);
  win.document.close();
  win.focus();
  setTimeout(() => {
    win.print();
  }, 500);
}

/**
 * Opens a new window with just the document content and triggers the browser print dialog.
 */
export async function printDocument(
  elementId = "document-content",
): Promise<void> {
  const element = document.getElementById(elementId);
  if (!element) {
    document.body.classList.add("print-mode");
    window.print();
    document.body.classList.remove("print-mode");
    return;
  }
  printHtml(element.innerHTML);
}

/**
 * Downloads the document as a real PDF file (no print dialog). The text is
 * real, selectable text; layout matches the Print path (see lib/pdf/).
 * The element's HTML is read synchronously, so callers may unmount it right
 * after calling this.
 */
export function handleDownload(
  elementId: string,
  fileName = "Document.pdf",
): void {
  const element = document.getElementById(elementId);
  if (!element) {
    toast.error("Document not found");
    return;
  }
  void downloadHtmlAsPdf(element.innerHTML, fileName);
}
