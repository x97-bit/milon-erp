/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ search: "", navigate: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("wouter", () => ({ useSearch: () => state.search, useLocation: () => ["/accounting", state.navigate] }));
vi.mock("sonner", () => ({ toast: state.toast }));
vi.mock("@/lib/displayCopy", () => ({ useDisplayCopy: () => (value: string | TemplateStringsArray, ...args: unknown[]) => typeof value === "string" ? value : value.reduce((out, part, i) => out + part + (args[i] ?? ""), "") }));
vi.mock("@/hooks/useFinancialDay", () => ({ useFinancialDay: () => "2026-12-24" }));
import { useV4containerInventorySubmission, type V4containerInventoryDraft } from "@/hooks/v4containerInventorySubmission";
import { useV4containerAccountingScope } from "@/hooks/v4containerAccountingScope";
import { useV4containerMaintenanceScope } from "@/hooks/v4containerMaintenanceScope";
import { MaintenanceLocalLeaveProvider, useMaintenanceLocalDraft } from "@/components/maintenance/MaintenanceLocalLeaveGuard";

let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); state.search = ""; state.navigate.mockReset();
  state.toast.success.mockReset(); state.toast.error.mockReset(); localStorage.clear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function render(node: React.ReactNode) { await act(async () => root.render(node)); }
