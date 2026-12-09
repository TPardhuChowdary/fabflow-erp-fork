import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useState } from "react";
import {
  dedupeTerms,
  normalizeTerm,
  parseTerms,
  serializeTerms,
} from "../lib/termsConditions";

interface Props {
  /** This document's own T&C snapshot (numbered text). */
  value: string;
  onChange: (next: string) => void;
  /** All company conditions to pick from. */
  library: string[];
  /** settings.edit — may save a new condition to the company library. */
  canEditLibrary: boolean;
  onAddToLibrary?: (text: string) => Promise<boolean>;
  /** data-ocid prefix, e.g. "invoices.form.terms". */
  ocid: string;
}

/** Document-specific Terms & Conditions: pick from the company library,
 * remove, reorder, add a new one, see exactly what will print. Emits the
 * serialized snapshot only on change — an untouched form keeps its stored text. */
export function TermsPicker({
  value,
  onChange,
  library,
  canEditLibrary,
  onAddToLibrary,
  ocid,
}: Props) {
  const [draft, setDraft] = useState("");
  const [saveToLibrary, setSaveToLibrary] = useState(false);
  const selected = parseTerms(value);
  const chosen = new Set(selected.map(normalizeTerm));
  const emit = (items: string[]) => onChange(serializeTerms(items));

  const toggle = (t: string) =>
    chosen.has(normalizeTerm(t))
      ? emit(selected.filter((s) => normalizeTerm(s) !== normalizeTerm(t)))
      : emit([...selected, t]);

  const move = (i: number, d: -1 | 1) => {
    const next = [...selected];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    emit(next);
  };

  async function add() {
    const t = draft.trim();
    if (!t) return;
    emit(dedupeTerms([...selected, t]));
    if (saveToLibrary && canEditLibrary) await onAddToLibrary?.(t);
    setDraft("");
  }

  const unlisted = library.filter((t) => !chosen.has(normalizeTerm(t)));

  return (
    <div className="space-y-2" data-ocid={ocid}>
      <Label className="text-xs">Terms &amp; Conditions (this document)</Label>

      <ol className="space-y-1">
        {selected.length === 0 && (
          <li className="text-xs italic text-muted-foreground">
            No conditions selected.
          </li>
        )}
        {selected.map((t, i) => (
          <li
            key={normalizeTerm(t)}
            className="flex items-start gap-1.5 rounded border px-2 py-1 text-xs"
          >
            <span className="w-4 shrink-0 text-muted-foreground">{i + 1}.</span>
            <span className="flex-1 whitespace-pre-line">{t}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0"
              disabled={i === 0}
              onClick={() => move(i, -1)}
              aria-label="Move up"
            >
              <ArrowUp className="h-3 w-3" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0"
              disabled={i === selected.length - 1}
              onClick={() => move(i, 1)}
              aria-label="Move down"
            >
              <ArrowDown className="h-3 w-3" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
              onClick={() => toggle(t)}
              aria-label="Remove condition"
              data-ocid={`${ocid}.remove.${i}`}
            >
              <X className="h-3 w-3" />
            </Button>
          </li>
        ))}
      </ol>

      {unlisted.length > 0 && (
        <details className="rounded border px-2 py-1 text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            Company library — {unlisted.length} more condition
            {unlisted.length > 1 ? "s" : ""}
          </summary>
          <ul className="mt-1 space-y-1">
            {unlisted.map((t) => (
              <li key={normalizeTerm(t)}>
                <label className="flex cursor-pointer items-start gap-1.5">
                  <input
                    type="checkbox"
                    checked={false}
                    onChange={() => toggle(t)}
                    data-ocid={`${ocid}.library.add`}
                  />
                  <span className="whitespace-pre-line">{t}</span>
                </label>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="h-8 min-w-48 flex-1 text-sm"
          placeholder="Add a new condition…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          data-ocid={`${ocid}.new.input`}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8"
          onClick={add}
          disabled={!draft.trim()}
          data-ocid={`${ocid}.new.add`}
        >
          <Plus className="mr-1 h-3.5 w-3.5" /> Add
        </Button>
        {canEditLibrary && (
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={saveToLibrary}
              onChange={(e) => setSaveToLibrary(e.target.checked)}
            />
            Also save to company library
          </label>
        )}
      </div>

      {selected.length > 0 && (
        <pre className="whitespace-pre-wrap rounded bg-muted/40 p-2 text-xs text-muted-foreground">
          {serializeTerms(selected)}
        </pre>
      )}
    </div>
  );
}
