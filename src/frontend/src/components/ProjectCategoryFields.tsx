import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useState } from "react";
import { workCategoryOptions } from "../lib/workCategories";
import { useStore } from "../store";

const NONE = "__none__";
const CUSTOM = "__custom__";

interface Props {
  workCategory?: string;
  defaultHsn?: string;
  onChange: (patch: { workCategory?: string; defaultHsn?: string }) => void;
  /** Prefix for element ids / data-ocid so create and edit dialogs stay distinct. */
  idPrefix: string;
}

/** Internal Work Category picker (configurable list + free-text "Custom") and
 * the optional per-project default HSN/SAC. Shared by the create and edit
 * project dialogs. */
export function ProjectCategoryFields({
  workCategory,
  defaultHsn,
  onChange,
  idPrefix,
}: Props) {
  const { settings } = useStore();
  const options = workCategoryOptions(settings.workCategories);
  const isCustomValue = !!workCategory && !options.includes(workCategory);
  const [customMode, setCustomMode] = useState(isCustomValue);
  const selectValue = customMode
    ? CUSTOM
    : workCategory && options.includes(workCategory)
      ? workCategory
      : NONE;

  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-work-category`}>
          Work Category{" "}
          <span className="text-xs font-normal text-muted-foreground">
            (internal — not printed on documents)
          </span>
        </Label>
        <Select
          value={selectValue}
          onValueChange={(v) => {
            if (v === CUSTOM) {
              setCustomMode(true);
              onChange({ workCategory: isCustomValue ? workCategory : "" });
            } else {
              setCustomMode(false);
              onChange({ workCategory: v === NONE ? undefined : v });
            }
          }}
        >
          <SelectTrigger
            id={`${idPrefix}-work-category`}
            data-ocid={`${idPrefix}.work_category.select`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>— None —</SelectItem>
            {options.map((o) => (
              <SelectItem key={o} value={o}>
                {o}
              </SelectItem>
            ))}
            <SelectItem value={CUSTOM}>Custom…</SelectItem>
          </SelectContent>
        </Select>
        {customMode && (
          <Input
            aria-label="Custom work category"
            maxLength={80}
            placeholder="Describe the work category"
            value={workCategory ?? ""}
            onChange={(e) => onChange({ workCategory: e.target.value })}
            data-ocid={`${idPrefix}.work_category.custom`}
          />
        )}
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
