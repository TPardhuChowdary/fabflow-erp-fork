// Data access for subprojects, work specs, PO follow-up and milestones.
// Row-level security decides what is allowed; errors are thrown with the
// server's message so the screen can show it.
import type { PoFollowup, ProjectMilestone, WorkSpec } from "../types";
import { getSupabase } from "./supabaseClient";

export function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

/** update + select: an RLS-filtered update changes nothing and must not look like success. */
async function updateProjectColumns(
  id: string,
  patch: Record<string, unknown>,
) {
  const rows = check(
    await getSupabase()
      .from("projects")
      .update(patch)
      .eq("id", id)
      .select("id"),
  );
  if (!rows?.length)
    throw new Error("You don't have permission to edit this project.");
}

export const setMainProject = (id: string, mainId: string | null) =>
  updateProjectColumns(id, { main_project_id: mainId });

export const saveProjectWorkSpecs = (id: string, specs: WorkSpec[]) =>
  updateProjectColumns(id, {
    work_specs: specs,
    work_category: specs[0]?.category ?? null,
  });

type FollowupRow = {
  id: string;
  subject_type: PoFollowup["subjectType"];
  subject_id: string;
  status: PoFollowup["status"];
  responsible_employee_id: string | null;
  expected_po_date: string | null;
  follow_up_date: string | null;
  remarks: string | null;
  updated_at: string;
};
const toFollowup = (r: FollowupRow): PoFollowup => ({
  id: r.id,
  subjectType: r.subject_type,
  subjectId: r.subject_id,
  status: r.status,
  responsibleEmployeeId: r.responsible_employee_id ?? undefined,
  expectedPoDate: r.expected_po_date ?? undefined,
  followUpDate: r.follow_up_date ?? undefined,
  remarks: r.remarks ?? undefined,
  updatedAt: r.updated_at,
});

export async function listPoFollowups(): Promise<PoFollowup[]> {
  const rows = check(
    await getSupabase()
      .from("po_followups")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(1000),
  ) as FollowupRow[];
  return rows.map(toFollowup);
}

export async function savePoFollowup(
  f: Omit<PoFollowup, "id" | "updatedAt">,
): Promise<PoFollowup> {
  const row = check(
    await getSupabase()
      .from("po_followups")
      .upsert(
        {
          subject_type: f.subjectType,
          subject_id: f.subjectId,
          status: f.status,
          responsible_employee_id: f.responsibleEmployeeId || null,
          expected_po_date: f.expectedPoDate || null,
          follow_up_date: f.followUpDate || null,
          remarks: f.remarks?.trim() || null,
        },
        { onConflict: "organization_id,subject_type,subject_id" },
      )
      .select("*")
      .single(),
  ) as FollowupRow;
  return toFollowup(row);
}

export async function listPoHistory(followupId: string) {
  return check(
    await getSupabase()
      .from("po_followup_history")
      .select("id,status,changed_at,remarks,expected_po_date,follow_up_date")
      .eq("followup_id", followupId)
      .order("changed_at", { ascending: false })
      .limit(50),
  ) as {
    id: string;
    status: PoFollowup["status"];
    changed_at: string;
    remarks: string | null;
    expected_po_date: string | null;
    follow_up_date: string | null;
  }[];
}

export async function listMilestones(
  projectId?: string,
): Promise<ProjectMilestone[]> {
  let q = getSupabase()
    .from("project_milestones")
    .select("project_id,milestone,occurred_on,note")
    .limit(1000);
  if (projectId) q = q.eq("project_id", projectId);
  const rows = check(await q) as {
    project_id: string;
    milestone: string;
    occurred_on: string;
    note: string | null;
  }[];
  return rows.map((r) => ({
    projectId: r.project_id,
    milestone: r.milestone,
    occurredOn: r.occurred_on,
    note: r.note ?? undefined,
  }));
}

export async function saveMilestone(m: ProjectMilestone) {
  check(
    await getSupabase()
      .from("project_milestones")
      .upsert(
        {
          project_id: m.projectId,
          milestone: m.milestone,
          occurred_on: m.occurredOn,
          note: m.note || null,
        },
        { onConflict: "organization_id,project_id,milestone" },
      ),
  );
}

export async function deleteMilestone(projectId: string, milestone: string) {
  check(
    await getSupabase()
      .from("project_milestones")
      .delete()
      .eq("project_id", projectId)
      .eq("milestone", milestone),
  );
}
