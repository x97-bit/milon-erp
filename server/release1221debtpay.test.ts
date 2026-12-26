/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  locale: "ar" as "ar" | "en" | "ckb",
  hideRows: false,
  callbacks: {} as Record<string, any>,
  mutations: {} as Record<string, ReturnType<typeof vi.fn>>,
  invalidations: {} as Record<string, ReturnType<typeof vi.fn>>,
  success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(),
}));
const rows = [
  { id: "debt-r", customerName: "Synthetic customer", direction: "receivable", currency: "IQD", totalAmount: "100", paidAmount: "0", remainingAmount: "100", status: "active", createdAt: "2026-12-21T08:00:00Z" },
  { id: "debt-p", customerName: "Synthetic creditor", direction: "payable", currency: "USD", totalAmount: "100", paidAmount: "0", remainingAmount: "100", status: "active", createdAt: "2026-12-21T08:00:00Z" },
];
const emptySide = { count: 1, active: 1, paid: 0, totalIQD: 100, remainingIQD: 100, paidIQD: 0, totalUSD: 0, remainingUSD: 0, paidUSD: 0 };
function node(path = ""): any {
  return new Proxy(() => undefined, {
    get(_target, property) {
      const key = String(property);
      if (key === "useUtils") return () => node("utils");
      if (key === "useMutation") return (options: any) => {
        mocks.callbacks[path] = options;
        mocks.mutations[path] ||= vi.fn();
        return { mutate: mocks.mutations[path], isPending: false };
      };
      if (key === "invalidate") {
        mocks.invalidations[path] ||= vi.fn().mockResolvedValue(undefined);
        return mocks.invalidations[path];
      }
      if (key === "useQuery") return (input: any) => {
        const data = path === "debts.searchPage" ? { rows: mocks.hideRows ? [] : rows, page: 1, pageCount: 1, totalCount: 2, summary: { count: 2, receivable: { iqd: 100, usd: 0 }, payable: { iqd: 0, usd: 100 } } }
          : path === "debts.stats" ? { allRecords: 2, receivable: emptySide, payable: emptySide, netIQD: 0, netUSD: 0 }
          : path === "customerDirectory.workflowAvailability" ? { enabled: false, required: false }
          : path === "debts.getById" ? rows.find(row => row.id === input) : [];
        return { data, isLoading: false, isFetching: false, isError: false, refetch: vi.fn().mockResolvedValue({ data }) };
      };
      return node(path ? `${path}.${key}` : key);
    },
  });
}
vi.mock("@/lib/trpc", () => ({ trpc: node() }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error, warning: mocks.warning, info: mocks.info } }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canManage: () => true, canView: () => true, permissions: {} }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  locale: mocks.locale, isRtl: mocks.locale !== "en", text: (ar: string, en: string) => mocks.locale === "en" ? en : ar,
}) }));
vi.mock("@/components/debts/DebtBoard", () => ({ DebtGrid: () => null, DebtInspector: () => null, DebtViewSwitch: () => null, useDebtView: () => ({ grid: false }) }));
vi.mock("@/components/FinancialStatementDialog", () => ({ FinancialStatementDialog: () => null }));
vi.mock("@/components/debts/DebtPagedAgingReport", () => ({ DebtPagedAgingReport: () => null }));
import Debts from "@/pages/Debts";