function deferred() { let resolve!: (value?: unknown) => void, reject!: (error: unknown) => void; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const event = () => ({ preventDefault: vi.fn() }) as any;
const form = (): V4containerInventoryDraft => ({ name: "Accessory", productType: "phone", supplierId: "supplier-a", supplierName: "Supplier A", model: "Phone A", modelNumber: "", modelType: "", storage: "128GB", color: "Blue", imei: "imei-edit", purchaseDate: "2026-12-24", quantity: 2, minQuantity: 1, imageUrl: "/uploads/local.png", salePriceDinar: 2500 });
function inventoryFixture() {
  const input = { canManageInventory: true, formData: form(), editingItem: null as any, imeiList: [" first ", "second"], colorList: ["Red", "Green"], addItems: vi.fn().mockResolvedValue([]), addItem: vi.fn().mockResolvedValue({}), updateItem: vi.fn().mockResolvedValue({}), updateItemWithSync: vi.fn().mockResolvedValue({}), resetForm: vi.fn() };
  let api!: ReturnType<typeof useV4containerInventorySubmission>;
  function Probe() { api = useV4containerInventorySubmission(input); return null; }
  return { input, Probe, api: () => api };
}

describe("XM-14-03 inventory confirmed form submission boundary", () => {
  it("uses one transactional phone batch, original color indexes, trimmed IMEIs and no client cost/quantity overwrite", async () => {
    const f = inventoryFixture(); await render(React.createElement(f.Probe)); await f.api().handleSubmit(event());
    expect(f.input.addItems).toHaveBeenCalledTimes(1); expect(f.input.addItem).not.toHaveBeenCalled();
    expect(f.input.addItems.mock.calls[0][0]).toEqual([
      { name: "Phone A", productType: "phone", supplierId: "supplier-a", supplierName: "Supplier A", model: "Phone A", storage: "128GB", color: "Red", imei: "first", imageUrl: "/uploads/local.png" },
      { name: "Phone A", productType: "phone", supplierId: "supplier-a", supplierName: "Supplier A", model: "Phone A", storage: "128GB", color: "Green", imei: "second", imageUrl: "/uploads/local.png" },
    ]); expect(f.input.resetForm).toHaveBeenCalledTimes(1);
  });
  it.each(["denied", "supplier", "model", "empty-imei", "duplicate-imei"])("preserves %s validation without any write or reset", async reason => {
    const f = inventoryFixture(); if (reason === "denied") f.input.canManageInventory = false;
    if (reason === "supplier") f.input.formData.supplierId = ""; if (reason === "model") f.input.formData.model = " ";
    if (reason === "empty-imei") f.input.imeiList = [" "]; if (reason === "duplicate-imei") f.input.imeiList = ["same", "same"];
    await render(React.createElement(f.Probe)); await f.api().handleSubmit(event());
    expect(f.input.addItems).not.toHaveBeenCalled(); expect(f.input.addItem).not.toHaveBeenCalled(); expect(f.input.resetForm).not.toHaveBeenCalled();
  });
  it("blocks same-turn duplicate submits, retains failed draft and unlocks only when the request settles", async () => {
    const f = inventoryFixture(); const pending = deferred(); const before = structuredClone(f.input.formData);
    f.input.addItems.mockReturnValueOnce(pending.promise as any); await render(React.createElement(f.Probe));
    const first = f.api().handleSubmit(event()); await f.api().handleSubmit(event());
    expect(f.input.addItems).toHaveBeenCalledTimes(1); expect(f.input.resetForm).not.toHaveBeenCalled();
    pending.reject(new Error("synthetic server refusal")); await first;
    expect(f.input.formData).toEqual(before); expect(f.input.resetForm).not.toHaveBeenCalled(); expect(state.toast.error).toHaveBeenCalledWith("synthetic server refusal");
    await f.api().handleSubmit(event()); expect(f.input.addItems).toHaveBeenCalledTimes(2); expect(f.input.resetForm).toHaveBeenCalledTimes(1);
  });
  it.each(["sold", "in_stock"])("routes %s phone edits to the original writer without touching purchase price or quantity", async status => {
    const f = inventoryFixture(); f.input.editingItem = { id: "inventory-a", status }; await render(React.createElement(f.Probe));
    await f.api().handleSubmit(event()); const writer = status === "sold" ? f.input.updateItemWithSync : f.input.updateItem;
    expect(writer).toHaveBeenCalledWith("inventory-a", { supplierId: "supplier-a", supplierName: "Supplier A", model: "Phone A", productType: "phone", color: "Blue", imei: "imei-edit", storage: "128GB", imageUrl: "/uploads/local.png", salePriceDinar: 2500 });
    expect(f.input.addItems).not.toHaveBeenCalled(); expect(f.input.resetForm).toHaveBeenCalledTimes(1);
  });
  it("preserves non-phone creation and keeps quantity absent from non-phone edit", async () => {
    const f = inventoryFixture(); f.input.formData.productType = "accessory"; await render(React.createElement(f.Probe));
    await f.api().handleSubmit(event()); expect(f.input.addItem.mock.calls[0][0]).toMatchObject({ name: "Accessory", quantity: 2, minQuantity: 1, supplierId: "supplier-a" });
    f.input.editingItem = { id: "inventory-a", status: "in_stock" }; await render(React.createElement(f.Probe)); await f.api().handleSubmit(event());
    expect(f.input.updateItem.mock.calls[0][1]).toEqual({ name: "Accessory", productType: "accessory", supplierId: "supplier-a", color: "Blue", minQuantity: 1, imageUrl: "/uploads/local.png", salePriceDinar: 2500 });
  });
});

describe("XM-14-03 accounting navigation and export draft lifetime", () => {
  function fixture() {
    const input = { initialExportPeriod: "month" as any, permissionLoading: false, permissionError: false, canView: (page: string) => page === "accounting", text: (_ar: string, en: string) => en };
    let api!: ReturnType<typeof useV4containerAccountingScope>; function Probe() { api = useV4containerAccountingScope(input); return null; }
    return { input, Probe, api: () => api };
  }
  it("preserves unrelated URL keys and clears only old range/view keys on navigation", async () => {
    state.search = "section=analysis&tab=pnl&from=2026-12-01&to=2026-12-15&scope=month&origin=kept";
    const f = fixture(); await render(React.createElement(f.Probe)); f.api().setOverviewPeriod("today");
    let params = new URLSearchParams(state.navigate.mock.calls.at(-1)![0].split("?")[1]);
    expect(params.get("origin")).toBe("kept"); expect(params.has("from")).toBe(false); expect(params.has("to")).toBe(false); expect(params.get("scope")).toBe("today");
    f.api().setActiveTab("expenses"); params = new URLSearchParams(state.navigate.mock.calls.at(-1)![0].split("?")[1]);
    expect(params.get("section")).toBe("expenses"); expect(params.has("tab")).toBe(false); expect(params.get("origin")).toBe("kept");
    expect(state.navigate).toHaveBeenLastCalledWith(expect.any(String), { replace: true });
  });
  it("routes unauthorized analysis to overview without exposing a forbidden view and waits during failed permissions", async () => {
    state.search = "section=analysis&tab=debts&origin=kept"; const f = fixture(); f.input.canView = () => false;
    f.input.permissionLoading = true; await render(React.createElement(f.Probe)); expect(state.navigate).not.toHaveBeenCalled(); expect(f.api().activeTab).toBe("overview");
    f.input.permissionLoading = false; f.input.permissionError = true; await render(React.createElement(f.Probe)); expect(state.navigate).not.toHaveBeenCalled();
    f.input.permissionError = false; await render(React.createElement(f.Probe)); expect(state.navigate).toHaveBeenLastCalledWith("/accounting?section=overview&origin=kept", { replace: true });
  });
  it("corrects a forbidden analysis view to the first granted view and preserves section date ranges", async () => {
    state.search = "section=analysis&tab=debts&from=2026-12-01&to=2026-12-20"; const f = fixture(); await render(React.createElement(f.Probe));
    expect(state.navigate.mock.calls[0][0]).toContain("tab=pnl"); expect(f.api().exportDateRange).toEqual({ startDate: "2026-12-01", endDate: "2026-12-20" });
    f.api().setSectionDate("from", "2026-12-05"); expect(state.navigate.mock.calls.at(-1)![0]).toContain("to=2026-12-20");
  });
  it("keeps custom export and period-close drafts across URL section navigation and reports invalid ranges", async () => {
    state.search = "section=expenses&from=2026-12-20&to=2026-12-01"; const f = fixture(); await render(React.createElement(f.Probe));
    expect(f.api().sectionInvalid).toBe(true); expect(f.api().exportDateRangeError).toBeTruthy();
    await act(async () => { f.api().setPeriod("custom"); f.api().setCustomExportStartDate("2026-11-01"); f.api().setCustomExportEndDate("2026-11-30"); f.api().setClosingNotes("unsaved period notes"); });
    state.search = "section=overview&scope=today"; await render(React.createElement(f.Probe));
    expect(f.api().exportDateRange).toEqual({ startDate: "2026-11-01", endDate: "2026-11-30" }); expect(f.api().closingNotes).toBe("unsaved period notes"); expect(f.api().overviewPeriod).toBe("today");
  });
});

describe("XM-14-03 maintenance local workspace draft and deep-link priority", () => {
  function fixture() {
    const input = { dirty: false, pending: false }; let api!: ReturnType<typeof useV4containerMaintenanceScope>;
    function Probe() { api = useV4containerMaintenanceScope(); useMaintenanceLocalDraft(input.dirty, "discard local draft?", input.pending); return null; }
    const node = () => React.createElement(MaintenanceLocalLeaveProvider, null, React.createElement(Probe));
    return { input, api: () => api, node };
  }
  it("reads the workspace preference, retains a denied dirty draft and blocks a pending switch", async () => {
    localStorage.setItem("milon-maintenance-workspace", "internal"); const f = fixture(); f.input.dirty = true; const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await render(f.node()); expect(f.api().workspace).toBe("internal"); await act(async () => f.api().selectWorkspace("external"));
    expect(f.api().workspace).toBe("internal"); expect(confirm).toHaveBeenCalledWith("discard local draft?");
    confirm.mockReturnValue(true); f.input.pending = true; await render(f.node()); await act(async () => f.api().selectWorkspace("external")); expect(f.api().workspace).toBe("internal");
    f.input.pending = false; await render(f.node()); await act(async () => f.api().selectWorkspace("external"));
    expect(f.api().workspace).toBe("external"); expect(localStorage.getItem("milon-maintenance-workspace")).toBe("external");
  });
  it("forces claim deep links to customer repairs even against a stored internal preference", async () => {
    localStorage.setItem("milon-maintenance-workspace", "internal"); state.search = "id=repair-original&from=warranty-claim&claim=claim-original";
    const f = fixture(); await render(f.node()); expect(f.api()).toMatchObject({ workspace: "external", repairId: "repair-original", fromClaim: true, claimId: "claim-original" });
    await act(async () => f.api().selectWorkspace("internal")); expect(f.api().workspace).toBe("external");
  });
  it("keeps navigation available when optional preference storage is denied", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("storage denied"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage denied"); });
    const f = fixture(); await render(f.node()); expect(f.api().workspace).toBe("external");
    await act(async () => f.api().selectWorkspace("internal")); expect(f.api().workspace).toBe("internal");
  });
});
