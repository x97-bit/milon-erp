/* @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  companies: { data: undefined as any, isFetching: false, isError: false, refetch: vi.fn() },
  stats: { data: undefined as any, isFetching: false, isError: false, refetch: vi.fn() },
  grants: { data: {} as Record<string, boolean>, isLoading: false, isError: false, refetch: vi.fn() },
  create: vi.fn(),
  settle: vi.fn(),
  invalidate: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  language: "ar",
}));

vi.mock("@/lib/trpc", () => {
  const queryUtils = (scope: string) => new Proxy({}, { get: (_target, key) => ({
    invalidate: () => state.invalidate(`${scope}.${String(key)}`),
  }) });
  function useMutation(operation: typeof state.settle, options: any) {
    const [pending, setPending] = React.useState(false);
    const [error, setError] = React.useState<Error | null>(null);
    return {
      isPending: pending,
      isError: Boolean(error),
      error,
      reset: () => setError(null),
      mutateAsync: async (variables: any) => {
        setPending(true);
        setError(null);
        try {
          const result = await operation(variables);
          await options.onSuccess?.(result, variables);
          return result;
        } catch (cause) {
          const failure = cause as Error;
          setError(failure);
          options.onError?.(failure);
          throw cause;
        } finally {
          setPending(false);
        }
      },
    };
  }
  return { trpc: {
    unified: {
      capabilities: { useQuery: () => ({ data: { enabled: false, write: false, visible: [] }, isError: false }) },
      search: { useQuery: (_input: unknown, options: { enabled: boolean }) => {
        if (options.enabled) throw new Error('Unexpected unified search with feature disabled');
        return { data: undefined, isFetching: false };
      } },
    },
    useUtils: () => ({ delivery: queryUtils("delivery"), cashRegister: queryUtils("cashRegister"), accounting: queryUtils("accounting") }),
    permissions: { get: { useQuery: () => state.grants } },
    delivery: {
      listCompanies: { useQuery: () => state.companies },
      stats: { useQuery: () => state.stats },
      createCompany: { useMutation: (options: any) => useMutation(state.create, options) },
      recordSettlement: { useMutation: (options: any) => useMutation(state.settle, options) },
    },
  } };
});
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  language: state.language,
  isRtl: state.language === "ar",
  text: (ar: string, en: string) => state.language === "ar" ? ar : en,
}) }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, variant: _variant, ...props }: any) => React.createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => React.createElement("input", props) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children, onOpenChange }: any) => open ? React.createElement("div", null, children, React.createElement("button", { "data-dismiss": true, onClick: () => onOpenChange(false) }, "Dismiss")) : null,
  DialogContent: ({ children, showCloseButton: _close, ...props }: any) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogHeader: ({ children, ...props }: any) => React.createElement("div", props, children),
  DialogTitle: ({ children, ...props }: any) => React.createElement("h2", props, children),
  DialogDescription: ({ children }: any) => React.createElement("p", null, children),
}));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children, className }: any) => React.createElement("div", { className }, children),
  CounterPageHeader: ({ title, subtitle, eyebrow, actions }: any) => React.createElement("header", null, React.createElement("h1", null, title), eyebrow, subtitle, actions),
  CounterPanel: ({ title, children, className }: any) => React.createElement("section", { className }, React.createElement("h2", null, title), children),
  CounterToolbar: ({ label, children, className }: any) => React.createElement("div", { "aria-label": label, className }, children),
}));

import Delivery from "@/pages/Delivery";

let container: HTMLDivElement;
let root: Root;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function button(text: string) {
  const found = Array.from(container.querySelectorAll("button")).find((node) => node.textContent?.trim() === text);
  expect(found).toBeTruthy();
  return found as HTMLButtonElement;
}
function input(id: string) { return container.querySelector(`#${id}`) as HTMLInputElement; }
async function type(id: string, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(id), value);
    input(id).dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function render() { await act(async () => root.render(React.createElement(Delivery))); }
async function openSettlement() { await act(async () => button("تحصيل من الشركة").click()); }

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  state.language = "ar";
  sessionStorage.clear();
  sessionStorage.setItem("authOpenId", "synthetic-delivery-owner");
  sessionStorage.setItem("authRole", "store_admin");
  Object.assign(state.grants, { data: { salesView: true, salesAdd: true, accountingManage: true }, isLoading: false, isError: false });
  Object.assign(state.companies, { data: [{ id: "company-1", name: "شركة الاختبار", phone: "07701234567", contactPerson: "المسؤول", pendingBalanceDinar: 5000, totalDeliveries: 2 }], isFetching: false, isError: false });
  Object.assign(state.stats, { data: { totalPending: 5000, totalDeliveries: 2, companiesCount: 1 }, isFetching: false, isError: false });
  state.invalidate.mockResolvedValue(undefined);
  state.settle.mockResolvedValue({ cashTransactionId: "cash-confirmed" });
  state.create.mockResolvedValue({ id: "company-2" });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("Workspace v8 Delivery isolated UI", () => {
  it.each([0, null])("distinguishes IQD %s from a separate pending USD balance", async dinar => {
    Object.assign(state.companies.data[0], { pendingBalanceDinar: dinar, pendingBalanceUSD: 75.25 });
    await render();
    const row = container.querySelector("tbody tr")!;
    expect(row.textContent).toContain("75.25 USD");
    expect(row.textContent).toContain(dinar === null ? "— IQD" : "0 IQD");
    const note = row.querySelector("[id^=delivery-no-balance-]");
    if (dinar === null) expect(note).toBeNull();
    else expect(note?.textContent).toContain("(IQD)");
    expect(row.querySelector<HTMLButtonElement>("button[aria-label]")?.disabled).toBe(true);
    expect(state.settle).not.toHaveBeenCalled();
  });
  it("keeps delivery balances readable for a viewer while requiring each independent mutation grant", async () => {
    sessionStorage.setItem("authRole", "user");
    state.grants.data = { salesView: true, salesAdd: false, accountingManage: false };
    await render();
    const labels = () => Array.from(container.querySelectorAll("button")).map(node => node.textContent?.trim());
    expect(container.textContent).toContain("شركة الاختبار");
    expect(container.textContent).toContain("5,000 IQD");
    expect(labels()).not.toContain("إضافة شركة");
    expect(labels()).not.toContain("تحصيل من الشركة");
    state.grants.data = { salesView: true, salesAdd: true, accountingManage: false };
    await render();
    expect(labels()).toContain("إضافة شركة");
    expect(labels()).not.toContain("تحصيل من الشركة");
    state.grants.data = { salesView: true, salesAdd: false, accountingManage: true };
    await render();
    expect(labels()).not.toContain("إضافة شركة");
    expect(labels()).toContain("تحصيل من الشركة");
    state.grants.isLoading = true;
    await render();
    expect(labels()).not.toContain("إضافة شركة");
    expect(labels()).not.toContain("تحصيل من الشركة");
    expect(state.create).not.toHaveBeenCalled();
    expect(state.settle).not.toHaveBeenCalled();
  });

  it("distinguishes unresolved, rejected and confirmed-empty queries without invented zero balances", async () => {
    state.companies.data = undefined;
    state.stats.data = undefined;
    await render();
    expect(container.textContent).toContain("جارٍ تحميل شركات التوصيل");
    expect(container.textContent).toContain("جارٍ تحميل ملخص الحسابات");
    expect(container.textContent).not.toContain("لا توجد شركات توصيل مسجلة");
    expect(container.textContent).not.toContain("0 IQD");
    state.companies.isError = true;
    state.stats.isError = true;
    await render();
    await act(async () => button("إعادة تحميل الشركات").click());
    await act(async () => button("إعادة تحميل الملخص").click());
    expect(state.companies.refetch).toHaveBeenCalledTimes(1);
    expect(state.stats.refetch).toHaveBeenCalledTimes(1);
    expect(state.settle).not.toHaveBeenCalled();
    Object.assign(state.companies, { data: [], isError: false });
    Object.assign(state.stats, { data: { totalPending: 0, totalDeliveries: 0, companiesCount: 0 }, isError: false });
    await render();
    expect(container.textContent).toContain("لا توجد شركات توصيل مسجلة");
    expect(container.textContent).toContain("0 IQD");
  });

  it("retains settlement draft after rejection, announces no success and sends the unchanged payload once", async () => {
    state.settle.mockRejectedValueOnce(new Error("الخادم رفض التحصيل"));
    await render();
    await openSettlement();
    await type("delivery-settlement-amount", "3000");
    await type("delivery-settlement-reference", "REF-7");
    await type("delivery-settlement-notes", "مسودة");
    const date = input("delivery-settlement-date").value;
    await act(async () => button("تسجيل التحصيل").click());
    expect(state.settle).toHaveBeenCalledTimes(1);
    expect(state.settle).toHaveBeenCalledWith({ companyId: "company-1", amountDinar: 3000, feeDinar: 0, feeReason: "", settlementDate: date, reference: "REF-7", notes: "مسودة" });
    expect(container.querySelector('[role="dialog"]')).toBeTruthy();
    expect(input("delivery-settlement-amount").value).toBe("3000");
    expect(input("delivery-settlement-reference").value).toBe("REF-7");
    expect(input("delivery-settlement-notes").value).toBe("مسودة");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("الخادم رفض التحصيل");
    expect(state.success).not.toHaveBeenCalled();
    expect(state.invalidate).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("إخفاء التأكيد");
  });

  it.each(["cash", "noncash"] as const)("keeps pending draft/context locked through all invalidations and reports only the confirmed %s result", async mode => {
    const response = deferred<{ cashTransactionId: string | null }>();
    const invalidation = deferred<void>();
    state.settle.mockReturnValueOnce(response.promise);
    state.invalidate.mockReturnValue(invalidation.promise);
    await render();
    await openSettlement();
    if (mode === "noncash") {
      await type("delivery-settlement-amount", "0");
      await type("delivery-settlement-fee", "5000");
      expect(input("delivery-settlement-fee-reason").getAttribute("aria-required")).toBe("true");
      expect(button("تسجيل التحصيل").disabled).toBe(true);
      await act(async () => button("تسجيل التحصيل").click());
      expect(state.settle).not.toHaveBeenCalled();
      await type("delivery-settlement-fee-reason", "استقطاع معتمد على المتجر");
    }
    await type("delivery-settlement-reference", "WAIT-1");
    await act(async () => button("تسجيل التحصيل").click());
    expect(state.settle).toHaveBeenCalledTimes(1);
    expect(state.settle).toHaveBeenCalledWith({ companyId: "company-1", amountDinar: mode === "cash" ? 5000 : 0,
      feeDinar: mode === "cash" ? 0 : 5000, feeReason: mode === "cash" ? "" : "استقطاع معتمد على المتجر",
      settlementDate: input("delivery-settlement-date").value, reference: "WAIT-1", notes: "" });
    expect(button("جارٍ التسجيل…").disabled).toBe(true);
    expect(input("delivery-settlement-amount").closest("fieldset")?.disabled).toBe(true);
    await act(async () => (container.querySelector("[data-dismiss]") as HTMLButtonElement).click());
    expect(container.querySelector('[role="dialog"]')).toBeTruthy();
    expect(input("delivery-settlement-reference").value).toBe("WAIT-1");
    expect(state.success).not.toHaveBeenCalled();
    await act(async () => response.resolve({ cashTransactionId: mode === "cash" ? "cash-confirmed" : null }));
    expect(button("جارٍ التسجيل…").disabled).toBe(true);
    expect(state.invalidate).toHaveBeenCalledTimes(18);
    expect(state.invalidate.mock.calls.map(([path]) => path)).toEqual([
      "delivery.listCompanies", "delivery.stats", "delivery.listTransactions",
      "delivery.statement", "delivery.listShipments", "delivery.shipmentHistory",
      "cashRegister.activeSession", "cashRegister.transactions", "cashRegister.history",
      "cashRegister.dailySummary", "cashRegister.journal", "accounting.overview",
      "accounting.reports", "accounting.profitAndLoss", "accounting.cashFlow",
      "accounting.receivables", "accounting.statements", "accounting.decisionToday",
    ]);
    expect(state.success).not.toHaveBeenCalled();
    await act(async () => invalidation.resolve(undefined));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(state.success).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("شركة الاختبار");
    expect(container.textContent).toContain("5,000 IQD");
    const confirmation = mode === "cash" ? "تم تسجيل المبلغ في القاصة واليومية." : "سُجّل الاستقطاع غير النقدي دون قبض أو صرف وهمي.";
    expect(container.textContent).toContain(confirmation);
    expect(state.success).toHaveBeenCalledWith(mode === "cash" ? "تم تسجيل التحصيل في القاصة واليومية" : "تم تسجيل الاستقطاع غير النقدي دون حركة قاصة");
    await act(async () => button("إخفاء التأكيد").click());
    expect(container.textContent).not.toContain(confirmation);
  });

  it("preserves company draft on rejection and binds all four fields to visible labels", async () => {
    state.create.mockRejectedValueOnce(new Error("رفض إضافة الشركة"));
    await render();
    await act(async () => button("إضافة شركة").click());
    await type("delivery-company-name", "شركة جديدة");
    await type("delivery-company-phone", "07709999999");
    await type("delivery-company-contact", "المندوب");
    await type("delivery-company-notes", "ملاحظة");
    for (const id of ["delivery-company-name", "delivery-company-phone", "delivery-company-contact", "delivery-company-notes"]) {
      expect(container.querySelector(`label[for="${id}"]`)?.textContent).toBeTruthy();
    }
    await act(async () => button("إضافة").click());
    expect(state.create).toHaveBeenCalledWith({ name: "شركة جديدة", phone: "07709999999", contactPerson: "المندوب", notes: "ملاحظة" });
    expect(input("delivery-company-name").value).toBe("شركة جديدة");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("رفض إضافة الشركة");
    expect(state.success).not.toHaveBeenCalled();
  });

  it("keeps the register during background refresh but prevents stale-balance submission", async () => {
    await render();
    await openSettlement();
    state.companies.isFetching = true;
    await render();
    expect(container.querySelector("table")).toBeTruthy();
    expect(container.textContent).toContain("آخر قراءة ناجحة");
    expect(button("تسجيل التحصيل").disabled).toBe(true);
    await act(async () => button("تسجيل التحصيل").click());
    expect(state.settle).not.toHaveBeenCalled();
    expect(input("delivery-settlement-amount").value).toBe("5000");
  });

  it("uses existing English locale, keeps monetary isolation and retains all settlement field identities/order", async () => {
    state.language = "en";
    await render();
    expect(container.querySelector('[data-milon-page="Delivery"]')?.getAttribute("dir")).toBe("ltr");
    expect(container.textContent).toContain("Delivery companies");
    expect(container.querySelector('bdi[dir="ltr"]')?.textContent).toContain("IQD");
    expect(container.querySelector('[role="region"]')?.getAttribute("tabindex")).toBe("0");
    await act(async () => button("Collect from company").click());
    expect(container.querySelector('[role="dialog"]')?.getAttribute("lang")).toBe("en");
    expect(Array.from(container.querySelectorAll('[role="dialog"] input')).map((node) => [node.id, node.getAttribute("name")])).toEqual([
      ["delivery-settlement-amount", "deliverySettlementAmount"],
      ["delivery-settlement-fee", null], ["delivery-settlement-fee-reason", null],
      ["delivery-allocation-shipment", null], ["delivery-allocation-amount", null],
      ["delivery-settlement-date", "deliverySettlementDate"],
      ["delivery-settlement-reference", "deliverySettlementReference"],
      ["delivery-settlement-notes", "deliverySettlementNotes"],
    ]);
    for (const field of container.querySelectorAll<HTMLInputElement>('[role="dialog"] input')) {
      expect(container.querySelector(`label[for="${field.id}"]`)?.textContent).toBeTruthy();
    }
    expect(container.textContent).toContain("شركة الاختبار");
    await type("delivery-settlement-amount", "6000");
    expect(input("delivery-settlement-amount").getAttribute("aria-invalid")).toBe("true");
    expect(button("Record collection").disabled).toBe(true);
    expect(state.settle).not.toHaveBeenCalled();
  });
});
