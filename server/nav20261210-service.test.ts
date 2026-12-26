/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Router, useLocation } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSimpleMaintenanceSnapshot } from "@shared/simpleMaintenance";

const fixture = vi.hoisted(() => ({
  language: "en", permissions: {} as Record<string, boolean>, reads: {} as Record<string, any>,
  calls: [] as { path: string; input: any; enabled: boolean }[], writes: vi.fn(), retry: vi.fn(), motion: [] as any[], reduced: false,
  pending: "",
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ language: fixture.language, isRtl: fixture.language === "ar", text: (ar: string, en: string) => fixture.language === "ar" ? ar : en }) }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: fixture.permissions, canView: (name: string) => Boolean(fixture.permissions[name + "View"]), isAdmin: false }) }));
vi.mock("@/hooks/useBusinessSettings", () => ({ useBusinessSettings: () => ({ settings: { storeNameArabic: "Synthetic", phone: "", address: "", logoUrl: "" } }) }));
vi.mock("@/lib/scanSounds", () => ({ playPageFlipOpenSound: vi.fn(), playPageFlipCloseSound: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
// Capture animation props to verify page preference mapping; Radix layers stay real.
vi.mock("framer-motion", () => ({
  useReducedMotion: () => fixture.reduced,
  AnimatePresence: ({ children }: any) => children,
  motion: new Proxy({}, { get: (_target, tag: string) => ({ initial, animate, exit, transition, children, ...props }: any) => {
    fixture.motion.push({ tag, initial, animate, exit, transition }); return createElement(tag, props, children);
  } }),
}));
vi.mock("recharts", () => ({ ResponsiveContainer: ({ children }: any) => children, BarChart: () => null, Bar: () => null, XAxis: () => null, YAxis: () => null, CartesianGrid: () => null, Tooltip: () => null, Cell: () => null, PieChart: () => null, Pie: () => null, Legend: () => null }));
vi.mock("@/lib/trpc", () => {
  const query = (path: string) => ({ useQuery: (input: any, options?: any) => {
    const enabled = options?.enabled !== false;
    fixture.calls.push({ path, input, enabled });
    if (!enabled) return { data: undefined, isLoading: false, isError: false, refetch: fixture.retry };
    if (!(path in fixture.reads)) throw new Error(`Unexpected isolated read: ${path}`);
    const state = fixture.reads[path];
    if (state?.__query) return { ...state, refetch: fixture.retry };
    return { data: state, isLoading: false, isError: false, isSuccess: true, refetch: fixture.retry };
  } });
  const mutation = { useMutation: () => ({ isPending: false, mutate: fixture.writes, mutateAsync: fixture.writes }) };
  const names = ["servicePayment","recordTechnicianObligation","settleTechnician","reverseTechnicianPayment","returnUnrepairedDevice","confirmCommunication","createEstimate","createSpecialPartRequest","decideEstimate","prepareCommunication","recordDiagnosis","recordPartDeposit","refundPartDeposit","resolveSlaAlert","scanStoreSlaNow","sendEstimate","submitQa","updatePartRequest","updateSlaPolicy","updateSlaPolicy", "evaluateSla", "acknowledgeSlaAlert", "recordDiagnosis", "createEstimate", "updateEstimate", "sendEstimate", "decideEstimate", "createSpecialPartRequest", "updatePartRequest", "recordPartDeposit", "refundPartDeposit", "submitQa", "prepareCommunication", "confirmCommunication", "simpleReceive", "simpleUpdate", "simpleStart", "simpleComplete", "simpleCancel", "deliver", "create", "update", "assignTechnician", "setPriority", "pauseWork", "resumeWork", "complete", "deliverAll", "delete", "uploadIntakePhoto", "start", "addPart", "removePart", "markRead", "reply", "close", "reopen", "extend", "void", "createClaim", "updateClaim", "resolveClaim", "syncMaintenanceStatus"];
  const make = (prefix: string, queries: string[]) => Object.assign(Object.fromEntries(queries.map(name => [name, query(prefix + "." + name)])), Object.fromEntries(names.map(name => [name, { useMutation: () => ({ isPending: fixture.pending === prefix + "." + name, mutate: fixture.writes, mutateAsync: fixture.writes }) }])));
  const external = make("externalMaintenance", ["cancellationParts","financialHistory","customerPaymentHistory","list", "getById", "searchCustomers", "partInventoryOptions", "queueSummary", "profitStats", "photos", "photoUrl", "estimateList", "diagnosisList", "documentBundle", "estimateInventoryOptions", "parts", "qaList", "communicationList", "events", "partRequestList"]);
  external.customerAccounts = { list: query("externalMaintenance.customerAccounts.list"), get: query("externalMaintenance.customerAccounts.get"), previewSettlement: mutation, executeSettlement: mutation, previewDebtPayment: mutation, executeDebtPayment: mutation };
  const utils: any = new Proxy(() => {}, { get: () => utils, apply: () => Promise.resolve() });
  return { trpc: { useUtils: () => utils, externalMaintenance: external,
    maintenance: make("maintenance", ["list", "technicians"]), inventory: make("inventory", ["listAvailable"]), suppliers: make("suppliers", ["list"]), sales: make("sales", ["list"]),
    maintenanceEngagement: make("maintenanceEngagement", ["slaPolicy", "slaAlerts", "communicationList"]),
    support: make("support", ["list", "getById"]), warranties: make("warranties", ["list", "stats", "expiringSoon", "listClaims", "costReport", "problematicDevices", "replacementInventoryOptions"]),
  } };
});
import Maintenance from "@/pages/Maintenance";
import Warranties, { CreateClaimForm, CreateWarrantyForm } from "@/pages/Warranties";
import Support from "@/pages/Support";
import InternalMaintenanceTab from "@/pages/InternalMaintenanceTab";
import { ServiceAlertDialogContent, serviceRepairStatus } from "@/components/maintenance/ServiceNavigation";
import { AlertDialog, AlertDialogCancel, AlertDialogTitle, AlertDialogDescription } from "@/components/ui/alert-dialog";

let host: HTMLDivElement, root: Root, route: ReturnType<typeof memoryLocation>;
const repairId = "synthetic-repair-001";
const repair = (status = "received", simple = true) => ({ id: repairId, customerName: "Synthetic customer", customerPhone: null, deviceModel: "Exact linked device", issueDescription: "Synthetic repair issue", status, chargeAmount: 0, receivedDate: "2026-12-10", workflowTemplateSnapshot: simple ? JSON.stringify(createSimpleMaintenanceSnapshot({ partSource: "none", quantity: 1, partCharge: 0, laborCharge: 0, actualPartCost: null, actualLaborCost: 0, chargeAmount: 0 })) : null });
const ticket = { id: "synthetic-ticket-001", subject: "Exact synthetic ticket", status: "open", priority: "normal", category: "technical", createdAt: "2026-12-10", messages: [], replies: [], message: "Synthetic ticket body", attachments: [] };
async function flush() { await act(async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setTimeout(resolve, 0)); }); }
async function mount(child: React.ReactNode) { await act(async () => root.render(createElement(Router, { hook: route.hook }, child))); await flush(); }
function button(name: string, scope: ParentNode = document) { const node = [...scope.querySelectorAll<HTMLButtonElement>("button")].find(node => (node.getAttribute("aria-label") || node.textContent?.trim()) === name); if (!node) throw new Error(`Button missing: ${name}`); return node; }
async function click(name: string, scope: ParentNode = document) { await act(async () => button(name, scope).click()); await flush(); }
async function fill(selector: string, value: string) { const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!; await act(async () => { Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); }); }
function RoutePages() { const [path] = useLocation(); return path === "/maintenance" ? createElement(Maintenance) : path === "/warranties" ? createElement(Warranties) : createElement(Support); }
function setupReads() {
  fixture.reads = { "externalMaintenance.customerAccounts.list": { items: [], complete: true, nextCursor: null }, "externalMaintenance.getById": repair(), "externalMaintenance.list": { items: [], pagination: { total: 0, page: 1, totalPages: 1 } }, "externalMaintenance.queueSummary": {}, "externalMaintenance.profitStats": null,
    "externalMaintenance.financialHistory": { events: [], netServiceDeposit: 0 }, "externalMaintenance.customerPaymentHistory": { events: [], netServiceDeposit: 0 },
    "externalMaintenance.searchCustomers": [],
    "maintenanceEngagement.slaPolicy": undefined, "maintenanceEngagement.slaAlerts": [],
    "maintenance.list": [], "maintenance.technicians": [], "inventory.listAvailable": [], "suppliers.list": [], "sales.list": [],
    "support.list": [ticket], "support.getById": ticket,
    "warranties.list": [], "warranties.stats": undefined, "warranties.expiringSoon": [], "warranties.listClaims": [{ id: "claim-001", claimNumber: "CLAIM-001", status: "open", decision: "pending", maintenanceId: repairId, problemDescription: "Synthetic issue", warranty: { customerName: "Synthetic", deviceName: "Warranty device" }, claimDate: "2026-12-10" }], "warranties.costReport": undefined, "warranties.problematicDevices": [],
  };
}
beforeEach(() => {
  vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("HTTP forbidden"); }));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0)); vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(() => [{ width: 100, height: 40 }] as any);
  fixture.language = "en"; fixture.permissions = { maintenanceView: true, maintenanceDiagnose: true, maintenanceComplete: true, maintenancePrice: true, maintenanceQa: true, maintenanceReceive: true, maintenanceManage: true, maintenanceParts: false, maintenanceFinancialDelivery: false, debtsManage: false, purchasesView: false }; fixture.calls = []; fixture.motion = []; fixture.reduced = false; vi.clearAllMocks(); setupReads();
  fixture.pending = "";
  localStorage.clear(); route = memoryLocation({ path: "/maintenance", record: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); expect(globalThis.fetch).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("service navigation repair, read-only mounted behavior", () => {
  it.each(["ar", "en"])("opens exact linked repair instead of stored internal workspace and returns to Claims (%s)", async language => {
    fixture.language = language; localStorage.setItem("milon-maintenance-workspace", "internal"); route = memoryLocation({ path: "/warranties?tab=claims", record: true });
    await mount(createElement(RoutePages));
    const link = document.querySelector<HTMLAnchorElement>('a[href^="/maintenance?"]')!;
    expect(link.getAttribute("href")).toContain("id=synthetic-repair-001"); await act(async () => link.click()); await flush();
    expect(document.querySelector('[role="tab"][data-state="active"]')?.textContent).toContain(language === "ar" ? "أجهزة الزبائن" : "Customer devices");
    const detail = document.querySelector('[role="dialog"]')!; expect(detail).not.toBeNull(); expect(detail.textContent).toContain(repairId); expect(detail.textContent).toContain("Exact linked device");
    expect(fixture.calls.some(call => call.path === "externalMaintenance.getById" && call.enabled && call.input.id === repairId)).toBe(true);
    const back = detail.querySelector<HTMLAnchorElement>('a[href^="/warranties?tab=claims"]')!; await act(async () => back.click()); await flush();
    expect(document.querySelector('[role="tab"][data-state="active"]')?.textContent).toBe(language === "ar" ? "المطالبات" : "Claims"); expect(fixture.writes).not.toHaveBeenCalled();
  });
  it.each(["missing", "error", "invalid", "empty-id", "restricted", "mismatch"])("keeps linked return available and never reports generic list success for %s", async state => {
    route = memoryLocation({ path: `/maintenance?id=${state === "invalid" ? "%2Fbad" : state === "empty-id" ? "" : repairId}&from=warranty-claim&claim=claim-001` });
    if (state === "missing") fixture.reads["externalMaintenance.getById"] = null;
    if (state === "error") fixture.reads["externalMaintenance.getById"] = { __query: true, isError: true, error: new Error("Synthetic refusal"), isLoading: false };
    if (state === "restricted") fixture.permissions.maintenanceView = false;
    if (state === "mismatch") fixture.reads["externalMaintenance.getById"] = { ...repair(), id: "another-id" };
    await mount(createElement(Maintenance)); expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(document.querySelector('a[href^="/warranties?tab=claims"]')).not.toBeNull();
    const section = host.querySelector('[aria-label="Linked repair request"]')!; expect(section.querySelector('[role="alert"],[role="status"]')).not.toBeNull();
    if (state === "invalid" || state === "empty-id" || state === "restricted") expect(fixture.calls.filter(call => call.path === "externalMaintenance.getById" && call.enabled)).toHaveLength(0);
    if (state === "error") { await click("Retry", section); expect(fixture.retry).toHaveBeenCalled(); }
  });
  it.each(["awaiting_approval", "waiting_for_parts", "qa_pending", "future_state"])("preserves %s state in exact repair details", async status => {
    fixture.reads["externalMaintenance.getById"] = repair(status, false); route = memoryLocation({ path: `/maintenance?id=${repairId}` }); await mount(createElement(Maintenance));
    const label = document.querySelector('[role="dialog"] [data-status]')!; expect(label.getAttribute("data-status")).toBe(status); expect(label.textContent).toBe(serviceRepairStatus(status)[1]);
  });
  it("hands a legacy record to the exact read API and returns to daily list without reopening details", async () => {
    fixture.reads["externalMaintenance.getById"] = repair("awaiting_approval", false);
    fixture.reads["externalMaintenance.diagnosisList"] = []; fixture.reads["externalMaintenance.estimateList"] = []; fixture.reads["externalMaintenance.documentBundle"] = { record: repair("awaiting_approval", false) }; fixture.reads["externalMaintenance.estimateInventoryOptions"] = [];
    route = memoryLocation({ path: `/maintenance?id=${repairId}` }); await mount(createElement(Maintenance)); await click("Continue previous request");
    for (let i = 0; i < 100 && !document.querySelector('[data-testid="maintenance-diagnosis-dialog"]'); i++) { await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); }); }
    expect(document.querySelector('[data-testid="maintenance-diagnosis-dialog"]')).not.toBeNull(); expect(document.querySelector('[aria-label="Selected previous request"]')?.textContent).toContain(repairId);
    expect(fixture.calls.filter(call => call.path === "externalMaintenance.list" && call.enabled).every(call => !call.input.search)).toBe(true);
    await click("Back to daily maintenance"); expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(document.activeElement?.getAttribute("aria-label")).toBe("Daily maintenance");
  });
  it("Support detail is a history entry with loading exit, scoped read and focus return", async () => {
    route = memoryLocation({ path: "/support", record: true }); fixture.reads["support.getById"] = { __query: true, isLoading: true };
    await mount(createElement(Support)); const opener = host.querySelector<HTMLButtonElement>('[data-support-return="synthetic-ticket-001"]')!; opener.focus(); await act(async () => opener.click()); await flush();
    expect(route.history?.at(-1)).toBe("/support?ticket=synthetic-ticket-001"); expect(host.textContent).toContain("Loading ticket"); expect(button("Back to tickets")).not.toBeNull();
    fixture.reads["support.getById"] = ticket; await mount(createElement(Support)); expect(document.activeElement?.textContent).toBe(ticket.subject);
    await act(async () => route.navigate("/support")); await flush(); expect(document.activeElement).toBe(host.querySelector('[data-support-return="synthetic-ticket-001"]'));
    expect(fixture.calls.some(call => call.path === "support.getById" && call.enabled && call.input.id === ticket.id)).toBe(true);
    expect(fixture.writes).toHaveBeenCalledTimes(1); // Existing automatic markRead only, no create/reply.
  });
  it("preserves Support create-return focus and uses explicit create URL", async () => {
    route = memoryLocation({ path: "/support", record: true }); await mount(createElement(Support)); await click("New ticket"); expect(route.history?.at(-1)).toBe("/support?view=create"); await click("Back to tickets"); expect(document.activeElement?.textContent).toBe("New ticket"); expect(fixture.writes).not.toHaveBeenCalled();
  });
  it("keeps invalid Support detail scoped, with no getById read and a return action", async () => {
    route = memoryLocation({ path: "/support?ticket=%2Fbad" }); await mount(createElement(Support)); expect(host.textContent).toContain("Ticket not found"); expect(fixture.calls.filter(call => call.path === "support.getById" && call.enabled)).toHaveLength(0); await click("Back to tickets"); expect(host.textContent).toContain("New ticket");
  });
  it.each([false, true])("offers inventory purchases entry only with purchasesView=%s", async allowed => {
    fixture.permissions.purchasesView = allowed; await mount(createElement(InternalMaintenanceTab)); expect(Boolean(host.querySelector('a[href="/purchases"]'))).toBe(allowed);
  });
  it("one Escape closes only the inventory pause child and restores its opener", async () => {
    fixture.reads["maintenance.list"] = [{ id: "internal-001", model: "Inventory fixture", status: "in_progress", description: "Synthetic issue", startedAt: "2026-12-10T00:00:00Z", parts: [], priority: "normal" }];
    await mount(createElement(InternalMaintenanceTab));
    const opener = document.querySelector<HTMLButtonElement>('button[aria-label="View details for Inventory fixture"]')!; expect(opener).not.toBeNull(); opener.focus(); await act(async () => opener.click()); await flush();
    const parent = document.querySelector('[role="dialog"]')!; expect(parent).not.toBeNull(); button("إيقاف مؤقت", parent).focus(); await click("إيقاف مؤقت", parent); expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(2);
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))); await flush();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1); expect(document.querySelector('[role="dialog"]')).toBe(parent); expect(document.activeElement?.textContent).toContain("إيقاف مؤقت"); expect(fixture.writes).not.toHaveBeenCalled();
  });
  it("Escape dismisses inventory technician menu without discarding parent edit state", async () => {
    fixture.reads["maintenance.list"] = [{ id: "internal-001", model: "Inventory fixture", status: "pending", description: "Synthetic issue", parts: [], priority: "normal" }];
    fixture.reads["maintenance.technicians"] = [{ id: "tech-001", name: "Synthetic technician" }];
    await mount(createElement(InternalMaintenanceTab)); const opener = document.querySelector<HTMLButtonElement>('button[aria-label="View details for Inventory fixture"]')!; await act(async () => opener.click()); await flush(); await click("Edit", document.querySelector('[role="dialog"]')!);
    const parent = document.querySelector('[role="dialog"]')!; const combo = [...parent.querySelectorAll<HTMLButtonElement>('[role="combobox"]')].find(node => node.id === "internal-maintenance-technician") || [...parent.querySelectorAll<HTMLButtonElement>('[role="combobox"]')][1];
    expect(combo).not.toBeUndefined(); await act(async () => combo.click()); await flush(); expect(document.querySelector('[role="listbox"]')).not.toBeNull();
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))); await flush(); expect(document.querySelector('[role="listbox"]')).toBeNull(); expect(document.querySelector('[role="dialog"]')).toBe(parent); expect(button("Save changes", parent)).not.toBeNull();
  });
  it("inventory completion cancellation restores its programmatic opener", async () => {
    fixture.reads["maintenance.list"] = [{ id: "internal-001", model: "Inventory fixture", status: "in_progress", parts: [], priority: "normal" }]; await mount(createElement(InternalMaintenanceTab));
    const opener = button("Complete"); opener.focus(); await act(async () => opener.click()); await flush(); expect(document.querySelector('[role="alertdialog"]')).not.toBeNull(); await click("Cancel", document.querySelector('[role="alertdialog"]')!); expect(document.activeElement).toBe(opener); expect(fixture.writes).not.toHaveBeenCalled();
  });
  it("external readiness cancellation returns inside the still-open repair detail", async () => {
    fixture.reads["externalMaintenance.getById"] = repair("in_progress"); route = memoryLocation({ path: `/maintenance?id=${repairId}` }); await mount(createElement(Maintenance));
    const parent = document.querySelector('[role="dialog"]')!; const opener = button("Ready for delivery", parent); opener.focus(); await act(async () => opener.click()); await flush();
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull(); await click("Back", document.querySelector('[role="alertdialog"]')!); expect(document.querySelector('[role="dialog"]')).toBe(parent); expect(document.activeElement).toBe(opener); expect(fixture.writes).not.toHaveBeenCalled();
  });
  it("reduced motion skips inventory row height entry and exit", async () => {
    fixture.reduced = true; fixture.reads["maintenance.list"] = [{ id: "internal-001", model: "Inventory fixture", status: "in_progress", parts: [], priority: "normal" }]; await mount(createElement(InternalMaintenanceTab));
    const expand = host.querySelector<HTMLButtonElement>('button[aria-controls="internal-maintenance-row-internal-001"]')!; await act(async () => expand.click()); await flush(); const row = fixture.motion.find(item => item.animate?.height === "auto"); expect(row).toMatchObject({ initial: false, transition: { duration: 0 } }); expect(row.exit).toBeUndefined();
  });
  it("required warranty choices have field labels and selecting the current category retains the value", async () => {
    const submit = vi.fn(); await mount(createElement(CreateClaimForm, { warrantyId: "warranty-001", onSubmit: submit, isLoading: false }));
    const combo = host.querySelector<HTMLButtonElement>('#warranty-problem-category')!; expect(combo.getAttribute("aria-label")).toBe("Issue category"); expect(host.querySelector('label[for="warranty-problem-category"]')).not.toBeNull();
    await act(async () => combo.click()); await flush(); const selected = document.querySelector<HTMLElement>('[role="option"][data-state="checked"]')!; expect(selected.textContent).toContain("Screen"); await act(async () => selected.click()); await flush();
    expect(host.querySelector('#warranty-problem-category')?.textContent).toContain("Screen"); await fill("#warranty-claim-problem", "Synthetic issue description"); await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ problemCategory: "screen" }));
  });
  it("creates labeled non-clearable warranty type and duration with positive defaults", async () => {
    fixture.reads["sales.list"] = { items: [{ id: "sale-issue-001", invoiceNumber: "INV-TEST-001", status: "posted", saleDate: "2026-12-10", customerName: "Synthetic owner", items: [] }], pagination: { page: 1, totalPages: 1, hasNext: false, hasPrev: false } };
    const submit = vi.fn(); await mount(createElement(CreateWarrantyForm, { onSubmit: submit, isLoading: false }));
    expect(host.querySelector('#warranty-type')?.getAttribute('aria-label')).toBe('Warranty type'); expect(host.querySelector('#warranty-duration')?.getAttribute('aria-label')).toBe('Warranty duration'); expect(host.querySelector('#warranty-duration')?.textContent).toContain('One month');
    const duration = host.querySelector<HTMLButtonElement>('#warranty-duration')!; duration.focus(); await act(async () => duration.click()); await flush(); const current = document.querySelector<HTMLElement>('[role="option"][data-state="checked"]')!; await act(async () => current.click()); await flush(); expect(host.querySelector('#warranty-duration')?.textContent).toContain('One month');
    await fill('#warranty-sale-search', 'INV-TEST-001');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 240)); });
    const invoice = [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('INV-TEST-001'))!;
    await act(async () => invoice.click());
    expect(host.textContent).toContain('INV-TEST-001');
    await fill('#warranty-customer-name', 'Synthetic owner'); await fill('#warranty-device-name', 'Synthetic device'); await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); expect(submit).toHaveBeenCalledWith(expect.objectContaining({ saleId: 'sale-issue-001', warrantyType: 'comprehensive', durationDays: 30 }));
  });
  it("disables JS row displacement when reduced motion is requested", async () => {
    fixture.reduced = true; fixture.reads['warranties.problematicDevices'] = [{ deviceName: 'Synthetic', claimCount: 1, totalCost: 0, categories: {} }]; route = memoryLocation({ path: '/warranties?tab=claims' }); await mount(createElement(Warranties)); expect(fixture.motion.length).toBeGreaterThan(0); expect(fixture.motion.every(item => item.initial === false)).toBe(true);
  });

  it.each(["ar", "en"])("guards a dirty daily workspace once, retains rejected input and discards only after acceptance (%s)", async language => {
    fixture.language = language;
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await mount(createElement(Maintenance));
    await click(language === "ar" ? "استلام جهاز جديد" : "Receive a device");
    await fill("#simple-repair-customer", "Synthetic private draft");
    const tab = host.querySelector<HTMLButtonElement>('[role="tab"][data-state="inactive"]')!;
    // Real pointer sequence includes focus after mouse-down. A rejected action must not ask twice.
    await act(async () => {
      tab.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true }));
      tab.focus();
    });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="tab"][data-state="active"]')?.textContent).toContain(language === "ar" ? "أجهزة الزبائن" : "Customer devices");
    expect((document.querySelector("#simple-repair-customer") as HTMLInputElement).value).toBe("Synthetic private draft");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    confirm.mockReturnValue(true);
    await switchMaintenanceTab("internal");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(document.querySelector("#simple-repair-customer")).toBeNull();
    await switchMaintenanceTab("external");
    expect(confirm).toHaveBeenCalledTimes(2);
    await click(language === "ar" ? "استلام جهاز جديد" : "Receive a device");
    expect((document.querySelector("#simple-repair-customer") as HTMLInputElement).value).toBe("");
    expect(fixture.writes).not.toHaveBeenCalled();
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain("Synthetic private draft");
    expect(sessionStorage.length).toBe(0);
  });

  it("switches clean workspaces without a discard decision", async () => {
    const confirm = vi.spyOn(window, "confirm");
    await mount(createElement(Maintenance));
    await switchMaintenanceTab("internal");
    await switchMaintenanceTab("external");
    expect(confirm).not.toHaveBeenCalled();
    expect(fixture.writes).not.toHaveBeenCalled();
  });

  it("hard-vetoes a local switch during receive, then asks once and retains a rejected draft", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await mount(createElement(Maintenance));
    await click("Receive a device");
    await fill("#simple-repair-customer", "Pending synthetic draft");
    fixture.pending = "externalMaintenance.simpleReceive";
    await mount(createElement(Maintenance));
    await switchMaintenanceTab("internal");
    expect(host.querySelector('[role="tab"][data-state="active"]')?.textContent).toContain("Customer devices");
    expect(confirm).not.toHaveBeenCalled();
    expect((document.querySelector("#simple-repair-customer") as HTMLInputElement).value).toBe("Pending synthetic draft");
    fixture.pending = "";
    await mount(createElement(Maintenance));
    await switchMaintenanceTab("internal");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect((document.querySelector("#simple-repair-customer") as HTMLInputElement).value).toBe("Pending synthetic draft");
    expect(fixture.writes).not.toHaveBeenCalled();
  });

  it("does not retain maintenance drafts or local registrations across the authenticated tree remount", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await mount(createElement(Maintenance, { key: "synthetic-actor-a" }));
    await click("Receive a device");
    await fill("#simple-repair-customer", "Actor A private draft");
    await mount(createElement(Maintenance, { key: "synthetic-actor-b" }));
    expect(document.querySelector("#simple-repair-customer")).toBeNull();
    await switchMaintenanceTab("internal");
    await switchMaintenanceTab("external");
    await click("Receive a device");
    expect((document.querySelector("#simple-repair-customer") as HTMLInputElement).value).toBe("");
    expect(confirm).not.toHaveBeenCalled();
    expect(fixture.writes).not.toHaveBeenCalled();
  });

  it("guards an inventory edit before returning to customer devices", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    localStorage.setItem("milon-maintenance-workspace", "internal");
    fixture.reads["maintenance.list"] = [{ id: "internal-001", model: "Inventory fixture", status: "pending", description: "Original issue", notes: "Original notes", parts: [], priority: "normal" }];
    await mount(createElement(Maintenance));
    await click("View details for Inventory fixture");
    await click("Edit", document.querySelector('[role="dialog"]')!);
    await fill("#internal-maintenance-description", "Inventory private draft");
    await switchMaintenanceTab("external");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect((document.querySelector("#internal-maintenance-description") as HTMLTextAreaElement).value).toBe("Inventory private draft");
    confirm.mockReturnValue(true);
    await switchMaintenanceTab("external");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await switchMaintenanceTab("internal");
    await click("View details for Inventory fixture");
    await click("Edit", document.querySelector('[role="dialog"]')!);
    expect((document.querySelector("#internal-maintenance-description") as HTMLTextAreaElement).value).toBe("Original issue");
    expect(fixture.writes).not.toHaveBeenCalled();
  });

  it("guards the legacy-to-daily return once for nested diagnosis choices", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fixture.reads["externalMaintenance.getById"] = repair("received", false);
    fixture.reads["externalMaintenance.diagnosisList"] = [];
    fixture.reads["externalMaintenance.estimateList"] = [];
    fixture.reads["externalMaintenance.documentBundle"] = { record: repair("received", false) };
    fixture.reads["externalMaintenance.estimateInventoryOptions"] = [];
    route = memoryLocation({ path: `/maintenance?id=${repairId}` });
    await mount(createElement(Maintenance));
    await click("Continue previous request");
    const choice = document.querySelector<HTMLInputElement>('input[name="dx-severity"][value="minor"]')!;
    expect(choice).not.toBeNull();
    await act(async () => choice.click());
    await click("Back to daily maintenance");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(choice.checked).toBe(true);
    expect(document.querySelector('[data-testid="maintenance-diagnosis-dialog"]')).not.toBeNull();
    confirm.mockReturnValue(true);
    await click("Back to daily maintenance");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(fixture.writes).not.toHaveBeenCalled();
  });
});

