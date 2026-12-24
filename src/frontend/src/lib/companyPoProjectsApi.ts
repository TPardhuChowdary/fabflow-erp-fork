// Project <-> Company PO links (public.company_po_projects, migration
// 20261212120000). A Company PO has no project reference of its own, so this
// header-level link table is the only reliable association. RLS does the
// permission work (company_po.view to read, company_po.edit to link/unlink).
import { getSupabase, isSupabaseConfigured } from "@/lib/supabaseClient";

export type CompanyPoLinks =
  | { ok: true; links: Record<string, string[]> }
  | { ok: false; error: string };

/** For every Company PO linked to `projectId`: all the projects it is linked to. */
export async function listCompanyPoLinksRemote(
  projectId: string,
): Promise<CompanyPoLinks> {
  if (!isSupabaseConfigured)
    return { ok: false, error: "Supabase is not configured" };
  const client = getSupabase();
  const mine = await client
    .from("company_po_projects")
    .select("company_po_id")
    .eq("project_id", projectId);
  if (mine.error) return { ok: false, error: mine.error.message };
  const ids = (mine.data ?? []).map((r) => r.company_po_id as string);
  if (!ids.length) return { ok: true, links: {} };
  const all = await client
    .from("company_po_projects")
    .select("company_po_id, project_id")
    .in("company_po_id", ids);
  if (all.error) return { ok: false, error: all.error.message };
  const links: Record<string, string[]> = {};
  for (const r of all.data ?? []) {
    const key = r.company_po_id as string;
    links[key] = [...(links[key] ?? []), r.project_id as string];
  }
  return { ok: true, links };
}

export async function setCompanyPoLinkRemote(
  companyPoId: string,
  projectId: string,
  linked: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isSupabaseConfigured)
    return { ok: false, error: "Supabase is not configured" };
  const table = getSupabase().from("company_po_projects");
  const { error } = linked
    ? await table.insert({ company_po_id: companyPoId, project_id: projectId })
    : await table
        .delete()
        .eq("company_po_id", companyPoId)
        .eq("project_id", projectId);
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** Projects one Company PO is linked to; [] when none or not readable. */
export async function listPoProjectIdsRemote(
  companyPoId: string,
): Promise<string[]> {
  if (!isSupabaseConfigured) return [];
  const { data } = await getSupabase()
    .from("company_po_projects")
    .select("project_id")
    .eq("company_po_id", companyPoId);
  return (data ?? []).map((r) => r.project_id as string);
}
