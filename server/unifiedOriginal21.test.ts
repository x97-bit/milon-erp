/* @vitest-environment jsdom */
import React, { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "./routers";
import type { UnifiedHit, UnifiedLine } from "../shared/unified";
import { UnifiedOriginal } from "../client/src/components/statements/UnifiedOriginal";

type Outputs = inferRouterOutputs<AppRouter>;
type ContractResult = Outputs["installments"]["getById"];
type DeliveryRow = Outputs["delivery"]["listTransactions"][number];
const state = vi.hoisted(() => ({
  contract: undefined as ContractResult | undefined,
  delivery: undefined as DeliveryRow[] | undefined,
  fetching: false, error: false,
  permissions: { accountingView: true, installmentsView: true, salesView: true },
  permissionLoading: false, permissionError: false, isAdmin: false,
  contractQuery: vi.fn(), deliveryQuery: vi.fn(), saleQuery: vi.fn(), repairQuery: vi.fn(), historyQuery: vi.fn(),
  sale: undefined as unknown, repair: undefined as unknown,
  refreshSource: undefined as (() => void) | undefined,
}));
vi.mock("../client/src/hooks/usePermissions", () => ({ usePermissions: () => ({
  permissions: state.permissions, isLoading: state.permissionLoading, isError: state.permissionError, isAdmin: state.isAdmin,
}) }));
vi.mock("../client/src/lib/trpc", async () => {
  const { useState } = await import("react");
  function useSourceSubscription() {
    const [, setRevision] = useState(0);
    state.refreshSource = () => setRevision(value => value + 1);
  }
  return { trpc: {
  installments: { getById: { useQuery: (input: unknown, options: unknown) => {
    useSourceSubscription();
    state.contractQuery(input, options); return { data: state.contract, isFetching: state.fetching, isError: state.error };
  } } },
  delivery: { listTransactions: { useQuery: (input: unknown, options: unknown) => {
    useSourceSubscription();
    state.deliveryQuery(input, options); return { data: state.delivery, isFetching: state.fetching, isError: state.error };
  } } },
  sales: { getById: { useQuery: (input: unknown, options: unknown) => {
    state.saleQuery(input, options); return { data: state.sale, isFetching: state.fetching, isError: state.error };
  } } },
  externalMaintenance: { getById: { useQuery: (input: unknown, options: unknown) => {
    state.repairQuery(input, options); return { data: state.repair, isFetching: state.fetching, isError: state.error };
  } } },
  unified: { history: { useQuery: (input: unknown, options: unknown) => {
    state.historyQuery(input, options); return { data: undefined, isFetching: false, isError: false };
  } } },
} };
});

const party = (): UnifiedHit => ({ id: "party-1", name: "Same display name", code: "P-1", phone: "07700000000", kind: "company", version: 1,
  links: [
    { role: "supplier", sourceKey: "supplier:customer-1", name: "Same display name" },
    { role: "customer", sourceKey: "customer:customer-1", name: "Same display name" },
    { role: "delivery", sourceKey: "delivery:company-1", name: "Same display name" },
  ],
});
const contract = (): ContractResult => ({
  installment: { id: "contract-1", storeId: "store-1", userId: "creator", customerName: "Verified customer", customerPhone: "07700000000", itemDescription: "Recorded device", currency: "USD", totalPrice: "1234.56", downPayment: "99.99", monthlyPayment: "100.00", numberOfMonths: 12, paidMonths: 0, paidAmount: "10.20", remainingAmount: "1224.36", startDate: "2026-12-01", nextPaymentDate: "2027-01-01", status: "active", notes: null, createdAt: new Date("2026-12-01T00:00:00Z"), updatedAt: new Date("2026-12-01T00:00:00Z") },
  customerProfileId: "customer-1",
  payments: [{ id: "receipt-1", installmentId: "contract-1", amount: "10.20", paymentDate: "2026-12-03", monthNumber: 1, paymentMethod: "cash", notes: null, createdAt: new Date("2026-12-03T00:00:00Z") }],
});
const transaction = (patch: Partial<DeliveryRow> = {}): DeliveryRow => ({
  id: "tx-1", storeId: "store-1", deliveryCompanyId: "company-1", saleId: "sale-reference", transactionType: "sale", amountDinar: 1200, amountUSD: 15, deliveryFee: 250, transactionDate: "2026-12-04", reference: "recorded-reference", cashTransactionId: null, journalEntryId: null, notes: null, createdAt: new Date("2026-12-04T00:00:00Z"), ...patch,
});
const line = (section: "installment" | "delivery" = "installment", patch: Partial<UnifiedLine> = {}): UnifiedLine => ({
  key: section === "installment" ? "installment:contract-1" : "delivery:tx:tx-1:IQD", section, sourceId: section === "installment" ? "contract-1" : "tx-1", ref: "untrusted-reference", date: "2026-12-01", label: "untrusted-label", currency: section === "installment" ? "USD" : "IQD", amount: "999999", remaining: null, side: null, due: null, paid: null, method: null, reversalOf: null, incomplete: false, ...patch,
});
type Props = React.ComponentProps<typeof UnifiedOriginal>;
let root: Root | undefined, host: HTMLDivElement | undefined;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear(); sessionStorage.setItem("currentStoreId", "store-1"); sessionStorage.setItem("authOpenId", "viewer-1"); sessionStorage.setItem("authRole", "user");
  state.contract = contract(); state.delivery = [transaction()]; state.fetching = false; state.error = false;
  state.permissions = { accountingView: true, installmentsView: true, salesView: true }; state.permissionLoading = false; state.permissionError = false; state.isAdmin = false;
  state.sale = { id: "sale-1", storeId: "store-1", customerProfileId: "customer-1", invoiceNumber: "INV-1", customerName: "Customer", saleDate: "2026-12-01", items: [] };
  state.repair = { id: "repair-1", customerProfileId: "customer-1", deviceModel: "Repair device", receivedDate: "2026-12-02", customerName: "Customer", status: "received" };
  state.refreshSource = undefined;
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(async () => root?.unmount()); root = undefined; host?.remove(); host = undefined; sessionStorage.clear(); vi.restoreAllMocks();
});
async function mount(props: Partial<Props> = {}) {
  if (!host) { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); }
  await act(async () => root!.render(createElement(UnifiedOriginal, { line: line(), party: party(), lang: "en", ...props })));
}
async function click() { const button = host!.querySelector("button"); expect(button).not.toBeNull(); await act(async () => button!.click()); }
function unavailable() { expect(host!.querySelector("section")).toBeNull(); expect(host!.querySelector('[role="status"]')).not.toBeNull(); expect(host!.querySelector("a")).toBeNull(); }
function noSourceQueries() { expect(state.contractQuery).not.toHaveBeenCalled(); expect(state.deliveryQuery).not.toHaveBeenCalled(); expect(state.saleQuery).not.toHaveBeenCalled(); expect(state.repairQuery).not.toHaveBeenCalled(); expect(state.historyQuery).not.toHaveBeenCalled(); }
const freshOptions = { retry: false, refetchOnMount: "always", staleTime: 0, placeholderData: undefined };