let root: Root;
let container: HTMLDivElement;
const mutationPath = (kind: "create" | "payment") => kind === "create" ? "debts.create" : "debts.recordPayment";
const form = () => document.querySelector("[role=dialog] form") as HTMLFormElement;
const button = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(el => el.textContent?.trim() === label)!;
async function click(el: HTMLElement) { expect(el).toBeTruthy(); await act(async () => el.click()); }
async function input(id: string, value: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  expect(el).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit(times = 1) {
  const el = form();
  expect(el).toBeTruthy();
  await act(async () => {
    for (let i = 0; i < times; i++) el.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}
async function open(kind: "create" | "payment") {
  if (kind === "create") {
    await click(button(mocks.locale === "en" ? "Register new debt" : "إضافة دين جديد"));
    await input("debt-party-name", "Synthetic new customer");
    await input("debt-total-amount", "25.50");
    await input("debt-notes", "verification note");
  } else {
    await click(document.querySelector<HTMLButtonElement>('[data-debt-payment="receivable"]')!);
    await input("debt-payment-amount", "25.50");
    await input("debt-payment-notes", "verification note");
  }
}
async function fail(kind: "create" | "payment", error: any) {
  await act(async () => mocks.callbacks[mutationPath(kind)].onError(error));
}
async function saved(kind: "create" | "payment") {
  await act(async () => mocks.callbacks[mutationPath(kind)].onSuccess({ direction: "receivable" }));
}
beforeEach(async () => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  mocks.locale = "ar";
  mocks.hideRows = false;
  for (const map of [mocks.callbacks, mocks.mutations, mocks.invalidations]) for (const key of Object.keys(map)) delete map[key];
  sessionStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(Debts)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove(); document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe.each(["create", "payment"] as const)("release 1221 manual debt %s safety", kind => {
  it("locks same-turn double submit immediately, disables editing and closing, and disables automatic mutation retry", async () => {
    await open(kind);
    await submit(2);
    expect(mocks.mutations[mutationPath(kind)]).toHaveBeenCalledOnce();
    expect(mocks.callbacks[mutationPath(kind)].retry).toBe(false);
    expect(form().getAttribute("aria-busy")).toBe("true");
    expect(form().querySelector("fieldset")!.disabled).toBe(true);
    expect(form().querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    await click(button("إلغاء"));
    expect(form()).toBeTruthy();
    await submit();
    expect(mocks.mutations[mutationPath(kind)]).toHaveBeenCalledOnce();
  });

  it("preserves uncertain drafts, blocks manual replay even after closing/reopening, and refreshes only reads", async () => {
    await open(kind); await submit();
    await fail(kind, { message: "private transport internals", data: { code: "INTERNAL_SERVER_ERROR" } });
    expect(document.body.textContent).toContain("نتيجة الحفظ غير مؤكدة");
    expect(document.body.textContent).toContain("كشف الحساب");
    expect(document.body.textContent).toContain("قائمة مفلترة ليس دليلاً");
    expect(document.body.textContent).not.toContain("private transport internals");
    const amountId = kind === "create" ? "debt-total-amount" : "debt-payment-amount";
    expect((document.getElementById(amountId) as HTMLInputElement).value).toBe("25.50");
    await submit();
    await click(button("تحديث القراءة فقط للتحقق"));
    expect(mocks.info).toHaveBeenCalledOnce();
    expect(mocks.invalidations["utils.debts.searchPage"]).toHaveBeenCalledWith(undefined, undefined, { throwOnError: true });
    expect(form().querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    await click(button("إلغاء"));
    expect(form()).toBeNull();
    if (kind === "create") await click(button("إضافة دين جديد"));
    else await click(document.querySelector<HTMLButtonElement>('[data-debt-payment="payable"]')!);
    expect((document.getElementById(amountId) as HTMLInputElement).value).toBe("25.50");
    if (kind === "payment") expect(document.querySelector('[data-testid="debt-payment-context"]')?.textContent).toContain("Synthetic customer");
    await submit();
    expect(mocks.mutations[mutationPath(kind)]).toHaveBeenCalledOnce();
  });

  it.each(["BAD_REQUEST", "FORBIDDEN", "CONFLICT"])("separates explicit %s rejection and allows a deliberate corrected submission", async code => {
    await open(kind); await submit();
    await fail(kind, { message: "private details", data: { code } });
    expect(document.body.textContent).toContain("رُفض الطلب");
    expect(document.body.textContent).not.toContain("نتيجة الحفظ غير مؤكدة");
    expect(form().querySelector("fieldset")!.disabled).toBe(false);
    await input(kind === "create" ? "debt-total-amount" : "debt-payment-amount", "20");
    await submit();
    expect(mocks.mutations[mutationPath(kind)]).toHaveBeenCalledTimes(2);
    expect(mocks.mutations[mutationPath(kind)].mock.calls[1][0]).toHaveProperty(kind === "create" ? "totalAmount" : "amount", 20);
  });

  it("reports an acknowledged write separately when subsequent query invalidation fails without a second mutation", async () => {
    await open(kind); await submit();
    node("utils.debts.searchPage").invalidate.mockRejectedValueOnce(new Error("display offline"));
    await saved(kind);
    expect(mocks.success).toHaveBeenCalledOnce();
    expect(mocks.warning).toHaveBeenCalledOnce();
    expect(mocks.warning.mock.calls[0][0]).toContain("تم الحفظ، لكن تعذر تحديث العرض");
    expect(mocks.error).not.toHaveBeenCalled();
    expect(form()).toBeNull();
    expect(mocks.mutations[mutationPath(kind)]).toHaveBeenCalledOnce();
  });

  it("keeps an uncertain request blocked when read-only verification also fails", async () => {
    await open(kind); await submit();
    await fail(kind, new Error("network lost"));
    node("utils.debts.statement").invalidate.mockRejectedValueOnce(new Error("read offline"));
    await click(button("تحديث القراءة فقط للتحقق"));
    expect(mocks.warning.mock.calls[0][0]).toContain("ما زالت غير مؤكدة");
    expect(mocks.info).not.toHaveBeenCalled();
    await submit();
    expect(mocks.mutations[mutationPath(kind)]).toHaveBeenCalledOnce();
  });
});

it("keeps the attempted payment identity and marks its old balance when refreshing removes the account row", async () => {
  await open("payment"); await submit();
  await fail("payment", new Error("lost response"));
  mocks.hideRows = true;
  await act(async () => root.render(createElement(Debts)));
  const context = document.querySelector('[data-testid="debt-payment-context"]');
  expect(context?.textContent).toContain("Synthetic customer");
  expect(context?.textContent).toContain("debt-r");
  expect(context?.textContent).toContain("الرصيد أعلاه قبل الإرسال");
  await submit();
  expect(mocks.mutations["debts.recordPayment"]).toHaveBeenCalledOnce();
});

it("does not turn failure of the caller's post-save refresh into a failed payment or replay", async () => {
  const onSettled = vi.fn().mockRejectedValueOnce(new Error("caller refresh failed"));
  await act(async () => root.render(createElement(Debts, { onSettled })));
  await open("payment"); await submit(); await saved("payment");
  expect(onSettled).toHaveBeenCalledOnce();
  expect(mocks.success).toHaveBeenCalledOnce();
  expect(mocks.warning).toHaveBeenCalledOnce();
  expect(mocks.error).not.toHaveBeenCalled();
  expect(mocks.mutations["debts.recordPayment"]).toHaveBeenCalledOnce();
});

it.each([
  ["en", "The save outcome is uncertain", "Refresh readings only to verify"],
  ["ckb", "ئەنجامی پاشەکەوتکردن نادیارە", "تەنها خوێندنەوەکان نوێ بکەرەوە بۆ پشکنین"],
] as const)("provides scoped uncertainty and verification copy for %s without shared dictionary edits", async (locale, warning, refresh) => {
  mocks.locale = locale;
  await act(async () => root.render(createElement(Debts)));
  await open("payment"); await submit();
  await fail("payment", new Error("transport lost"));
  expect(document.body.textContent).toContain(warning);
  expect(button(refresh)).toBeTruthy();
  expect(form().querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
});

it('shows a conditional till and balance projection and removes it while the outcome is unknown', async () => {
  await open('payment');
  await input('debt-payment-amount', '20');
  const effect = () => document.querySelector('[data-payment-effect]')?.textContent;
  expect(effect()).toContain('80 IQD');
  expect(effect()).toContain('+20 IQD');
  expect(mocks.mutations['debts.recordPayment']).not.toHaveBeenCalled();
  await submit();
  expect(effect()).toBeUndefined();
  await fail('payment', new Error('uncertain outcome'));
  expect(effect()).toBeUndefined();
  expect(mocks.mutations['debts.recordPayment']).toHaveBeenCalledOnce();
});
