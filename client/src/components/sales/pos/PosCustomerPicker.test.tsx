/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PosCustomerProfile } from "./customerDirectoryContract";

const state = vi.hoisted(() => ({
  enabled: true,
  availabilityLoading: false,
  availabilityError: false,
  canViewDebts: false,
  language: "en",
  searchError: false,
  searchLoading: false,
  placeholder: false,
  fetching: false,
  responses: {} as Record<
    string,
    { items: unknown[]; exactNameCount: number; hasMore: boolean }
  >,
  searchInputs: [] as { query: string; offset?: number }[],
  create: vi.fn(),
  retry: vi.fn(),
  debtQuery: vi.fn(),
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    isAdmin: false,
    isLoading: false,
    permissions: { salesAdd: true },
    canView: (page: string) => page !== "debts" || state.canViewDebts,
  }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    customerDirectory: {
      availability: {
        useQuery: () => ({
          data: state.availabilityLoading
            ? undefined
            : { enabled: state.enabled },
          isLoading: state.availabilityLoading,
          isError: state.availabilityError,
          refetch: state.retry,
        }),
      },
      search: {
        useQuery: (input: { query: string; offset?: number }) => {
          state.searchInputs.push(input);
          return {
            data: state.responses[`${input.query}:${input.offset || 0}`] ||
              state.responses[input.query] || {
                items: [],
                exactNameCount: 0,
                hasMore: false,
              },
            isLoading: state.searchLoading,
            isFetching: state.fetching,
            isError: state.searchError,
            isPlaceholderData: state.placeholder,
            refetch: state.retry,
          };
        },
      },
      create: { useMutation: () => ({ mutateAsync: state.create }) },
    },
    inventory: {
      listAvailable: {
        useQuery: () => ({
          data: [
            {
              id: "stock-1",
              name: "Synthetic charger",
              productType: "accessory",
              barcode: "6900001",
              quantity: 5,
              reservedQuantity: 1,
              salePriceDinar: 25000,
              purchasePriceDinar: 15000,
            },
          ],
          isLoading: false,
          isError: false,
          refetch: vi.fn(),
        }),
      },
    },
    cashRegister: {
      salesGate: {
        useQuery: () => ({
          data: { state: "open", openedBy: "Synthetic cashier" },
          isLoading: false,
          isError: false,
          refetch: vi.fn(),
        }),
      },
    },
    debts: {
      accountOptions: {
        useQuery: (...args: unknown[]) => {
          state.debtQuery(...args);
          return {
            data: [
              {
                id: "unowned-debt",
                customerName: "Same Name",
                customerPhone: "07000001234",
                remainingAmount: "999000",
                currency: "IQD",
                direction: "receivable",
              },
            ],
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
          };
        },
      },
    },
    delivery: {
      listCompanies: { useQuery: () => ({ data: [], refetch: vi.fn() }) },
      createCompany: {
        useMutation: () => ({ mutate: vi.fn(), isPending: false }),
      },
    },
  },
}));
vi.mock("@/lib/scanSounds", () => ({
  playSuccessSound: vi.fn(),
  playErrorSound: vi.fn(),
  playInfoSound: vi.fn(),
}));
vi.mock("wouter", () => ({ useLocation: () => ["/new-sale", vi.fn()] }));
vi.mock("@/components/ui/dialog", () => ({
  useDialogComposition: () => null,
  Dialog: ({ open, children }: any) =>
    open ? React.createElement("div", null, children) : null,
  DialogContent: ({
    children,
    showCloseButton: _a,
    onOpenAutoFocus: _b,
    onCloseAutoFocus: _c,
    ...props
  }: any) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  DialogClose: ({ children, ...props }: any) =>
    React.createElement("button", props, children),
}));
vi.mock("@/components/InvoiceModal", () => ({ InvoiceModal: () => null }));