describe("unified originals 21: exact original installment contract", () => {
  it("queries only on explicit click by source ID, verifies profile and store, preserves decimal text without generating a schedule receipt", async () => {
    await mount({ from: "2026-12-10", to: "2026-12-11" }); noSourceQueries();
    await click(); expect(state.contractQuery).toHaveBeenCalledWith({ id: "contract-1" }, freshOptions);
    expect(host!.textContent).toContain("Verified customer"); expect(host!.textContent).toContain("1234.56 USD"); expect(host!.textContent).toContain("1224.36 USD");
    expect(host!.textContent).toContain("not a historical balance"); expect(host!.querySelectorAll("li")).toHaveLength(1);
    expect(host!.textContent).toContain("receipt-1"); expect(host!.textContent).not.toContain("99.99"); expect(host!.textContent).not.toContain("999999");
    expect(state.deliveryQuery).not.toHaveBeenCalled(); expect(state.saleQuery).not.toHaveBeenCalled(); expect(host!.querySelector("a")).toBeNull();
  });
  it.each(["installment-payment:payment-1", "installment-transaction:adjustment-1", "installment:other-id", "Installment:contract-1"])("never reinterprets child/invalid key %s or its reference as a contract", async key => {
    await mount({ line: line("installment", { key, ref: "contract-1", sourceId: "payment-1" }) }); unavailable(); expect(host!.textContent).toContain("movement ID is not a contract ID"); expect(host!.querySelector("button")).toBeNull(); noSourceQueries();
  });
  it.each(["id", "storeId"] as const)("suppresses foreign/case-mismatched contract %s", async field => {
    state.contract!.installment[field] = field === "id" ? "CONTRACT-1" : "STORE-1";
    await mount(); await click(); unavailable(); expect(host!.textContent).not.toContain("Recorded device");
  });
  it.each([undefined, null, "other-customer", "CUSTOMER-1"])("does not infer absent/ambiguous/foreign owner %s from a name or phone", async owner => {
    state.contract!.customerProfileId = owner; await mount(); await click(); unavailable(); expect(host!.textContent).not.toContain("1234.56");
  });
  it("rejects foreign child ownership and duplicate receipts", async () => {
    state.contract!.payments[0].installmentId = "other-contract"; await mount(); await click(); unavailable();
    state.contract = contract(); state.contract.payments.push({ ...state.contract.payments[0] }); await mount(); unavailable();
  });
  it("shows only actually recorded signed receipts, never totals inferred from payments", async () => {
    state.contract!.payments.push({ ...state.contract!.payments[0], id: "refund-1", amount: "-2.10", monthNumber: 0 });
    await mount(); await click(); expect(host!.querySelectorAll("li")).toHaveLength(2); expect(host!.textContent).toContain("-2.10 USD"); expect(host!.textContent).toContain("10.20 USD");
  });
  it.each(["fetching", "error", "missing"])("hides cached contract data during %s", async mode => {
    if (mode === "fetching") state.fetching = true;
    if (mode === "error") state.error = true;
    if (mode === "missing") state.contract = undefined;
    await mount(); await click(); unavailable(); expect(host!.textContent).not.toContain("Verified customer");
  });
});