async function switchMaintenanceTab(value: "external" | "internal") {
  const tab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(node => node.id.endsWith(`trigger-${value}`))!;
  expect(tab).toBeTruthy();
  await act(async () => tab.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  await flush();
}

function ConfirmationHarness() { const [open, setOpen] = React.useState(false); return createElement(React.Fragment, null, createElement('button', { onClick: () => setOpen(true) }, 'Open confirmation'), createElement(AlertDialog, { open, onOpenChange: setOpen }, createElement(ServiceAlertDialogContent, null, createElement(AlertDialogTitle, null, 'Synthetic confirmation'), createElement(AlertDialogDescription, null, 'Read-only focus fixture'), createElement(AlertDialogCancel, null, 'Cancel confirmation')))); }
describe('service confirmation focus with real Radix', () => {
  it('returns to a connected programmatic opener on Escape', async () => { await mount(createElement(ConfirmationHarness)); const opener = button('Open confirmation'); opener.focus(); await act(async () => opener.click()); await flush(); await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))); await flush(); expect(document.querySelector('[role="alertdialog"]')).toBeNull(); expect(document.activeElement).toBe(opener); });
  it('returns to a connected programmatic opener on Cancel', async () => { await mount(createElement(ConfirmationHarness)); const opener = button('Open confirmation'); opener.focus(); await act(async () => opener.click()); await flush(); expect(document.querySelector('[role="alertdialog"]')).not.toBeNull(); await click('Cancel confirmation'); expect(document.activeElement).toBe(opener); });
});
