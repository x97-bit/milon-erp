/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const state = vi.hoisted(() => ({
  permissions: {} as Record<string, boolean>,
  items: [] as any[],
  request: undefined as undefined | { promise: Promise<{ inventoryId: string }> },
  updateRequest: undefined as undefined | { promise: Promise<{ success: boolean }> },
  listSubscribers: new Set<() => void>(),
  complete: vi.fn(),
  update: vi.fn(),
  assignTechnician: vi.fn(),
  setPriority: vi.fn(),
  refetchMaintenance: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  inventoryList: vi.fn(),
  inventoryAvailable: vi.fn(),
  inventorySummary: vi.fn(),
  purchasesList: vi.fn(),
  purchasesBySupplier: vi.fn(),
  invalidateAll: vi.fn(),
  invalidateInventoryRouter: vi.fn(),
  invalidatePurchasesRouter: vi.fn(),
}));

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ permissions: state.permissions }),
}));
vi.mock("sonner", () => ({
  toast: { success: state.success, error: state.error },
}));
vi.mock("@/lib/scanSounds", () => ({
  playPageFlipOpenSound: vi.fn(),
  playPageFlipCloseSound: vi.fn(),
}));
vi.mock("@/components/maintenance/MaintenanceWorkTimer", () => ({
  MaintenanceWorkTimer: () => null,
}));
vi.mock("@/lib/trpc", () => {
  const idleMutation = (transport = vi.fn().mockResolvedValue({ success: true })) => ({
    useMutation: (options: any = {}) => {
      const [isPending, setPending] = useState(false);
      const mutateAsync = async (payload: unknown) => {
        setPending(true);
        try {
          const result = await transport(payload);
          await options.onSuccess?.(result, payload);
          return result;
        } catch (error) {
          await options.onError?.(error, payload);
          throw error;
        } finally {
          await options.onSettled?.();
          setPending(false);
        }
      };
      return { mutate: (payload: unknown) => { void mutateAsync(payload).catch(() => {}); }, mutateAsync, isPending };
    },
  });
  return {
    trpc: {
      useUtils: () => ({
        invalidate: state.invalidateAll,
        inventory: {
          invalidate: state.invalidateInventoryRouter,
          list: { invalidate: state.inventoryList },
          listAvailable: { invalidate: state.inventoryAvailable },
          summary: { invalidate: state.inventorySummary },
        },
        supplierPurchases: {
          invalidate: state.invalidatePurchasesRouter,
          list: { invalidate: state.purchasesList },
          listBySupplier: { invalidate: state.purchasesBySupplier },
        },
      }),
      maintenance: {
        list: {
          useQuery: () => {
            const [, setVersion] = useState(0);
            useEffect(() => {
              const notify = () => setVersion(version => version + 1);
              state.listSubscribers.add(notify);
              return () => { state.listSubscribers.delete(notify); };
            }, []);
            return {
              data: state.items,
              isLoading: false,
              isError: false,
              refetch: state.refetchMaintenance,
            };
          },
        },
        technicians: { useQuery: () => ({ data: [] }) },
        complete: {
          // Model the mutation's pending lifecycle, but never call a server or DB.
          useMutation: (options: any) => {
            const [isPending, setPending] = useState(false);
            return {
              isPending,
              mutate: (payload: unknown) => {
                state.complete(payload);
                setPending(true);
                if (!state.request) throw new Error("Missing deferred test response");
                void state.request.promise.then(
                  async data => {
                    await options.onSuccess?.(data, payload);
                  },
                  async error => {
                    await options.onError?.(error, payload);
                  },
                ).finally(async () => {
                  await options.onSettled?.();
                  setPending(false);
                });
              },
            };
          },
        },
        update: {
          useMutation: (options: any) => {
            const [isPending, setPending] = useState(false);
            const mutateAsync = async (payload: unknown) => {
              state.update(payload);
              setPending(true);
              if (!state.updateRequest) throw new Error("Missing deferred update response");
              try {
                const data = await state.updateRequest.promise;
                await options.onSuccess?.(data, payload);
                return data;
              } catch (error) {
                await options.onError?.(error, payload);
                throw error;
              } finally {
                await options.onSettled?.();
                setPending(false);
              }
            };
            return {
              isPending,
              mutate: (payload: unknown) => { void mutateAsync(payload).catch(() => {}); },
              mutateAsync,
            };
          },
        },
        assignTechnician: idleMutation(state.assignTechnician),
        setPriority: idleMutation(state.setPriority),
        pauseWork: idleMutation(),
        resumeWork: idleMutation(),
        addPart: idleMutation(),
        removePart: idleMutation(),
      },
      suppliers: { list: { useQuery: () => ({ data: [] }) } },
      inventory: { listAvailable: { useQuery: () => ({ data: [] }) } },
    },
  };
});