describe("unified originals 21: delivery source, not customer/sale/receipt inference", () => {
  it("uses the exact linked delivery company, selects exact transaction among unrelated references and retains source sign", async () => {
    state.delivery = [transaction({ id: "other-tx", reference: "untrusted-reference", amountDinar: 999999 }), transaction({ transactionType: "settlement", amountDinar: -1200 })];
    await mount({ line: line("delivery") }); noSourceQueries(); await click();
    expect(state.deliveryQuery).toHaveBeenCalledWith({ companyId: "company-1", limit: 2001 }, freshOptions);
    expect(host!.textContent).toContain("Delivery settlement"); expect(host!.textContent).toContain("-1200 IQD"); expect(host!.textContent).not.toContain("999999");
    expect(host!.textContent).toContain("not an invoice receipt allocation"); expect(host!.textContent).toContain("not supplied here");
    expect(state.contractQuery).not.toHaveBeenCalled(); expect(state.saleQuery).not.toHaveBeenCalled(); expect(host!.querySelector("a")).toBeNull();
  });
  it.each(["sale", "return", "void", "adjustment", "settlement"])("supports the recorded %s type without opening a sale", async transactionType => {
    state.delivery = [transaction({ transactionType, amountDinar: -50 })]; await mount({ line: line("delivery") }); await click();
    expect(host!.querySelector("section")).not.toBeNull(); expect(host!.textContent).toContain("-50 IQD"); expect(state.saleQuery).not.toHaveBeenCalled();
  });
  it("preserves the key currency instead of mixing IQD and USD", async () => {
    await mount({ line: line("delivery", { key: "delivery:tx:tx-1:USD", currency: "USD" }) }); await click(); expect(host!.textContent).toContain("15 USD"); expect(host!.textContent).not.toContain("1200 IQD");
  });
  it("opens an exact fee's transaction while explicitly labeling it reference-only", async () => {
    await mount({ line: line("delivery", { key: "delivery:fee:tx-1:IQD" }) }); await click(); expect(host!.textContent).toContain("Reference fee only"); expect(host!.textContent).toContain("250 IQD"); expect(host!.textContent).not.toContain("1200 IQD");
  });
  it.each([
    { key: "delivery:reversal:reversal-1:IQD", sourceId: "reversal-1", reversalOf: "delivery:tx:tx-1:IQD" },
    { key: "delivery:balance:company-1:IQD", sourceId: "company-1" },
    { key: "delivery:tx:other-id:IQD" },
    { key: "delivery:tx:tx-1:USD", currency: "IQD" },
    { key: "delivery:fee:tx-1:USD", currency: "USD" },
    { key: "delivery:tx:tx-1:IQD", currency: null },
  ] as Partial<UnifiedLine>[])("does not synthesize a source for unsupported key/currency $key", async patch => {
    await mount({ line: line("delivery", patch) }); unavailable(); expect(host!.querySelector("button")).toBeNull(); noSourceQueries();
  });
  it("does not find a missing transaction by sale ID, reference, case-insensitive ID or company ID", async () => {
    state.delivery = [transaction({ id: "TX-1", saleId: "tx-1", reference: "tx-1" })]; await mount({ line: line("delivery") }); await click(); unavailable(); expect(host!.textContent).toContain("list is bounded");
  });
  it("reports bounded-list absence without paging, increasing limits or querying a guessed sale", async () => {
    state.delivery = Array.from({ length: 2001 }, (_, i) => transaction({ id: `other-${i}` }));
    await mount({ line: line("delivery") }); await click(); unavailable(); expect(host!.textContent).toContain("list is bounded");
    expect(state.deliveryQuery).toHaveBeenCalledTimes(1); expect(state.saleQuery).not.toHaveBeenCalled();
  });
  it.each(["storeId", "deliveryCompanyId"] as const)("rejects any mixed/foreign/case-mismatched %s, even on an unrelated row", async field => {
    state.delivery = [transaction(), transaction({ id: "other", [field]: field === "storeId" ? "STORE-1" : "COMPANY-1" })]; await mount({ line: line("delivery") }); await click(); unavailable(); expect(host!.textContent).not.toContain("recorded-reference");
  });
  it("rejects duplicate exact IDs and unknown transaction types", async () => {
    state.delivery = [transaction(), transaction()]; await mount({ line: line("delivery") }); await click(); unavailable();
    state.delivery = [transaction({ transactionType: "toString" })]; await mount({ line: line("delivery") }); unavailable();
  });
  it.each([null, 0])("does not substitute missing amount %s or hide an actual zero", async amount => {
    state.delivery = [transaction({ amountDinar: amount })]; await mount({ line: line("delivery") }); await click();
    expect(host!.querySelector("dd")!.textContent).toBe(amount === null ? "Unavailable" : "0 IQD");
  });
  it.each(["fetching", "error", "missing"])("hides cached delivery data during %s", async mode => {
    if (mode === "fetching") state.fetching = true;
    if (mode === "error") state.error = true;
    if (mode === "missing") state.delivery = undefined;
    await mount({ line: line("delivery") }); await click(); unavailable(); expect(host!.textContent).not.toContain("recorded-reference");
  });
});

