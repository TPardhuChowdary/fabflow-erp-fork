// Which data each agent tool reads, loaded again just before the tool runs, so
// nothing is answered or written from the copy taken when the app was opened.
// dataSets.test.ts fails if a tool reads data that is not listed for it.
import * as hydration from "@/lib/hydration";
import type { RECORD_TYPES } from "@/lib/share/documentRecords";
import { isSupabaseConfigured } from "@/lib/supabaseClient";
import { useQmsStore } from "@/qms/store/useQmsStore";
import { useStore } from "@/store";

// a project carries its purchase orders and team, so the three go together
export const GROUPS: Record<string, string[]> = {
  Projects: ["Projects", "ProjectPurchaseOrders", "ProjectEmployees"],
};
// loaders that are not called hydrate<Name>
const HYDRATE: Record<string, string> = {
  StageCompletions: "QmsStageCompletions",
  ProjectProductions: "ProjectProductionStages",
};

export const TOOL_DATA: Record<string, readonly string[]> = {
  addTenderRequirement: ["TenderRequirements", "Tenders"],
  assignQmsInspectionStage: ["Employees", "InspectionSheets", "Projects"],
  completeMaterialRequisition: ["BomRequisitions"],
  createBillableService: ["Machines"],
  createCompanyPO: ["CompanyPOs", "Projects", "Vendors"],
  createCustomer: ["Customers"],
  createDeliveryChallan: ["Customers", "DeliveryChallans", "Projects"],
  createDie: ["Dies", "Machines"],
  createEmployee: ["Employees"],
  createExpenseFloat: ["Employees", "ExpenseFloats", "Projects"],
  createInvoice: [
    "CompanySettings",
    "Customers",
    "DeliveryChallans",
    "Invoices",
    "Projects",
  ],
  createMachine: ["Machines"],
  createPayable: ["Payables", "Projects", "Vendors"],
  createPettyExpense: [
    "Employees",
    "ExpenseFloats",
    "PettyExpenses",
    "Projects",
  ],
  createProject: ["Customers", "ProjectProductions", "Projects"],
  createQuotation: [
    "CompanySettings",
    "Customers",
    "Projects",
    "QuotationRevisions",
    "Quotations",
  ],
  createRepeatOrder: [
    "BomItems",
    "BomRequisitions",
    "InternalCostings",
    "ProjectProductions",
    "Projects",
  ],
  createSalaryAdvance: ["AdvanceRecords", "Employees"],
  createScrapRecord: ["Projects", "ScrapRecords"],
  createTender: ["Tenders"],
  createTool: ["Tools"],
  createVendor: ["Vendors"],
  createWorkCard: ["Employees", "Projects"],
  deletePayablePayment: ["PayablePayments", "Payables"],
  exportLedger: [
    "CompanyPOs",
    "CompanySettings",
    "Customers",
    "Invoices",
    "PayablePayments",
    "Payables",
    "Payments",
    "Quotations",
    "Vendors",
  ],
  findAttentionItems: [
    "InspectionSheets",
    "Invoices",
    "JobCards",
    "ProjectProductions",
    "ProjectQmsInspections",
    "Projects",
    "StageCompletions",
  ],
  findCustomer: ["Customers"],
  findCustomersWithOverdueBalanceAndActiveQuotation: [
    "Customers",
    "Invoices",
    "Quotations",
  ],
  findEmployee: ["Employees"],
  findJobCard: ["JobCards"],
  findMyAssignedInspections: ["InspectionSheets", "StageCompletions"],
  findPendingQmsInspections: [
    "InspectionSheets",
    "JobCards",
    "ProjectProductions",
    "ProjectQmsInspections",
    "Projects",
    "StageCompletions",
  ],
  findProject: ["Projects"],
  findTender: ["Tenders"],
  getAttendance: ["Employees"],
  getCustomerActivity: ["Customers", "Projects"],
  getCustomerLedger: ["Customers", "Invoices", "Payments", "Quotations"],
  getCustomerOverview: [
    "Customers",
    "DeliveryChallans",
    "Employees",
    "InspectionSheets",
    "Invoices",
    "JobCards",
    "ProjectProductions",
    "ProjectQmsInspections",
    "Projects",
    "StageCompletions",
  ],
  getDeliveryStatus: ["DeliveryChallans", "Projects"],
  getEmployeeOverload: ["Employees", "Projects"],
  getEmployeeWorkload: ["Employees", "Projects"],
  getExpenseSummary: ["PettyExpenses"],
  getFinancialSummary: ["Customers", "Projects"],
  getInvoiceStatus: ["Invoices"],
  getPayablesSummary: ["Payables"],
  getProductionForDate: ["JobCards", "Projects"],
  getProjectDocuments: ["Invoices", "Payments", "Projects"],
  getProjectMaterials: ["BomItems", "BomRequisitions"],
  getProjectProfitability: [
    "InternalCostings",
    "InventoryItems",
    "InventoryUsages",
    "OutsourcedWorks",
    "PettyExpenses",
    "Projects",
  ],
  getProjectProgress: [
    "DeliveryChallans",
    "Invoices",
    "JobCards",
    "MasterPOs",
    "Payments",
    "Projects",
    "Quotations",
  ],
  getProjectPurchaseOrder: ["Projects"],
  getProjectStatus: [
    "Employees",
    "InspectionSheets",
    "JobCards",
    "ProjectProductions",
    "ProjectQmsInspections",
    "Projects",
    "StageCompletions",
  ],
  getVendorLedger: ["CompanyPOs", "PayablePayments", "Payables", "Vendors"],
  listDelayedProjects: [
    "DeliveryChallans",
    "Invoices",
    "JobCards",
    "MasterPOs",
    "Payments",
    "Projects",
    "Quotations",
  ],
  listInvoicesByStatus: ["Customers"],
  listJobCardsByStatus: ["JobCards", "Projects"],
  listPoFollowups: ["Employees", "MasterPOs", "Projects", "Quotations"],
  recordCustomerPO: [
    "MasterPOs",
    "Projects",
    "QuotationPurchaseOrders",
    "QuotationRevisions",
    "Quotations",
  ],
  recordInventoryPurchase: ["InventoryItems", "InventoryPurchases"],
  recordInventoryUsage: ["InventoryItems", "InventoryUsages", "Projects"],
  recordMachineServiceUsage: [
    "BillableServices",
    "MachineServiceRates",
    "Projects",
  ],
  recordMaterialPurchase: ["BomRequisitions", "Projects", "Vendors"],
  recordPayablePayment: ["PayablePayments", "Payables"],
  recordPayment: ["Invoices", "Payments"],
  recordStageTransaction: ["ProjectProductions", "Projects", "Vendors"],
  searchBillableServices: ["BillableServices", "MachineServiceRates"],
  searchCompanyPOs: ["CompanyPOs"],
  searchCustomerPOs: ["QuotationPurchaseOrders"],
  searchCustomers: ["Customers"],
  searchDeliveryChallans: ["DeliveryChallans"],
  searchDies: ["Dies"],
  searchExpenseFloats: ["ExpenseFloats"],
  searchInventoryItems: ["InventoryItems"],
  searchInvoices: ["Invoices"],
  searchMachines: ["Machines"],
  searchMaterialRequisitions: ["BomRequisitions"],
  searchQuotations: ["Quotations"],
  searchTools: ["Tools"],
  searchVendors: ["Vendors"],
  updateCustomer: ["Customers"],
  updatePayable: ["Payables"],
  updateProductionStageStatus: [
    "BomItems",
    "InventoryItems",
    "ProjectProductions",
    "ProjectQmsInspectionOverrides",
    "ProjectQmsInspections",
    "Projects",
  ],
  createInventoryItem: ["InventoryItems"],
  adjustInventoryStock: ["InventoryItems"],
  fileDrawing: ["Projects"],
};

