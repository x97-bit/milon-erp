/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { summarizeDebtAging } from "@/components/debts/DebtAgingModel";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  create: vi.fn(),
  payment: vi.fn(),
  query: vi.fn(),
  refetch: vi.fn().mockResolvedValue(undefined),
  manage: true,
  debt: {} as Record<string, any>,
}));

// The register now uses a paged response; debts.list remains only a legacy
// new-account suggestion query. Derive synthetic totals from the saved row.
function debtPage() {
  const rows = [{ ...mocks.debt }];
  const today = "2026-12-18";
  const agingReport = summarizeDebtAging(rows, today);
  return {
    rows, totalCount: rows.length, page: 1, pageSize: 50, pageCount: 1, today, agingReport,
    summary: {
      count: rows.length,
      receivable: { iqd: agingReport.total.receivable.remainingIQD, usd: agingReport.total.receivable.remainingUSD },
      payable: { iqd: agingReport.total.payable.remainingIQD, usd: agingReport.total.payable.remainingUSD },
    },
  };
}

function trpcNode(path = ""): any {
  return new Proxy(() => undefined, {
    get(_target, property) {
      const key = String(property);
      if (key === "useQuery") return (input: unknown, options: unknown) => {
        mocks.query(path, input, options);
        return {
        data: path === "debts.searchPage" ? debtPage()
          : path === "debts.list" ? [{ ...mocks.debt }]
          : path === "debts.accountOptions" ? []
          : path === "customerDirectory.workflowAvailability" ? { required: false, enabled: false }
          : undefined,
        isLoading: false, isFetching: false, isError: false,
        refetch: mocks.refetch,
        };
      };
      if (key === "useMutation") return (options: any) => ({
        isPending: false,
        mutate: path === "debts.update" ? (payload: any) => {
          mocks.update(payload);
          // Model the existing update contract after transport: undefined is omitted,
          // but an explicit empty string replaces saved contact/description metadata.
          const wire = JSON.parse(JSON.stringify(payload));
          for (const field of ["customerName", "customerPhone", "description", "notes"]) {
            if (wire[field] !== undefined) mocks.debt[field] = wire[field];
          }
          if (wire.amountCorrection) {
            mocks.debt.totalAmount = Number(wire.amountCorrection.totalAmount).toFixed(2);
            mocks.debt.remainingAmount = (Number(mocks.debt.totalAmount) - Number(mocks.debt.paidAmount)).toFixed(2);
          }
          options?.onSuccess?.({ success: true });
        } : path === "debts.create" ? mocks.create
          : path === "debts.recordPayment" ? mocks.payment : vi.fn(),
      });
      if (key === "useUtils") return () => trpcNode("utils");
      if (key === "invalidate" || key === "prefetch") return vi.fn().mockResolvedValue(undefined);
      return trpcNode(path ? `${path}.${key}` : key);
    },
  });
}

vi.mock("@/lib/trpc", () => ({ trpc: trpcNode() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canView: () => true, canManage: () => mocks.manage,
    permissions: { salesAdd: false },
  }),
}));

import Debts from "@/pages/Debts";

let root: Root;
let container: HTMLDivElement;

