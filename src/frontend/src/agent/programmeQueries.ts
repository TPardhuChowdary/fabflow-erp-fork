// Read-only tools for subprojects, PO follow-up, timelines, attendance and the
// day's production. Same calculations as the screens; no second rule set.
import { DEFAULT_SHIFT, type Shift, attendanceRange } from "@/lib/attendance";
import { loadAttendance, loadAttendanceSetup } from "@/lib/attendanceApi";
import { todayIST } from "@/lib/businessDate";
import {
  PO_STATUS_LABEL,
  effectivePoStatus,
  poOverdue,
  projectPoCoverage,
  quotationPoCoverage,
} from "@/lib/poTracking";
import { canViewFinancials, hiddenMilestones } from "@/lib/programmeAccess";
import {
  listMilestones,
  listPoFollowups as loadFollowups,
} from "@/lib/programmeApi";
import { projectCommercial } from "@/lib/projectCommercial";
import { hierarchyMoney, subprojectsOf } from "@/lib/projectHierarchy";
import { loadRecordNotes, notesFor, useRecordNotes } from "@/lib/recordNotes";
import { buildTimeline, delays, durations } from "@/lib/timeline";
import { effectiveWorkSpecs } from "@/lib/workSpecs";
import { hasPermission } from "@/permissions";
import { useStore } from "@/store";
import type { Project, ProjectMilestone } from "@/types";
import type { AgentQuery } from "./queries";

const label = (p: Project) => `${p.projectNo} · ${p.projectName}`;
const DATE = {
  type: "string" as const,
  description: "YYYY-MM-DD in India time; default today.",
};
const PROJECT = {
  type: "string" as const,
  description: "Project id, number (PROJ-…) or part of its name.",
};

function findProject(q: string): Project | string {
  const all = useStore.getState().projects;
  const k = q.trim().toLowerCase();
  const exact = all.find((p) => p.id === q || p.projectNo.toLowerCase() === k);
  if (exact) return exact;
  const hits = all.filter((p) => p.projectName.toLowerCase().includes(k));
  if (hits.length === 1) return hits[0];
  return hits.length
    ? `Several projects match: ${hits.slice(0, 8).map(label).join("; ")}. Ask which one.`
    : "Project not found.";
}

function timelineOf(
  p: Project,
  manual: ProjectMilestone[],
  user: Parameters<typeof hasPermission>[0],
) {
  const s = useStore.getState();
  const data = {
    project: p,
    ...projectCommercial(p.id, p, {
      quotations: s.quotations,
      invoices: s.invoices,
      masterPOs: s.masterPOs,
    }),
    challans: s.deliveryChallans,
    payments: s.payments,
    jobCards: s.jobCards,
    manual: manual.filter((m) => m.projectId === p.id),
  };
  const hidden = hiddenMilestones(user);
  const t = buildTimeline(data);
  return {
    t: t.filter((e) => !hidden.has(e.key)),
    delays: delays(t, data, todayIST(), hidden),
  };
}

const getProjectProgress: AgentQuery<{ project: string }> = {
  name: "getProjectProgress",
  description:
    "One project: its parent and subprojects, consolidated billing, work categories and specifications, customer PO coverage, milestone timeline, durations, delays and recorded notes.",
  permission: "projects.view",
  parameters: {
    type: "object",
    properties: { project: PROJECT },
    required: ["project"],
  },
  execute: async ({ project }, ctx) => {
    const found = findProject(String(project));
    if (typeof found === "string") return { ok: false, message: found };
    const s = useStore.getState();
    const children = subprojectsOf(found.id, s.projects);
    const parent = s.projects.find((p) => p.id === found.mainProjectId);
    const { t, delays: late } = timelineOf(
      found,
      await listMilestones(found.id),
      ctx.currentUser,
    );
    await loadRecordNotes(true);
    const money = canViewFinancials(ctx.currentUser)
      ? hierarchyMoney(found.id, s.projects, s.invoices)
      : undefined;
    const cov = hasPermission(ctx.currentUser, "purchase_orders.view")
      ? projectPoCoverage(found, s.masterPOs)
      : undefined;
    return {
      ok: true,
      message: `Progress for ${label(found)}.`,
      data: {
        project: label(found),
        partOf: parent ? label(parent) : null,
        subprojects: children.map((c) => ({
          project: label(c),
          stage: c.lifecycleStage,
          quantity: c.totalQty,
        })),
        invoiced: money
          ? {
              thisProject: money.direct,
              subprojects: money.subprojects,
              consolidated: money.total,
              note: "Each invoice line is counted once.",
            }
          : "Not visible to this user.",
        workCategories: effectiveWorkSpecs(found),
        customerPO: cov ?? "Not visible to this user.",
        timeline: t.map((e) => ({
          step: e.label,
          date: e.date ?? "no record",
          enteredByHand: e.source === "manual" || undefined,
        })),
        durations: durations(t, todayIST()),
        delays: late,
        notes: notesFor(
          useRecordNotes.getState().notes,
          "project",
          found.id,
        ).map((n) => ({
          title: n.title,
          text: n.body,
          customerVisible: n.customerVisible,
        })),
      },
    };
  },
};