const DOCUMENT_SETS: Record<(typeof RECORD_TYPES)[number], string> = {
  invoice: "Invoices",
  quotation: "Quotations",
  delivery_challan: "DeliveryChallans",
  company_po: "CompanyPOs",
};

export const EDIT_SETS: Record<string, readonly string[]> = {
  vendor: ["Vendors"],
  project: ["Projects"],
  quotation: ["Quotations"],
  invoice: ["Invoices"],
  companyPO: ["CompanyPOs"],
  deliveryChallan: ["DeliveryChallans"],
  customerPO: ["MasterPOs"],
  projectPurchaseOrder: ["Projects"],
  employee: ["Employees"],
  machine: ["Machines"],
  tool: ["Tools"],
  inventoryItem: ["InventoryItems"],
  pettyExpense: ["PettyExpenses"],
};

/** The WhatsApp-only sendDocument tool reads different data for each type. */
function documentData(type: string): string[] {
  const set = DOCUMENT_SETS[type as keyof typeof DOCUMENT_SETS];
  return set
    ? [set, "Customers", "CompanySettings", "Projects"]
    : ["Customers", "Vendors", "Projects"];
}

export const dataFor = (
  tool: string,
  params: Record<string, unknown> = {},
): readonly string[] =>
  tool === "sendDocument"
    ? documentData(String(params.documentType))
    : tool === "editRecord"
      ? (EDIT_SETS[String(params.recordType)] ?? [])
      : (TOOL_DATA[tool] ?? []);

