/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  language: "en", permissions: { maintenanceQa: true, maintenanceReceive: true, maintenanceView: true },
  reads: {} as Record<string, any>, queries: [] as any[], callbacks: {} as Record<string, any>,
  writes: [] as any[], pending: "", effects: [] as string[], guards: [] as any[],
  failRefresh: false, toastError: vi.fn(),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ language: fixture.language, isRtl: fixture.language === "ar", text: (ar: string, en: string) => fixture.language === "ar" ? ar : en }) }));
vi.mock("@/lib/displayCopy", () => ({
  useDisplayLocale: () => fixture.language,
  useDisplayCopy: () => (value: string | TemplateStringsArray, ...args: unknown[]) => typeof value === "string" ? value : value.reduce((text, item, i) => text + item + (args[i] ?? ""), ""),
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: fixture.permissions }) }));
vi.mock("@/lib/navigationLeaveGuard", () => ({ useWorkspaceLeaveGuard: (dirty: boolean, message: string) => fixture.guards.push({ dirty, message }) }));
vi.mock("wouter", () => ({ useSearch: () => "tab=claims", Link: ({ children, href }: any) => createElement("a", { href }, children) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: fixture.toastError, info: vi.fn() } }));
vi.mock("framer-motion", () => ({ useReducedMotion: () => true, motion: { div: ({ children, initial, animate, transition, ...props }: any) => createElement("div", props, children) } }));
vi.mock("recharts", () => ({ BarChart: () => null, Bar: () => null, XAxis: () => null, YAxis: () => null, CartesianGrid: () => null, Tooltip: () => null, ResponsiveContainer: () => null }));
vi.mock("@/components/WarrantyCard", () => ({ WarrantyCard: () => null }));
vi.mock("@/pages/WarrantyCoverageControls", () => ({ WarrantyCoverageControls: () => null }));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children }: any) => createElement("main", null, children), CounterPanel: ({ children }: any) => createElement("section", null, children),
  CounterToolbar: ({ children }: any) => createElement("div", null, children), CounterPageHeader: () => null,
}));
// Existing suites exercise real Radix dismissal. Here only its presentation is
// simplified so isolated financial actions remain observable without a browser.
vi.mock("@/components/ui/dialog", () => ({
  useDialogComposition: () => ({ justEndedComposing: () => false, setComposing: () => undefined, markCompositionEnd: () => undefined }),
  Dialog: ({ open, children }: any) => open ? createElement("div", null, children) : null,
  DialogContent: ({ children, ...props }: any) => createElement("div", { ...props, role: "dialog" }, children),
  DialogHeader: ({ children }: any) => createElement("header", null, children),
  DialogTitle: ({ children }: any) => createElement("h2", null, children), DialogDescription: ({ children }: any) => createElement("p", null, children),
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ children, value, onValueChange }: any) => createElement("select", { value, onChange: (event: any) => onValueChange(event.target.value) }, children),
  SelectTrigger: () => null, SelectValue: () => null, SelectContent: ({ children }: any) => children,
  SelectItem: ({ children, value }: any) => createElement("option", { value }, children),
}));
vi.mock("@/components/maintenance/ServiceNavigation", () => ({
  RequiredServiceSelect: ({ options, value, onValueChange, id }: any) => createElement("select", { id, value, onChange: (event: any) => onValueChange(event.target.value) }, options.map((item: any) => createElement("option", { key: item.value, value: item.value }, item.label))),
  warrantyRepairHref: (id: string, claimId: string) => `/maintenance?target=${id}&claim=${claimId}`,
}));
vi.mock("@/lib/trpc", () => {
  const query = (name: string) => ({ useQuery: (input: unknown, options: any) => {
    fixture.queries.push({ name, input, options });
    const result = fixture.reads[name];
    return { data: options?.enabled === false ? undefined : result?.data ?? result, isLoading: !!result?.loading, isError: !!result?.error, isFetching: false, refetch: async () => { fixture.effects.push(name); if (fixture.failRefresh) throw new Error("Synthetic refresh failure after commit"); return {}; } };
  } });
  const mutation = (name: string) => ({ useMutation: (options: any) => {
    fixture.callbacks[name] = options;
    return { isPending: fixture.pending === name, mutate: (payload: unknown) => fixture.writes.push({ name, payload }), mutateAsync: async (payload: unknown) => { fixture.writes.push({ name, payload }); return {}; } };
  } });
  const invalidate = (name: string) => ({ invalidate: async () => { fixture.effects.push(name); } });
  return { trpc: {
    warranties: {
      ...Object.fromEntries(["getById", "list", "stats", "expiringSoon", "listClaims", "costReport", "problematicDevices", "replacementInventoryOptions"].map(name => [name, query(name)])),
      ...Object.fromEntries(["create", "extend", "void", "createClaim", "updateClaim", "resolveClaim", "syncMaintenanceStatus"].map(name => [name, mutation(name)])),
    }, sales: { list: query("sales.list") }, useUtils: () => ({ warranties: { stats: invalidate("stats.invalidate"), costReport: invalidate("costReport.invalidate"), replacementInventoryOptions: invalidate("replacementInventoryOptions.invalidate") } }),
  } };
});
import Warranties from "@/pages/Warranties";
let root: Root, host: HTMLDivElement;
const claim = { id: "local-claim", claimNumber: "LOCAL-CLAIM", status: "in_progress", decision: "approved", problemDescription: "Synthetic documented failure", claimDate: "2026-12-24", warranty: { customerName: "Synthetic customer", deviceName: "Synthetic device" } };
const warranty = { id: "local-warranty", warrantyNumber: "LOCAL-WARRANTY", customerName: "Synthetic", deviceName: "Synthetic phone", status: "active", endDate: "2099-12-31", startDate: "2026-12-24", warrantyType: "comprehensive", origin: "sale" };
async function mount(props: { targetId?: string; onDismiss?: () => void } = {}) { await act(async () => root.render(createElement(Warranties, props))); }
function button(label: string) { const result = [...document.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === label); expect(result, label).toBeDefined(); return result!; }
async function click(label: string) { await act(async () => button(label).click()); }
async function fill(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement;
  expect(input, id).not.toBeNull();
  await act(async () => {
    const prototype = input.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function changeSelect(index: number, value: string) { await act(async () => { const select = document.querySelectorAll("[role=dialog] select")[index] as HTMLSelectElement; select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); }); }
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("fetch", () => { throw new Error("Network forbidden"); });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  fixture.language = "en"; fixture.permissions = { maintenanceQa: true, maintenanceReceive: true, maintenanceView: true };
  fixture.reads = { list: [warranty], stats: {}, expiringSoon: [], listClaims: [claim], costReport: undefined, problematicDevices: [], replacementInventoryOptions: [{ id: "store-stock", name: "Synthetic stock", availableQuantity: 1 }], getById: warranty };
  fixture.queries = []; fixture.callbacks = {}; fixture.writes = []; fixture.pending = ""; fixture.effects = []; fixture.guards = []; fixture.failRefresh = false; fixture.toastError.mockClear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("XM-14-03 connected warranty workflow", () => {
  it("keeps target-only reads isolated and leaves replacement reads disabled until authorized resolution", async () => {
    await mount({ targetId: warranty.id });
    expect(fixture.queries.find(item => item.name === "getById")).toEqual({ name: "getById", input: warranty.id, options: { enabled: true, retry: false } });
    for (const name of ["list", "stats", "expiringSoon", "listClaims", "costReport", "problematicDevices", "replacementInventoryOptions"]) expect(fixture.queries.find(item => item.name === name)?.options.enabled, name).toBe(false);
    expect(document.querySelector('[role=dialog]')?.textContent).toContain(warranty.warrantyNumber);
  });
  it("does not expose resolution or approval without QA permission and refuses actions after permission change", async () => {
    await mount(); await click("Resolve by replacement/refund");
    await fill("warranty-resolution-notes", "documented remedy"); await fill("warranty-resolution-evidence", "signed receipt");
    await changeSelect(0, "store-stock");
    fixture.permissions.maintenanceQa = false; await mount();
    expect([...document.querySelectorAll("button")].some(item => item.textContent === "Resolve by replacement/refund")).toBe(false);
    await click("Confirm replacement"); expect(fixture.writes).toHaveLength(0); expect(fixture.toastError).toHaveBeenCalledTimes(1);
  });
  it("preserves required replacement proof, authorized stock query and exact payload without financial defaults", async () => {
    await mount(); await click("Resolve by replacement/refund");
    expect(button("Confirm replacement").disabled).toBe(true);
    expect(fixture.queries.filter(item => item.name === "replacementInventoryOptions").at(-1).options.enabled).toBe(true);
    await fill("warranty-resolution-notes", "documented remedy"); await fill("warranty-resolution-evidence", "signed receipt");
    await changeSelect(0, "store-stock"); await click("Confirm replacement");
    expect(fixture.writes).toEqual([{ name: "resolveClaim", payload: { id: claim.id, resolution: "replaced", inventoryId: "store-stock", resolutionNotes: "documented remedy", resolutionEvidence: "signed receipt" } }]);
    expect(fixture.guards.some(item => item.dirty)).toBe(true);
  });
  it("requires electronic refund reference and retains pending/failed resolution draft", async () => {
    await mount(); await click("Resolve by replacement/refund"); await click("Financial refundCash-register expense and journal entry within the original sale limit");
    await fill("warranty-resolution-notes", "documented refund"); await fill("warranty-resolution-evidence", "signed receipt"); await fill("warranty-refund-amount", "1500"); await changeSelect(0, "electronic");
    expect(button("Confirm refund").disabled).toBe(true); await fill("warranty-refund-reference", "REF-LOCAL"); await click("Confirm refund");
    expect(fixture.writes).toEqual([{ name: "resolveClaim", payload: { id: claim.id, resolution: "refunded", refundAmount: 1500, refundPaymentMethod: "electronic", refundReference: "REF-LOCAL", resolutionNotes: "documented refund", resolutionEvidence: "signed receipt" } }]);
    fixture.pending = "resolveClaim"; await mount(); expect(button("Confirming...").disabled).toBe(true); await click("Cancel");
    expect((document.getElementById("warranty-refund-reference") as HTMLInputElement).value).toBe("REF-LOCAL");
    await act(async () => fixture.callbacks.resolveClaim.onError(new Error("Synthetic rejected refund")));
    fixture.pending = ""; await mount(); expect((document.getElementById("warranty-refund-reference") as HTMLInputElement).value).toBe("REF-LOCAL"); expect(fixture.writes).toHaveLength(1);
  });
  it("clears committed resolution before failed refresh and never triggers a second write", async () => {
    await mount(); await click("Resolve by replacement/refund"); fixture.failRefresh = true;
    await act(async () => { await expect(fixture.callbacks.resolveClaim.onSuccess({ resolution: "refunded" })).rejects.toThrow("Synthetic refresh failure after commit"); });
    expect(document.querySelector('[role=dialog]')).toBeNull(); expect(fixture.writes).toHaveLength(0);
    expect(fixture.effects).toEqual(["listClaims", "list", "costReport.invalidate", "replacementInventoryOptions.invalidate"]);
    await click("Resolve by replacement/refund"); expect((document.getElementById("warranty-resolution-notes") as HTMLTextAreaElement).value).toBe("");
  });
  it("retains extension validation, exact payload, dirty state and success refresh/reset", async () => {
    await mount({ targetId: warranty.id }); await click("Extend"); expect(button("Extend +30 days").disabled).toBe(true);
    await fill("warranty-extend-reason", "  approved extension  "); await click("Extend +30 days");
    expect(fixture.writes).toEqual([{ name: "extend", payload: { warrantyId: warranty.id, additionalDays: 30, reason: "approved extension" } }]);
    expect(fixture.guards.some(item => item.dirty)).toBe(true);
    await act(async () => fixture.callbacks.extend.onSuccess({ newEndDate: "2100-01-30" }));
    expect(document.querySelector('[role=dialog]')).toBeNull(); expect(fixture.effects).toEqual(["list", "stats.invalidate"]);
  });
  it("keeps void reason on rejection and clears it only on confirmed success", async () => {
    await mount({ targetId: warranty.id }); await click("Void"); expect(button("Confirm voiding").disabled).toBe(true);
    await fill("warranty-void-reason", "  documented void  "); await click("Confirm voiding");
    expect(fixture.writes).toEqual([{ name: "void", payload: { id: warranty.id, reason: "documented void" } }]);
    await act(async () => fixture.callbacks.void.onError(new Error("Synthetic void rejection")));
    expect((document.getElementById("warranty-void-reason") as HTMLTextAreaElement).value).toBe("  documented void  ");
    await act(async () => fixture.callbacks.void.onSuccess()); expect(document.querySelector('[role=dialog]')).toBeNull(); expect(fixture.effects).toEqual(["list", "stats.invalidate"]);
  });
  it("preserves approval review wiring, maintenance navigation and independent sync effects", async () => {
    fixture.reads.listClaims = [{ ...claim, status: "open", decision: "pending" }]; await mount(); await click("Approve → maintenance"); await click("Confirm decision");
    expect(fixture.writes).toEqual([{ name: "updateClaim", payload: { id: claim.id, decision: "approved" } }]);
    fixture.reads.listClaims = [{ ...claim, maintenanceId: "linked-maintenance" }]; await mount();
    expect(document.querySelector('a[href="/maintenance?target=linked-maintenance&claim=local-claim"]')).not.toBeNull();
    await click("Sync status"); expect(fixture.writes.at(-1)).toEqual({ name: "syncMaintenanceStatus", payload: { claimId: claim.id } });
    await act(async () => fixture.callbacks.syncMaintenanceStatus.onSuccess({ synced: false })); expect(fixture.effects).toEqual([]);
    await act(async () => fixture.callbacks.syncMaintenanceStatus.onSuccess({ synced: true, newStatus: "resolved" })); expect(fixture.effects).toEqual(["listClaims"]);
  });
  it("wires selected warranty claim creation and retains the local draft on rejection before confirmed close", async () => {
    await mount({ targetId: warranty.id }); await click("claims");
    await fill("warranty-claim-problem", "documented local issue"); await fill("warranty-claim-technician", "Local technician");
    await act(async () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(fixture.writes).toEqual([{ name: "createClaim", payload: { warrantyId: warranty.id, problemDescription: "documented local issue", problemCategory: "screen", technicianName: "Local technician" } }]);
    await act(async () => fixture.callbacks.createClaim.onError(new Error("Synthetic creation rejection")));
    expect((document.getElementById("warranty-claim-problem") as HTMLTextAreaElement).value).toBe("documented local issue");
    await act(async () => fixture.callbacks.createClaim.onSuccess({ claimNumber: "LOCAL-CREATED" }));
    expect(document.getElementById("warranty-claim-problem")).toBeNull();
    expect(document.querySelector('[role=dialog]')?.textContent).toContain(warranty.warrantyNumber);
    expect(fixture.effects).toEqual(["listClaims", "list"]);
  });
  it("retains a failed-read state distinct from an empty claim record and retries only the read", async () => {
    fixture.reads.listClaims = { data: [], error: true }; await mount();
    expect(document.querySelector('[role=alert]')?.textContent).toContain("An empty record has not been confirmed");
    await click("Retry"); expect(fixture.effects).toEqual(["listClaims"]); expect(fixture.writes).toEqual([]);
  });
});