// Keep the real AlertDialog/Action: a plain-button mock would miss Radix's
// default close-on-click behavior and let the failed-completion bug escape.
import InternalMaintenanceTab from "@/pages/InternalMaintenanceTab";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
const projectionInvalidations = () => [
  state.inventoryList,
  state.inventoryAvailable,
  state.inventorySummary,
  state.purchasesList,
  state.purchasesBySupplier,
];

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.clearAllMocks();
  state.permissions = {
    maintenanceView: true,
    maintenanceComplete: true,
    maintenanceParts: false,
    maintenanceDiagnose: false,
  };
  state.items = [{
    id: "maintenance-1",
    purchaseId: "purchase-1",
    supplierId: "supplier-1",
    model: "هاتف اختبار",
    imei: "123456789012345",
    status: "in_progress",
    partsCostTotal: 12000,
    totalMaintenanceCostDinar: 12000,
  }];
  state.request = undefined;
  state.updateRequest = undefined;
  state.assignTechnician.mockReset().mockResolvedValue({ success: true });
  state.setPriority.mockReset().mockResolvedValue({ success: true });
  state.refetchMaintenance.mockReset();
  state.refetchMaintenance.mockResolvedValue({ data: state.items });
  for (const invalidate of projectionInvalidations()) invalidate.mockResolvedValue(undefined);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(InternalMaintenanceTab)));
}

function publishItems(items: any[]) {
  state.items = items;
  for (const notify of state.listSubscribers) notify();
}

function completionButtons() {
  return Array.from(document.querySelectorAll("button")).filter(node =>
    ["إكمال", "إكمال وإعادة الجهاز للمخزون", "إكمال الصيانة"].includes(node.textContent?.trim() || ""),
  );
}

function button(label: string) {
  const result = Array.from(document.querySelectorAll("button")).find(
    node => node.textContent?.trim() === label,
  );
  if (!result) throw new Error(`Missing button: ${label}`);
  return result;
}

async function click(label: string) {
  await act(async () => button(label).click());
}