type Result = { status: string; data?: unknown };
const loaderOf = (name: string) =>
  (hydration as unknown as Record<string, (() => Promise<Result>) | undefined>)[
    `hydrate${HYDRATE[name] ?? name}`
  ];
const setterOf = (name: string) => {
  const setter = `set${name}FromServer`;
  for (const store of [useStore, useQmsStore]) {
    const fn = (
      store.getState() as unknown as Record<
        string,
        ((data: unknown) => void) | undefined
      >
    )[setter];
    if (fn) return fn;
  }
  return undefined;
};

/** Names (after grouping) with no loader or store setter; checked by the test. */
export function missingDataSets(): string[] {
  const names = new Set([
    ...Object.values(TOOL_DATA).flat(),
    ...Object.values(DOCUMENT_SETS),
    ...Object.values(EDIT_SETS).flat(),
    "CompanySettings",
    "Vendors",
  ]);
  return [...names]
    .flatMap((n) => GROUPS[n] ?? [n])
    .filter((n) => !loaderOf(n) || !setterOf(n));
}

async function load(name: string): Promise<boolean> {
  const parts = GROUPS[name] ?? [name];
  const results = await Promise.all(
    parts.map((p) => loaderOf(p)?.().catch(() => undefined)),
  );
  // applied in order: orders and team attach to projects that must be there
  return parts.every((part, i) => {
    const r = results[i];
    const apply = setterOf(part);
    if (!apply || r?.status !== "success" || r.data === undefined) return false;
    apply(r.data);
    return true;
  });
}

/** Where data is loaded from; an object so tests can run without a server. */
export const dataSource = { live: () => isSupabaseConfigured, load };

/**
 * Loads what a tool reads. `cache` shares one load between the tools of a turn;
 * leave it out to force a new read. Returns what could not be loaded, or null.
 */
export async function refreshFor(
  tool: string,
  params: Record<string, unknown>,
  cache?: Map<string, Promise<boolean>>,
): Promise<string | null> {
  if (!dataSource.live()) return null;
  const names = dataFor(tool, params);
  const loaded = await Promise.all(
    names.map((name) => {
      let p = cache?.get(name);
      if (!p) {
        p = dataSource.load(name).catch(() => false);
        cache?.set(name, p);
      }
      return p;
    }),
  );
  const failed = names.filter((_, i) => !loaded[i]);
  // a failed load is tried again by the next tool that needs it
  for (const name of failed) cache?.delete(name);
  return failed.length ? failed.join(", ") : null;
}
