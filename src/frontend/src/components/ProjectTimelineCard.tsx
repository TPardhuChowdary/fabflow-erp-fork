import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useEffect, useState } from "react";
import { useAuth } from "../AuthContext";
import { hiddenMilestones } from "../lib/programmeAccess";
import {
  deleteMilestone,
  listMilestones,
  saveMilestone,
} from "../lib/programmeApi";
import { projectCommercial } from "../lib/projectCommercial";
import { buildTimeline, delays, durations } from "../lib/timeline";
import { hasPermission } from "../permissions";
import { useStore } from "../store";
import type { ProjectMilestone } from "../types";
import { run } from "./RecordNotes";

export function ProjectTimelineCard({ projectId }: { projectId: string }) {
  const { currentUser } = useAuth();
  const s = useStore();
  const [manual, setManual] = useState<ProjectMilestone[]>([]);
  const [entry, setEntry] = useState<{ key: string; date: string }>();
  const canEdit = hasPermission(currentUser, "projects.edit");
  const reload = () =>
    run(async () => setManual(await listMilestones(projectId)));
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload only when the project changes
  useEffect(() => {
    void reload();
  }, [projectId]);

  const project = s.projects.find((p) => p.id === projectId);
  if (!project) return null;
  const commercial = projectCommercial(projectId, project, {
    quotations: s.quotations,
    invoices: s.invoices,
    masterPOs: s.masterPOs,
  });
  const data = {
    project,
    ...commercial,
    challans: s.deliveryChallans,
    payments: s.payments,
    jobCards: s.jobCards,
    manual,
  };
  const t = buildTimeline(data);
  const hidden = hiddenMilestones(currentUser);
  const late = delays(t, data, undefined, hidden);

  return (
    <Card data-ocid="project_milestones.card">
      <CardHeader>
        <CardTitle className="text-base">Work and billing timeline</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {late.length > 0 && (
          <ul className="space-y-1">
            {late.map((d) => (
              <li key={d.text}>
                <Badge variant="destructive" className="mr-2 capitalize">
                  {d.kind} delay
                </Badge>
                {d.text} ({d.days} days)
              </li>
            ))}
          </ul>
        )}
        <ul className="divide-y">
          {t
            .filter((e) => !hidden.has(e.key))
            .map((e) => (
              <li
                key={e.key}
                className="flex flex-wrap items-center justify-between gap-2 py-1.5"
              >
                <span>{e.label}</span>
                {e.date ? (
                  <span className="flex items-center gap-2">
                    <span className="font-mono">
                      {e.date}
                      {e.last ? ` → ${e.last}` : ""}
                    </span>
                    {(e.count ?? 0) > 1 && (
                      <span className="text-xs text-muted-foreground">
                        ×{e.count}
                      </span>
                    )}
                    {e.source === "manual" && (
                      <>
                        <Badge variant="secondary">entered by hand</Badge>
                        {canEdit && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={async () => {
                              await run(() =>
                                deleteMilestone(projectId, e.key),
                              );
                              await reload();
                            }}
                          >
                            Remove
                          </Button>
                        )}
                      </>
                    )}
                  </span>
                ) : entry?.key === e.key ? (
                  <span className="flex items-center gap-2">
                    <Input
                      type="date"
                      className="h-8 w-40"
                      value={entry.date}
                      onChange={(ev) =>
                        setEntry({ key: e.key, date: ev.target.value })
                      }
                    />
                    <Button
                      size="sm"
                      disabled={!entry.date}
                      onClick={async () => {
                        if (
                          await run(() =>
                            saveMilestone({
                              projectId,
                              milestone: e.key,
                              occurredOn: entry.date,
                            }),
                          )
                        )
                          setEntry(undefined);
                        await reload();
                      }}
                    >
                      Save
                    </Button>
                  </span>
                ) : (
                  <span className="flex items-center gap-2 text-muted-foreground">
                    No record
                    {canEdit && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEntry({ key: e.key, date: "" })}
                      >
                        Add date
                      </Button>
                    )}
                  </span>
                )}
              </li>
            ))}
        </ul>
        <div className="grid gap-1 sm:grid-cols-2">
          {durations(t).map((d) => (
            <p key={d.label}>
              {d.label}: <b>{d.days} days</b>
              {d.running ? " so far" : ""}
            </p>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