async function renderPage() {
  await act(async () => root.render(createElement(Debts)));
  expect(mocks.query).toHaveBeenCalledWith("debts.searchPage",
    expect.objectContaining({ page: 1, pageSize: 50, search: "", direction: "all", currency: "all" }),
    expect.objectContaining({ enabled: true, retry: false }));
  const rows = container.querySelectorAll('[role="listitem"]');
  expect(rows).toHaveLength(1);
  expect(rows[0].textContent).toContain(mocks.debt.id);
  expect(rows[0].textContent).toContain(mocks.debt.customerName);
}
async function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
}
async function openEdit() {
  const edit = container.querySelector<HTMLButtonElement>('[aria-label="تعديل حساب زبون مستقل"]');
  expect(edit?.tagName).toBe("BUTTON");
  expect(edit?.disabled).toBe(false);
  await click(edit);
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(field("debt-party-phone").value).toBe(mocks.debt.customerPhone || "");
  expect(field("debt-description").value).toBe(mocks.debt.description || "");
  expect(field("debt-total-amount").value).toBe(mocks.debt.totalAmount);
}
function field(id: string) {
  const input = document.getElementById(id) as HTMLInputElement | null;
  expect(input, id).toBeTruthy();
  return input!;
}
async function input(id: string, value: string) {
  const element = field(id);
  expect(element.disabled).toBe(false);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  const form = field("debt-description").closest("form");
  expect(form).toBeTruthy();
  await act(async () => form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  mocks.manage = true;
  mocks.debt = {
    id: "review18-10-debt", customerProfileId: null,
    customerName: "زبون مستقل", customerPhone: "07700000001", description: "دين يدوي سابق",
    direction: "receivable", currency: "IQD", totalAmount: "100.00", paidAmount: "20.00",
    remainingAmount: "80.00", status: "active", notes: "ملاحظة", dueDate: null,
    createdAt: "2026-12-01T08:00:00.000Z",
  };
  sessionStorage.clear();
  localStorage.clear();
  sessionStorage.setItem("authOpenId", "review18-10-user");
  sessionStorage.setItem("currentStoreId", "review18-10-store");
  localStorage.setItem('xm-debt-view-v1:["review18-10-store","review18-10-user"]', "list");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.payment).not.toHaveBeenCalled();
});

