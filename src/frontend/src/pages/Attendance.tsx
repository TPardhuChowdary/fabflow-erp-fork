// Attendance: derived from device or imported punches plus approved corrections.
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../AuthContext";
import { Field, run } from "../components/RecordNotes";
import {
  DEFAULT_SHIFT,
  type DayRecord,
  type Shift,
  addDays,
  attendanceRange,
  monthlySummary,
  parsePunchCsv,
} from "../lib/attendance";
import * as api from "../lib/attendanceApi";
import { createAttendanceRecordRemote } from "../lib/attendanceRecordsApi";
import { formatIST, todayIST } from "../lib/businessDate";
import { downloadCsv } from "../lib/csv";
import { hasPermission } from "../permissions";
import { useStore } from "../store";

const sel = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const clock = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : "—";
const hm = (m: number) => (m ? `${Math.floor(m / 60)}h ${m % 60}m` : "—");
const monthEnd = (month: string) =>
  addDays(`${addDays(`${month}-28`, 4).slice(0, 7)}-01`, -1);

// Flip when the attendance-ingest function is deployed for a real machine.
const DEVICE_SYNC_ACTIVE = false;

export function Attendance() {
  const { currentUser } = useAuth();
  const canEdit = hasPermission(currentUser, "employees.edit");
  const { employees, attendanceRecords, addAttendanceRecord } = useStore();
  const [tab, setTab] = useState("daily");
  const [date, setDate] = useState(todayIST());
  const [month, setMonth] = useState(todayIST().slice(0, 7));
  const [setup, setSetup] = useState<
    Awaited<ReturnType<typeof api.loadAttendanceSetup>>
  >({ shifts: [], devices: [], identities: [], employeeShifts: {} });
  const [data, setData] =
    useState<Awaited<ReturnType<typeof api.loadAttendance>>>();
  const [batches, setBatches] = useState<api.SyncBatch[]>([]);
  const [correcting, setCorrecting] = useState<{
    employeeId: string;
    date: string;
    in: string;
    out: string;
    reason: string;
  }>();

  const from = tab === "monthly" ? `${month}-01` : date;
  const to = tab === "monthly" ? monthEnd(month) : date;
  const reload = useCallback(
    () =>
      run(async () => {
        const [s, d, b] = await Promise.all([
          api.loadAttendanceSetup(),
          api.loadAttendance(from, to),
          api.loadSyncBatches(),
        ]);
        setSetup(s);
        setData(d);
        setBatches(b);
      }),
    [from, to],
  );
  useEffect(() => {
    setData(undefined);
    void reload();
  }, [reload]);

  const fallback = setup.shifts.find((s) => s.isDefault) ?? DEFAULT_SHIFT;
  const shiftFor = (id: string): Shift =>
    setup.shifts.find((s) => s.id === setup.employeeShifts[id]) ?? fallback;
  const name = (id: string) =>
    employees.find((e) => e.id === id)?.name ?? "Former employee";
  const records: DayRecord[] = data
    ? attendanceRange({
        employees,
        from,
        to,
        punches: data.punches,
        corrections: data.requests.filter((r) => r.status === "approved"),
        shiftFor,
      })
    : [];
  const summary = monthlySummary(records);
  const unrecorded = records.filter(
    (r) =>
      r.status !== "Weekly Off" &&
      !attendanceRecords.some(
        (a) => a.employeeId === r.employeeId && a.date === r.date,
      ),
  );

  const saveRegister = () =>
    run(async () => {
      for (const r of unrecorded) {
        const res = await createAttendanceRecordRemote({
          employeeId: r.employeeId,
          date: r.date,
          status: r.status as "Present" | "Absent" | "Half Day",
        });
        if (res.status !== "success" || !res.data)
          throw new Error(res.error ?? "Could not save the register");
        addAttendanceRecord(res.data);
      }
    }, "Saved to the attendance register");

  const sendCorrection = async () => {
    if (!correcting) return;
    const at = (t: string, day: string) =>
      t ? `${day}T${t}:00+05:30` : undefined;
    const overnight =
      correcting.in && correcting.out && correcting.out <= correcting.in;
    const ok = await run(
      () =>
        api.requestCorrection({
          employeeId: correcting.employeeId,
          date: correcting.date,
          requestedIn: at(correcting.in, correcting.date),
          requestedOut: at(
            correcting.out,
            overnight ? addDays(correcting.date, 1) : correcting.date,
          ),
          reason: correcting.reason.trim(),
        }),
      "Correction requested",
    );
    if (ok) {
      setCorrecting(undefined);
      await reload();
    }
  };

  return (
    <div className="p-4 space-y-4" data-ocid="attendance.page">
      <h1 className="text-lg font-semibold">Attendance</h1>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap h-auto">
          {[
            ["daily", "Daily"],
            ["monthly", "Monthly"],
            ["corrections", "Corrections"],
            ["import", "Import and sync"],
            ["setup", "Setup"],
          ].map(([v, l]) => (
            <TabsTrigger key={v} value={v} data-ocid={`attendance.tab.${v}`}>
              {l}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="daily" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              className="w-44"
              value={date}
              max={todayIST()}
              onChange={(e) => e.target.value && setDate(e.target.value)}
            />
            {canEdit && unrecorded.length > 0 && (
              <Button size="sm" variant="outline" onClick={saveRegister}>
                Save {unrecorded.length} to register
              </Button>
            )}
          </div>
          {correcting && (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">
                  Correction for {name(correcting.employeeId)},{" "}
                  {correcting.date}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap items-end gap-2 text-sm">
                <Field>
                  In
                  <Input
                    type="time"
                    value={correcting.in}
                    onChange={(e) =>
                      setCorrecting({ ...correcting, in: e.target.value })
                    }
                  />
                </Field>
                <Field>
                  Out
                  <Input
                    type="time"
                    value={correcting.out}
                    onChange={(e) =>
                      setCorrecting({ ...correcting, out: e.target.value })
                    }
                  />
                </Field>
                <Input
                  className="flex-1 min-w-48"
                  placeholder="Reason"
                  value={correcting.reason}
                  onChange={(e) =>
                    setCorrecting({ ...correcting, reason: e.target.value })
                  }
                  data-ocid="attendance.correction.reason"
                />
                <Button
                  size="sm"
                  disabled={
                    !correcting.reason.trim() ||
                    (!correcting.in && !correcting.out)
                  }
                  onClick={sendCorrection}
                  data-ocid="attendance.correction.send"
                >
                  Send for approval
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setCorrecting(undefined)}
                >
                  Cancel
                </Button>
              </CardContent>
            </Card>
          )}
          <p className="text-xs text-muted-foreground">
            A date with no punch from anyone (a holiday, or a machine that has
            not synced) is not counted as absence.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                {[
                  "Employee",
                  "Status",
                  "In",
                  "Out",
                  "Late",
                  "Early",
                  "Overtime",
                  "Worked",
                  "",
                ].map((h) => (
                  <TableHead key={h}>{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {records.map((r) => (
                <TableRow key={r.employeeId}>
                  <TableCell>
                    {name(r.employeeId)}
                    <span className="block text-xs text-muted-foreground">
                      {shiftFor(r.employeeId).name}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        r.status === "Absent" ? "destructive" : "secondary"
                      }
                    >
                      {r.status}
                    </Badge>
                    {r.missingOut && (
                      <Badge variant="outline" className="ml-1">
                        no out punch
                      </Badge>
                    )}
                    {r.corrected && (
                      <Badge variant="outline" className="ml-1">
                        corrected
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>{clock(r.firstIn)}</TableCell>
                  <TableCell>{clock(r.lastOut)}</TableCell>
                  <TableCell>{hm(r.lateMinutes)}</TableCell>
                  <TableCell>{hm(r.earlyMinutes)}</TableCell>
                  <TableCell>{hm(r.overtimeMinutes)}</TableCell>
                  <TableCell>{hm(r.workedMinutes)}</TableCell>
                  <TableCell>
                    {canEdit && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setCorrecting({
                            employeeId: r.employeeId,
                            date: r.date,
                            in: "",
                            out: "",
                            reason: "",
                          })
                        }
                      >
                        Correct
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {records.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={9}
                    className="text-center text-muted-foreground py-6"
                  >
                    {data ? "No attendance for this date yet." : "Loading…"}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TabsContent>

        <TabsContent value="monthly" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="month"
              className="w-44"
              value={month}
              max={todayIST().slice(0, 7)}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={summary.length === 0}
              data-ocid="attendance.export_payroll"
              onClick={() =>
                downloadCsv(`payroll-attendance-${month}.csv`, [
                  [
                    "Employee",
                    "Month",
                    "Present",
                    "Half days",
                    "Absent",
                    "Weekly off",
                    "Payable days",
                    "Late days",
                    "Late minutes",
                    "Early days",
                    "Overtime minutes",
                    "Missing out punches",
                  ],
                  ...summary.map((s) => [
                    name(s.employeeId),
                    month,
                    s.present,
                    s.halfDay,
                    s.absent,
                    s.weeklyOff,
                    s.payableDays,
                    s.lateDays,
                    s.lateMinutes,
                    s.earlyDays,
                    s.overtimeMinutes,
                    s.missingOut,
                  ]),
                ])
              }
            >
              Payroll CSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={records.length === 0}
              onClick={() =>
                downloadCsv(`attendance-daily-${month}.csv`, [
                  [
                    "Employee",
                    "Date",
                    "Status",
                    "In",
                    "Out",
                    "Late minutes",
                    "Early minutes",
                    "Overtime minutes",
                    "Worked minutes",
                    "Corrected",
                  ],
                  ...records.map((r) => [
                    name(r.employeeId),
                    r.date,
                    r.status,
                    clock(r.firstIn),
                    clock(r.lastOut),
                    r.lateMinutes,
                    r.earlyMinutes,
                    r.overtimeMinutes,
                    r.workedMinutes,
                    r.corrected ? "yes" : "",
                  ]),
                ])
              }
            >
              Daily CSV
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Dates with no punch from anyone are not counted. Check the daily
            view before using this for payroll.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                {[
                  "Employee",
                  "Present",
                  "Half",
                  "Absent",
                  "Off",
                  "Payable days",
                  "Late",
                  "Early",
                  "Overtime",
                  "No out",
                ].map((h) => (
                  <TableHead key={h}>{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.map((s) => (
                <TableRow key={s.employeeId}>
                  {[
                    name(s.employeeId),
                    s.present,
                    s.halfDay,
                    s.absent,
                    s.weeklyOff,
                    s.payableDays,
                    `${s.lateDays} (${hm(s.lateMinutes)})`,
                    s.earlyDays,
                    hm(s.overtimeMinutes),
                    s.missingOut,
                  ].map((v, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: fixed columns
                    <TableCell key={i}>{v}</TableCell>
                  ))}
                </TableRow>
              ))}
              {summary.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={10}
                    className="text-center text-muted-foreground py-6"
                  >
                    {data ? "No attendance for this month." : "Loading…"}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TabsContent>

        <TabsContent value="corrections">
          <Table>
            <TableHeader>
              <TableRow>
                {["Employee", "Date", "In", "Out", "Reason", "Status", ""].map(
                  (h) => (
                    <TableHead key={h}>{h}</TableHead>
                  ),
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.requests ?? []).map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{name(r.employeeId)}</TableCell>
                  <TableCell>{r.date}</TableCell>
                  <TableCell>{clock(r.requestedIn)}</TableCell>
                  <TableCell>{clock(r.requestedOut)}</TableCell>
                  <TableCell className="whitespace-normal">
                    {r.reason}
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary">{r.status}</Badge>
                    {r.decidedAt && (
                      <span className="block text-xs text-muted-foreground">
                        {formatIST(r.decidedAt)}
                        {r.decisionNote ? ` · ${r.decisionNote}` : ""}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {canEdit && r.status === "pending" && (
                      <span className="flex gap-1">
                        <Button
                          size="sm"
                          data-ocid="attendance.correction.approve"
                          onClick={async () => {
                            await run(
                              () => api.decideCorrection(r.id, true),
                              "Approved",
                            );
                            await reload();
                          }}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await run(
                              () =>
                                api.decideCorrection(
                                  r.id,
                                  false,
                                  window.prompt(
                                    "Why is it rejected? (optional)",
                                  ) ?? "",
                                ),
                              "Rejected",
                            );
                            await reload();
                          }}
                        >
                          Reject
                        </Button>
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {data?.requests.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="text-center text-muted-foreground py-6"
                  >
                    No correction requests.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TabsContent>

        <TabsContent value="import" className="space-y-3">
          <ImportCard
            devices={setup.devices}
            canEdit={canEdit}
            onDone={reload}
          />
          <Table>
            <TableHeader>
              <TableRow>
                {[
                  "When",
                  "Source",
                  "Received",
                  "Added",
                  "Already had",
                  "Unknown IDs",
                  "Unreadable",
                ].map((h) => (
                  <TableHead key={h}>{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {batches.map((b) => (
                <TableRow key={b.id}>
                  <TableCell>{formatIST(b.created_at)}</TableCell>
                  <TableCell>
                    {b.source === "api"
                      ? (setup.devices.find((d) => d.id === b.device_id)
                          ?.name ?? "Device")
                      : "File import"}
                  </TableCell>
                  <TableCell>{b.received}</TableCell>
                  <TableCell>{b.inserted}</TableCell>
                  <TableCell>{b.duplicates}</TableCell>
                  <TableCell className="whitespace-normal">
                    {b.unmatched.join(", ") || "—"}
                  </TableCell>
                  <TableCell>{b.rejected}</TableCell>
                </TableRow>
              ))}
              {batches.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="text-center text-muted-foreground py-6"
                  >
                    No imports or device syncs yet.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TabsContent>

        <TabsContent value="setup">
          <SetupPanel setup={setup} canEdit={canEdit} onDone={reload} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ImportCard({
  devices,
  canEdit,
  onDone,
}: { devices: api.Device[]; canEdit: boolean; onDone: () => void }) {
  const [parsed, setParsed] = useState<
    ReturnType<typeof parsePunchCsv> & { file: string }
  >();
  const [deviceId, setDeviceId] = useState("");
  const [result, setResult] = useState<api.IngestResult>();
  if (!canEdit)
    return (
      <p className="text-sm text-muted-foreground">
        Importing needs permission to edit employees.
      </p>
    );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">
          Import a CSV file from the attendance machine
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="text-muted-foreground">
          Columns: User ID, Date (dd-mm-yyyy or yyyy-mm-dd), Time, and
          optionally In/Out. From Excel, save the sheet as CSV first. Importing
          the same file twice adds nothing.
        </p>
        <div className="flex flex-wrap gap-2">
          <select
            className={sel}
            value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}
            aria-label="Device"
          >
            <option value="">No particular device</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <Input
            type="file"
            accept=".csv,text/csv"
            className="w-72"
            data-ocid="attendance.import.file"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              setResult(undefined);
              setParsed(undefined);
              if (f)
                await run(async () =>
                  setParsed({ ...parsePunchCsv(await f.text()), file: f.name }),
                );
            }}
          />
          {parsed && (
            <Button
              size="sm"
              disabled={
                parsed.events.length === 0 || parsed.events.length > 5000
              }
              data-ocid="attendance.import.run"
              onClick={() =>
                run(async () => {
                  setResult(
                    await api.importPunches(parsed.events, deviceId || null),
                  );
                  setParsed(undefined);
                  onDone();
                }, "Imported")
              }
            >
              Import {parsed.events.length} punches
            </Button>
          )}
        </div>
        {parsed && (parsed.bad > 0 || parsed.events.length > 5000) && (
          <p className="text-destructive">
            {parsed.bad > 0
              ? `${parsed.bad} rows could not be read and will be skipped. `
              : ""}
            {parsed.events.length > 5000
              ? "Split the file: at most 5000 punches at a time."
              : ""}
          </p>
        )}
        {result && (
          <p>
            Added {result.inserted}, already had {result.duplicates}, unreadable{" "}
            {result.rejected}
            {result.unmatched.length
              ? `. These machine user IDs are not mapped to an employee (map them under Setup, then import again): ${result.unmatched.join(", ")}`
              : "."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function SetupPanel({
  setup,
  canEdit,
  onDone,
}: {
  setup: Awaited<ReturnType<typeof api.loadAttendanceSetup>>;
  canEdit: boolean;
  onDone: () => void;
}) {
  const employees = useStore((s) => s.employees);
  const [shift, setShift] = useState<Omit<Shift, "id">>({
    name: "",
    startTime: "09:00",
    endTime: "18:00",
    graceMinutes: 10,
    breakMinutes: 60,
    weeklyOff: [0],
    isDefault: false,
  });
  const [device, setDevice] = useState({ name: "", location: "" });
  const [newKey, setNewKey] = useState<string>();
  const [map, setMap] = useState({
    employee_id: "",
    device_id: "",
    device_user_id: "",
  });
  const act = async (job: () => Promise<unknown>, done = "Saved") => {
    if (await run(job, done)) onDone();
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Shifts</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {setup.shifts.length === 0 && (
            <p className="text-muted-foreground">
              Using {DEFAULT_SHIFT.name}, Sunday off, until you add one.
            </p>
          )}
          {setup.shifts.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-2">
              <span>
                {s.name} · {s.startTime}–{s.endTime}
                {s.endTime <= s.startTime ? " (night)" : ""} · off{" "}
                {s.weeklyOff.map((d) => DAYS[d]).join(", ") || "none"}
                {s.isDefault ? " · default" : ""}
              </span>
              {canEdit && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    window.confirm(`Delete shift ${s.name}?`) &&
                    act(() => api.deleteShift(s.id), "Deleted")
                  }
                >
                  Delete
                </Button>
              )}
            </div>
          ))}
          {canEdit && (
            <div className="space-y-2 rounded-md border border-dashed p-2">
              <Input
                placeholder="Shift name"
                value={shift.name}
                onChange={(e) => setShift({ ...shift, name: e.target.value })}
                data-ocid="attendance.shift.name"
              />
              <div className="flex flex-wrap gap-2">
                <Field>
                  Start
                  <Input
                    type="time"
                    value={shift.startTime}
                    onChange={(e) =>
                      setShift({ ...shift, startTime: e.target.value })
                    }
                  />
                </Field>
                <Field>
                  End
                  <Input
                    type="time"
                    value={shift.endTime}
                    onChange={(e) =>
                      setShift({ ...shift, endTime: e.target.value })
                    }
                  />
                </Field>
                <Field>
                  Grace (min)
                  <Input
                    type="number"
                    min={0}
                    className="w-24"
                    value={shift.graceMinutes}
                    onChange={(e) =>
                      setShift({
                        ...shift,
                        graceMinutes: Number(e.target.value),
                      })
                    }
                  />
                </Field>
                <Field>
                  Break (min)
                  <Input
                    type="number"
                    min={0}
                    className="w-24"
                    value={shift.breakMinutes}
                    onChange={(e) =>
                      setShift({
                        ...shift,
                        breakMinutes: Number(e.target.value),
                      })
                    }
                  />
                </Field>
              </div>
              <div className="flex flex-wrap gap-2">
                <span>Weekly off:</span>
                {DAYS.map((d, i) => (
                  <Field key={d} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={shift.weeklyOff.includes(i)}
                      onChange={(e) =>
                        setShift({
                          ...shift,
                          weeklyOff: e.target.checked
                            ? [...shift.weeklyOff, i]
                            : shift.weeklyOff.filter((x) => x !== i),
                        })
                      }
                    />
                    {d}
                  </Field>
                ))}
              </div>
              {!setup.shifts.some((s) => s.isDefault) && (
                <Field className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={!!shift.isDefault}
                    onChange={(e) =>
                      setShift({ ...shift, isDefault: e.target.checked })
                    }
                  />
                  Default shift
                </Field>
              )}
              <Button
                size="sm"
                disabled={!shift.name.trim()}
                data-ocid="attendance.shift.add"
                onClick={() =>
                  act(() =>
                    api.saveShift({ ...shift, name: shift.name.trim() }),
                  )
                }
              >
                Add shift
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
            Attendance devices
            {!DEVICE_SYNC_ACTIVE && (
              <Badge variant="secondary">
                Inactive: machine not connected, use CSV import
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <fieldset
            disabled={!DEVICE_SYNC_ACTIVE}
            className="space-y-2 disabled:opacity-60"
          >
            {setup.devices.map((d) => (
              <div
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span>
                  {d.name}
                  {d.location ? ` · ${d.location}` : ""} ·{" "}
                  {d.is_active
                    ? d.last_sync_at
                      ? `last sync ${formatIST(d.last_sync_at)}`
                      : "never synced"
                    : "disabled"}
                </span>
                {canEdit && (
                  <span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        window.confirm(
                          "The old key stops working at once. Continue?",
                        ) &&
                        run(async () =>
                          setNewKey(await api.rotateDeviceKey(d.id)),
                        )
                      }
                    >
                      New key
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        act(() => api.setDeviceActive(d.id, !d.is_active))
                      }
                    >
                      {d.is_active ? "Disable" : "Enable"}
                    </Button>
                  </span>
                )}
              </div>
            ))}
            {newKey && (
              <p className="rounded-md border border-warning p-2 break-all">
                Device key, shown once:{" "}
                <code data-ocid="attendance.device.key">{newKey}</code>
              </p>
            )}
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                <Input
                  className="flex-1 min-w-32"
                  placeholder="Device name"
                  value={device.name}
                  onChange={(e) =>
                    setDevice({ ...device, name: e.target.value })
                  }
                  data-ocid="attendance.device.name"
                />
                <Input
                  className="flex-1 min-w-32"
                  placeholder="Location"
                  value={device.location}
                  onChange={(e) =>
                    setDevice({ ...device, location: e.target.value })
                  }
                />
                <Button
                  size="sm"
                  disabled={!device.name.trim()}
                  data-ocid="attendance.device.add"
                  onClick={() =>
                    act(async () => {
                      setNewKey(
                        await api.createDevice(
                          device.name.trim(),
                          device.location.trim(),
                        ),
                      );
                      setDevice({ name: "", location: "" });
                    }, "Device added")
                  }
                >
                  Add device
                </Button>
              </div>
            )}
          </fieldset>
        </CardContent>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle className="text-sm">
            Employees: machine user ID and shift
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <select
                className={sel}
                value={map.employee_id}
                onChange={(e) =>
                  setMap({ ...map, employee_id: e.target.value })
                }
                aria-label="Employee"
                data-ocid="attendance.identity.employee"
              >
                <option value="">Employee…</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
              <Input
                className="w-40"
                placeholder="Machine user ID"
                value={map.device_user_id}
                onChange={(e) =>
                  setMap({ ...map, device_user_id: e.target.value })
                }
                data-ocid="attendance.identity.user_id"
              />
              <select
                className={sel}
                value={map.device_id}
                onChange={(e) => setMap({ ...map, device_id: e.target.value })}
                aria-label="Device"
              >
                <option value="">All devices</option>
                {setup.devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                disabled={!map.employee_id || !map.device_user_id.trim()}
                data-ocid="attendance.identity.add"
                onClick={() =>
                  act(async () => {
                    await api.saveIdentity({
                      employee_id: map.employee_id,
                      device_id: map.device_id || null,
                      device_user_id: map.device_user_id.trim(),
                    });
                    setMap({
                      employee_id: "",
                      device_id: "",
                      device_user_id: "",
                    });
                  })
                }
              >
                Map
              </Button>
            </div>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Machine user IDs</TableHead>
                <TableHead>Shift</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {employees.map((e) => (
                <TableRow key={e.id}>
                  <TableCell>{e.name}</TableCell>
                  <TableCell>
                    {setup.identities
                      .filter((i) => i.employee_id === e.id)
                      .map((i) => (
                        <Badge key={i.id} variant="secondary" className="mr-1">
                          {i.device_user_id}
                          {i.device_id
                            ? ` @ ${setup.devices.find((d) => d.id === i.device_id)?.name}`
                            : ""}
                          {canEdit && (
                            <button
                              type="button"
                              className="ml-1"
                              aria-label="Remove mapping"
                              onClick={() =>
                                act(() => api.deleteIdentity(i.id), "Removed")
                              }
                            >
                              ×
                            </button>
                          )}
                        </Badge>
                      ))}
                  </TableCell>
                  <TableCell>
                    <select
                      className={sel}
                      disabled={!canEdit}
                      value={setup.employeeShifts[e.id] ?? ""}
                      onChange={(ev) =>
                        act(() => api.setEmployeeShift(e.id, ev.target.value))
                      }
                      aria-label={`Shift for ${e.name}`}
                    >
                      <option value="">Default</option>
                      {setup.shifts.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
