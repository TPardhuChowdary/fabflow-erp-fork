import { Plus, Trash2 } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export type EmailEntry = { email: string; type: string; name?: string };

/** Addresses a company writes from, each with the person who uses it. */
export function EmailList({
  value,
  onChange,
}: {
  value: EmailEntry[];
  onChange: (next: EmailEntry[]) => void;
}) {
  const set = (i: number, patch: Partial<EmailEntry>) =>
    onChange(value.map((e, n) => (n === i ? { ...e, ...patch } : e)));
  return (
    <div className="mt-3 space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
          Email addresses
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 text-xs"
          onClick={() => onChange([...value, { email: "", type: "General" }])}
        >
          <Plus className="w-3 h-3 mr-1" /> Add email
        </Button>
      </div>
      {value.map((entry, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: stable editable list
        <div key={i} className="flex gap-2 items-center">
          <Input
            type="email"
            className="h-8 text-xs"
            placeholder="email@company.com"
            aria-label="Email address"
            value={entry.email}
            onChange={(e) => set(i, { email: e.target.value })}
          />
          <Input
            className="h-8 text-xs"
            placeholder="Contact name"
            aria-label="Contact name"
            value={entry.name ?? ""}
            onChange={(e) => set(i, { name: e.target.value })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0"
            aria-label="Remove email"
            onClick={() => onChange(value.filter((_, n) => n !== i))}
          >
            <Trash2 className="w-3 h-3" />
          </Button>
        </div>
      ))}
    </div>
  );
}
