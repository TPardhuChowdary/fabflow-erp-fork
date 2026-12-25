import type { Customer, Vendor } from "../types";

export type PartyType = "customer" | "vendor";
export interface PartyMatch {
  type: PartyType;
  id: string;
  name: string;
  /** "confirmed": the address is on the record. Anything else is only a suggestion. */
  confidence: "confirmed" | "suggested";
  reason: string;
}

// addresses anyone can open say nothing about which company wrote
const PUBLIC_DOMAINS =
  /^(gmail|googlemail|yahoo|outlook|hotmail|live|icloud|rediffmail|protonmail|aol)\./;
// words too common to identify a company
const GENERIC =
  /^(private|limited|company|engineering|engineers|works|industries|industry|enterprises|enterprise|solutions|technologies|traders|india|group|services|systems|metals|steels)$/;

const lower = (v?: string) => (v ?? "").trim().toLowerCase();
const domainOf = (address: string) => address.split("@")[1] ?? "";
const addressesOf = (p: Customer | Vendor) =>
  [
    p.email,
    (p as Customer).primaryEmail,
    ...(p.emails ?? []).map((e) => e.email),
  ]
    .map(lower)
    .filter((a) => a.includes("@"));
const nameWords = (name: string) =>
  lower(name)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !GENERIC.test(w));

/** Who may have written from this address. Never assigns anyone: the caller
 * shows the suggestions and a person confirms. `alsoInConversation` are the
 * other addresses that took part in the same email conversation. */
export function suggestParties(
  from: { address: string; name?: string },
  customers: Customer[],
  vendors: Vendor[],
  alsoInConversation: string[] = [],
): PartyMatch[] {
  const address = lower(from.address);
  const domain = domainOf(address);
  const company = PUBLIC_DOMAINS.test(domain) ? "" : domain;
  const label = `${lower(from.name)} ${company.split(".")[0] ?? ""}`;
  const others = new Set(alsoInConversation.map(lower));
  const all = [
    ...customers.map((p) => ({ type: "customer" as const, p })),
    ...vendors.map((p) => ({ type: "vendor" as const, p })),
  ];

  const found: PartyMatch[] = [];
  for (const { type, p } of all) {
    const known = addressesOf(p);
    const base = { type, id: p.id, name: p.name };
    if (known.includes(address)) {
      found.push({
        ...base,
        confidence: "confirmed",
        reason: "Address is on this record",
      });
      continue;
    }
    const reason =
      company && known.some((a) => domainOf(a) === company)
        ? `Same email domain (${company})`
        : known.some((a) => others.has(a))
          ? "Took part in the same conversation"
          : nameWords(p.name).some((w) => label.includes(w))
            ? "Company name looks similar"
            : "";
    if (reason) found.push({ ...base, confidence: "suggested", reason });
  }
  const confirmed = found.filter((m) => m.confidence === "confirmed");
  return confirmed.length ? confirmed : found.slice(0, 3);
}
