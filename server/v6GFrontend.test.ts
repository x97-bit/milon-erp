/* @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownAccountingMutation } from "../client/src/pages/v6GAccountingCommands";
import { requestMaintenanceAdvanced, isMaintenanceWorkspace } from "../client/src/pages/v6GMaintenanceCommands";

const mocks = vi.hoisted(() => {
  const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(async () => "server-confirmed"), isPending: false, error: null });
  return {
    permissions: { canView: vi.fn(() => true), canManage: vi.fn(() => true), isAdmin: true, isLoading: false, isError: false },
    accountingScope: { activeTab: "expenses", overviewPeriod: "month", today: "2026-12-24", customStartDate: "2026-12-01", customEndDate: "2026-12-24", sectionInvalid: false, exportDateRange: { startDate: "2026-12-01", endDate: "2026-12-24" }, exportDateRangeError: null, localizedExportDateRangeError: null, setClosingNotes: vi.fn(), setExportingFormat: vi.fn() },
    data: { consolidatedExport: { refetch: vi.fn() }, expensesList: { data: [{ id: "historic-expense" }] }, retryActiveQuery: vi.fn() },
    dataCall: vi.fn(), actionsCall: vi.fn(),
    actions: { createExpense: mutation(), updateExpense: mutation(), deleteExpense: mutation(), closeAccountingPeriod: mutation(), reopenAccountingPeriod: mutation(), handleConsolidatedExport: vi.fn() },
    reverse: { source: "existing-reversal" },
    maintenanceScope: { repairId: null as string | null, fromClaim: false, claimId: null as string | null, workspace: "external", advanced: null as "analytics" | "enterprise" | null, setAdvanced: vi.fn(), selectWorkspace: vi.fn() },
    confirm: vi.fn(() => true), toastError: vi.fn(),
  };
});
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => mocks.permissions }));
vi.mock("@/hooks/v4containerAccountingScope", () => ({ useV4containerAccountingScope: () => mocks.accountingScope }));
vi.mock("@/components/accounting/useAccountingData", () => ({ useAccountingData: (input: unknown) => { mocks.dataCall(input); return mocks.data; } }));
vi.mock("@/components/accounting/useAccountingActions", () => ({ useAccountingActions: (input: unknown) => { mocks.actionsCall(input); return mocks.actions; } }));
vi.mock("@/components/accounting/useExpenseReversal", () => ({ useExpenseReversal: () => mocks.reverse }));
vi.mock("@/hooks/v4containerMaintenanceScope", () => ({ useV4containerMaintenanceScope: () => mocks.maintenanceScope }));
vi.mock("@/components/maintenance/MaintenanceLocalLeaveGuard", () => ({ useMaintenanceLocalLeave: () => ({ confirm: mocks.confirm }) }));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }));
import { useV6GAccountingWorkflow } from "../client/src/pages/v6GAccountingWorkflow";
import { useV6GMaintenanceWorkflow } from "../client/src/pages/v6GMaintenanceWorkflow";

let root: Root | undefined, container: HTMLDivElement | undefined;
const text = (_ar: string, en: string) => en;
async function renderHook<T>(hook: () => T) {
  let result!: T;
  function Probe() { result = hook(); return null; }
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const rerender = async () => { await act(async () => { root!.render(React.createElement(Probe)); }); };
  await rerender();
  return { current: () => result, rerender };
}
beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(mocks.permissions, { isAdmin: true, isLoading: false, isError: false });
  mocks.permissions.canView.mockReturnValue(true); mocks.permissions.canManage.mockReturnValue(true);
  mocks.confirm.mockReturnValue(true);
  Object.assign(mocks.maintenanceScope, { repairId: null, fromClaim: false, claimId: null, workspace: "external", advanced: null });
  for (const mutation of Object.values(mocks.actions)) if (typeof mutation !== "function") mutation.isPending = false;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove(); root = undefined; container = undefined;
});

describe("V6 G live accounting workflow ownership", () => {
  it("passes exact section/export scopes to existing loaders and retains history, recovery and reversal owners", async () => {
    const h = await renderHook(() => useV6GAccountingWorkflow("month", text));
    expect(mocks.dataCall).toHaveBeenCalledWith(expect.objectContaining({ activeTab: "expenses", customStartDate: "2026-12-01", customEndDate: "2026-12-24", exportDateRange: mocks.accountingScope.exportDateRange }));
    expect(mocks.actionsCall).toHaveBeenCalledWith(expect.objectContaining({ consolidatedExport: mocks.data.consolidatedExport, exportDateRange: mocks.accountingScope.exportDateRange }));
    expect(h.current().expensesList).toBe(mocks.data.expensesList);
    expect(h.current().handleConsolidatedExport).toBe(mocks.actions.handleConsolidatedExport);
    expect(h.current().reverseExpense).toBe(mocks.reverse);
    await act(async () => { h.current().setShowAddExpense(true); h.current().setEditingExpense({ id: "historic-expense" }); });
    expect(h.current().showAddExpense).toBe(true);
    expect(h.current().editingExpense).toEqual({ id: "historic-expense" });
  });
  it("all five active mutations retain payloads, request identity, callback options and pending state", async () => {
    mocks.actions.createExpense.isPending = true;
    const h = await renderHook(() => useV6GAccountingWorkflow("month", text));
    const payload = { id: "original-document", requestId: "stable-retry-identity", notes: "original history" }, options = { onSuccess: vi.fn() };
    for (const key of ["createExpense", "updateExpense", "deleteExpense", "closeAccountingPeriod", "reopenAccountingPeriod"] as const) {
      h.current()[key].mutate(payload as any, options as any);
      expect(mocks.actions[key].mutate).toHaveBeenCalledWith(payload, options);
    }
    await expect(h.current().createExpense.mutateAsync(payload as any)).resolves.toBe("server-confirmed");
    expect(h.current().createExpense.isPending).toBe(true);
  });
  it.each(["loading", "error", "view", "manage"])("revoking %s denies retained callbacks before transport while leaving drafts intact", async state => {
    const h = await renderHook(() => useV6GAccountingWorkflow("month", text));
    const retained = h.current().createExpense;
    await act(async () => { h.current().setShowAddExpense(true); h.current().setEditingExpense({ id: "draft" }); });
    if (state === "loading") mocks.permissions.isLoading = true;
    if (state === "error") mocks.permissions.isError = true;
    if (state === "view") mocks.permissions.canView.mockReturnValue(false);
    if (state === "manage") mocks.permissions.canManage.mockReturnValue(false);
    await h.rerender();
    retained.mutate({ amountIQD: 100 } as any);
    await expect(retained.mutateAsync({ amountIQD: 100 } as any)).rejects.toThrow("permission could not be confirmed");
    expect(mocks.actions.createExpense.mutate).not.toHaveBeenCalled();
    expect(mocks.actions.createExpense.mutateAsync).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledOnce();
    expect(h.current().showAddExpense).toBe(true);
    expect(h.current().editingExpense).toEqual({ id: "draft" });
    expect(h.current().canManagePeriods).toBe(false);
  });
  it("period operations require current administrator grant without denying authorized expense management", async () => {
    const h = await renderHook(() => useV6GAccountingWorkflow("month", text));
    const retainedClose = h.current().closeAccountingPeriod, retainedReopen = h.current().reopenAccountingPeriod;
    mocks.permissions.isAdmin = false; await h.rerender();
    retainedClose.mutate({} as any); retainedReopen.mutate({} as any);
    expect(mocks.actions.closeAccountingPeriod.mutate).not.toHaveBeenCalled();
    expect(mocks.actions.reopenAccountingPeriod.mutate).not.toHaveBeenCalled();
    h.current().createExpense.mutate({} as any);
    expect(mocks.actions.createExpense.mutate).toHaveBeenCalledOnce();
  });
  it("permission boundary propagates existing financial failures unchanged, with no retry or false success", async () => {
    const failure = new Error("closed accounting period"), mutation = { mutate: vi.fn(), mutateAsync: vi.fn(async () => { throw failure; }), isPending: true };
    const command = ownAccountingMutation(mutation, () => true, () => new Error("denied"), vi.fn());
    await expect(command.mutateAsync({ referenceId: "original" })).rejects.toBe(failure);
    expect(mutation.mutateAsync).toHaveBeenCalledOnce();
    expect(command.isPending).toBe(true);
  });
});

describe("V6 G maintenance navigation ownership", () => {
  it.each(["analytics", "enterprise"] as const)("a denied switch/close preserves active %s and does not discard pending state", async advanced => {
    mocks.maintenanceScope.advanced = advanced;
    mocks.confirm.mockReturnValue(false);
    const h = await renderHook(useV6GMaintenanceWorkflow);
    expect(h.current().setAdvanced(null)).toBe(false);
    h.current().toggleAdvanced(advanced === "analytics" ? "enterprise" : "analytics");
    expect(mocks.maintenanceScope.setAdvanced).not.toHaveBeenCalled();
    expect(mocks.confirm).toHaveBeenCalledTimes(2);
    expect(h.current().advanced).toBe(advanced);
  });
  it("an approved optional switch applies once after guard confirmation", async () => {
    mocks.maintenanceScope.advanced = "enterprise";
    const h = await renderHook(useV6GMaintenanceWorkflow);
    h.current().toggleAdvanced("analytics");
    expect(mocks.confirm).toHaveBeenCalledOnce();
    expect(mocks.maintenanceScope.setAdvanced).toHaveBeenCalledTimes(1);
    expect(mocks.maintenanceScope.setAdvanced).toHaveBeenCalledWith("analytics");
    expect(mocks.confirm.mock.invocationCallOrder[0]).toBeLessThan(mocks.maintenanceScope.setAdvanced.mock.invocationCallOrder[0]);
  });
  it("opening the first optional tool never prompts or discards an existing device workspace", async () => {
    const h = await renderHook(useV6GMaintenanceWorkflow);
    h.current().toggleAdvanced("analytics");
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.maintenanceScope.setAdvanced).toHaveBeenCalledTimes(1);
    expect(mocks.maintenanceScope.setAdvanced).toHaveBeenCalledWith("analytics");
    expect(mocks.maintenanceScope.selectWorkspace).not.toHaveBeenCalled();
  });
  it("retains repair/warranty references and routes valid workspaces through the existing draft guard", async () => {
    Object.assign(mocks.maintenanceScope, { repairId: "repair-original", fromClaim: true, claimId: "claim-original" });
    const h = await renderHook(useV6GMaintenanceWorkflow);
    expect(h.current()).toMatchObject({ repairId: "repair-original", fromClaim: true, claimId: "claim-original" });
    h.current().selectWorkspace("unexpected");
    expect(mocks.maintenanceScope.selectWorkspace).not.toHaveBeenCalled();
    h.current().selectWorkspace("internal");
    expect(mocks.maintenanceScope.selectWorkspace).toHaveBeenCalledTimes(1);
    expect(mocks.maintenanceScope.selectWorkspace).toHaveBeenCalledWith("internal");
  });
  it("pure navigation validates workspace identities and no-op changes never confirm or clear drafts", () => {
    const confirm = vi.fn(), apply = vi.fn();
    expect(isMaintenanceWorkspace("internal")).toBe(true);
    expect(isMaintenanceWorkspace("external")).toBe(true);
    expect(isMaintenanceWorkspace("enterprise")).toBe(false);
    expect(requestMaintenanceAdvanced("analytics", "analytics", confirm, apply)).toBe(true);
    expect(confirm).not.toHaveBeenCalled(); expect(apply).not.toHaveBeenCalled();
  });
});
