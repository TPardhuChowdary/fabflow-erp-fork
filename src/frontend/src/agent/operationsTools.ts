// Operations the screens already had and the agent did not: new stock item, stock
// correction, filing a drawing, and editing or cancelling an existing record.
// Every save goes through the same function the screen uses.
import {
  AGENT_DOCUMENTS_BUCKET,
  resolveAttachment,
} from "@/agent/documentUpload";
import { uploadDrawing } from "@/drawingEditor/api/drawings";
import { updateCompanyPORemote } from "@/lib/companyPosApi";
import { updateDeliveryChallanRemote } from "@/lib/deliveryChallansApi";
import { updateEmployeeRemote } from "@/lib/employeesApi";
import { updatePettyExpenseRemote } from "@/lib/expenseFloatsApi";
import { isIsoDate } from "@/lib/financialSummary";
import {
  createInventoryItemRemote,
  updateInventoryItemRemote,
} from "@/lib/inventoryApi";
import { updateInvoiceRemote } from "@/lib/invoicesApi";
import { updateMachineRemote } from "@/lib/machinesApi";
import { updateProjectRemote } from "@/lib/projectsApi";
import {
  updateMasterPORemote,
  updateProjectPurchaseOrderStatusRemote,
} from "@/lib/purchaseOrdersApi";
import { updateQuotationRemote } from "@/lib/quotationsApi";
import { getSupabase } from "@/lib/supabaseClient";
import { updateToolRemote } from "@/lib/toolsApi";
import { updateVendorRemote } from "@/lib/vendorsApi";
import { hasPermission } from "@/permissions";
import { useStore } from "@/store";
import { dataSource } from "./dataSets";
import { ANY_USER, type AgentAction, type AgentActionOutcome } from "./types";

const text = (p: Record<string, unknown>, k: string) =>
  String(p[k] ?? "").trim();
const fail = (message: string): AgentActionOutcome => ({ ok: false, message });
const need = (p: Record<string, unknown>, k: string) => {
  const v = text(p, k);
  if (!v)
    throw new Error(
      `"${k}" is required and was not understood — please specify it.`,
    );
  return v;
};

/** A second identical expense, bill, payment or stock entry needs the user to say so. */
export function duplicateGuard(
  p: Record<string, unknown>,
  matches: string[],
): AgentActionOutcome | null {
  if (
    !matches.length ||
    p.confirmDuplicate === true ||
    p.confirmDuplicate === "true"
  )
    return null;
  return fail(
    `This looks already recorded (${matches.slice(0, 3).join("; ")}). Nothing was saved. Tell the user; only if they say it really is a second one, call again with confirmDuplicate true.`,
  );
}

export const CONFIRM_DUPLICATE = {
  confirmDuplicate: {
    type: "boolean",
    description:
      "Only true after the user was told an identical entry exists and said this is a second, separate one.",
  },
} as const;

// ── stock ─────────────────────────────────────────────────────────────
const CATEGORIES = [
  "raw_material",
  "consumable",
  "spare_part",
  "powder_coating_powder",
  "pretreatment_chemical",
];
const ITEM_DETAILS = [
  "brand",
  "shade",
  "ralCode",
  "finish",
  "powderType",
] as const;

async function insertAdjustment(
  itemId: string,
  change: number,
  reason: string,
) {
  const { error } = await getSupabase()
    .from("inventory_adjustments")
    .insert({ inventory_item_id: itemId, quantity_change: change, reason });
  if (!error) await dataSource.load("InventoryItems");
  return error?.message;
}

