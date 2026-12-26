/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  invalidate: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  manage: true,
  view: true,
  pending: false,
  accounts: [] as Array<DebtAccountSummary>,
  queryCalls: [] as Array<{ input: any; enabled: boolean }>,
  fetching: false,
  queryError: false,
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ debts: { invalidate: mocks.invalidate } }),
    debts: {
      accountOptions: {
        useQuery: (input: any, options: { enabled: boolean }) => {
          mocks.queryCalls.push({ input, enabled: options.enabled });
          return { data: mocks.accounts, isLoading: false, isFetching: mocks.fetching, isError: mocks.queryError };
        },
      },
      addTransaction: {
        useMutation: () => ({
          mutateAsync: mocks.mutate,
          isPending: mocks.pending,
        }),
      },
    },
  },
}));
vi.mock("sonner", () => ({
  toast: { success: mocks.success, warning: mocks.warning },
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canView: () => mocks.view,
    canManage: () => mocks.manage,
  }),
}));
import {
  DebtAccountAdditionDialog,
  type DebtAccountSummary,
} from "@/components/debts/DebtAccountAdditionDialog";
const account: DebtAccountSummary = {
  id: "same-account",
  customerName: "زبون صناعي",
  customerPhone: "07700000000",
  direction: "receivable",
  currency: "USD",
  remainingAmount: "100.50",
  status: "paid",
};
let root: Root, container: HTMLDivElement;
const close = vi.fn();
async function render(
  props: Partial<React.ComponentProps<typeof DebtAccountAdditionDialog>> = {}
) {
  await act(async () =>
    root.render(
      createElement(DebtAccountAdditionDialog, {
        open: true,
        initialAccount: account,
        onOpenChange: close,
        ...props,
      })
    )
  );
}
async function input(id: string, value: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  expect(el).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set?.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  await act(async () =>
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  );
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  mocks.manage = true;
  mocks.view = true;
  mocks.pending = false;
  mocks.accounts = [];
  mocks.queryCalls = [];
  mocks.fetching = false;
  mocks.queryError = false;
  mocks.mutate.mockResolvedValue({ newRemaining: 150.75 });
  mocks.invalidate.mockResolvedValue(undefined);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("add movement to an existing debt account", () => {
  it("starts generic search in initial USD/payable and never silently selects a compatible result", async () => {
    mocks.accounts = [{ ...account, direction: "payable" }];
    await render({ initialAccount: null, initialCurrency: "USD", initialDirection: "payable" });
    expect(mocks.queryCalls.at(-1)).toEqual({ input: { direction: "payable", currency: "USD", scope: "manual-adjustment" }, enabled: false });
    await input("existing-debt-account-search", "زبون");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    expect(mocks.queryCalls.at(-1)?.input).toEqual({ search: "زبون", direction: "payable", currency: "USD", scope: "manual-adjustment" });
    await input("account-add-amount", "3.25");
    await input("account-add-description", "USD movement");
    await submit();
    expect(mocks.mutate).not.toHaveBeenCalled();
    const select = document.getElementById("existing-debt-account-select") as HTMLSelectElement;
    await act(async () => { select.value = account.id; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await submit();
    expect(mocks.mutate).toHaveBeenCalledOnce();
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({ debtId: account.id, amount: 3.25 });
    expect(mocks.mutate.mock.calls[0][0].customerProfileId).toBeUndefined();
  });

  it.each(["IQD", "USD"] as const)("initialAccount overrides a contradictory initialCurrency %s and direction", async currency => {
    const initialAccount = { ...account, currency, direction: "payable" };
    await render({ initialAccount, initialCurrency: currency === "IQD" ? "USD" : "IQD", initialDirection: "receivable" });
    expect(document.querySelector('[data-testid="debt-account-add-target"]')?.textContent).toContain(currency);
    expect(document.querySelector('[data-testid="debt-account-add-target"]')?.textContent).toContain("دين علينا");
    expect(document.getElementById("account-add-currency")).toBeNull();
    await input("account-add-amount", "25");
    await input("account-add-description", "Account priority");
    await submit();
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({ debtId: account.id, amount: 25 });
  });

  it("reopens with a fresh initial currency and clears a selected generic account after search edits", async () => {
    mocks.accounts = [{ ...account, currency: "IQD" }];
    await render({ initialAccount: null });
    await input("existing-debt-account-search", "زبون");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    const select = document.getElementById("existing-debt-account-select") as HTMLSelectElement;
    await act(async () => { select.value = account.id; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await input("account-add-amount", "25");
    await input("account-add-description", "Old search choice");
    await input("existing-debt-account-search", "077new");
    expect(document.querySelector('[data-testid="debt-account-add-target"]')).toBeNull();
    await submit(); expect(mocks.mutate).not.toHaveBeenCalled();
    await render({ open: false, initialAccount: null });
    await render({ initialAccount: null, initialCurrency: "USD" });
    expect(mocks.queryCalls.at(-1)?.input).toMatchObject({ currency: "USD" });
    expect(document.querySelector('[data-testid="debt-account-add-target"]')).toBeNull();
    expect((document.getElementById("account-add-amount") as HTMLInputElement).value).toBe("");
  });

  it("generic dialog chooses a profiled homonym by full public code and submits only its exact server identity", async () => {
    const shared = { ...account, customerName: "نفس الاسم", customerPhone: "00000000000", currency: "IQD" };
    mocks.accounts = [
      { ...shared, id: "legacy-homonym", customerProfileId: null, publicCode: null },
      { ...shared, id: "profile-debt-a", customerProfileId: "profile-a", publicCode: "C-00000-0000A" },
      { ...shared, id: "profile-debt-b", customerProfileId: "profile-b", publicCode: "C-00000-0000B" },
    ];
    await render({ initialAccount: null });
    expect(mocks.queryCalls.at(-1)).toEqual({ input: { direction: "receivable", currency: "IQD", scope: "manual-adjustment" }, enabled: false });
    await input("account-add-amount", "٢٥");
    await input("account-add-description", "قطعة جديدة");
    await input("account-add-notes", "احتفظ بالهوية المختارة");
    await input("existing-debt-account-search", "نفس الاسم");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    expect(mocks.queryCalls.at(-1)).toEqual({ input: { search: "نفس الاسم", direction: "receivable", currency: "IQD", scope: "manual-adjustment" }, enabled: true });
    const select = document.getElementById("existing-debt-account-select") as HTMLSelectElement;
    const selected = Array.from(select.options).find(option => option.textContent?.includes("C-00000-0000B"))!;
    expect(selected).toBeTruthy();
    expect(select.textContent).toContain("C-00000-0000A");
    expect(select.textContent).toContain("حساب قديم — بلا ملف");
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="debt-account-add-target"]')).toBeNull();
    await act(async () => {
      select.value = selected.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const target = document.querySelector('[data-testid="debt-account-add-target"]')!;
    expect(target.textContent).toContain("C-00000-0000B");
    expect(target.textContent).not.toContain("C-00000-0000A");
    await submit();
    expect(mocks.mutate).toHaveBeenCalledOnce();
    expect(mocks.mutate.mock.calls[0][0]).toEqual({
      debtId: "profile-debt-b", customerProfileId: "profile-b", amount: 25,
      description: "قطعة جديدة", notes: "احتفظ بالهوية المختارة",
      transactionDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), requestId: expect.any(String),
    });
    expect(mocks.mutate.mock.calls[0][0]).not.toHaveProperty("publicCode");
  });

  it("generic dialog keeps the same-name legacy choice profile-free", async () => {
    mocks.accounts = [
      { ...account, id: "legacy-homonym", customerProfileId: null, publicCode: null, currency: "IQD" },
      { ...account, id: "profile-homonym", customerProfileId: "profile-b", publicCode: "C-00000-0000B", currency: "IQD" },
    ];
    await render({ initialAccount: null });
    await input("existing-debt-account-search", "زبون");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    const select = document.getElementById("existing-debt-account-select") as HTMLSelectElement;
    const legacy = Array.from(select.options).find(option => option.textContent?.includes("حساب قديم — بلا ملف"))!;
    await act(async () => {
      select.value = legacy.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await input("account-add-amount", "25");
    await input("account-add-description", "حركة قديمة");
    await submit();
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({ debtId: "legacy-homonym", amount: 25 });
    expect(mocks.mutate.mock.calls[0][0].customerProfileId).toBeUndefined();
    expect(document.querySelector('[data-testid="debt-account-add-target"]')?.textContent).toContain("حساب قديم — بلا ملف");
  });

  it("generic selected profile cannot submit while its scoped query is fetching or has failed", async () => {
    mocks.accounts = [{ ...account, id: "profile-debt-b", customerProfileId: "profile-b", publicCode: "C-00000-0000B", currency: "IQD" }];
    await render({ initialAccount: null });
    await input("existing-debt-account-search", "C-00000-0000B");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    const select = document.getElementById("existing-debt-account-select") as HTMLSelectElement;
    await act(async () => {
      select.value = "profile-debt-b";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await input("account-add-amount", "25");
    await input("account-add-description", "حركة محفوظة");
    mocks.fetching = true;
    await render({ initialAccount: null });
    await submit();
    expect(mocks.mutate).not.toHaveBeenCalled();
    mocks.fetching = false; mocks.queryError = true;
    await render({ initialAccount: null });
    await submit();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("forwards the selected server profile ID and refreshes identity when the same account changes", async () => {
    await render({ initialAccount: { ...account, customerProfileId: "profile-a" } });
    await input("account-add-amount", "25");
    await input("account-add-description", "حركة محفوظة");
    await submit();
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({ debtId: account.id, customerProfileId: "profile-a" });
    const previousRequest = mocks.mutate.mock.calls[0][0].requestId;
    await render({ initialAccount: { ...account, customerProfileId: "profile-b" } });
    await input("account-add-amount", "30");
    await input("account-add-description", "حركة أخرى");
    await submit();
    expect(mocks.mutate.mock.calls[1][0]).toMatchObject({ debtId: account.id, customerProfileId: "profile-b" });
    expect(mocks.mutate.mock.calls[1][0].requestId).not.toBe(previousRequest);
  });
  it("never infers a profile for a legacy account sharing the same contact", async () => {
    await render();
    await input("account-add-amount", "25");
    await input("account-add-description", "حركة قديمة");
    await submit();
    expect(mocks.mutate.mock.calls[0][0].customerProfileId).toBeUndefined();
  });
  it("uses the explicitly chosen account and USD cents, not a new account", async () => {
    await render();
    expect(document.body.textContent).toContain("100.50 USD");
    expect(document.body.textContent).toContain("يُعاد تنشيط الحساب");
    await input("account-add-amount", "٣٫٢٥");
    await input("account-add-description", "قطعة جديدة");
    await submit();
    expect(mocks.mutate).toHaveBeenCalledOnce();
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({
      debtId: "same-account",
      amount: 3.25,
      description: "قطعة جديدة",
      requestId: expect.any(String),
    });
    expect(close).toHaveBeenCalledWith(false);
    expect(mocks.invalidate).toHaveBeenCalledOnce();
  });
  it("retains the same request key and all fields after an uncertain failure", async () => {
    mocks.mutate.mockRejectedValueOnce(new Error("انقطع الاتصال"));
    await render();
    await input("account-add-amount", "25.50");
    await input("account-add-description", "تفاصيل الحركة");
    await submit();
    expect(document.body.textContent).toContain("انقطع الاتصال");
    expect(close).not.toHaveBeenCalled();
    await submit();
    expect(mocks.mutate.mock.calls[0][0]).toEqual(
      mocks.mutate.mock.calls[1][0]
    );
  });
  it("does not resubmit when display refresh fails after the server saved", async () => {
    mocks.invalidate.mockRejectedValueOnce(new Error("offline"));
    await render();
    await input("account-add-amount", "25");
    await input("account-add-description", "حركة");
    await submit();
    expect(mocks.mutate).toHaveBeenCalledOnce();
    expect(mocks.success).toHaveBeenCalledOnce();
    expect(mocks.warning).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledWith(false);
  });
  it("rejects partial money and a missing movement description", async () => {
    await render();
    await input("account-add-amount", "25xx");
    await input("account-add-description", "حركة");
    await submit();
    expect(mocks.mutate).not.toHaveBeenCalled();
    await input("account-add-amount", "25");
    await input("account-add-description", "  ");
    await submit();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("preserves the typed new-debt draft when switching to a previous account", async () => {
    await render({
      initialMovement: {
        amount: "50.25",
        description: "قطعة مكتوبة",
        notes: "ملاحظة محفوظة",
      },
    });
    expect(
      (document.getElementById("account-add-amount") as HTMLInputElement).value
    ).toBe("50.25");
    expect(
      (document.getElementById("account-add-description") as HTMLInputElement)
        .value
    ).toBe("قطعة مكتوبة");
    expect(
      (document.getElementById("account-add-notes") as HTMLInputElement).value
    ).toBe("ملاحظة محفوظة");
  });
  it("hides the account name and balance without manage or view permission", async () => {
    mocks.manage = false;
    await render();
    expect(document.body.textContent).not.toContain("زبون صناعي");
    mocks.manage = true;
    mocks.view = false;
    await render();
    expect(document.body.textContent).not.toContain("100.50");
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("locks repeat submits while a request is still in flight", async () => {
    let resolve!: (value: unknown) => void;
    mocks.mutate.mockImplementationOnce(
      () =>
        new Promise(done => {
          resolve = done;
        })
    );
    await render();
    await input("account-add-amount", "25");
    await input("account-add-description", "حركة");
    await submit();
    await submit();
    expect(mocks.mutate).toHaveBeenCalledOnce();
    await act(async () => resolve({ newRemaining: 125.5 }));
  });
});
