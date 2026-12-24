import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { autoGrow } from "../lib/utils";
import { workCategoryOptions } from "../lib/workCategories";
import { detailText, withDetail } from "../lib/workSpecs";
import { useStore } from "../store";
import type { WorkSpec } from "../types";

const CUSTOM = "__custom__";

interface Props {
  workSpecs: WorkSpec[];
  defaultHsn?: string;
  onChange: (patch: { workSpecs?: WorkSpec[]; defaultHsn?: string }) => void;
  /** Prefix for element ids / data-ocid so create and edit dialogs stay distinct. */
  idPrefix: string;
}

/** Work categories (several, each with optional free text) and the optional
 * per-project default HSN/SAC. Shared by the create and edit project dialogs. */
export function ProjectCategoryFields({
  workSpecs,
  defaultHsn,
  onChange,
  idPrefix,
}: Props) {
  const { settings } = useStore();
  const options = workCategoryOptions(settings.workCategories);
  // Rows switched to "Custom…" whose name is still empty or being typed.
  const [custom, setCustom] = useState<Record<number, boolean>>({});
  const set = (i: number, w: WorkSpec) =>
    onChange({ workSpecs: workSpecs.map((x, j) => (j === i ? w : x)) });
  const rows = workSpecs.length ? workSpecs : [{ category: "", specs: [] }];

  return (
    <>
      <div className="space-y-1.5">
        <Label>Work Categories</Label>
        {rows.map((w, i) => {
          const isCustom =
            custom[i] || (!!w.category && !options.includes(w.category));
          const put = (next: WorkSpec) =>
            workSpecs.length ? set(i, next) : onChange({ workSpecs: [next] });
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity until saved
            <div key={i} className="flex flex-wrap items-start gap-2">
              <div className="flex w-full flex-col gap-1 sm:w-52">
                <Select
                  value={isCustom ? CUSTOM : w.category}
                  onValueChange={(v) => {
                    setCustom((c) => ({ ...c, [i]: v === CUSTOM }));
                    put({ ...w, category: v === CUSTOM ? "" : v });
                  }}
                >
                  <SelectTrigger
                    aria-label="Work category"
                    className="w-full"
                    data-ocid={`${idPrefix}.work_category.select`}
                  >
                    <SelectValue placeholder="Select category" />
                  </SelectTrigger>
                  <SelectContent>
                    {options.map((o) => (
                      <SelectItem key={o} value={o}>
                        {o}
                      </SelectItem>
                    ))}
                    <SelectItem value={CUSTOM}>Custom…</SelectItem>
                  </SelectContent>
                </Select>
                {isCustom && (
                  <Input
                    aria-label="Custom work category"
                    maxLength={80}
                    placeholder="Category name"
                    value={w.category}
                    onChange={(e) => put({ ...w, category: e.target.value })}
                    data-ocid={`${idPrefix}.work_category.custom`}
                  />
                )}
              </div>
              <Textarea
                ref={(el) => autoGrow(el)}
                aria-label="Category details"
                rows={Math.max(1, detailText(w).split("\n").length)}
                className="min-h-9 min-w-0 flex-1 py-1.5"
                placeholder="Details (optional), e.g. RAL 7022"
                value={detailText(w)}
                onChange={(e) => put(withDetail(w, e.target.value))}
                data-ocid={`${idPrefix}.work_category.detail`}
              />
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Remove category"
                onClick={() => {
                  setCustom({});
                  onChange({ workSpecs: workSpecs.filter((_, j) => j !== i) });
                }}
              >
                <X className="h-4 w-4" />
              </Button>
              {w.customerVisible === false && detailText(w) && (
                <p className="w-full text-[11px] text-muted-foreground">
                  Saved earlier as internal: these details stay off lists and
                  documents until you edit them.
                </p>
              )}
            </div>
          );
        })}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          onClick={() =>
            onChange({ workSpecs: [...rows, { category: "", specs: [] }] })
          }
          data-ocid={`${idPrefix}.work_category.add`}
        >
          <Plus className="mr-1 h-3 w-3" /> Add category
        </Button>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-default-hsn`}>
          Default HSN/SAC{" "}
          <span className="text-xs font-normal text-muted-foreground">
            (optional — overrides the company default on new lines)
          </span>
        </Label>
        <Input
          id={`${idPrefix}-default-hsn`}
          maxLength={20}
          placeholder={
            settings.defaultHsn?.trim()
              ? `Company default: ${settings.defaultHsn.trim()}`
              : "Uses the company default (none set)"
          }
          value={defaultHsn ?? ""}
          onChange={(e) => onChange({ defaultHsn: e.target.value })}
          data-ocid={`${idPrefix}.default_hsn.input`}
        />
      </div>
    </>
  );
}