const createInventoryItem: AgentAction = {
  name: "createInventoryItem",
  description:
    "Create a new stock item. Call searchInventoryItems first and only create when nothing matches. Fill only details the user gave or that are clearly visible on a photo; never guess size, grade, finish or quantity.",
  permission: "inventory.create",
  riskLevel: "low",
  kind: "write",
  destructive: false,
  parameters: {
    type: "object",
    properties: {
      name: {
        type: "string",
        description: "Item name including size/grade if known.",
      },
      unit: {
        type: "string",
        description: "nos, kg, sheets, meters, litres...",
      },
      category: { type: "string", description: CATEGORIES.join(", ") },
      brand: { type: "string", description: "Brand." },
      shade: { type: "string", description: "Shade." },
      ralCode: { type: "string", description: "RAL code." },
      finish: { type: "string", description: "Finish." },
      powderType: { type: "string", description: "Powder type." },
      specificationsJson: {
        type: "string",
        description:
          'Other specifications as a JSON object, e.g. {"size":"M6 x 20"}.',
      },
      openingQuantity: {
        type: "number",
        description: "Quantity in hand now, only if the user gave it.",
      },
    },
    required: ["name", "unit"],
  },
  validate: (p) => {
    const category = text(p, "category") || undefined;
    if (category && !CATEGORIES.includes(category))
      throw new Error(`"category" must be one of ${CATEGORIES.join(", ")}.`);
    let specifications: Record<string, string> | undefined;
    if (text(p, "specificationsJson")) {
      try {
        specifications = Object.fromEntries(
          Object.entries(JSON.parse(text(p, "specificationsJson"))).map(
            ([k, v]) => [k, String(v)],
          ),
        );
      } catch {
        throw new Error('"specificationsJson" must be a JSON object.');
      }
    }
    const openingQuantity =
      p.openingQuantity == null || p.openingQuantity === ""
        ? undefined
        : Number(p.openingQuantity);
    if (openingQuantity !== undefined && !(openingQuantity > 0))
      throw new Error('"openingQuantity" must be a positive number.');
    return {
      name: need(p, "name"),
      unit: need(p, "unit"),
      category,
      specifications,
      openingQuantity,
      ...Object.fromEntries(
        ITEM_DETAILS.map((k) => [k, text(p, k) || undefined]),
      ),
    };
  },
  execute: async (p) => {
    const name = p.name as string;
    const same = useStore
      .getState()
      .inventoryItems.find(
        (i) => i.name.trim().toLowerCase() === name.toLowerCase(),
      );
    if (same)
      return fail(
        `"${same.name}" already exists (id ${same.id}, ${same.quantityAvailable} ${same.unit} in stock). Nothing was created.`,
      );
    const result = await createInventoryItemRemote({
      name,
      unit: p.unit as string,
      category: p.category as never,
      brand: p.brand as string | undefined,
      shade: p.shade as string | undefined,
      ralCode: p.ralCode as string | undefined,
      finish: p.finish as string | undefined,
      powderType: p.powderType as string | undefined,
      specifications: p.specifications as Record<string, string> | undefined,
    });
    if (result.status !== "success" || !result.data)
      return fail(
        `Could not create the item: ${result.error ?? result.status}`,
      );
    useStore.getState().addInventoryItem(result.data);
    let stock = "";
    if (p.openingQuantity) {
      const error = await insertAdjustment(
        result.data.id,
        p.openingQuantity as number,
        "Opening stock",
      );
      stock = error
        ? ` The opening quantity was NOT saved: ${error}`
        : ` Opening stock ${p.openingQuantity} ${p.unit}.`;
    }
    return {
      ok: true,
      message: `Created stock item "${result.data.name}" (id ${result.data.id}).${stock}`,
      data: { id: result.data.id },
    };
  },
};

