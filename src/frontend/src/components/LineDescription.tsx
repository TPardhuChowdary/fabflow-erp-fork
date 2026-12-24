import { SearchableSelect } from "@/components/ui/searchable-select";
import { Textarea } from "@/components/ui/textarea";
// Editing side of a document line: the main description and, under it, an
// optional secondary one (filled from the project's work categories).
import { autoGrow, getCustomerVisibleName } from "../lib/utils";
import { sharedLabel } from "../lib/workSpecs";
import type { Project } from "../types";

const rows = (s: string) => Math.max(1, s.split("\n").length);

export function SecondaryText({
  value,
  projectText,
  readOnly,
  onChange,
  ocid,
  flush,
}: {
  value: string;
  /** The linked project's current text, offered by "Restore". */
  projectText?: string;
  readOnly?: boolean;
  onChange: (v: string) => void;
  ocid?: string;
  /** No side padding: aligns with plain text instead of an input. */
  flush?: boolean;
}) {
  if (readOnly && !value) return null;
  return (
    <div>
      <Textarea
        ref={(el) => autoGrow(el)}
        aria-label="Secondary description"
        placeholder="Secondary description (optional)"
        rows={rows(value)}
        value={value}
        readOnly={readOnly}
        onChange={(e) => onChange(e.target.value)}
        className={`min-h-0 resize-none border-0 bg-transparent py-0.5 text-left text-[11px] font-normal leading-snug text-muted-foreground shadow-none md:text-[11px] ${flush ? "px-0" : "px-3"}`}
        data-ocid={ocid}
      />
      {!readOnly && (
        <div className={`flex gap-3 text-[11px] ${flush ? "" : "px-3"}`}>
          {value && (
            <button
              type="button"
              className="text-muted-foreground underline"
              onClick={() => onChange("")}
            >
              Remove
            </button>
          )}
          {projectText && value !== projectText && (
            <button
              type="button"
              className="text-muted-foreground underline"
              onClick={() => onChange(projectText)}
            >
              Restore from project
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function LineDescription({
  desc,
  secondary,
  projectText,
  projects,
  readOnly,
  onDesc,
  onSecondary,
  idPrefix,
}: {
  desc: string;
  secondary?: string;
  projectText?: string;
  projects: Project[];
  readOnly?: boolean;
  onDesc: (v: string) => void;
  onSecondary: (v: string) => void;
  idPrefix: string;
}) {
  const names = [...new Set(projects.map(getCustomerVisibleName))].filter(
    Boolean,
  );
  const textFor = (name: string) =>
    sharedLabel(projects.filter((p) => getCustomerVisibleName(p) === name));
  // Picking a name fills both lines. It does not link the line to the project.
  const pick = (name: string) => {
    const next = textFor(name);
    if (next) onSecondary(next);
    else if (secondary && secondary === textFor(desc)) onSecondary("");
    onDesc(name);
  };
  return (
    <div className="min-w-0 space-y-0.5">
      <Textarea
        ref={(el) => autoGrow(el)}
        aria-label="Description"
        placeholder="Description"
        rows={rows(desc)}
        value={desc}
        readOnly={readOnly}
        onChange={(e) => onDesc(e.target.value)}
        className="min-h-7 break-words py-1 text-xs md:text-xs"
        data-ocid={`${idPrefix}.description.input`}
      />
      <SecondaryText
        value={secondary ?? ""}
        projectText={textFor(desc) || projectText}
        readOnly={readOnly}
        onChange={onSecondary}
        ocid={`${idPrefix}.secondary.input`}
      />
      {!readOnly && (
        <SearchableSelect
          value=""
          onChange={pick}
          options={names.map((name) => ({ value: name, label: name }))}
          placeholder="Pick a project name"
          searchPlaceholder="Search project names…"
          emptyText="No matching project names."
          className="h-6 w-auto text-[11px] text-muted-foreground"
          data-ocid={`${idPrefix}.description.select`}
        />
      )}
    </div>
  );
}