describe.each(["IQD", "USD"])("review18 #10: debt metadata in %s", currency => {
  it("persists clearing phone and description and reopens with empty fields", async () => {
    mocks.debt.currency = currency;
    await renderPage();
    await openEdit();
    await input("debt-party-phone", "");
    await input("debt-description", "");
    await submit();
    expect(mocks.update).toHaveBeenCalledTimes(1);
    const payload = mocks.update.mock.calls[0][0];
    expect(JSON.parse(JSON.stringify(payload))).toMatchObject({
      id: mocks.debt.id, customerName: "زبون مستقل", customerPhone: "", description: "",
    });
    expect(payload.customerProfileId).toBeUndefined();
    expect(payload.amountCorrection).toBeUndefined();
    expect(payload).not.toHaveProperty("currency");
    expect(payload).not.toHaveProperty("direction");
    expect(mocks.debt).toMatchObject({ customerPhone: "", description: "", currency, totalAmount: "100.00", paidAmount: "20.00" });
    expect(mocks.debt).toMatchObject({ direction: "receivable", remainingAmount: "80.00", notes: "ملاحظة", status: "active" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(mocks.refetch).toHaveBeenCalled();
    await openEdit();
    expect(field("debt-party-phone").value).toBe("");
    expect(field("debt-description").value).toBe("");
  });

  it("retains normal nonempty contact and description edits", async () => {
    mocks.debt.currency = currency;
    mocks.debt.direction = "payable";
    await renderPage();
    await openEdit();
    await input("debt-party-phone", "07800000002");
    await input("debt-description", "وصف معدل");
    await submit();
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0][0]).toMatchObject({ customerPhone: "07800000002", description: "وصف معدل" });
    expect(mocks.update.mock.calls[0][0]).not.toHaveProperty("amountCorrection");
    expect(mocks.update.mock.calls[0][0]).not.toHaveProperty("currency");
    expect(mocks.update.mock.calls[0][0]).not.toHaveProperty("direction");
    expect(mocks.debt).toMatchObject({ currency, direction: "payable", paidAmount: "20.00" });
    expect(mocks.debt).toMatchObject({ totalAmount: "100.00", remainingAmount: "80.00" });
    await openEdit();
    expect(field("debt-party-phone").value).toBe("07800000002");
    expect(field("debt-description").value).toBe("وصف معدل");
  });

  it("includes explicit clearing alongside a validated amount correction", async () => {
    mocks.debt.currency = currency;
    await renderPage();
    await openEdit();
    await input("debt-party-phone", "");
    await input("debt-description", "");
    await input("debt-total-amount", "125.50");
    await input("debt-amount-reason", "تصحيح مبلغ الإدخال");
    await submit();
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0][0]).toMatchObject({
      customerPhone: "", description: "",
      amountCorrection: { totalAmount: 125.5, expectedTotalAmount: 100, expectedPaidAmount: 20, reason: "تصحيح مبلغ الإدخال", requestId: expect.any(String) },
    });
    expect(mocks.debt.paidAmount).toBe("20.00");
    expect(mocks.update.mock.calls[0][0].amountCorrection.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(mocks.update.mock.calls[0][0]).not.toHaveProperty("currency");
    expect(mocks.update.mock.calls[0][0]).not.toHaveProperty("direction");
    expect(mocks.debt).toMatchObject({ currency, direction: "receivable", totalAmount: "125.50", remainingAmount: "105.50" });
    await openEdit();
    expect(field("debt-party-phone").value).toBe("");
    expect(field("debt-description").value).toBe("");
    expect(field("debt-total-amount").value).toBe("125.50");
  });

  it.each([null, "07700000001"])("keeps linked-profile identity locked while clearing description (phone %s)", async phone => {
    mocks.debt.currency = currency;
    mocks.debt.customerProfileId = "exact-linked-profile";
    mocks.debt.customerPhone = phone;
    await renderPage();
    await openEdit();
    expect(field("debt-party-name").disabled).toBe(true);
    expect(field("debt-party-phone").disabled).toBe(true);
    expect(field("debt-party-name").value).toBe("زبون مستقل");
    expect(field("debt-party-phone").value).toBe(phone || "");
    expect(field("debt-currency").disabled).toBe(true);
    expect(document.querySelector<HTMLFieldSetElement>('[data-testid="debt-direction-choice"]')?.disabled).toBe(true);
    await input("debt-description", "");
    await submit();
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0][0]).toMatchObject({
      customerProfileId: "exact-linked-profile", customerName: "زبون مستقل", customerPhone: phone || "", description: "",
    });
    expect(mocks.debt.customerProfileId).toBe("exact-linked-profile");
    expect(mocks.debt.description).toBe("");
    expect(mocks.debt).toMatchObject({ currency, direction: "receivable", totalAmount: "100.00", paidAmount: "20.00", remainingAmount: "80.00" });
    expect(mocks.update.mock.calls[0][0]).not.toHaveProperty("amountCorrection");
    expect(mocks.update.mock.calls[0][0]).not.toHaveProperty("currency");
    expect(mocks.update.mock.calls[0][0]).not.toHaveProperty("direction");
    await openEdit();
    expect(field("debt-party-name").disabled).toBe(true);
    expect(field("debt-party-phone").disabled).toBe(true);
    expect(field("debt-description").value).toBe("");
  });

  it.each([
    { amount: "0", reason: "تصحيح مبلغ الإدخال" },
    { amount: "19.99", reason: "تصحيح مبلغ الإدخال" },
    { amount: "125.555", reason: "تصحيح مبلغ الإدخال" },
    { amount: "125.50", reason: "" },
  ])("does not persist cleared metadata with an invalid amount correction ($amount, $reason)", async ({ amount, reason }) => {
    mocks.debt.currency = currency;
    const savedDebt = { ...mocks.debt };
    await renderPage();
    await openEdit();
    await input("debt-party-phone", "");
    await input("debt-description", "");
    await input("debt-total-amount", amount);
    if (reason) await input("debt-amount-reason", reason);
    await submit();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.debt).toEqual(savedDebt);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.getElementById("debt-form-error")?.getAttribute("role")).toBe("alert");
    expect(document.getElementById("debt-form-error")?.textContent?.trim()).not.toBe("");
    expect(field("debt-party-phone").value).toBe("");
    expect(field("debt-description").value).toBe("");
  });

  it("keeps metadata view-only without manage permission", async () => {
    mocks.debt.currency = currency;
    mocks.manage = false;
    const savedDebt = { ...mocks.debt };
    await renderPage();
    expect(container.querySelector('[aria-label="تعديل حساب زبون مستقل"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.debt).toEqual(savedDebt);
  });
});