import { PosCustomerPicker } from "./PosCustomerPicker";
import { SalesForm } from "@/components/SalesForm";
import {
  WorkspaceLocaleProvider,
  WORKSPACE_LOCALE_KEY,
} from "@/contexts/WorkspaceLocale";
import { buildSalesCreatePayload } from "@/hooks/useSalesStore";
import type { SalesFormData } from "@/types/sales";

const A: PosCustomerProfile = {
  id: "profile-a",
  publicCode: "CUST-000001-A",
  name: "Same Name",
  phone: "07000001234",
  note: "North branch contact",
};
const B: PosCustomerProfile = {
  id: "profile-b",
  publicCode: "CUST-000002-B",
  name: "Same Name",
  phone: "07000001234",
  note: "South branch contact",
};
let root: Root | undefined;
let host: HTMLDivElement | undefined;
let submit = vi.fn<(data: SalesFormData, ids: string[]) => any>();
let selected = vi.fn();
let clear = vi.fn();
let pickerProps: React.ComponentProps<typeof PosCustomerPicker>;
const q = <T extends Element = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const result = (index = 0) =>
  document.querySelectorAll<HTMLButtonElement>(
    "[data-testid=pos-customer-result]",
  )[index];
function button(label: string, scope: ParentNode = document) {
  const found = Array.from(
    scope.querySelectorAll<HTMLButtonElement>("button"),
  ).find((node) => node.textContent?.trim().startsWith(label));
  expect(found, label).toBeTruthy();
  return found!;
}
async function render(element: React.ReactElement) {
  localStorage.setItem(WORKSPACE_LOCALE_KEY, state.language);
  if (!host) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () =>
    root!.render(React.createElement(WorkspaceLocaleProvider, null, element)),
  );
}
async function picker(patch: Partial<typeof pickerProps> = {}) {
  pickerProps = { ...pickerProps, ...patch };
  await render(React.createElement(PosCustomerPicker, pickerProps));
}
async function form() {
  await render(
    React.createElement(SalesForm, {
      onSubmit: submit,
      isOpen: true,
      onClose: vi.fn(),
    }),
  );
}
async function input(selector: string, value: string) {
  const node = q<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    selector,
  );
  expect(node, selector).toBeTruthy();
  const proto =
    node instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : node instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(node, value);
    node.dispatchEvent(
      new Event(node instanceof HTMLSelectElement ? "change" : "input", {
        bubbles: true,
      }),
    );
  });
}
async function click(node: HTMLElement) {
  expect(node).toBeTruthy();
  await act(async () => node.click());
}
async function key(key: string, node: EventTarget = document.body) {
  await act(async () => {
    node.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
}
async function tick() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(220);
  });
}
async function prepare(saleType = "credit") {
  await form();
  await input("#pos-q", "6900001");
  await key("Enter", q("#pos-q"));
  await input("#pos-cust", A.name);
  await input("#pos-stype", saleType);
  await tick();
  if (saleType === "partial") await input("#pos-paid-now", "10000");
}
async function review() {
  await click(q("[data-testid=pos-pay]"));
}
async function confirm() {
  await click(
    button("Confirm and save sale", q("[data-testid=pos-review-dialog]")),
  );
}

beforeEach(() => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  Object.assign(state, {
    enabled: true,
    availabilityLoading: false,
    availabilityError: false,
    canViewDebts: false,
    language: "en",
    searchError: false,
    searchLoading: false,
    placeholder: false,
    fetching: false,
    responses: {
      [A.name]: { items: [A, B], exactNameCount: 3, hasMore: true },
    },
    searchInputs: [],
  });
  state.create.mockReset();
  state.retry.mockReset();
  state.debtQuery.mockReset();
  submit = vi.fn(() => false);
  selected = vi.fn();
  clear = vi.fn();
  pickerProps = {
    legacy: true,
    name: A.name,
    phone: "",
    selected: null,
    onSelect: selected,
    onClear: clear,
  };
  sessionStorage.setItem("authDisplayName", "Synthetic cashier");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  sessionStorage.clear();
  localStorage.clear();
  vi.useRealTimers();
});

