// Customer PO position for a project or quotation: coverage from real PO links,
// plus who is chasing it and by when.
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useEffect, useState } from "react";
import { useAuth } from "../AuthContext";
import { formatIST, todayIST } from "../lib/businessDate";
import {
  PO_STATUS_LABEL,
  effectivePoStatus,
  poOverdue,
  projectPoCoverage,
  quotationPoCoverage,
} from "../lib/poTracking";
import {
  listPoFollowups,
  listPoHistory,
  savePoFollowup,
} from "../lib/programmeApi";
import { hasPermission } from "../permissions";
import { useStore } from "../store";
import type { PoFollowup, PoStatus } from "../types";
import { Field, run } from "./RecordNotes";

export function PoTrackingCard({
  subjectType,
  subjectId,
}: { subjectType: "project" | "quotation"; subjectId: string }) {
  const { currentUser } = useAuth();
  const { projects, quotations, masterPOs, employees } = useStore();
  const [saved, setSaved] = useState<PoFollowup>();
  const [draft, setDraft] = useState<{
    status?: PoStatus;
    responsibleEmployeeId?: string;
    expectedPoDate?: string;
    followUpDate?: string;
    remarks?: string;
  }>({});
  const [history, setHistory] = useState<
    Awaited<ReturnType<typeof listPoHistory>>
  >([]);
  const canView = hasPermission(currentUser, "purchase_orders.view");
  const canEdit = hasPermission(currentUser, "purchase_orders.edit");

  useEffect(() => {
    if (!canView) return;
    void run(async () => {
      const mine = (await listPoFollowups()).find(
        (f) => f.subjectType === subjectType && f.subjectId === subjectId,
      );
      setSaved(mine);
      setDraft(mine ?? {});
      setHistory(mine ? await listPoHistory(mine.id) : []);
    });
  }, [subjectType, subjectId, canView]);

  if (!canView) return null;
  const project = projects.find((p) => p.id === subjectId);
  const quotation = quotations.find((q) => q.id === subjectId);
  if (subjectType === "project" ? !project : !quotation) return null;
  const cov =
    subjectType === "project" && project
      ? projectPoCoverage(project, masterPOs)
      : quotationPoCoverage(
          quotation as NonNullable<typeof quotation>,
          masterPOs,
        );
  const status = effectivePoStatus(cov, saved);
  const late = poOverdue(status, saved, todayIST());

  return (
    <Card data-ocid="po_tracking.card">
      <CardHeader>
        <CardTitle className="text-base flex flex-wrap items-center gap-2">
          Customer PO tracking
          <Badge variant="secondary">
            {status ? PO_STATUS_LABEL[status] : "Not recorded"}
          </Badge>
          {late.poOverdue && <Badge variant="destructive">PO overdue</Badge>}
          {late.followUpDue && (
            <Badge variant="destructive">Follow-up due</Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p>
          Ordered <b>{cov.orderedQty || "—"}</b> · PO received{" "}
          <b>{cov.receivedQty}</b> · pending{" "}
          <b>{cov.orderedQty ? cov.pendingQty : "—"}</b>
          {cov.coverage !== undefined && (
            <>
              {" "}
              · coverage <b>{Math.round(cov.coverage * 100)}%</b>
            </>
          )}
          {cov.receivedValue > 0 && (
            <>
              {" "}
              · PO value <b>₹{cov.receivedValue.toLocaleString("en-IN")}</b>
            </>
          )}
        </p>
        {cov.poNumbers.length > 0 && (
          <p className="text-muted-foreground break-words">
            POs: {cov.poNumbers.join(", ")}
          </p>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          <Field className="space-y-1">
            <span className="text-xs text-muted-foreground">
              Status (real PO quantities take priority)
            </span>
            <Select
              value={draft.status ?? ""}
              onValueChange={(v) =>
                setDraft({ ...draft, status: v as PoStatus })
              }
              disabled={!canEdit}
            >
              <SelectTrigger data-ocid="po_tracking.status">
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(PO_STATUS_LABEL).map(([k, v]) => (
                  <SelectItem key={k} value={k}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="space-y-1">
            <span className="text-xs text-muted-foreground">
              Responsible employee
            </span>
            <Select
              value={draft.responsibleEmployeeId ?? ""}
              onValueChange={(v) =>
                setDraft({ ...draft, responsibleEmployeeId: v })
              }
              disabled={!canEdit}
            >
              <SelectTrigger>
                <SelectValue placeholder="Unassigned" />
              </SelectTrigger>
              <SelectContent>
                {employees.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="space-y-1">
            <span className="text-xs text-muted-foreground">
              Expected PO date
            </span>
            <Input
              type="date"
              value={draft.expectedPoDate ?? ""}
              onChange={(e) =>
                setDraft({ ...draft, expectedPoDate: e.target.value })
              }
              disabled={!canEdit}
            />
          </Field>
          <Field className="space-y-1">
            <span className="text-xs text-muted-foreground">Follow up on</span>
            <Input
              type="date"
              value={draft.followUpDate ?? ""}
              onChange={(e) =>
                setDraft({ ...draft, followUpDate: e.target.value })
              }
              disabled={!canEdit}
            />
          </Field>
        </div>
        <Input
          placeholder="Remarks (internal)"
          value={draft.remarks ?? ""}
          onChange={(e) => setDraft({ ...draft, remarks: e.target.value })}
          disabled={!canEdit}
        />
        {canEdit && (
          <Button
            size="sm"
            disabled={!draft.status}
            data-ocid="po_tracking.save"
            onClick={() =>
              run(async () => {
                const f = await savePoFollowup({
                  ...draft,
                  status: draft.status as PoStatus,
                  subjectType,
                  subjectId,
                });
                setSaved(f);
                setHistory(await listPoHistory(f.id));
              }, "PO tracking saved")
            }
          >
            Save
          </Button>
        )}
        {history.length > 0 && (
          <ul className="text-xs text-muted-foreground space-y-0.5">
            {history.map((h) => (
              <li key={h.id}>
                {formatIST(h.changed_at)} · {PO_STATUS_LABEL[h.status]}
                {h.follow_up_date ? ` · follow-up ${h.follow_up_date}` : ""}
                {h.remarks ? ` · ${h.remarks}` : ""}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function PoTrackingButton(props: {
  subjectType: "project" | "quotation";
  subjectId: string;
}) {
  const { currentUser } = useAuth();
  const [open, setOpen] = useState(false);
  if (!hasPermission(currentUser, "purchase_orders.view")) return null;
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
        data-ocid="po_tracking.open"
      >
        PO tracking
      </Button>
      {open && (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent className="max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Customer PO tracking</DialogTitle>
            </DialogHeader>
            <PoTrackingCard {...props} />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