const adjustInventoryStock: AgentAction = {
  name: "adjustInventoryStock",
  description:
    "Correct a stock count, keeping a record of why. For goods bought use recordInventoryPurchase and for goods used use recordInventoryUsage; use this only for count differences, damage or opening stock. Call searchInventoryItems first.",
  permission: "inventory.edit",
  riskLevel: "high",
  kind: "write",
  destructive: false,
  parameters: {
    type: "object",
    properties: {
      inventoryItemId: {
        type: "string",
        description: "From searchInventoryItems.",
      },
      countedQuantity: {
        type: "number",
        description: "What is actually in stock now.",
      },
      quantityChange: {
        type: "number",
        description:
          "Or the difference: positive adds, negative removes. Give one of the two.",
      },
      reason: { type: "string", description: "Why, in the user's words." },
    },
    required: ["inventoryItemId", "reason"],
  },
  validate: (p) => {
    let counted =
      p.countedQuantity == null || p.countedQuantity === ""
        ? undefined
        : Number(p.countedQuantity);
    let change =
      p.quantityChange == null || p.quantityChange === ""
        ? undefined
        : Number(p.quantityChange);
    // the model fills the field it is not using with 0, or sends both
    if (change === 0) change = undefined;
    if (counted === 0 && change !== undefined && change > 0)
      counted = undefined;
    if (counted === undefined && change === undefined)
      throw new Error("Give countedQuantity or quantityChange.");
    if (counted !== undefined && !(counted >= 0))
      throw new Error('"countedQuantity" cannot be negative.');
    if (change !== undefined && !(Number.isFinite(change) && change !== 0))
      throw new Error('"quantityChange" must be a non-zero number.');
    const reason = need(p, "reason");
    if (reason.length < 3) throw new Error("Give a reason for the correction.");
    return {
      inventoryItemId: need(p, "inventoryItemId"),
      counted,
      change,
      reason,
    };
  },
  execute: async (p) => {
    const item = useStore
      .getState()
      .inventoryItems.find((i) => i.id === p.inventoryItemId);
    if (!item)
      return fail(
        "No stock item has that id. Call searchInventoryItems first.",
      );
    const counted = p.counted as number | undefined;
    const difference =
      counted === undefined
        ? undefined
        : Math.round((counted - item.quantityAvailable) * 1000) / 1000;
    const given = p.change as number | undefined;
    if (difference !== undefined && given !== undefined && difference !== given)
      return fail(
        `The count ${counted} and the change ${given} disagree: stock is ${item.quantityAvailable} ${item.unit}. Ask which is right.`,
      );
    const change = difference ?? (given as number);
    if (!change)
      return fail(
        `Stock is already ${item.quantityAvailable} ${item.unit}; nothing to change.`,
      );
    const error = await insertAdjustment(item.id, change, p.reason as string);
    if (error) return fail(`Could not correct the stock: ${error}`);
    return {
      ok: true,
      message: `${item.name}: ${item.quantityAvailable} → ${Math.round((item.quantityAvailable + change) * 1000) / 1000} ${item.unit} (${p.reason}).`,
      data: { id: item.id },
    };
  },
};

// ── drawings ──────────────────────────────────────────────────────────
/** The drawing module stores PDFs, so a photographed drawing becomes a one-page PDF. */
async function asPdf(blob: Blob): Promise<{ pdf: Blob; pages: number }> {
  const { PDFDocument } = await import("pdf-lib");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes[0] === 0x25 && bytes[1] === 0x50) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    return {
      pdf: new Blob([bytes], { type: "application/pdf" }),
      pages: doc.getPageCount(),
    };
  }
  const doc = await PDFDocument.create();
  const image =
    bytes[0] === 0x89 ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  doc
    .addPage([image.width, image.height])
    .drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
  return {
    pdf: new Blob([new Uint8Array(await doc.save())], {
      type: "application/pdf",
    }),
    pages: 1,
  };
}

