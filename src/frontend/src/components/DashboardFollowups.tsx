// Dashboard: customer POs still to be chased, and projects running late.
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useEffect, useState } from "react";
import { useAuth } from "../AuthContext";
import { todayIST } from "../lib/businessDate";
import {
  PO_STATUS_LABEL,
  effectivePoStatus,
  poOverdue,
  projectPoCoverage,
  quotationPoCoverage,
} from "../lib/poTracking";
import { hiddenMilestones } from "../lib/programmeAccess";
import { listMilestones, listPoFollowups } from "../lib/programmeApi";
import { projectCommercial } from "../lib/projectCommercial";
import { buildTimeline, delays } from "../lib/timeline";
import { hasPermission } from "../permissions";
import { useStore } from "../store";
import type { PoFollowup, ProjectMilestone } from "../types";

export function DashboardFollowups({
  onOpenProject,
  onOpenQuotation,
}: {
  onOpenProject?: (id: string) => void;
  onOpenQuotation?: (id: string) => void;
}) {
  const { currentUser } = useAuth();
  const s = useStore();
  const [followups, setFollowups] = useState<PoFollowup[]>([]);
  const [manual, setManual] = useState<ProjectMilestone[]>([]);
  const canPo = hasPermission(currentUser, "purchase_orders.view");
  const canProjects = hasPermission(currentUser, "projects.view");

  useEffect(() => {
    // a summary card: on failure it just stays empty (each record screen reports errors)
    if (canPo)
      listPoFollowups()
        .then(setFollowups)
        .catch((e) => console.error(e));
    if (canProjects)
      listMilestones()
        .then(setManual)
        .catch((e) => console.error(e));
  }, [canPo, canProjects]);

  const today = todayIST();
  const orders = followups
    .flatMap((f) => {
      const project =
        f.subjectType === "project"
          ? s.projects.find((p) => p.id === f.subjectId)
          : undefined;
      const quotation =
        f.subjectType === "quotation"
          ? s.quotations.find((q) => q.id === f.subjectId)
          : undefined;
      if (!project && !quotation) return [];
      const cov = project
        ? projectPoCoverage(project, s.masterPOs)
        : quotationPoCoverage(
            quotation as NonNullable<typeof quotation>,
            s.masterPOs,
          );
      const status = effectivePoStatus(cov, f);
      if (!status || status === "received" || status === "not_required")
        return [];
      const late = poOverdue(status, f, today);
      return [
        {
          f,
          status,
          late,
          name: project
            ? `${project.projectNo} · ${project.projectName}`
            : (quotation?.qtNo ?? ""),
          who: s.employees.find((e) => e.id === f.responsibleEmployeeId)?.name,
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(b.late.poOverdue || b.late.followUpDue) -
        Number(a.late.poOverdue || a.late.followUpDue),
    );

  const hidden = hiddenMilestones(currentUser);
  const late = canProjects
    ? s.projects
        .filter((p) => p.lifecycleStage !== "completed")
        .flatMap((p) => {
          const commercial = projectCommercial(p.id, p, {
            quotations: s.quotations,
            invoices: s.invoices,
            masterPOs: s.masterPOs,
          });
          const data = {
            project: p,
            ...commercial,
            challans: s.deliveryChallans,
            payments: s.payments,
            jobCards: s.jobCards,
            manual: manual.filter((m) => m.projectId === p.id),
          };
          return delays(buildTimeline(data), data, today, hidden).map((d) => ({
            ...d,
            project: p,
          }));
        })
        .sort((a, b) => b.days - a.days)
    : [];

  if (orders.length === 0 && late.length === 0) return null;
  return (
    <div className="grid md:grid-cols-2 gap-4" data-ocid="dashboard.followups">
      {orders.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">
              Customer POs to follow up ({orders.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            {orders.slice(0, 8).map((o) => (
              <button
                type="button"
                key={o.f.id}
                className="flex w-full flex-wrap items-center justify-between gap-2 text-left hover:bg-muted/40 rounded px-1"
                onClick={() =>
                  (o.f.subjectType === "project"
                    ? onOpenProject
                    : onOpenQuotation)?.(o.f.subjectId)
                }
              >
                <span>
                  {o.name}
                  {o.who ? (
                    <span className="text-muted-foreground"> · {o.who}</span>
                  ) : null}
                </span>
                <span className="flex gap-1">
                  <Badge variant="secondary">{PO_STATUS_LABEL[o.status]}</Badge>
                  {(o.late.poOverdue || o.late.followUpDue) && (
                    <Badge variant="destructive">
                      {o.late.poOverdue ? "Overdue" : "Follow up"}
                    </Badge>
                  )}
                </span>
              </button>
            ))}
          </CardContent>
        </Card>
      )}
      {late.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Delays ({late.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            {late.slice(0, 8).map((d) => (
              <button
                type="button"
                key={`${d.project.id}-${d.text}`}
                className="flex w-full flex-wrap items-center justify-between gap-2 text-left hover:bg-muted/40 rounded px-1"
                onClick={() => onOpenProject?.(d.project.id)}
              >
                <span>
                  {d.project.projectNo} · {d.text}
                </span>
                <span className="flex gap-1">
                  <Badge variant="secondary" className="capitalize">
                    {d.kind}
                  </Badge>
                  <Badge variant="destructive">{d.days}d</Badge>
                </span>
              </button>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
