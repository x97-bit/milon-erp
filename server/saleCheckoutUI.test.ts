/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const state = vi.hoisted(() => ({
  language: "en" as "ar" | "en",
  gate: "open", canViewDebts: true,
  accountLoading: false, accountError: false,
  accounts: [] as unknown[], queryInputs: [] as unknown[],
  receiptStatus: vi.fn(),
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ isAdmin: true, isLoading: false, permissions: { salesAdd: true }, canView: (page: string) => page !== "debts" || state.canViewDebts }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ client: { sales: { receiptStatus: { query: state.receiptStatus } } } }),
    unified: { capabilities: { useQuery: () => ({data: { enabled:false }}) }, search: { useQuery: (_: unknown, options:{enabled:boolean}) => { if(options.enabled) throw Error('unified search must stay off'); return {}; } } },
    customerDirectory: { availability: { useQuery: () => ({ data: { enabled: true, workflow: true }, isLoading: false, isError: false, refetch: vi.fn() }) } },
    customerView: { balance: { useQuery: () => ({ data: { remaining: 250000, version: "v1" }, refetch: async () => ({ data: { remaining: 250000, version: "v1" } }) }) } },
    inventory: { listAvailable: { useQuery: () => ({ data: [{ id: "stock-1", name: "Test charger", productType: "accessory", barcode: "6900001", quantity: 5, reservedQuantity: 1, salePriceDinar: 25000, purchasePriceDinar: 15000 }], isLoading: false, isError: false, refetch: () => Promise.resolve() }) } },
    cashRegister: { salesGate: { useQuery: () => ({ data: state.gate === "loading" || state.gate === "error" ? undefined : { state: state.gate, openedBy: "Synthetic cashier", sessionDate: "2026-01-01" }, isLoading: state.gate === "loading", isError: state.gate === "error", refetch: () => Promise.resolve() }) } },
    debts: { accountOptions: { useQuery: (input: unknown, options: unknown) => { state.queryInputs.push({ input, options }); return { data: state.accounts, isLoading: state.accountLoading, isFetching: false, isError: state.accountError }; } } },
    delivery: { listCompanies: { useQuery: () => ({ data: [], refetch: () => Promise.resolve() }) }, createCompany: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) } },
  },
}));
vi.mock("@/lib/scanSounds", () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn(), playInfoSound: vi.fn() }));
vi.mock("wouter", () => ({ Link: ({ children, href, ...props }: any) => React.createElement("a", { href, ...props }, children), useLocation: () => ["/new-sale", vi.fn()] }));
vi.mock("@/components/ui/dialog", () => ({
  useDialogComposition: () => null,
  Dialog: ({ open, children }: any) => open ? React.createElement("div", null, children) : null,
  DialogContent: ({ children, showCloseButton: _a, onOpenAutoFocus: _b, onCloseAutoFocus: _c, ...props }: any) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  DialogClose: ({ children, ...props }: any) => React.createElement("button", props, children),
}));
vi.mock("@/components/InvoiceModal", () => ({ InvoiceModal: ({ entry }: any) => React.createElement("div", { "data-testid": "invoice-snapshot" }, JSON.stringify(entry)) }));