const fileDrawing: AgentAction = {
  name: "fileDrawing",
  description:
    "Save a drawing the user attached in this chat (PDF, JPG or PNG) into the drawing module under a project. First suggest likely projects (findProject) and let the user choose.",
  permission: "drawing_editor.create",
  riskLevel: "low",
  kind: "write",
  destructive: false,
  parameters: {
    type: "object",
    properties: {
      attachmentId: {
        type: "string",
        description: "The attachmentId of the file, exactly as given.",
      },
      projectId: { type: "string", description: "Resolved with findProject." },
      title: {
        type: "string",
        description: "File name to save it as, e.g. BRKT-204 rev B.",
      },
      category: { type: "string", description: "Optional drawing category." },
      ...CONFIRM_DUPLICATE,
    },
    required: ["attachmentId", "projectId", "title"],
  },
  validate: (p) => ({
    attachmentId: need(p, "attachmentId"),
    projectId: need(p, "projectId"),
    title: need(p, "title")
      .replace(/\.(pdf|jpe?g|png)$/i, "")
      .replace(/[\\/:*?"<>|]+/g, "-")
      .slice(0, 120),
    category: text(p, "category") || undefined,
    confirmDuplicate: p.confirmDuplicate,
  }),
  execute: async (p, ctx) => {
    const project = useStore
      .getState()
      .projects.find((x) => x.id === p.projectId);
    if (!project)
      return fail("No project has that id. Call findProject first.");
    const fileName = `${p.title}.pdf`;
    const { data: same, error } = await getSupabase()
      .from("drawings")
      .select("id")
      .eq("project_id", project.id)
      .ilike("file_name", fileName.replace(/[%_]/g, "\\$&"));
    if (error)
      return fail(`Could not check for an existing drawing: ${error.message}`);
    const duplicate = duplicateGuard(
      p,
      same?.length
        ? [`${fileName} is already filed under ${project.projectNo}`]
        : [],
    );
    if (duplicate) return duplicate;
    const found = await resolveAttachment(p.attachmentId as string);
    const file =
      found &&
      (
        await getSupabase()
          .storage.from(AGENT_DOCUMENTS_BUCKET)
          .download(found.path)
      ).data;
    if (!file)
      return fail(
        "That attachment could not be read. Ask the user to attach it again.",
      );
    const { pdf, pages } = await asPdf(file);
    const drawing = await uploadDrawing({
      fileName,
      pdfBlob: pdf,
      numPages: pages,
      projectId: project.id,
      ownerType: "project",
      ownerId: project.id,
      category: p.category as string | undefined,
      uploadedBy: ctx.currentUser.id,
      uploadedByName: ctx.currentUser.username,
    } as Parameters<typeof uploadDrawing>[0]);
    return {
      ok: true,
      message: `Filed ${fileName} under ${project.projectNo} ${project.projectName}.`,
      data: { id: drawing.id },
    };
  },
};

// ── edit and cancel ───────────────────────────────────────────────────
type Row = Record<string, unknown> & { id: string };
type Field = "text" | "number" | "date" | readonly string[];
interface Kind {
  permission: string;
  rows: () => unknown[];
  /** what a person calls one: its number or name */
  names: (r: Row) => unknown[];
  fields: Record<string, Field>;
  save: (
    next: never,
  ) => Promise<{ status: string; error?: string; data?: unknown }>;
  apply?: (saved: never) => void;
}
const s = () => useStore.getState();

export const RECORD_KINDS: Record<string, Kind> = {
  vendor: {
    permission: "vendors.edit",
    rows: () => s().vendors,
    names: (r) => [r.name],
    fields: {
      name: "text",
      phone: "text",
      email: "text",
      address: "text",
      gstNumber: "text",
    },
    save: updateVendorRemote,
    apply: (v) => s().updateVendor(v),
  },
  project: {
    permission: "projects.edit",
    rows: () => s().projects,
    names: (r) => [r.projectNo, r.projectName],
    fields: { projectName: "text", workDescription: "text" },
    save: updateProjectRemote,
    apply: (v) => s().updateProject(v),
  },
  quotation: {
    permission: "quotations.edit",
    rows: () => s().quotations,
    names: (r) => [r.qtNo],
    fields: {
      status: ["Draft", "Sent", "Accepted", "Rejected"],
      validUntil: "date",
      terms: "text",
      notes: "text",
    },
    save: updateQuotationRemote,
    apply: (v) => s().updateQuotation(v),
  },
  invoice: {
    permission: "invoices.edit",
    rows: () => s().invoices,
    names: (r) => [r.invNo],
    fields: {
      dueDate: "date",
      paymentTerms: "text",
      notes: "text",
      deliveryVehicleNo: "text",
      deliveryDestination: "text",
    },
    save: updateInvoiceRemote,
    apply: (v) => s().updateInvoice(v),
  },
  companyPO: {
    permission: "company_po.edit",
    rows: () => s().companyPOs,
    names: (r) => [r.cpoNumber],
    // "Received" also moves stock, so it stays on the screen
    fields: {
      status: ["Draft", "Sent"],
      expectedDeliveryDate: "date",
      deliveryAddress: "text",
      notes: "text",
    },
    save: updateCompanyPORemote,
    apply: (v) => s().updateCompanyPO(v),
  },
  deliveryChallan: {
    permission: "delivery_challans.edit",
    rows: () => s().deliveryChallans,
    names: (r) => [r.dcNo],
    fields: {
      status: ["Prepared", "Dispatched", "Delivered"],
      vehicleNo: "text",
      driverName: "text",
      receiverName: "text",
    },
    save: updateDeliveryChallanRemote,
    apply: (v) => s().updateDeliveryChallan(v),
  },
  customerPO: {
    permission: "purchase_orders.edit",
    rows: () => s().masterPOs,
    names: (r) => [r.poNumber],
    fields: {
      status: ["Open", "In Progress", "Completed"],
      deliveryDate: "date",
      deliveryAddress: "text",
      notes: "text",
    },
    save: updateMasterPORemote,
    apply: (v) => s().updateMasterPO(v),
  },
  projectPurchaseOrder: {
    permission: "projects.edit",
    rows: () => s().projects.flatMap((p) => p.pos ?? []),
    names: (r) => [r.poNumber],
    fields: { status: ["Received", "Confirmed", "Cancelled"] },
    save: (r: Row) =>
      updateProjectPurchaseOrderStatusRemote(r.id, r.status as never),
  },
  employee: {
    permission: "employees.edit",
    rows: () => s().employees,
    names: (r) => [r.name, r.employeeCode],
    fields: { name: "text", phone: "text", designation: "text" },
    save: updateEmployeeRemote,
    apply: (v) => s().updateEmployee(v),
  },
  machine: {
    permission: "machinery.edit",
    rows: () => s().machines,
    names: (r) => [r.machineCode, r.name],
    fields: {
      name: "text",
      location: "text",
      department: "text",
      currentStatus: [
        "Operational",
        "Under Maintenance",
        "Breakdown",
        "Idle",
        "Decommissioned",
      ],
    },
    save: updateMachineRemote,
    apply: (v) => s().updateMachine(v),
  },
  tool: {
    permission: "tools.edit",
    rows: () => s().tools,
    names: (r) => [r.toolCode, r.name],
    fields: { name: "text", location: "text", notes: "text" },
    save: updateToolRemote,
    apply: (v) => s().updateTool(v),
  },
  inventoryItem: {
    permission: "inventory.edit",
    rows: () => s().inventoryItems,
    names: (r) => [r.name],
    fields: {
      name: "text",
      unit: "text",
      reorderLevel: "number",
      unitCost: "number",
      category: CATEGORIES,
      brand: "text",
      shade: "text",
      ralCode: "text",
      finish: "text",
    },
    save: (r: Row) => updateInventoryItemRemote(r.id, r as never),
    apply: (v) => s().updateInventoryItem(v),
  },
  pettyExpense: {
    permission: "petty_expenses.edit",
    rows: () => s().pettyExpenses,
    names: () => [],
    fields: { amount: "number", date: "date", notes: "text" },
    save: updatePettyExpenseRemote,
    apply: (v) => s().updatePettyExpense(v),
  },
};

function findRecord(kind: Kind, wanted: string): Row | string {
  const rows = kind.rows() as Row[];
  const byId = rows.find((r) => r.id === wanted);
  if (byId) return byId;
  const w = wanted.toLowerCase();
  const hits = rows.filter((r) =>
    kind.names(r).some(
      (n) =>
        String(n ?? "")
          .trim()
          .toLowerCase() === w,
    ),
  );
  if (hits.length === 1) return hits[0];
  return hits.length
    ? `${hits.length} records are called "${wanted}". Use the id of the one meant.`
    : `No record matches "${wanted}". Search for it first and use its id or exact number.`;
}

function checked(field: Field, key: string, value: unknown): unknown {
  const v = String(value ?? "").trim();
  if (field === "number") {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || (key === "amount" && n === 0))
      throw new Error(`"${key}" must be a positive number.`);
    return n;
  }
  if (field === "date") {
    if (!isIsoDate(v))
      throw new Error(`"${key}" must be a real date, YYYY-MM-DD.`);
    return v;
  }
  if (field === "text") {
    if (!v && key.toLowerCase().includes("name"))
      throw new Error(`"${key}" cannot be empty.`);
    return v.slice(0, 2000);
  }
  const hit = field.find((o) => o.toLowerCase() === v.toLowerCase());
  if (!hit) throw new Error(`"${key}" must be one of ${field.join(", ")}.`);
  return hit;
}

const editRecord: AgentAction = {
  name: "editRecord",
  description: `Change or cancel an existing record, one record per call. Search first to get its id or exact number. recordType and the fields it accepts: ${Object.entries(
    RECORD_KINDS,
  )
    .map(
      ([type, k]) =>
        `${type} (${Object.entries(k.fields)
          .map(([f, t]) => (Array.isArray(t) ? `${f}=${t.join("/")}` : f))
          .join(", ")})`,
    )
    .join(
      "; ",
    )}. To cancel: projectPurchaseOrder status Cancelled, or quotation status Rejected. Nothing can be deleted, and line items, amounts of documents and payments cannot be changed here.`,
  permission: ANY_USER,
  riskLevel: "high",
  kind: "write",
  destructive: false,
  parameters: {
    type: "object",
    properties: {
      recordType: {
        type: "string",
        description: Object.keys(RECORD_KINDS).join(", "),
      },
      record: {
        type: "string",
        description: "The record's id, number or exact name.",
      },
      changesJson: {
        type: "string",
        description: 'JSON object of new values, e.g. {"phone":"9876500000"}.',
      },
    },
    required: ["recordType", "record", "changesJson"],
  },
  validate: (p) => {
    const kind = RECORD_KINDS[need(p, "recordType")];
    if (!kind)
      throw new Error(
        `"recordType" must be one of ${Object.keys(RECORD_KINDS).join(", ")}.`,
      );
    let changes: Record<string, unknown>;
    try {
      changes = JSON.parse(need(p, "changesJson"));
    } catch {
      throw new Error('"changesJson" must be a JSON object.');
    }
    const entries = Object.entries(changes ?? {});
    if (!entries.length) throw new Error("Say what to change.");
    return {
      recordType: text(p, "recordType"),
      record: need(p, "record"),
      changes: Object.fromEntries(
        entries.map(([key, value]) => {
          const field = Object.hasOwn(kind.fields, key)
            ? kind.fields[key]
            : undefined;
          if (!field)
            throw new Error(
              `"${key}" cannot be changed for a ${p.recordType}. Changeable: ${Object.keys(kind.fields).join(", ")}.`,
            );
          return [key, checked(field, key, value)];
        }),
      ),
    };
  },
  execute: async (p, ctx) => {
    const kind = RECORD_KINDS[p.recordType as string];
    if (!hasPermission(ctx.currentUser, kind.permission))
      return fail(
        `Blocked: you don't have permission (${kind.permission}) to do this.`,
      );
    const current = findRecord(kind, p.record as string);
    if (typeof current === "string") return fail(current);
    const changes = p.changes as Record<string, unknown>;
    if (p.recordType === "vendor" && changes.name) {
      const taken = s().vendors.some(
        (v) =>
          v.id !== current.id &&
          v.name.trim().toLowerCase() === String(changes.name).toLowerCase(),
      );
      if (taken)
        return fail(`Another vendor is already called "${changes.name}".`);
    }
    const before = Object.entries(changes)
      .map(([k, v]) => `${k}: ${current[k] ?? "(empty)"} → ${v}`)
      .join(", ");
    const result = await kind.save({ ...current, ...changes } as never);
    if (result.status !== "success" || result.data === undefined)
      return fail(`Nothing was changed: ${result.error ?? result.status}`);
    kind.apply?.(result.data as never);
    return {
      ok: true,
      message: `Updated ${p.recordType} ${String(kind.names(current)[0] ?? current.id)} — ${before}.`,
      data: { id: current.id },
    };
  },
};

export const OPERATION_ACTIONS: Record<string, AgentAction> = {
  createInventoryItem,
  adjustInventoryStock,
  fileDrawing,
  editRecord,
};
