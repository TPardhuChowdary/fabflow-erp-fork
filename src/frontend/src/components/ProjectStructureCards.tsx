// Subprojects, with a consolidated money view.
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useAuth } from "../AuthContext";
import { allocateDocumentNumber } from "../lib/documentNumbering";
import {
  downloadHtmlAsPdf,
  pdfFileName,
  renderToHtml,
} from "../lib/documentPdf";
import { canViewFinancials } from "../lib/programmeAccess";
import { setMainProject } from "../lib/programmeApi";
import {
  canBeSubprojectOf,
  descendantIds,
  hierarchyMoney,
  subprojectsOf,
} from "../lib/projectHierarchy";
import { createProjectRemote } from "../lib/projectsApi";
import { hasPermission } from "../permissions";
import { useStore } from "../store";
import type { Project } from "../types";
import { Field, run } from "./RecordNotes";

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

const MONEY = ["taxable", "gst", "gross", "paid", "outstanding"] as const;

/** One table of the project and everything under it. Money columns only when allowed. */
export function consolidatedReport(
  root: Project,
  rows: Project[],
  money?: ReturnType<typeof hierarchyMoney>,
) {
  const cell = { border: "1px solid #ccc", padding: "4px 6px" };
  const num = { ...cell, textAlign: "right" as const };
  return (
    <div style={{ fontFamily: "Arial, sans-serif", fontSize: 11, padding: 16 }}>
      <h2>
        Consolidated project report: {root.projectNo} · {root.projectName}
      </h2>
      <p>Subprojects: {rows.length - 1}</p>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={{ ...cell, width: "26%" }}>Project</th>
            <th style={num}>Qty</th>
            <th style={cell}>Status</th>
            {money &&
              MONEY.map((f) => (
                <th key={f} style={num}>
                  {f.toUpperCase()}
                </th>
              ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const m = money?.byProject.find((x) => x.id === p.id)?.money;
            return (
              <tr key={p.id}>
                <td style={cell}>
                  {p.projectNo} · {p.projectName}
                </td>
                <td style={num}>{p.totalQty ?? "—"}</td>
                <td style={cell}>
                  {p.lifecycleStage?.replace(/_/g, " ") ?? "—"}
                </td>
                {m &&
                  MONEY.map((f) => (
                    <td key={f} style={num}>
                      {inr(m[f])}
                    </td>
                  ))}
              </tr>
            );
          })}
          {money && (
            <tr style={{ fontWeight: 700 }}>
              <td style={cell} colSpan={3}>
                Consolidated
              </td>
              {MONEY.map((f) => (
                <td key={f} style={num}>
                  {inr(money.total[f])}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function SubprojectsCard({
  project,
  onOpen,
}: { project: Project; onOpen?: (id: string) => void }) {
  const { currentUser } = useAuth();
  const { projects, invoices, updateProject, addProject, generateDocNo } =
    useStore();
  const [name, setName] = useState("");
  const [qty, setQty] = useState("");
  const [busy, setBusy] = useState(false);
  const canEdit = hasPermission(currentUser, "projects.edit");
  const canCreate = hasPermission(currentUser, "projects.create");
  const children = subprojectsOf(project.id, projects);
  const main = projects.find((p) => p.id === project.mainProjectId);
  const money =
    canViewFinancials(currentUser) && children.length > 0
      ? hierarchyMoney(project.id, projects, invoices)
      : undefined;
  const assignable = projects.filter(
    (p) =>
      !p.mainProjectId &&
      p.customerId === project.customerId &&
      canBeSubprojectOf(p.id, project.id, projects),
  );

  const link = (child: Project, mainId: string | null, done: string) =>
    run(async () => {
      await setMainProject(child.id, mainId);
      updateProject({ ...child, mainProjectId: mainId ?? undefined });
    }, done);

  const create = async () => {
    setBusy(true);
    await run(async () => {
      const no = await allocateDocumentNumber("PROJ");
      const result = await createProjectRemote({
        projectNo:
          no.status === "success" && no.data
            ? no.data.formattedNumber
            : generateDocNo("PROJ"),
        customerId: project.customerId,
        projectName: name.trim(),
        workDescription: "",
        totalQty: qty ? Number(qty) : undefined,
        workType: project.workType,
        productionVersion: "v2",
      } as Parameters<typeof createProjectRemote>[0]);
      if (!result.data)
        throw new Error(result.error ?? "Could not create the subproject");
      addProject(result.data);
      await setMainProject(result.data.id, project.id);
      updateProject({
        ...result.data,
        productionVersion: "v2",
        mainProjectId: project.id,
      });
      setName("");
      setQty("");
    }, "Subproject created");
    setBusy(false);
  };

  return (
    <Card data-ocid="subprojects.card">
      <CardHeader>
        <CardTitle className="text-base">Subprojects</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {main && (
          <p className="flex flex-wrap items-center gap-2">
            Part of
            <Button
              variant="link"
              className="h-auto p-0"
              onClick={() => onOpen?.(main.id)}
            >
              {main.projectNo} · {main.projectName}
            </Button>
            {canEdit && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => link(project, null, "Now a standalone project")}
              >
                Detach
              </Button>
            )}
          </p>
        )}
        {children.length === 0 && (
          <p className="text-muted-foreground">No subprojects.</p>
        )}
        {children.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            data-ocid="subprojects.report"
            onClick={() => {
              const under = descendantIds(project.id, projects);
              const rows = [
                project,
                ...under.flatMap((id) => projects.filter((p) => p.id === id)),
              ];
              void downloadHtmlAsPdf(
                renderToHtml(consolidatedReport(project, rows, money)),
                pdfFileName("Project-Report", project.projectNo),
              );
            }}
          >
            Consolidated report (PDF)
          </Button>
        )}
        <ul className="divide-y">
          {children.map((c) => {
            const m = money?.byProject.find((x) => x.id === c.id)?.money;
            return (
              <li
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2 py-1.5"
              >
                <Button
                  variant="link"
                  className="h-auto p-0 whitespace-normal text-left"
                  onClick={() => onOpen?.(c.id)}
                >
                  {c.projectNo} · {c.projectName}
                </Button>
                <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  {c.totalQty ? <span>Qty {c.totalQty}</span> : null}
                  {c.lifecycleStage && (
                    <Badge variant="secondary">
                      {c.lifecycleStage.replace(/_/g, " ")}
                    </Badge>
                  )}
                  {m && <span>{inr(m.gross)} billed</span>}
                  {canEdit && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => link(c, null, "Detached")}
                    >
                      Detach
                    </Button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        {money && (
          <table
            className="w-full text-xs tabular-nums"
            data-ocid="subprojects.money"
          >
            <thead>
              <tr className="text-muted-foreground">
                <th className="text-left font-normal">Invoiced</th>
                <th className="text-right font-normal">This project</th>
                <th className="text-right font-normal">Subprojects</th>
                <th className="text-right font-normal">Consolidated</th>
              </tr>
            </thead>
            <tbody>
              {MONEY.map((f) => (
                <tr key={f}>
                  <td className={f === "gst" ? "uppercase" : "capitalize"}>
                    {f}
                  </td>
                  <td className="text-right">{inr(money.direct[f])}</td>
                  <td className="text-right">{inr(money.subprojects[f])}</td>
                  <td className="text-right font-medium">
                    {inr(money.total[f])}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {canEdit && assignable.length > 0 && (
          <SearchableSelect
            options={assignable.map((p) => ({
              value: p.id,
              label: `${p.projectNo} · ${p.projectName}`,
            }))}
            value=""
            onChange={(id: string) => {
              const c = projects.find((p) => p.id === id);
              if (c) void link(c, project.id, "Added as a subproject");
            }}
            placeholder="Add an existing project of this customer"
          />
        )}
        {canEdit && canCreate && (
          <div className="flex flex-wrap gap-2">
            <Input
              className="flex-1 min-w-40"
              placeholder="New subproject name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              data-ocid="subprojects.new_name"
            />
            <div className="w-24">
              <Input
                type="number"
                min={0}
                placeholder="Qty"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </div>
            <Button
              size="sm"
              disabled={busy || !name.trim()}
              onClick={create}
              data-ocid="subprojects.create"
            >
              <Plus className="h-4 w-4 mr-1" />
              Create
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