describe("POS saved customer picker (synthetic only)", () => {
  it("shows total same-name count, unique full codes, scoped notes and shared masked phones without auto-selection", async () => {
    await picker();
    expect(q("[data-testid=pos-customer-exact-count]").textContent).toContain(
      "Customers with this name: 3",
    );
    expect(result().textContent).toContain(A.publicCode);
    expect(result(1).textContent).toContain(B.publicCode);
    expect(result().textContent).toContain("•••• 1234");
    expect(result().textContent).not.toContain(A.phone);
    expect(result().textContent).toContain(
      "This profile’s note: North branch contact",
    );
    expect(result().textContent).toContain("Shared phone");
    expect(selected).not.toHaveBeenCalled();
    expect(state.create).not.toHaveBeenCalled();
    await click(result(1));
    expect(selected).toHaveBeenCalledTimes(1);
    expect(selected).toHaveBeenCalledWith(B);
  });
  it("does not confuse zero matches, loading and failed count, including create confirmation", async () => {
    state.responses = {};
    await picker();
    expect(q("[data-testid=pos-customer-exact-count]").textContent).toContain(
      "Customers with this name: 0",
    );
    await click(q("[data-testid=pos-customer-create]"));
    expect(
      q<HTMLButtonElement>("[data-testid=pos-customer-create-confirm]")
        .disabled,
    ).toBe(false);
    state.searchError = true;
    await picker();
    expect(q("[data-testid=pos-customer-exact-count]").textContent).toContain(
      "count unknown",
    );
    expect(
      q<HTMLButtonElement>("[data-testid=pos-customer-create-confirm]")
        .disabled,
    ).toBe(true);
    state.searchError = false;
    state.searchLoading = true;
    await picker();
    expect(q("[data-testid=pos-customer-exact-count]").textContent).toContain(
      "Checking customers",
    );
    expect(state.create).not.toHaveBeenCalled();
  });
  it("blocks stale rows and stale same-name confirmation immediately after editing the invoice name", async () => {
    await picker();
    const old = result();
    await click(q("[data-testid=pos-customer-create]"));
    await picker({ name: "Different customer" });
    expect(
      document.querySelectorAll("[data-testid=pos-customer-result]"),
    ).toHaveLength(0);
    await click(old);
    expect(selected).not.toHaveBeenCalled();
    expect(
      q<HTMLButtonElement>("[data-testid=pos-customer-create-confirm]")
        .disabled,
    ).toBe(true);
    expect(q("[data-testid=pos-customer-exact-count]").textContent).toContain(
      "Checking customers",
    );
    await tick();
    expect(q("[data-testid=pos-customer-exact-count]").textContent).toContain(
      "Customers with this name: 0",
    );
  });
  it.each(["fetching", "placeholder", "searchError"] as const)(
    "never selects from %s results",
    async (flag) => {
      await picker();
      state[flag] = true;
      await picker();
      expect(
        document.querySelectorAll("[data-testid=pos-customer-result]"),
      ).toHaveLength(0);
      expect(selected).not.toHaveBeenCalled();
    },
  );
  it("keeps name-count scope separate from code/phone search and supports deliberate keyboard selection", async () => {
    state.responses["CUST"] = { items: [B], exactNameCount: 0, hasMore: false };
    await picker();
    await click(button("Search by phone or code"));
    await input("#pos-customer-search", "CUST");
    expect(
      document.querySelectorAll("[data-testid=pos-customer-result]"),
    ).toHaveLength(0);
    await tick();
    expect(q("[data-testid=pos-customer-exact-count]").textContent).toContain(
      "Customers with this name: 3",
    );
    await key("Enter", q("#pos-customer-search"));
    expect(selected).not.toHaveBeenCalled();
    await key("ArrowDown", q("#pos-customer-search"));
    await key("Enter", q("#pos-customer-search"));
    expect(selected).toHaveBeenCalledTimes(1);
    expect(selected).toHaveBeenCalledWith(B);
  });
  it("paginates without treating visible items as the total same-name count", async () => {
    state.responses[`${A.name}:2`] = {
      items: [{ ...A, id: "third", publicCode: "CUST-000003" }],
      exactNameCount: 3,
      hasMore: false,
    };
    await picker();
    await click(button("More results"));
    expect(state.searchInputs).toContainEqual({ query: A.name, offset: 2 });
    expect(result().textContent).toContain("CUST-000003");
    expect(q("[data-testid=pos-customer-exact-count]").textContent).toContain(
      "Customers with this name: 3",
    );
  });
  it("creates only on confirmation, preserves a UUID on retry, and blocks duplicate clicks", async () => {
    let reject!: (error: Error) => void;
    state.create
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, fail) => {
            reject = fail;
          }),
      )
      .mockResolvedValueOnce(A);
    await picker({ phone: A.phone! });
    await click(q("[data-testid=pos-customer-create]"));
    await input("#pos-customer-note", "New note");
    expect(q("#pos-customer-note").getAttribute("maxlength")).toBe("500");
    expect(state.create).not.toHaveBeenCalled();
    const save = q<HTMLButtonElement>(
      "[data-testid=pos-customer-create-confirm]",
    );
    await click(save);
    await click(save);
    expect(state.create).toHaveBeenCalledTimes(1);
    expect(save.disabled).toBe(true);
    await act(async () => reject(new Error("Synthetic connection failure")));
    await click(save);
    expect(state.create).toHaveBeenCalledTimes(2);
    const first = state.create.mock.calls[0][0];
    const retry = state.create.mock.calls[1][0];
    expect(first).toEqual(retry);
    expect(first.requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(first).toMatchObject({
      name: A.name,
      phone: A.phone,
      note: "New note",
    });
    expect(selected).toHaveBeenCalledTimes(1);
    expect(selected).toHaveBeenCalledWith(A);
  });
  it("does not attach a late create response to an edited identity, even when edited back", async () => {
    let resolve!: (profile: PosCustomerProfile) => void;
    state.create.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    await picker();
    await click(q("[data-testid=pos-customer-create]"));
    await click(q("[data-testid=pos-customer-create-confirm]"));
    await picker({ phone: "different" });
    await picker({ phone: "" });
    await act(async () => resolve(A));
    expect(selected).not.toHaveBeenCalled();
  });
  it("changes the idempotency key when a failed create payload is deliberately changed", async () => {
    state.create.mockRejectedValue(new Error("Synthetic failure"));
    await picker();
    await click(q("[data-testid=pos-customer-create]"));
    await click(q("[data-testid=pos-customer-create-confirm]"));
    await input("#pos-customer-note", "Different note");
    await click(q("[data-testid=pos-customer-create-confirm]"));
    expect(state.create.mock.calls[0][0].requestId).not.toBe(
      state.create.mock.calls[1][0].requestId,
    );
  });
  it("accepts a trimmed 20-character phone without truncation and selects only after explicit save", async () => {
    const phone = "1".repeat(20);
    const profile = { ...A, phone };
    state.create.mockResolvedValue(profile);
    await picker({ phone: `  ${phone}  ` });
    await click(q("[data-testid=pos-customer-create]"));
    expect(document.querySelector("[data-testid=pos-customer-create-validation]")).toBeNull();
    expect(q<HTMLButtonElement>("[data-testid=pos-customer-create-confirm]").disabled).toBe(false);
    expect(selected).not.toHaveBeenCalled();
    expect(state.create).not.toHaveBeenCalled();
    await click(q("[data-testid=pos-customer-create-confirm]"));
    expect(state.create).toHaveBeenCalledTimes(1);
    expect(state.create.mock.calls[0][0]).toMatchObject({ name: A.name, phone });
    expect(selected).toHaveBeenCalledWith(profile);
  });
  it.each(["en", "ar"])("shows actionable %s inline validation for 21 characters without mutation or auto-selection", async (language) => {
    state.language = language;
    const phone = "1".repeat(21);
    await picker({ phone: `  ${phone}  ` });
    await click(q("[data-testid=pos-customer-create]"));
    const alert = q("[data-testid=pos-customer-create-validation]");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain(language === "ar" ? "20 حرفاً أو أقل" : "20 characters or fewer");
    expect(alert.textContent).toContain(language === "ar" ? "اتركه فارغاً" : "clear this optional field");
    expect(q("[data-testid=pos-customer-create-review]").textContent).toContain(phone);
    const save = q<HTMLButtonElement>("[data-testid=pos-customer-create-confirm]");
    expect(save.disabled).toBe(true);
    await click(save);
    expect(state.create).not.toHaveBeenCalled();
    expect(selected).not.toHaveBeenCalled();
    expect(result().textContent).toContain("•••• 1234");
    expect(result().textContent).not.toContain(A.phone);
    await picker({ phone: "1".repeat(20) });
    expect(document.querySelector("[data-testid=pos-customer-create-validation]")).toBeNull();
    expect(save.disabled).toBe(false);
    expect(state.create).not.toHaveBeenCalled();
    expect(selected).not.toHaveBeenCalled();
  });
  it.each(["en", "ar"])("keeps the 255-character name boundary and gives actionable %s validation for 256", async (language) => {
    state.language = language;
    await picker({ name: "ع".repeat(255) });
    await click(q("[data-testid=pos-customer-create]"));
    const save = q<HTMLButtonElement>("[data-testid=pos-customer-create-confirm]");
    expect(save.disabled).toBe(false);
    await picker({ name: "ع".repeat(256) });
    await tick();
    expect(save.disabled).toBe(true);
    expect(q("[data-testid=pos-customer-create-validation]").textContent).toContain(language === "ar" ? "255 حرفاً" : "255 characters");
    await click(save);
    expect(state.create).not.toHaveBeenCalled();
    expect(selected).not.toHaveBeenCalled();
  });
});