async function setLabor(value: string) {
  const input = document.getElementById("maintenance-labor-cost") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function expectNoCompletionEffects() {
  for (const invalidate of projectionInvalidations()) expect(invalidate).not.toHaveBeenCalled();
  expect(state.refetchMaintenance).not.toHaveBeenCalled();
  expect(state.success).not.toHaveBeenCalled();
}

function expectBoundedRefresh() {
  for (const invalidate of projectionInvalidations()) {
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith();
  }
  expect(state.invalidateAll).not.toHaveBeenCalled();
  expect(state.invalidateInventoryRouter).not.toHaveBeenCalled();
  expect(state.invalidatePurchasesRouter).not.toHaveBeenCalled();
  expect(state.refetchMaintenance).toHaveBeenCalledTimes(1);
  expect(state.success).toHaveBeenCalledTimes(1);
  expect(state.success).toHaveBeenCalledWith("تم إكمال الصيانة وإرسال الجهاز للمخزون");
}

async function openCompletion(entry: string) {
  if (entry === "إكمال الصيانة") {
    await expandRow();
  }
  await click(entry);
  expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
}

async function expandRow() {
  await act(async () => container!.querySelector("tbody tr")!.dispatchEvent(
    new MouseEvent("click", { bubbles: true }),
  ));
}

function startButton(entry: "mobile" | "table" | "expanded") {
  const scope = entry === "mobile" ? container!.querySelector("article")!
    : container!.querySelectorAll("tbody tr")[entry === "table" ? 0 : 1];
  const result = Array.from(scope.querySelectorAll("button")).find(node =>
    node.textContent?.trim() === "بدء الصيانة",
  );
  if (!result) throw new Error(`Missing start button: ${entry}`);
  return result;
}

describe("internal maintenance completion UI", () => {
  it("shows the authoritative second-cycle accumulated valuation, not original purchase plus current cycle", async () => {
    Object.assign(state.items[0], { purchaseCostDinar: 200000, accumulatedDeviceCostDinar: 235000, partsCostTotal: 20000, laborCostDinar: 15000, totalMaintenanceCostDinar: 35000, totalDeviceCostDinar: 270000 });
    await render();
    await expandRow();
    const details = container!.querySelectorAll("tbody tr")[1].textContent || "";
    expect(details).toContain("تكلفة الجهاز المتراكمة:");
    expect(details).toContain("270,000 IQD");
    expect(details).toContain("200,000 IQD");
    expect(details).toContain("20,000 IQD");
    expect(details).toContain("15,000 IQD");
    expect(state.complete).not.toHaveBeenCalled();
    expectNoCompletionEffects();
  });

  it("keeps the confirmation footer outside the bounded scroll body", async () => {
    await render();
    await openCompletion("إكمال");
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    const body = dialog.querySelector<HTMLElement>(".milon-internal-completion-body")!;
    const header = dialog.querySelector('[data-slot="alert-dialog-header"]')!;
    const footer = dialog.querySelector('[data-slot="alert-dialog-footer"]')!;
    expect(dialog.classList.contains("milon-internal-completion")).toBe(true);
    expect(body.parentElement).toBe(dialog);
    expect(header.parentElement).toBe(dialog);
    expect(footer.parentElement).toBe(dialog);
    expect(body.contains(document.getElementById("maintenance-labor-cost"))).toBe(true);
    expect(body.contains(button("إكمال وإرسال للمخزون"))).toBe(false);
    expect(body.contains(button("إلغاء"))).toBe(false);
    expect(footer.contains(button("إكمال وإرسال للمخزون"))).toBe(true);
    expect(footer.contains(button("إلغاء"))).toBe(true);
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(dialog.getAttribute("aria-describedby")).toBeTruthy();
    expect(state.complete).not.toHaveBeenCalled();
    expectNoCompletionEffects();
  });

  it.each(["إكمال", "إكمال وإعادة الجهاز للمخزون", "إكمال الصيانة"])(
    "refreshes only authoritative projections after success from %s",
    async entry => {
      const response = deferred<{ inventoryId: string }>();
      state.request = response;
      await render();
      await openCompletion(entry);
      await setLabor("4500");
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("12,000 IQD");
      expectNoCompletionEffects();
      expect(state.complete).not.toHaveBeenCalled();
      await click("إكمال وإرسال للمخزون");
      expect(state.complete).toHaveBeenCalledTimes(1);
      expect(state.complete).toHaveBeenCalledWith({
        maintenanceId: "maintenance-1",
        laborCostDinar: 4500,
      });
      expect(state.update).not.toHaveBeenCalled();
      expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
      expectNoCompletionEffects();
      await act(async () => response.resolve({ inventoryId: "server-inventory-1" }));
      expectBoundedRefresh();
      expect(state.error).not.toHaveBeenCalled();
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      await openCompletion(entry);
      expect((document.getElementById("maintenance-labor-cost") as HTMLInputElement).value).toBe("");
    },
  );

  it("keeps the dialog and labor value after error, without false refresh/success, and permits retry", async () => {
    const response = deferred<{ inventoryId: string }>();
    state.request = response;
    await render();
    await openCompletion("إكمال");
    await setLabor("7500");
    await click("إكمال وإرسال للمخزون");
    await act(async () => response.reject(new Error("تعذر إكمال الصيانة")));
    expect(state.error).toHaveBeenCalledTimes(1);
    expect(state.error).toHaveBeenCalledWith("تعذر إكمال الصيانة");
    expectNoCompletionEffects();
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect((document.getElementById("maintenance-labor-cost") as HTMLInputElement).value).toBe("7500");
    expect(button("إكمال وإرسال للمخزون").disabled).toBe(false);
    const retry = deferred<{ inventoryId: string }>();
    state.request = retry;
    await click("إكمال وإرسال للمخزون");
    expect(state.complete).toHaveBeenCalledTimes(2);
    expect(state.complete.mock.calls[1][0]).toEqual(state.complete.mock.calls[0][0]);
    expectNoCompletionEffects();
    await act(async () => retry.resolve({ inventoryId: "server-inventory-1" }));
    expectBoundedRefresh();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("guards same-tick synthetic duplicate clicks and pending cancellation/Escape", async () => {
    const response = deferred<{ inventoryId: string }>();
    state.request = response;
    await render();
    await openCompletion("إكمال");
    const confirm = button("إكمال وإرسال للمخزون");
    const firstClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    const secondClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => {
      confirm.dispatchEvent(firstClick);
      confirm.dispatchEvent(secondClick);
    });
    expect(firstClick.defaultPrevented).toBe(true);
    expect(secondClick.defaultPrevented).toBe(true);
    expect(state.complete).toHaveBeenCalledTimes(1);
    expect(confirm.disabled).toBe(true);
    expect(button("إلغاء").disabled).toBe(true);
    expect((document.getElementById("maintenance-labor-cost") as HTMLInputElement).disabled).toBe(true);
    await act(async () => {
      confirm.click();
      button("إلغاء").click();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(state.complete).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expectNoCompletionEffects();
    await act(async () => response.resolve({ inventoryId: "server-inventory-1" }));
    expectBoundedRefresh();
  });

  it("preserves idle cancellation without submitting or invalidating", async () => {
    await render();
    await openCompletion("إكمال");
    await click("إلغاء");
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(state.complete).not.toHaveBeenCalled();
    expectNoCompletionEffects();
  });

  it("does not expose completion to read-only staff or submit after permission revocation", async () => {
    state.permissions.maintenanceComplete = false;
    await render();
    expect(Array.from(document.querySelectorAll("button")).some(node =>
      ["إكمال", "إكمال وإعادة الجهاز للمخزون", "إكمال الصيانة"].includes(node.textContent?.trim() || ""),
    )).toBe(false);
    state.permissions.maintenanceComplete = true;
    await act(async () => root?.render(createElement(InternalMaintenanceTab)));
    await openCompletion("إكمال");
    state.permissions.maintenanceComplete = false;
    await act(async () => root?.render(createElement(InternalMaintenanceTab)));
    expect(button("إكمال وإرسال للمخزون").disabled).toBe(true);
    await click("إكمال وإرسال للمخزون");
    expect(state.complete).not.toHaveBeenCalled();
    expectNoCompletionEffects();
  });

  it.each(["mobile", "table", "expanded"] as const)(
    "starts a pending item from %s and offers completion only after a fresh in-progress query",
    async entry => {
      state.items = state.items.map(item => ({ ...item, status: "pending" }));
      state.permissions.maintenanceDiagnose = true;
      const response = deferred<{ success: boolean }>();
      const freshQuery = deferred<{ data: any[] }>();
      state.updateRequest = response;
      state.refetchMaintenance.mockImplementation(async () => {
        const result = await freshQuery.promise;
        publishItems(result.data);
        return result;
      });
      await render();
      await expandRow();
      expect(completionButtons()).toHaveLength(0);
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      const start = startButton(entry);
      await act(async () => {
        start.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        start.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        startButton(entry === "mobile" ? "table" : "mobile").dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true }),
        );
      });
      expect(state.update).toHaveBeenCalledTimes(1);
      expect(state.update).toHaveBeenCalledWith({
        id: "maintenance-1",
        data: { status: "in_progress" },
      });
      expect(state.complete).not.toHaveBeenCalled();
      expectNoCompletionEffects();
      for (const surface of ["mobile", "table", "expanded"] as const) {
        expect(startButton(surface).disabled).toBe(true);
      }
      await act(async () => response.resolve({ success: true }));
      expect(state.refetchMaintenance).toHaveBeenCalledTimes(1);
      expect(state.success).toHaveBeenCalledWith("تم بدء الصيانة بنجاح");
      // The server accepted start, but the still-pending query must not expose
      // completion or unlock a repeated start during this stale-data window.
      expect(state.items[0].status).toBe("pending");
      expect(completionButtons()).toHaveLength(0);
      expect(startButton(entry).disabled).toBe(true);
      await act(async () => startButton(entry).click());
      expect(state.update).toHaveBeenCalledTimes(1);
      expect(state.complete).not.toHaveBeenCalled();
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      for (const invalidate of projectionInvalidations()) expect(invalidate).not.toHaveBeenCalled();
      await act(async () => freshQuery.resolve({
        data: state.items.map(item => ({ ...item, status: "in_progress" })),
      }));
      expect(completionButtons()).toHaveLength(3);
      expect(Array.from(document.querySelectorAll("button")).some(node =>
        node.textContent?.trim() === "بدء الصيانة",
      )).toBe(false);
      expect(state.error).not.toHaveBeenCalled();
      const completion = deferred<{ inventoryId: string }>();
      state.request = completion;
      const label = entry === "mobile" ? "إكمال وإعادة الجهاز للمخزون"
        : entry === "table" ? "إكمال" : "إكمال الصيانة";
      await click(label);
      expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
      expect(state.complete).not.toHaveBeenCalled();
      await setLabor("2500");
      await click("إكمال وإرسال للمخزون");
      expect(state.complete).toHaveBeenCalledWith({ maintenanceId: "maintenance-1", laborCostDinar: 2500 });
      expect(state.update).toHaveBeenCalledTimes(1);
      await act(async () => completion.resolve({ inventoryId: "server-inventory-1" }));
      for (const invalidate of projectionInvalidations()) expect(invalidate).toHaveBeenCalledTimes(1);
      expect(state.refetchMaintenance).toHaveBeenCalledTimes(2);
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    },
  );

  it.each(["mobile", "table", "expanded"] as const)(
    "keeps a failed start from %s pending without false refresh or completion, and permits retry",
    async entry => {
      state.items = state.items.map(item => ({ ...item, status: "pending" }));
      state.permissions.maintenanceDiagnose = true;
      const response = deferred<{ success: boolean }>();
      state.updateRequest = response;
      await render();
      await expandRow();
      await act(async () => startButton(entry).click());
      expect(state.update).toHaveBeenCalledTimes(1);
      await act(async () => response.reject(new Error("تعذر بدء الصيانة")));
      expect(state.error).toHaveBeenCalledTimes(1);
      expect(state.error).toHaveBeenCalledWith("تعذر بدء الصيانة");
      expectNoCompletionEffects();
      expect(state.items[0].status).toBe("pending");
      expect(completionButtons()).toHaveLength(0);
      expect(state.complete).not.toHaveBeenCalled();
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      for (const surface of ["mobile", "table", "expanded"] as const) {
        expect(startButton(surface).disabled).toBe(false);
      }
      const retry = deferred<{ success: boolean }>();
      state.updateRequest = retry;
      await act(async () => startButton(entry).click());
      expect(state.update).toHaveBeenCalledTimes(2);
      expect(state.update.mock.calls[1][0]).toEqual(state.update.mock.calls[0][0]);
      await act(async () => retry.resolve({ success: true }));
      expect(state.refetchMaintenance).toHaveBeenCalledTimes(1);
      // Even a successful retry cannot invent an in-progress query result.
      expect(completionButtons()).toHaveLength(0);
      expect(state.items[0].status).toBe("pending");
      expect(state.complete).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])("shows a waiting prompt without diagnose permission (complete=%s)", async canComplete => {
    state.items = state.items.map(item => ({ ...item, status: "pending" }));
    state.permissions.maintenanceDiagnose = false;
    state.permissions.maintenanceComplete = canComplete;
    await render();
    await expandRow();
    expect(completionButtons()).toHaveLength(0);
    expect(Array.from(document.querySelectorAll("button")).some(node =>
      node.textContent?.trim() === "بدء الصيانة",
    )).toBe(false);
    expect(container!.querySelector("article")!.textContent).toContain("بانتظار بدء الصيانة بواسطة موظف مخوّل");
    for (const row of container!.querySelectorAll("tbody tr")) {
      expect(row.textContent).toContain("بانتظار بدء الصيانة بواسطة موظف مخوّل");
    }
    expect(state.complete).not.toHaveBeenCalled();
    expect(state.update).not.toHaveBeenCalled();
    expectNoCompletionEffects();
  });

  it("allows diagnose-only staff to start but never exposes completion after a fresh query", async () => {
    state.items = state.items.map(item => ({ ...item, status: "pending" }));
    state.permissions.maintenanceDiagnose = true;
    state.permissions.maintenanceComplete = false;
    const response = deferred<{ success: boolean }>();
    state.updateRequest = response;
    state.refetchMaintenance.mockImplementation(async () => {
      publishItems(state.items.map(item => ({ ...item, status: "in_progress" })));
      return { data: state.items };
    });
    await render();
    await act(async () => startButton("mobile").click());
    expect(state.update).toHaveBeenCalledWith({ id: "maintenance-1", data: { status: "in_progress" } });
    await act(async () => response.resolve({ success: true }));
    await expandRow();
    expect(state.items[0].status).toBe("in_progress");
    expect(completionButtons()).toHaveLength(0);
    expect(state.complete).not.toHaveBeenCalled();
  });

  it("rechecks diagnose permission and pending status for retained start controls", async () => {
    state.items = state.items.map(item => ({ ...item, status: "pending" }));
    state.permissions.maintenanceDiagnose = true;
    await render();
    const retainedStart = startButton("mobile");
    // Permission may be revoked before React has rerendered the visible button.
    state.permissions.maintenanceDiagnose = false;
    await act(async () => retainedStart.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(state.update).not.toHaveBeenCalled();
    state.permissions.maintenanceDiagnose = true;
    // Likewise the handler must inspect the current record, not blindly submit.
    state.items[0].status = "in_progress";
    await act(async () => retainedStart.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(state.update).not.toHaveBeenCalled();
    expect(state.complete).not.toHaveBeenCalled();
    expectNoCompletionEffects();
  });

  it("preserves the existing edit/status flow and update envelope without calling complete", async () => {
    // Radix Select focuses its options with this browser API absent in jsdom.
    const scrollDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
    const restoreScroll = () => {
      if (scrollDescriptor) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scrollDescriptor);
      else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    };
    onTestFinished(restoreScroll);
    state.items = state.items.map(item => ({
      ...item, status: "pending", description: "فحص الجهاز", notes: "ملاحظة الاختبار", costDinar: 3200,
    }));
    state.permissions.maintenanceDiagnose = true;
    const response = deferred<{ success: boolean }>();
    state.updateRequest = response;
    const priorityResponse = deferred<{ success: boolean }>();
    state.setPriority.mockImplementation(() => priorityResponse.promise);
    state.refetchMaintenance.mockImplementation(async () => {
      publishItems(state.items.map(item => ({ ...item, status: "in_progress" })));
      return { data: state.items };
    });
    await render();
    await click("التفاصيل");
    await click("تعديل");
    const statusSelect = document.querySelector('[role="dialog"] [role="combobox"]') as HTMLButtonElement;
    expect(statusSelect.disabled).toBe(false);
    await act(async () => statusSelect.click());
    const inProgressOption = Array.from(document.querySelectorAll('[role="option"]')).find(node =>
      node.textContent?.trim() === "في الصيانة",
    );
    expect(inProgressOption).toBeDefined();
    await act(async () => inProgressOption!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await click("حفظ التغييرات");
    expect(state.update).toHaveBeenCalledTimes(1);
    expect(state.update).toHaveBeenCalledWith({
      id: "maintenance-1",
      data: { description: "فحص الجهاز", costDinar: 3200, notes: "ملاحظة الاختبار", status: "in_progress" },
    });
    expect(state.complete).not.toHaveBeenCalled();
    expectNoCompletionEffects();
    expect(state.setPriority).not.toHaveBeenCalled();
    await act(async () => response.resolve({ success: true }));
    expect(state.setPriority.mock.calls).toEqual([[{
      id: "maintenance-1", priority: "normal", reason: "تحديث أولوية الطابور من شاشة الصيانة الداخلية",
    }]]);
    expect(state.assignTechnician).not.toHaveBeenCalled();
    expectNoCompletionEffects();
    expect(button("جارٍ حفظ التغييرات").disabled).toBe(true);
    await act(async () => priorityResponse.resolve({ success: true }));
    expect(state.refetchMaintenance).toHaveBeenCalledTimes(1);
    expect(state.success).toHaveBeenCalledOnce();
    expect(state.success).toHaveBeenCalledWith("اكتملت خطوات حفظ تغييرات الصيانة");
    expect(state.success).not.toHaveBeenCalledWith("تم بدء الصيانة بنجاح");
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("حفظ التغييرات");
    await click("إغلاق");
    expect(completionButtons()).toHaveLength(2);
    expect(state.complete).not.toHaveBeenCalled();
    for (const invalidate of projectionInvalidations()) expect(invalidate).not.toHaveBeenCalled();
  });

  it("retains the edit draft after priority rejection without final success, refresh, or automatic resubmission", async () => {
    state.permissions.maintenanceDiagnose = true;
    state.items = state.items.map(item => ({ ...item, description: "Synthetic diagnosis", notes: "Original note", costDinar: 3200 }));
    const detailsResponse = deferred<{ success: boolean }>();
    const priorityResponse = deferred<{ success: boolean }>();
    state.updateRequest = detailsResponse;
    state.setPriority.mockImplementation(() => priorityResponse.promise);
    await render();
    await click("التفاصيل");
    await click("تعديل");
    const notes = document.querySelector<HTMLTextAreaElement>("#internal-maintenance-notes")!;
    expect(notes).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(notes, "Synthetic retained maintenance draft");
      notes.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("حفظ التغييرات");
    const input = { id: "maintenance-1", data: { description: "Synthetic diagnosis", costDinar: 3200, notes: "Synthetic retained maintenance draft" } };
    expect(state.update.mock.calls).toEqual([[input]]);
    expect(state.setPriority).not.toHaveBeenCalled();
    expectNoCompletionEffects();
    await act(async () => detailsResponse.resolve({ success: true }));
    expect(state.setPriority.mock.calls).toEqual([[{
      id: "maintenance-1", priority: "normal", reason: "تحديث أولوية الطابور من شاشة الصيانة الداخلية",
    }]]);
    expect(button("جارٍ حفظ التغييرات").disabled).toBe(true);
    expectNoCompletionEffects();
    await act(async () => priorityResponse.reject(new Error("Synthetic priority rejected")));
    expect(document.querySelector("#internal-maintenance-edit-error")?.textContent).toBe("اكتملت الخطوات السابقة، لكن تعذر تأكيد الأولوية. راجع الطابور قبل إعادة الحفظ. Synthetic priority rejected");
    expect(notes.value).toBe("Synthetic retained maintenance draft");
    expect(button("حفظ التغييرات").disabled).toBe(false);
    expect(state.update.mock.calls).toEqual([[input]]);
    expect(state.setPriority).toHaveBeenCalledTimes(1);
    expect(state.assignTechnician).not.toHaveBeenCalled();
    expect(state.complete).not.toHaveBeenCalled();
    expect(state.error.mock.calls).toEqual([["Synthetic priority rejected"]]);
    expectNoCompletionEffects();
  });

  it.each(["إكمال", "إكمال وإعادة الجهاز للمخزون", "إكمال الصيانة"])(
    "rejects a retained %s control and confirmation when the record is pending before rerender",
    async entry => {
      await render();
      if (entry === "إكمال الصيانة") await expandRow();
      const retainedEntry = button(entry);
      state.items[0].status = "pending";
      await act(async () => retainedEntry.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(state.complete).not.toHaveBeenCalled();
      expect(state.update).not.toHaveBeenCalled();
      state.items[0].status = "in_progress";
      await click(entry);
      const retainedConfirm = button("إكمال وإرسال للمخزون");
      expect(retainedConfirm.disabled).toBe(false);
      state.items[0].status = "pending";
      await act(async () => retainedConfirm.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
      expect(state.complete).not.toHaveBeenCalled();
      expect(state.update).not.toHaveBeenCalled();
      expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
      expectNoCompletionEffects();
    },
  );

  it("does not offer completion from a stale dialog after its item becomes pending or disappears", async () => {
    await render();
    await openCompletion("إكمال");
    await setLabor("7500");
    await act(async () => publishItems(state.items.map(item => ({ ...item, status: "pending" }))));
    expect(completionButtons()).toHaveLength(0);
    expect(button("إكمال وإرسال للمخزون").disabled).toBe(true);
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("يجب أن تكون الصيانة قيد التنفيذ قبل إكمالها");
    await click("إكمال وإرسال للمخزون");
    expect(state.complete).not.toHaveBeenCalled();
    expect(state.update).not.toHaveBeenCalled();
    expectNoCompletionEffects();
    expect((document.getElementById("maintenance-labor-cost") as HTMLInputElement).value).toBe("7500");
    await act(async () => publishItems([]));
    await click("إكمال وإرسال للمخزون");
    expect(button("إكمال وإرسال للمخزون").disabled).toBe(true);
    expect(state.complete).not.toHaveBeenCalled();
    expect(state.update).not.toHaveBeenCalled();
    await click("إلغاء");
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });
});
