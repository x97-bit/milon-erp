/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  create: vi.fn(),
  manage: true,
  debt: {} as Record<string, any>,
}));

function trpcNode(path = ""): any {
  return new Proxy(() => undefined, {
    get(_target, property) {
      const key = String(property);
      if (key === "useQuery") return () => ({
        data: path === "debts.list" ? [mocks.debt]
          : path === "debts.accountOptions" ? []
          : path === "customerDirectory.workflowAvailability" ? { required: false, enabled: false }
          : undefined,
        isLoading: false, isFetching: false, isError: false,
        refetch: vi.fn().mockResolvedValue(undefined),
      });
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
          if (wire.amountCorrection) mocks.debt.totalAmount = String(wire.amountCorrection.totalAmount);
          options?.onSuccess?.({ success: true });
        } : path === "debts.create" ? mocks.create : vi.fn(),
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
}
async function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
}
async function openEdit() {
  await click(container.querySelector('[aria-label="تعديل حساب زبون مستقل"]'));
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
    expect(mocks.debt).toMatchObject({ currency, direction: "payable", paidAmount: "20.00" });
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
  });
});
