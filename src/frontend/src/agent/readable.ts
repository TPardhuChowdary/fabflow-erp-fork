// A proposed change in words a person can check: ids become names. Used by the
// web confirmation card and the WhatsApp confirmation message.
import { useStore } from "@/store";

export function nameOf(id: string): string {
  for (const list of Object.values(useStore.getState())) {
    if (!Array.isArray(list)) continue;
    const r = list.find((x) => x?.id === id) as
      | Record<string, unknown>
      | undefined;
    if (!r) continue;
    const label = [
      r.invNo,
      r.qtNo,
      r.cpoNumber,
      r.dcNo,
      r.poNumber,
      r.projectNo,
      r.projectName,
      r.name,
      r.vendorName,
    ]
      .filter(Boolean)
      .slice(0, 2)
      .join(" ");
    if (label) return label;
  }
  return id;
}

const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
export const plain = (name: string) =>
  name
    .replace(/(Json|Id)$/, "")
    .replace(/([A-Z])/g, " $1")
    .toLowerCase();

/** One input value in words: ids become names, lists become lines. */
function shown(value: unknown): string {
  if (typeof value === "string" && /^\s*[[{]/.test(value)) {
    try {
      return shown(JSON.parse(value));
    } catch {}
  }
  if (Array.isArray(value))
    return value.map((v) => `\n  • ${shown(v)}`).join("");
  if (value && typeof value === "object")
    return Object.entries(value)
      .filter(([, v]) => v !== "" && v != null)
      .map(([k, v]) => `${plain(k)} ${shown(v)}`)
      .join(", ");
  return String(value).replace(ID, nameOf).slice(0, 300);
}

export function readableFields(input: object): string[] {
  return (
    Object.entries(input)
      .filter(([k, v]) => v !== "" && v != null && k !== "confirmDuplicate")
      // an attachment is "the file you sent", not an id
      .map(([k, v]) =>
        /attachment|filesJson/i.test(k)
          ? "file: the one you sent"
          : `${plain(k)}: ${shown(v)}`,
      )
  );
}
