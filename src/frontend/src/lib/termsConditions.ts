// Terms & Conditions: one place for parse/serialize, the company library,
// and the *effective* text a document prints.
//
// Q4 root cause this module fixes: print rendered
//   stored || settings default || hard-coded DEFAULT
// but the edit form seeded from `stored` only (usually NULL/"") — so the
// form looked empty while the document printed 3 default conditions, and
// saving one added condition silently replaced all of them. The form and
// print now both go through effective*Terms().
//
// Each document stores its own SNAPSHOT text (invoices.terms_and_conditions,
// quotations.terms); editing the company library never rewrites them.

export const DEFAULT_INVOICE_TERMS =
  "1. Payment due within 30 days of invoice date.\n2. Goods once sold are not returnable.\n3. Subject to local jurisdiction.";
export const DEFAULT_QUOTATION_TERMS =
  "1. Quotation valid for 15 days from date of issue.\n2. Taxes applicable as per GST norms.\n3. Subject to local jurisdiction.";

const NUMBERED = /^\s*\d+\s*[.)]\s+/;

/** Split stored text into conditions. Numbered text: unnumbered lines continue
 * the previous condition. Unnumbered text: one condition per line. */
export function parseTerms(text?: string | null): string[] {
  const lines = (text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.some((l) => NUMBERED.test(l))) return lines;
  const items: string[] = [];
  for (const l of lines) {
    if (NUMBERED.test(l) || items.length === 0)
      items.push(l.replace(NUMBERED, ""));
    else items[items.length - 1] += `\n${l}`;
  }
  return items;
}

export const serializeTerms = (items: string[]): string =>
  items.map((t, i) => `${i + 1}. ${t}`).join("\n");

export const normalizeTerm = (t: string): string =>
  t.toLowerCase().replace(/\s+/g, " ").trim();

/** Drop blanks and duplicates (case/space-insensitive), keeping first order. */
export function dedupeTerms(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const t = raw.trim();
    const k = normalizeTerm(t);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

/** Every company condition: the saved library (one per line) plus the
 * existing default blocks, de-duplicated. */
export const buildTermsLibrary = (s: {
  termsLibrary?: string;
  companyTerms?: string;
  quotationTerms?: string;
}): string[] =>
  dedupeTerms([
    ...parseTerms(s.termsLibrary),
    ...parseTerms(s.companyTerms),
    ...parseTerms(s.quotationTerms),
    ...parseTerms(DEFAULT_INVOICE_TERMS),
    ...parseTerms(DEFAULT_QUOTATION_TERMS),
  ]);

/** What an invoice actually prints — and therefore what its edit form must show. */
export const effectiveInvoiceTerms = (
  stored?: string | null,
  companyTerms?: string,
): string => stored || companyTerms || DEFAULT_INVOICE_TERMS;

/** What a quotation actually prints. For a NEW quotation pass
 * settings.quotationTerms as `stored` to get the seed. */
export const effectiveQuotationTerms = (stored?: string | null): string =>
  stored || DEFAULT_QUOTATION_TERMS;

/** Highlighted-notes text, or "" . Legacy quotations saved notes as an exact
 * copy of terms (old single textarea) — that is not a special instruction. */
export const highlightedNotes = (
  notes?: string | null,
  terms?: string | null,
): string => {
  const n = (notes ?? "").trim();
  return n && n !== (terms ?? "").trim() ? n : "";
};