describe("unified originals 21: independent roles, permissions and session context", () => {
  it.each(["installment", "delivery"] as const)("does not map supplier identity or display text to %s ownership", async section => {
    const p = party(); p.links = [{ role: "supplier", sourceKey: "supplier:customer-1", name: p.name }];
    await mount({ line: line(section), party: p }); unavailable(); noSourceQueries();
  });
  it.each(["installment", "delivery"] as const)("requires one exact, well-formed %s role link", async section => {
    const role = section === "installment" ? "customer" : "delivery";
    for (const sourceKey of ["", "customer-1", `${role}:`, `${role}:invalid/id`, `${role}: id`, "supplier:company-1"]) {
      const p = party(); p.links = [{ role, sourceKey, name: p.name }]; await mount({ line: line(section), party: p }); unavailable();
    }
    const p = party(); const link = p.links.find(l => l.role === role)!; p.links.push({ ...link }); await mount({ line: line(section), party: p }); unavailable(); noSourceQueries();
  });
  it.each(["installment", "delivery"] as const)("requires accounting plus the source-specific view permission for %s", async section => {
    state.permissions.accountingView = false; await mount({ line: line(section) }); unavailable();
    state.permissions.accountingView = true; state.permissions[section === "installment" ? "installmentsView" : "salesView"] = false;
    await mount({ line: line(section) }); unavailable(); noSourceQueries();
  });
  it.each(["loading", "error"])("does not trust permission values while authorization is %s", async mode => {
    state.permissionLoading = mode === "loading"; state.permissionError = mode === "error"; await mount(); unavailable(); noSourceQueries();
  });
  it("preserves the existing admin permission policy rather than treating a disabled employee query as loading", async () => {
    state.isAdmin = true; state.permissionLoading = true; await mount(); await click(); expect(host!.textContent).toContain("Recorded device");
  });
  it.each(["", "default", "store/1"])("fails closed without a usable store hint %s", async store => {
    sessionStorage.setItem("currentStoreId", store); await mount(); unavailable(); noSourceQueries();
  });
  it.each(["installment", "delivery"] as const)("checks store/actor/role again at click before mounting %s queries", async section => {
    await mount({ line: line(section) }); sessionStorage.setItem("currentStoreId", "store-2"); await click(); unavailable(); noSourceQueries();
  });
  it.each(["installment", "delivery"] as const)("blocks a late %s result even if only its query subscriber rerenders", async section => {
    state.fetching = true; await mount({ line: line(section) }); await click();
    sessionStorage.setItem("currentStoreId", "store-2"); state.fetching = false;
    await act(async () => state.refreshSource!()); unavailable(); expect(host!.textContent).not.toContain("Recorded device"); expect(host!.textContent).not.toContain("recorded-reference");
  });
  it.each(["currentStoreId", "authOpenId", "authRole"])("suppresses already-open data on %s change and does not resurrect it when restored", async key => {
    const old = sessionStorage.getItem(key)!; await mount(); await click(); expect(host!.querySelector("section")).not.toBeNull();
    sessionStorage.setItem(key, "different"); await act(async () => window.dispatchEvent(new Event("focus"))); unavailable();
    sessionStorage.setItem(key, old); await mount(); unavailable(); expect(host!.querySelector("button")).toBeNull();
  });
  it("immediately suppresses data when permissions are revoked", async () => {
    await mount({ line: line("delivery") }); await click(); state.permissions.salesView = false; await mount({ line: line("delivery") }); unavailable();
  });
  it.each(["party", "roleLink", "source", "period", "section"])("closes the source on %s context changes and does not auto-query a replacement", async change => {
    await mount(); await click(); state.contractQuery.mockClear();
    const p = party(); let source = line(), from: string | undefined;
    if (change === "party") p.id = "party-2";
    if (change === "roleLink") p.links = p.links.map(l => l.role === "customer" ? { ...l, sourceKey: "customer:other" } : l);
    if (change === "source") source = line("installment", { key: "installment:contract-2", sourceId: "contract-2" });
    if (change === "period") from = "2026-12-05";
    if (change === "section") source = line("delivery");
    await mount({ line: source, party: p, from }); expect(host!.querySelector("section")).toBeNull(); expect(host!.querySelector("button")).not.toBeNull(); noSourceQueries();
  });
});

