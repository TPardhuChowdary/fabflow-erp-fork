import { ensurePdfName, pdfFileName } from "../documentPdf";
// Run: npx tsx src/lib/pdf/pdf.test.ts
// Pure parts of the PDF engine: page planning, glyph coverage, colour parsing, filenames.
import { generateDocumentFilename } from "../utils";
import { parseColor } from "./domToPdf";
import { isStandardGlyph, needsFallback } from "./fonts";
import { planPages } from "./pagination";

let fail = 0;
const check = (name: string, ok: boolean) => {
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
};

// ---- planPages
const rows = (n: number, h = 40, start = 100) =>
  Array.from({ length: n }, (_, i) => ({
    top: start + i * h,
    bottom: start + (i + 1) * h,
  }));
check("one page when it fits", planPages(500, 1000, rows(5)).length === 1);
const many = planPages(3000, 1000, rows(70));
check(
  "pages cover the whole height without gaps",
  many[0].top === 0 &&
    many.every((p, i) => i === 0 || p.top === many[i - 1].bottom) &&
    many[many.length - 1].bottom === 3000,
);
check(
  "no row is cut by a page edge",
  many
    .slice(0, -1)
    .every(
      (p) =>
        !rows(70).some(
          (r) => r.top < p.bottom - 0.5 && r.bottom > p.bottom + 0.5,
        ),
    ),
);
const tall = planPages(2500, 1000, [{ top: 50, bottom: 2400 }]);
check(
  "a box taller than a page is split hard, never loops",
  tall.length >= 3 && tall[0].bottom === 1000,
);
const hdr = planPages(3000, 1000, rows(70), [
  { tableTop: 100, tableBottom: 2900, height: 30 },
]);
check(
  "table header repeats on continuation pages only",
  hdr[0].repeat.length === 0 &&
    hdr[1].repeat.length === 1 &&
    hdr[1].offset === 30,
);
check(
  "repeated header shrinks the usable band",
  hdr[1].bottom - hdr[1].top <= 970,
);
check("degenerate input returns one page", planPages(0, 1000, []).length === 1);

// ---- glyph coverage
check(
  "ASCII is standard",
  !needsFallback("Invoice INV-2026-001 / 1,18,000.00"),
);
check(
  "rupee sign needs the fallback font",
  needsFallback("₹1,000") && !isStandardGlyph("₹"),
);
check(
  "euro, curly quotes, en dash are standard (cp1252)",
  !needsFallback("€ “x” – ’"),
);
check("Latin-1 accents are standard", !needsFallback("Café Müller"));

// ---- colours
check(
  "rgb()",
  JSON.stringify(parseColor("rgb(10, 20, 30)")) === "[10,20,30,1]",
);
check(
  "rgba()",
  JSON.stringify(parseColor("rgba(10, 20, 30, 0.5)")) === "[10,20,30,0.5]",
);
check("transparent is not a colour", parseColor("transparent") === null);

// ---- filenames
check(
  "Type_Number.pdf",
  pdfFileName("Invoice", "INV-2026-001") === "Invoice_INV-2026-001.pdf",
);
check(
  "unsafe characters are removed",
  pdfFileName("Delivery Challan", "DC/2026:7") ===
    "Delivery-Challan_DC-2026-7.pdf",
);
check(
  "empty reference falls back",
  pdfFileName("Invoice", "") === "Invoice_document.pdf",
);
check(
  "ensurePdfName adds the extension once",
  ensurePdfName("a") === "a.pdf" && ensurePdfName("a.PDF") === "a.PDF",
);
check(
  "label option on the existing helper",
  generateDocumentFilename("QT-2026-011", "id", { label: "Quotation" }) ===
    "Quotation_QT-2026-011.pdf",
);
check(
  "existing helper unchanged without a label",
  generateDocumentFilename("QT-2026-011", "id") === "QT-2026-011.pdf",
);
check(
  "revision marker still works with a label",
  generateDocumentFilename("QT-2026-011", "id", {
    label: "Quotation",
    revision: 3,
  }) === "Quotation_QT-2026-011-REV3.pdf",
);

if (fail) {
  console.log(`${fail} failing`);
  process.exit(1);
}
console.log("all ok");
