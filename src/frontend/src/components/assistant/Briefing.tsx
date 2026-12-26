// The daily briefing, counted from records (no AI), and its timing preferences.

import { useAuth } from "@/AuthContext";
import { markBriefingRead } from "@/components/assistant/useBriefingNotice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type AssistantSettings,
  BRIEFING_SECTIONS,
  type BriefingRow,
  getAssistantSettings,
  getBriefing,
  saveAssistantSettings,
} from "@/lib/assistantWorkflows";
import { listOrgUsers } from "@/lib/settingsUsersApi";
import { canEdit } from "@/permissions";
import { useEffect, useState } from "react";
import { toast } from "sonner";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function Briefing({
  onOpen,
}: {
  onOpen: (type: string, id: string) => void;
}) {
  const [rows, setRows] = useState<BriefingRow[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void getBriefing()
      .then((found) => {
        setRows(found);
        void markBriefingRead(); // seen: do not announce it again today
      })
      .catch((e) => setError(e.message));
  }, []);

  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    );
  if (!rows) return <p className="text-sm text-muted-foreground">Loading…</p>;

  return (
    <div className="space-y-3">
      {!rows.length && (
        <p className="rounded-md border border-border p-4 text-sm text-muted-foreground">
          Nothing needs attention.
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {BRIEFING_SECTIONS.map(([id, label]) => {
          const found = rows.filter((r) => r.section === id);
          if (!found.length) return null;
          return (
            <section
              key={id}
              className="min-w-0 rounded-md border border-border p-3"
            >
              <h2 className="text-sm font-semibold">
                {label}{" "}
                <span className="text-muted-foreground">{found[0].total}</span>
              </h2>
              <ul className="mt-1 divide-y divide-border">
                {found.map((r) => (
                  <li key={`${r.record_type}-${r.record_id}`}>
                    <button
                      type="button"
                      className="w-full py-1.5 text-left text-sm hover:underline"
                      onClick={() => onOpen(r.record_type, r.record_id)}
                    >
                      <span className="line-clamp-2 break-words">
                        {r.title}
                      </span>
                      <span className="block text-xs text-muted-foreground break-words">
                        {r.detail}
                        {r.due ? ` · ${r.due}` : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {found[0].total > found.length && (
                <p className="text-xs text-muted-foreground">
                  and {found[0].total - found.length} more
                </p>
              )}
            </section>
          );
        })}
      </div>
      <Timing />
    </div>
  );
}

function Timing() {
  const { currentUser } = useAuth();
  const allowed = canEdit(currentUser, "settings");
  const [s, setS] = useState<AssistantSettings | null>(null);
  const [people, setPeople] = useState<Array<{ id: string; name: string }>>([]);

  useEffect(() => {
    if (!allowed) return;
    void getAssistantSettings()
      .then(setS)
      .catch(() => {});
    void listOrgUsers().then((r) =>
      setPeople(
        (r.data ?? [])
          .filter((u) => u.isActive)
          .map((u) => ({ id: u.id, name: u.username })),
      ),
    );
  }, [allowed]);

  if (!allowed || !s) return null;
  const number = (
    key:
      | "followUpDays"
      | "quoteFollowUpDays"
      | "briefingDays"
      | "workStart"
      | "workEnd",
    label: string,
    max: number,
  ) => (
    <label htmlFor={`timing-${key}`} className="space-y-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Input
        id={`timing-${key}`}
        type="number"
        min={key.startsWith("work") ? 0 : 1}
        max={max}
        value={s[key]}
        onChange={(e) => setS({ ...s, [key]: Number(e.target.value) })}
      />
    </label>
  );

  return (
    <details className="rounded-md border border-border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Reminder and briefing timing
      </summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        {number(
          "followUpDays",
          "Remind about unanswered mail after (days)",
          30,
        )}
        {number(
          "quoteFollowUpDays",
          "Follow up a sent quotation after (days)",
          60,
        )}
        {number("briefingDays", "Briefing looks ahead (days)", 60)}
        <label htmlFor="timing-briefingTime" className="space-y-1">
          <span className="text-xs text-muted-foreground">
            Announce the daily briefing at (India time)
          </span>
          <Input
            id="timing-briefingTime"
            type="time"
            value={s.briefingTime}
            onChange={(e) =>
              setS({ ...s, briefingTime: e.target.value || "09:00" })
            }
          />
        </label>
        {number("workStart", "Work starts (hour, India)", 23)}
        {number("workEnd", "Work ends (hour, India)", 24)}
        <label className="space-y-1">
          <span className="text-xs text-muted-foreground">
            Give overdue items with no owner to
          </span>
          <select
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            value={s.escalateTo ?? ""}
            onChange={(e) => setS({ ...s, escalateTo: e.target.value || null })}
          >
            <option value="">Nobody</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="mt-2 flex flex-wrap gap-3">
        <legend className="text-xs text-muted-foreground">Working days</legend>
        {DAYS.map((day, i) => (
          <label key={day} className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={s.workDays.includes(i + 1)}
              onChange={(e) =>
                setS({
                  ...s,
                  workDays: e.target.checked
                    ? [...s.workDays, i + 1].sort()
                    : s.workDays.filter((d) => d !== i + 1),
                })
              }
            />
            {day}
          </label>
        ))}
      </fieldset>
      <Button
        size="sm"
        className="mt-2"
        onClick={() =>
          void saveAssistantSettings(s)
            .then(() => toast.success("Saved"))
            .catch((e) => toast.error(e.message))
        }
      >
        Save
      </Button>
    </details>
  );
}