describe("unified originals 21: Arabic, English and Sorani", () => {
  it.each([
    ["ar", "فتح المستند الأصلي", "عقد الأقساط الأصلي", "حركة التوصيل الأصلية", "المستند الأصلي غير متاح"],
    ["en", "Open source document", "Original installment contract", "Original delivery transaction", "Source unavailable"],
    ["ckb", "کردنەوەی بەڵگەی سەرەکی", "گرێبەستی سەرەکی قیست", "جووڵەی سەرەکی گەیاندن", "بەڵگەی سەرەکی بەردەست نییە"],
  ] as const)("localizes originals and explicit unavailable reasons in %s", async (lang, open, contractTitle, deliveryTitle, missing) => {
    await mount({ lang }); expect(host!.textContent).toContain(open); await click(); expect(host!.querySelector("section")?.getAttribute("aria-label")).toBe(contractTitle); expect(host!.querySelector("section")?.getAttribute("dir")).toBe(lang === "en" ? "ltr" : "rtl");
    await mount({ lang, line: line("delivery") }); await click(); expect(host!.querySelector("section")?.getAttribute("aria-label")).toBe(deliveryTitle);
    await mount({ lang, line: line("delivery", { key: "delivery:reversal:r1:IQD", sourceId: "r1" }) }); unavailable(); expect(host!.textContent).toContain(missing);
    await mount({ lang, line: line("installment", { key: "installment-payment:p1", sourceId: "p1" }) }); unavailable(); expect(host!.textContent).toContain(missing);
  });
});

describe("unified originals 21: unchanged legacy source paths", () => {
  it("keeps the established purchase URL and encoded exact source ID", async () => {
    await mount({ line: { ...line(), section: "purchase", sourceId: "purchase /#?" } }); expect(host!.querySelector("a")?.getAttribute("href")).toBe("/purchases?purchaseId=purchase%20%2F%23%3F"); noSourceQueries();
  });
  it.each(["sale", "maintenance"] as const)("retains exact-customer verification for %s", async section => {
    const id = section === "sale" ? "sale-1" : "repair-1"; await mount({ line: { ...line(), key: `${section}:${id}`, section, sourceId: id } }); await click(); expect(host!.querySelector("section")).not.toBeNull();
    if (section === "sale") state.sale = { ...(state.sale as object), customerProfileId: "other" }; else state.repair = { ...(state.repair as object), customerProfileId: "other" };
    await mount({ line: { ...line(), key: `${section}:${id}`, section, sourceId: id } }); expect(host!.querySelector("section")).toBeNull(); expect(host!.querySelector('[role="alert"]')).not.toBeNull();
  });
  it("keeps original debt history separate and never turns a debt movement ID into a debt ID", async () => {
    const debt = { ...line(), key: "debt:d1", section: "debt" as const, sourceId: "d1" };
    await mount({ line: debt, from: "2026-12-01", to: "2026-12-10" }); await click(); expect(state.historyQuery).toHaveBeenCalledWith({ id: "party-1", debtId: "d1", from: "2026-12-01", to: "2026-12-10" }, freshOptions);
    await mount({ line: { ...debt, key: "debt-payment:p1", sourceId: "p1" } }); expect(host!.querySelector("button")).toBeNull(); expect(state.historyQuery).toHaveBeenCalledTimes(1);
  });
});
