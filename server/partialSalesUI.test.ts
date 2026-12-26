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
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ isAdmin: true, isLoading: false, permissions: { salesAdd: true }, canView: (page: string) => page !== "debts" || state.canViewDebts }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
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

import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";
import { SalesForm, type SaleSubmitResult } from "@/components/SalesForm";
import { buildSalesCreatePayload } from "@/hooks/useSalesStore";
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
  // A structured server refusal is safe to edit; false is an uncertain receipt.
  submit = vi.fn(() => { throw Object.assign(new Error("Synthetic stock refusal"), { data: { code: "CONFLICT" } }); });
  sessionStorage.setItem("authDisplayName", "Synthetic cashier");
});
afterEach(async () => {
  await act(async () => root?.unmount()); host?.remove(); root = undefined; host = undefined;
  sessionStorage.clear(); localStorage.clear(); vi.clearAllMocks();
});

describe("Partial-sale UI", () => {
  it("adds a native Partial option and localized digit entry, updating financed balance after quantity and discount changes", async () => {
    await prepare();
    expect(q("#pos-stype").textContent).toContain("Partial");
    expect(q("[data-testid=pos-store-number]").textContent).toBe("Store number: STORE-123");
    expect(q("#pos-paid-now").getAttribute("inputmode")).toBe("numeric");
    expect(q<HTMLInputElement>("#pos-recv").disabled).toBe(true);
    await input("#pos-paid-now", "١٠٠٠٠"); expect(q<HTMLInputElement>("#pos-paid-now").value).toBe("10000");
    expect(q("[data-testid=pos-financed-balance]").textContent).toBe("15,000 IQD");
    await input("#pos-disc", "5000"); expect(q("[data-testid=pos-financed-balance]").textContent).toBe("10,000 IQD");
    await input("#pos-q", "6900001"); await press("Enter", q("#pos-q"));
    expect(q("[data-testid=pos-financed-balance]").textContent).toBe("35,000 IQD");
    expect(q("#pos-partial-note").textContent).toContain("not its current balance after collections");
  });
  it.each(["", "0", "25000", "25001", "999999999999999"])("rejects invalid upfront amount %s without entering review or saving", async value => {
    await prepare(); await input("#pos-paid-now", value); await review();
    expect(q("#pos-paid-now").getAttribute("aria-invalid")).toBe("true");
    expect(document.querySelector("[data-testid=pos-review-dialog]")).toBeNull();
    expect(submit).not.toHaveBeenCalled(); expect(document.activeElement).toBe(q("#pos-paid-now"));
  });
  it("revalidates against the latest net after returning from review", async () => {
    await prepare(); await input("#pos-paid-now", "20000"); await review();
    await click(button("Return to edit", q("[data-testid=pos-review-dialog]")));
    await input("#pos-disc", "6000"); await review();
    expect(q("#pos-paid-now").getAttribute("aria-invalid")).toBe("true"); expect(submit).not.toHaveBeenCalled();
  });
  it("reviews both amounts, preserves rejected cart and sends paidNow only with partial", async () => {
    await prepare(); await input("#pos-paid-now", "10000"); await input("#pos-disc", "1000"); await review();
    expect(submit).not.toHaveBeenCalled();
    expect(q("[data-testid=pos-review-paid-now]").textContent).toBe("10,000 IQD");
    expect(q("[data-testid=pos-review-financed-balance]").textContent).toBe("14,000 IQD");
    expect(q("[data-testid=pos-review-dialog]").textContent).toContain("Later account collections do not change");
    await confirm(); expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0]).toMatchObject({ saleType: "partial", paidNow: 10000, priceDinar: 24000, priceUSD: 0, discountAmount: 1000, existingDebtId: undefined });
    expect(submit.mock.calls[0][0]).not.toHaveProperty("storeNumber");
    expect(document.querySelectorAll("tr[data-pos-line]")).toHaveLength(1);
    expect(q<HTMLInputElement>("#pos-paid-now").value).toBe("10000");
    expect(document.querySelector("[data-testid=pos-success-dialog]")).toBeNull();
    await click(button("Return to edit", q("[data-testid=pos-review-dialog]"))); await input("#pos-stype", "cash");
    expect(document.querySelector("#pos-paid-now")).toBeNull(); await review(); await confirm();
    expect(submit.mock.calls[1][0].paidNow).toBeUndefined();
  });
  it("requires an electronic reference only with positive upfront payment", async () => {
    expect(saleNeedsPaymentReference({ saleType: "partial", paymentMethod: "electronic", paidNow: 0 })).toBe(false);
    expect(saleNeedsPaymentReference({ saleType: "partial", paymentMethod: "electronic", paidNow: 1 })).toBe(true);
    await prepare(); await input("#pos-paid-now", "10000"); await input("#pos-pay", "electronic"); await review();
    expect(q("#pos-ref").getAttribute("aria-invalid")).toBe("true"); expect(submit).not.toHaveBeenCalled();
    await input("#pos-ref", " TRX-TEST "); await review(); await confirm();
    expect(submit.mock.calls[0][0]).toMatchObject({ paymentMethod: "electronic", paymentReference: "TRX-TEST", paidNow: 10000 });
  });
  it.each(["loading", "closed", "stale", "error"])("keeps cash partial fail-closed for %s till through button and F9", async gate => {
    state.gate = gate; await prepare(); await input("#pos-paid-now", "10000");
    expect(q<HTMLButtonElement>("[data-testid=pos-pay]").disabled).toBe(true); await press("F9");
    expect(submit).not.toHaveBeenCalled(); expect(document.querySelector("[data-testid=pos-review-dialog]")).toBeNull();
  });
  it("selects an existing compatible receivable explicitly, guards a failed refresh and clears linkage on identity/type changes", async () => {
    state.accounts = [
      { id: "account-1", customerName: "Test customer", customerPhone: "07000000000", direction: "receivable", currency: "IQD", remainingAmount: "99000", status: "active" },
      { id: "wrong-currency", customerName: "Test customer", customerPhone: "07000000000", direction: "receivable", currency: "USD", remainingAmount: "10", status: "active" },
      { id: "wrong-direction", customerName: "Test customer", customerPhone: "07000000000", direction: "payable", currency: "IQD", remainingAmount: "10", status: "active" },
    ];
    await prepare(); await input("#pos-phone", "07000000000"); await input("#pos-paid-now", "10000");
    await input("#existing-debt-account-search", "Test"); await act(async () => { await new Promise(resolve => setTimeout(resolve, 280)); });
    expect(q<HTMLSelectElement>("#existing-debt-account-select").value).toBe("");
    expect(q("#existing-debt-account-select").textContent).not.toContain("wrong-");
    expect(state.queryInputs).toContainEqual(expect.objectContaining({ input: { search: "Test", direction: "receivable", currency: "IQD" } }));
    await input("#existing-debt-account-select", "account-1"); await review();
    expect(q("[data-testid=pos-review-debt-account]").textContent).toContain("99,000");
    expect(q("[data-testid=pos-review-financed-balance]").textContent).toBe("15,000 IQD");
    await confirm(); expect(submit.mock.calls[0][0].existingDebtId).toBe("account-1");
    await click(button("Return to edit", q("[data-testid=pos-review-dialog]")));
    state.accountError = true; await render(); await review(); expect(submit).toHaveBeenCalledTimes(1);
    expect(q("[data-testid=pos-status]").textContent).toContain("could not be verified");
    state.accountError = false; await input("#pos-cust", "Another customer");
    expect(q<HTMLSelectElement>("#existing-debt-account-select").value).toBe("");
    await input("#pos-stype", "installment"); expect(document.querySelector("#existing-debt-account-select")).toBeNull();
  });
  it("hides debt information without debt-view permission while allowing new receivable creation", async () => {
    state.canViewDebts = false; await prepare(); await input("#pos-paid-now", "10000");
    expect(document.querySelector("#existing-debt-account-select")).toBeNull();
    await review(); await confirm(); expect(submit.mock.calls[0][0].existingDebtId).toBeUndefined();
    expect(state.queryInputs.every((row: any) => row.options.enabled === false)).toBe(true);
  });
  it("uses canonical server amounts for the immutable success and printable snapshot, resetting the draft only on success", async () => {
    submit.mockResolvedValue({ id: "saved-1", invoiceNumber: "SNTEST", totalPriceDinar: 24900, paidNowDinar: 9900, remainingDinar: 15000, linkedDebtId: "created-account" });
    await prepare(); await input("#pos-paid-now", "10000"); await review(); await confirm();
    expect(q("[data-testid=pos-success-paid-now]").textContent).toBe("9,900 IQD");
    expect(q("[data-testid=pos-success-financed-balance]").textContent).toBe("15,000 IQD");
    expect(q("[data-testid=pos-success-dialog]").textContent).toContain("not its current unpaid balance");
    expect(q<HTMLSelectElement>("#pos-stype").value).toBe("cash");
    await click(button("Print invoice", q("[data-testid=pos-success-dialog]")));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(q("[data-testid=invoice-snapshot]").textContent).toContain('"saleType":"partial"');
    expect(q("[data-testid=invoice-snapshot]").textContent).toContain('"paidNowDinar":9900');
    expect(q("[data-testid=invoice-snapshot]").textContent).toContain('"linkedDebtId":"created-account"');
  });
  it("preserves Arabic partial labels, original-financing explanation and RTL", async () => {
    state.language = "ar"; await prepare(); await input("#pos-paid-now", "۱۰۰۰۰"); await review();
    expect(q("[data-testid=pos-screen]").getAttribute("dir")).toBe("rtl");
    expect(q("#pos-stype").textContent).toContain("جزئي");
    expect(q("[data-testid=pos-review-dialog]").textContent).toContain("المتبقي المضاف للحساب");
    expect(q("[data-testid=pos-review-dialog]").textContent).toContain("التحصيل اللاحق على الحساب");
  });
  it.each(["cash", "credit", "partial", "installment", "delivery"] as const)("builds the %s payload without leaking partial-only paidNow or unrelated account linkage", saleType => {
    const data: SalesFormData = { sellerName: "Cashier", customerName: "Customer", item: "Item", color: "", imei: "", saleDate: "2026-11-25", priceDinar: 25000, priceUSD: 0, saleType, paidNow: 10000, existingDebtId: "account-1" };
    const payload = buildSalesCreatePayload(data);
    expect(payload.paidNow).toBe(saleType === "partial" ? 10000 : undefined);
    expect(payload.existingDebtId).toBe(saleType === "credit" || saleType === "partial" ? "account-1" : undefined);
  });
  it("keeps Home filter/labels and amount mapping truthful without modifying preserved money logic or store identity", () => {
    const home = readFileSync("client/src/pages/Home.tsx", "utf8");
    const hook = readFileSync("client/src/hooks/useSalesStore.ts", "utf8");
    expect(hook).toContain('from "./v5containerSalesModel"');
    expect(hook).toContain('return projectSalesEntries(salesData,');
    const store = readFileSync("client/src/hooks/v5containerSalesModel.ts", "utf8");
    expect(home).toContain('<option value="partial">{text("جزئي", "Partial")}</option>');
    expect(home).toContain('partial: text("جزئي", "Partial")');
    expect(home).toContain("saleType: saleTypeFilter");
    expect(readFileSync("server/salesRegisterQuery1218.ts", "utf8")).toContain('if (input?.saleType && input.saleType !== "all") conditions.push(eq(sales.saleType, input.saleType))');
    expect(home).toContain("not the account’s current balance after collections");
    expect(store).toContain("paidNowDinar: sale.paidNowDinar ?? undefined");
    expect(store).toContain("remainingDinar: sale.remainingDinar ?? undefined");
  });
});