vi.mock("@/components/sales/pos/CustomerCard", () => ({ CustomerCard: () => React.createElement("div", { "data-testid": "customer-card" }, "Selected customer") }));
vi.mock("@/components/sales/pos/PosCustomerPicker", () => ({
  PosCustomerProfileLabel: () => React.createElement("span", null, "Profile"),
  PosCustomerPicker: ({ onSelect, onDirtyChange, legacy }: any) => React.createElement("div", { "data-testid": "customer-picker", "data-legacy": String(!!legacy) },
    React.createElement("button", { onClick: () => onDirtyChange(true) }, "Type unselected search"),
    React.createElement("button", { onClick: () => onSelect({ id: "profile-a", name: "Saved customer", phone: null, publicCode: "C001" }) }, "Select saved customer")),
}));
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";
import { SalesForm, type SaleSubmitResult } from "@/components/SalesForm";
import { buildSalesCreatePayload, saleCustomerDisplayName } from "@/hooks/useSalesStore";
import { saleNeedsPaymentReference } from "../shared/saleRules";
import type { SalesFormData } from "@/types/sales";

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let submit = vi.fn<(data: SalesFormData, ids: string[]) => SaleSubmitResult | Promise<SaleSubmitResult>>();
const q = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
async function render() {
  localStorage.setItem(WORKSPACE_LOCALE_KEY, state.language);
  if (!host) { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); }
  await act(async () => root?.render(React.createElement(WorkspaceLocaleProvider, null, React.createElement(SalesForm, { onSubmit: submit, isOpen: true, onClose: vi.fn(), storeNumber: "STORE-123" }))));
}
async function input(selector: string, value: string) {
  const node = q<HTMLInputElement | HTMLSelectElement>(selector);
  expect(node, selector).toBeTruthy();
  const proto = node instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(node, value); node.dispatchEvent(new Event(node instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); });
}
async function click(node: HTMLElement) { await act(async () => node.click()); }
async function press(key: string, node: EventTarget = document.body) {
  await act(async () => { node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
}
function button(label: string, parent: ParentNode = document) {
  const node = Array.from(parent.querySelectorAll("button")).find(row => row.textContent?.trim().startsWith(label));
  expect(node, label).toBeTruthy(); return node!;
}
async function prepare() {
  await render(); await input("#pos-q", "6900001"); await press("Enter", q("#pos-q"));
  await input("#pos-cust", "Test customer"); await input("#pos-stype", "partial");
}
async function review() { await click(q<HTMLButtonElement>("[data-testid=pos-pay]")); }
async function confirm() { await click(button(state.language === "en" ? "Confirm and save sale" : "تأكيد وحفظ البيع", q("[data-testid=pos-review-dialog]"))); }

beforeEach(() => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  state.language = "en"; state.gate = "open"; state.canViewDebts = true;
  state.accountLoading = false; state.accountError = false; state.accounts = []; state.queryInputs = [];
  state.receiptStatus.mockReset().mockResolvedValue({ state: "missing" });
  submit = vi.fn(() => false);
  sessionStorage.setItem("authDisplayName", "Synthetic cashier");
});
afterEach(async () => {
  await act(async () => root?.unmount()); host?.remove(); root = undefined; host = undefined;
  sessionStorage.clear(); localStorage.clear(); vi.clearAllMocks();
});

describe("Workflow POS UI with synthetic transport", () => {
  async function basket() { await render(); await input("#pos-q", "6900001"); await press("Enter", q("#pos-q")); }
  it("defaults fully paid sale to guest without name entry and forwards explicit guest state", async () => {
    await basket(); expect(document.querySelector("#pos-cust")).toBeNull(); await review(); await confirm();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0]).toMatchObject({ guest: true, customerName: "", customerProfileId: undefined });
    expect(saleCustomerDisplayName(submit.mock.calls[0][0], "en")).toBe("Walk-in guest");
    expect(saleCustomerDisplayName(submit.mock.calls[0][0], "ar")).toBe("زبون نقدي بدون اسم");
    expect(saleCustomerDisplayName({ guest: false, customerName: "Walk-in guest" }, "ar")).toBe("Walk-in guest");
    expect(saleCustomerDisplayName({ guest: true, customerName: "Named recipient" }, "ar")).toBe("Named recipient");
    expect(submit.mock.calls[0][0].requestId).toMatch(/^[a-f0-9-]{36}$/);
  });
  it("does not silently convert unselected typed search into a guest, but allows deliberate guest choice", async () => {
    await basket(); await click(button("Type unselected search")); await review();
    expect(submit).not.toHaveBeenCalled(); expect(document.querySelector("[data-testid=pos-review-dialog]")).toBeNull();
    await click(button("Walk-in guest")); await review(); await confirm(); expect(submit.mock.calls[0][0].guest).toBe(true);
  });
  it.each(["credit", "partial", "installment"])("requires saved profile for %s", async saleType => {
    await basket(); await input("#pos-stype", saleType); await review();
    expect(document.querySelector("[data-testid=pos-review-dialog]")).toBeNull(); expect(submit).not.toHaveBeenCalled();
    expect(q("[data-testid=pos-status]").textContent).toContain("Select a saved customer");
  });
  it("uses the card after selection, previews verified receivable and retains retry id", async () => {
    await basket(); await click(button("Select saved customer")); await input("#pos-stype", "partial"); await input("#pos-paid-now", "10000");
    expect(document.querySelector("[data-testid=customer-picker]")).toBeNull(); expect(q("[data-testid=customer-card]")).toBeTruthy();
    await review(); expect(q("[data-testid=pos-customer-balance-preview]").textContent).toContain("265,000 IQD");
    await confirm();
    expect(document.querySelector("[data-testid=pos-review-dialog]")).toBeNull();
    expect(q("[data-testid=pos-pending-recovery]")).toBeTruthy();
    await review(); expect(submit).toHaveBeenCalledTimes(1);
    await click(button("Retry the saved attempt", q("[data-testid=pos-pending-recovery]")));
    expect(state.receiptStatus).toHaveBeenCalledTimes(1);
    expect(state.receiptStatus).toHaveBeenCalledWith(buildSalesCreatePayload(submit.mock.calls[0][0]));
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[0][0]).toMatchObject({ guest: false, customerProfileId: "profile-a", customerBalanceVersion: "v1" });
    expect(submit.mock.calls[0][0].requestId).toBe(submit.mock.calls[1][0].requestId);
    expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
  });
  it("acknowledges a committed pending receipt without submitting the sale a second time", async () => {
    await basket(); await review(); await confirm();
    state.receiptStatus.mockResolvedValueOnce({ state: "committed", result: { id: "sale-1", invoiceNumber: "SN-1" } });
    await click(button("Retry the saved attempt", q("[data-testid=pos-pending-recovery]")));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(state.receiptStatus).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-testid=pos-pending-recovery]")).toBeNull();
    expect(q("[data-testid=pos-recovery-result]").textContent).toContain("SN-1");
  });
  it("retains a pending receipt and never resends when its status lookup fails", async () => {
    await basket(); await review(); await confirm();
    state.receiptStatus.mockRejectedValueOnce(new Error("offline"));
    await click(button("Retry the saved attempt", q("[data-testid=pos-pending-recovery]")));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(q("[data-testid=pos-pending-recovery]")).toBeTruthy();
    expect(q("[data-testid=pos-recovery-result]").textContent).toContain("Reconciliation failed");
  });
  it("keeps header-only customer drafts behind the new-invoice confirmation", async () => {
    await render(); await click(button("Select saved customer")); await press("F2");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull(); expect(q("[data-testid=customer-card]")).toBeTruthy();
  });
});