const listDelayedProjects: AgentQuery<Record<string, never>> = {
  name: "listDelayedProjects",
  description:
    "Open projects that are late, split into production, customer and internal billing delays.",
  permission: "projects.view",
  parameters: { type: "object", properties: {}, required: [] },
  execute: async (_p, ctx) => {
    const manual = await listMilestones();
    const rows = useStore
      .getState()
      .projects.filter((p) => p.lifecycleStage !== "completed")
      .flatMap((p) =>
        timelineOf(p, manual, ctx.currentUser).delays.map((d) => ({
          project: label(p),
          ...d,
        })),
      )
      .sort((a, b) => b.days - a.days);
    return {
      ok: true,
      message: `${rows.length} delay(s).`,
      data: rows.slice(0, 40),
    };
  },
};

const listPoFollowups: AgentQuery<Record<string, never>> = {
  name: "listPoFollowups",
  description:
    "Customer purchase orders still awaited or needing action, with who is responsible and whether overdue.",
  permission: "purchase_orders.view",
  parameters: { type: "object", properties: {}, required: [] },
  execute: async () => {
    const s = useStore.getState();
    const today = todayIST();
    const rows = (await loadFollowups()).flatMap((f) => {
      const p =
        f.subjectType === "project"
          ? s.projects.find((x) => x.id === f.subjectId)
          : undefined;
      const q =
        f.subjectType === "quotation"
          ? s.quotations.find((x) => x.id === f.subjectId)
          : undefined;
      if (!p && !q) return [];
      const cov = p
        ? projectPoCoverage(p, s.masterPOs)
        : quotationPoCoverage(q as NonNullable<typeof q>, s.masterPOs);
      const status = effectivePoStatus(cov, f);
      if (!status || status === "received" || status === "not_required")
        return [];
      return [
        {
          record: p ? label(p) : `Quotation ${q?.qtNo}`,
          status: PO_STATUS_LABEL[status],
          ordered: cov.orderedQty,
          received: cov.receivedQty,
          pending: cov.pendingQty,
          responsible:
            s.employees.find((e) => e.id === f.responsibleEmployeeId)?.name ??
            "unassigned",
          expectedPoDate: f.expectedPoDate,
          followUpDate: f.followUpDate,
          ...poOverdue(status, f, today),
        },
      ];
    });
    return {
      ok: true,
      message: `${rows.length} PO follow-up(s) open. Only records someone has set up for tracking are listed.`,
      data: rows,
    };
  },
};

const getAttendance: AgentQuery<{ date?: string }> = {
  name: "getAttendance",
  description: "Who is present, late or absent on a date.",
  permission: "employees.view",
  parameters: { type: "object", properties: { date: DATE }, required: [] },
  execute: async ({ date }) => {
    const day = date || todayIST();
    const [setup, data] = await Promise.all([
      loadAttendanceSetup(),
      loadAttendance(day, day),
    ]);
    const fallback = setup.shifts.find((x) => x.isDefault) ?? DEFAULT_SHIFT;
    const shiftFor = (id: string): Shift =>
      setup.shifts.find((x) => x.id === setup.employeeShifts[id]) ?? fallback;
    const employees = useStore.getState().employees;
    const records = attendanceRange({
      employees,
      from: day,
      to: day,
      punches: data.punches,
      corrections: data.requests.filter((r) => r.status === "approved"),
      shiftFor,
    });
    const name = (id: string) => employees.find((e) => e.id === id)?.name;
    if (!records.some((r) => r.firstIn || r.lastOut))
      return {
        ok: true,
        message: `No attendance punches are recorded for ${day}, so it is not known who is absent. Do not report anyone as absent or present.`,
        data: null,
      };
    return {
      ok: true,
      message: `Attendance for ${day}. Someone without a punch is only counted absent after their shift has ended.`,
      data: {
        present: records
          .filter((r) => r.firstIn || r.lastOut)
          .map((r) => ({
            name: name(r.employeeId),
            lateMinutes: r.lateMinutes || undefined,
          })),
        absent: records
          .filter((r) => r.status === "Absent")
          .map((r) => name(r.employeeId)),
        notYetKnown: employees
          .filter((e) => !records.some((r) => r.employeeId === e.id))
          .map((e) => e.name),
      },
    };
  },
};

const getProductionForDate: AgentQuery<{ date?: string }> = {
  name: "getProductionForDate",
  description:
    "Job cards worked on a date: quantities completed, rejected and rework, by project.",
  permission: "job_cards.view",
  parameters: { type: "object", properties: { date: DATE }, required: [] },
  execute: ({ date }) => {
    const day = date || todayIST();
    const s = useStore.getState();
    const onDay = (iso?: string) =>
      !!iso && (iso.length <= 10 ? iso : todayIST(new Date(iso))) === day;
    const cards = s.jobCards.filter(
      (c) => onDay(c.startDate) || onDay(c.startTime) || onDay(c.endTime),
    );
    return {
      ok: true,
      message: `${cards.length} job card(s) dated ${day}. Quantities are the totals on each card.`,
      data: cards.map((c) => ({
        jobNo: c.jobNo,
        project: s.projects.find((p) => p.id === c.projectId)?.projectName,
        operation: c.operationType,
        employee: c.employeeName,
        status: c.status,
        expected: c.expectedQuantityOverride ?? c.expectedQuantity,
        completed: c.actualCompletedQty,
        rejected: c.rejectedQty,
        rework: c.reworkQty,
      })),
    };
  },
};

export const PROGRAMME_QUERIES = {
  getProjectProgress,
  listDelayedProjects,
  listPoFollowups,
  getAttendance,
  getProductionForDate,
};