describe("Cashier profile linkage", () => {
  it.each(["credit", "partial"])(
    "requires a deliberate saved profile for %s, never auto-creates or queries unowned debts",
    async (saleType) => {
      await prepare(saleType);
      await key("F9");
      expect(
        document.querySelector("[data-testid=pos-review-dialog]"),
      ).toBeNull();
      expect(submit).not.toHaveBeenCalled();
      expect(state.create).not.toHaveBeenCalled();
      expect(
        document.querySelector("#existing-debt-account-select"),
      ).toBeNull();
      expect(state.debtQuery).not.toHaveBeenCalled();
      await click(result(1));
      await review();
      expect(
        q("[data-testid=pos-review-customer-profile]").textContent,
      ).toContain(B.publicCode);
      expect(q("[data-testid=pos-review-debt-account]").textContent).toContain(
        "only this profile’s owned account",
      );
      expect(q("[data-testid=pos-review-dialog]").textContent).not.toContain(
        "999,000",
      );
      await confirm();
      expect(submit).toHaveBeenCalledTimes(1);
      expect(submit.mock.calls[0][0]).toMatchObject({
        customerProfileId: B.id,
        customerName: B.name,
        customerPhone: B.phone,
        existingDebtId: undefined,
        saleType,
      });
      expect(q("[data-testid=pos-selected-customer]").textContent).toContain(
        B.publicCode,
      ); // Rejection preserves draft identity.
    },
  );
  it.each(["#pos-cust", "#pos-phone"])(
    "clears trusted selection on %s edits, with no reattachment when edited back",
    async (selector) => {
      await prepare();
      await click(result());
      await input(selector, "Edited identity");
      expect(
        document.querySelector("[data-testid=pos-selected-customer]"),
      ).toBeNull();
      await input(selector, selector === "#pos-cust" ? A.name : A.phone!);
      await tick();
      await review();
      expect(submit).not.toHaveBeenCalled();
      expect(
        document.querySelector("[data-testid=pos-review-dialog]"),
      ).toBeNull();
    },
  );
  it("a directory mode transition clears selected customer text instead of downgrading the draft to phone debt", async () => {
    await prepare("credit");
    await click(result());
    expect(q("[data-testid=pos-selected-customer]").textContent).toContain(A.publicCode);
    state.enabled = false;
    await form();
    expect((q("#pos-cust") as HTMLInputElement).value).toBe("");
    expect((q("#pos-phone") as HTMLInputElement).value).toBe("");
    expect(document.querySelector("[data-testid=pos-selected-customer]")).toBeNull();
    await review();
    expect(submit).not.toHaveBeenCalled();
    expect(document.querySelector("[data-testid=pos-review-dialog]")).toBeNull();
  });
  it("allows fast cash guest without a profile even on search error, and resets selected identity only after success", async () => {
    await prepare("cash");
    state.searchError = true;
    await form();
    await review();
    await confirm();
    expect(submit.mock.calls[0][0].customerProfileId).toBeUndefined();
    expect(state.create).not.toHaveBeenCalled();
    await click(button("Return to edit", q("[data-testid=pos-review-dialog]")));
    state.searchError = false;
    await form();
    await click(result());
    submit.mockResolvedValue({ id: "synthetic-sale", invoiceNumber: "SNTEST" });
    await review();
    await confirm();
    expect(submit.mock.calls[1][0].customerProfileId).toBe(A.id);
    expect(q<HTMLInputElement>("#pos-cust").value).toBe("");
    expect(
      document.querySelector("[data-testid=pos-selected-customer]"),
    ).toBeNull();
  });
  it.each(["availabilityLoading", "availabilityError"] as const)(
    "blocks risky legacy fallback during %s while preserving cash guest",
    async (flag) => {
      state[flag] = true;
      await prepare("credit");
      await key("F9");
      expect(
        document.querySelector("[data-testid=pos-customer-availability]"),
      ).toBeTruthy();
      expect(state.retry).toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
      expect(state.debtQuery).not.toHaveBeenCalled();
      await input("#pos-stype", "cash");
      await review();
      await confirm();
      expect(submit).toHaveBeenCalledTimes(1);
      expect(submit.mock.calls[0][0].customerProfileId).toBeUndefined();
    },
  );
  it("keeps disabled directory in legacy mode and hides debt balances from sales-add-only cashiers", async () => {
    state.enabled = false;
    await prepare("partial");
    expect(
      document.querySelector("[data-testid=pos-customer-picker]"),
    ).toBeNull();
    expect(document.querySelector("#existing-debt-account-select")).toBeNull();
    await review();
    await confirm();
    expect(submit.mock.calls[0][0].customerProfileId).toBeUndefined();
    expect(
      state.debtQuery.mock.calls.every(([, options]) => !options.enabled),
    ).toBe(true);
  });
  it("retains a 21-character invoice phone after blocked profile creation and leaves cash guest behavior unchanged", async () => {
    const phone = "1".repeat(21);
    await prepare("cash");
    await input("#pos-phone", phone);
    await click(q("[data-testid=pos-customer-create]"));
    const save = q<HTMLButtonElement>("[data-testid=pos-customer-create-confirm]");
    expect(save.disabled).toBe(true);
    expect(q("[data-testid=pos-customer-create-validation]").textContent).toContain("Edit the invoice customer phone");
    await click(save);
    expect(state.create).not.toHaveBeenCalled();
    expect(q<HTMLInputElement>("#pos-phone").value).toBe(phone);
    expect(document.querySelector("[data-testid=pos-selected-customer]")).toBeNull();
    await click(button("Cancel creation"));
    expect(q<HTMLInputElement>("#pos-phone").value).toBe(phone);
    await review();
    await confirm();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0]).toMatchObject({ customerPhone: phone, customerProfileId: undefined, saleType: "cash" });
    expect(state.create).not.toHaveBeenCalled();
    expect(q<HTMLInputElement>("#pos-phone").value).toBe(phone);
  });
  it("preserves selected profile through sale-type changes, and F2 clears it with the new draft", async () => {
    await prepare();
    await key("ArrowDown", q("#pos-cust"));
    expect(document.activeElement).toBe(result());
    await click(result());
    await input("#pos-stype", "cash");
    expect(q("[data-testid=pos-selected-customer]").textContent).toContain(
      A.publicCode,
    );
    await key("F2");
    await click(
      button("Yes, new invoice", q("[data-testid=pos-confirm-dialog]")),
    );
    expect(
      document.querySelector("[data-testid=pos-selected-customer]"),
    ).toBeNull();
    expect(q<HTMLInputElement>("#pos-cust").value).toBe("");
  });
  it("an abandoned save with lost acknowledgement cannot select the prior homonym in a new invoice", async () => {
    await prepare("cash");
    await input("#pos-phone", A.phone!);
    state.create.mockRejectedValueOnce(new Error("acknowledgement lost"));
    await click(q("[data-testid=pos-customer-create]"));
    await input("#pos-customer-note", "same distinguishing note");
    await click(q("[data-testid=pos-customer-create-confirm]"));
    const first = state.create.mock.calls[0][0];
    await key("F2");
    await click(button("Yes, new invoice", q("[data-testid=pos-confirm-dialog]")));
    expect(document.querySelector("[data-testid=pos-customer-create-review]")).toBeNull();
    await input("#pos-cust", first.name); await input("#pos-phone", first.phone); await tick();
    await click(q("[data-testid=pos-customer-create]"));
    expect(q<HTMLTextAreaElement>("#pos-customer-note").value).toBe("");
    await input("#pos-customer-note", first.note);
    state.create.mockResolvedValueOnce(B);
    await click(q("[data-testid=pos-customer-create-confirm]"));
    const second = state.create.mock.calls[1][0];
    expect(second).toMatchObject({ name: first.name, phone: first.phone, note: first.note });
    expect(second.requestId).not.toBe(first.requestId);
    expect(q("[data-testid=pos-selected-customer]").textContent).toContain(B.publicCode);
  });
  it("shows Arabic cashier copy and bidi customer codes in RTL", async () => {
    state.language = "ar";
    await picker();
    expect(q("[data-testid=pos-customer-picker]").getAttribute("dir")).toBe(
      "rtl",
    );
    expect(q("[data-testid=pos-customer-exact-count]").textContent).toContain(
      "عدد الزبائن بهذا الاسم: 3",
    );
    expect(result().querySelector("bdi")?.getAttribute("dir")).toBe("ltr");
  });
  it.each(["cash", "credit", "partial", "installment", "delivery"] as const)(
    "forwards the explicit profile ID through the shared %s create adapter",
    (saleType) => {
      const data: SalesFormData = {
        sellerName: "Synthetic cashier",
        customerName: A.name,
        customerProfileId: A.id,
        item: "Item",
        color: "",
        imei: "",
        priceDinar: 25000,
        priceUSD: 0,
        saleDate: "2026-12-11",
        saleType,
      };
      expect(buildSalesCreatePayload(data).customerProfileId).toBe(A.id);
      expect(
        buildSalesCreatePayload({
          ...data,
          existingDebtId: "unowned-legacy-debt",
        }).existingDebtId,
      ).toBeUndefined();
      expect(
        buildSalesCreatePayload({ ...data, customerProfileId: undefined })
          .customerProfileId,
      ).toBeUndefined();
    },
  );
});
