/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inventoryDraft, inventoryEditDraft, resizeInventoryPhoneFields, useV5containerInventoryForm } from "@/hooks/v5containerInventoryForm";
import { buildSalesCreatePayload, buildSalesUpdatePayload, projectSalesEntries, saleCustomerDisplayName, salesRegisterInput } from "@/hooks/v5containerSalesModel";
import { filterPurchases, getInventoryAvailability, getPriceDisplay, purchaseStats } from "@/hooks/v5containerPurchaseModel";
import type { SalesFormData } from "@/types/sales";
import type { InventoryItem } from "@/types/inventory";

// Importing pure models must not load operational transport or query hooks.
vi.mock("@/lib/trpc", () => { throw new Error("pure model imported transport"); });
vi.mock("@/hooks/useInventoryStore", () => { throw new Error("draft imported stock query"); });
vi.mock("@/hooks/v4containerInventorySubmission", () => { throw new Error("draft imported submission at runtime"); });
let host: HTMLDivElement, root: Root, api: ReturnType<typeof useV5containerInventoryForm>;
function Probe() { api = useV5containerInventoryForm(); return null; }
async function render() { await act(async () => root.render(React.createElement(Probe))); }
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const sale = (): SalesFormData => ({ sellerName: "Cashier", customerName: "Original", saleDate: "2026-12-24", item: "Phone", color: "", imei: "", priceDinar: 100, priceUSD: 0, requestId: "original-operation", customerBalanceVersion: "original-version", saleType: "partial", paidNow: 30, existingDebtId: "explicit-debt", paymentReference: "original-bank-ref", items: [{ inventoryId: "original-stock", name: "Phone", priceDinar: 50, priceUSD: 0.3, quantity: 2, expectedCatalogPriceDinar: 70 }] });

describe("XM-14-03 pure sales command and display parity", () => {
  it("retains original request, inventory, balance and payment evidence and never mutates the draft", () => {
    const draft = sale(), before = structuredClone(draft), payload = buildSalesCreatePayload(draft);
    expect(payload).toMatchObject({ requestId: "original-operation", customerBalanceVersion: "original-version", existingDebtId: "explicit-debt", paidNow: 30, paymentReference: "original-bank-ref", items: [{ inventoryId: "original-stock", priceDinar: 50, priceUSD: 0.3, quantity: 2, expectedCatalogPriceDinar: 70 }] });
    expect(draft).toEqual(before); expect(payload.items[0]).not.toBe(draft.items![0]);
  });
  it.each(["cash", "credit", "partial", "installment", "delivery"] as const)("preserves %s linkage and upfront-payment policy", saleType => {
    const draft = { ...sale(), saleType }, payload = buildSalesCreatePayload(draft);
    expect(payload.existingDebtId).toBe(["credit", "partial"].includes(saleType) ? "explicit-debt" : undefined);
    expect(payload.paidNow).toBe(saleType === "partial" ? 30 : undefined);
    expect(buildSalesCreatePayload({ ...draft, customerProfileId: "explicit-profile" }).existingDebtId).toBeUndefined();
  });
  it("keeps legacy payload defaults and catalog evidence conditional on submission identity", () => {
    const draft = sale(); delete draft.requestId; draft.items![0] = { ...draft.items![0], quantity: 0, name: "", model: "Legacy model", priceDinar: 0 };
    expect(buildSalesCreatePayload(draft).items[0]).toMatchObject({ name: "Legacy model", quantity: 1, priceDinar: 0 });
    expect(buildSalesCreatePayload(draft).items[0]).not.toHaveProperty("expectedCatalogPriceDinar");
    expect(salesRegisterInput()).toEqual({ page: 1, limit: 50, status: "posted" });
    expect(salesRegisterInput({ page: 2, search: "", includeSummary: false })).toEqual({ page: 2, limit: 50, status: "posted", search: "", includeSummary: false });
  });
  it("does not copy financial fields into descriptive invoice updates", () => {
    const payload = buildSalesUpdatePayload("source-sale", sale());
    expect(payload).toEqual({ id: "source-sale", sellerName: "Cashier", customerName: "Original", customerPhone: undefined, saleDate: "2026-12-24", warrantyPeriod: undefined, warrantyDays: 0, warrantyNotes: undefined });
    for (const key of ["priceDinar", "items", "paidNow", "requestId", "existingDebtId"]) expect(payload).not.toHaveProperty(key);
  });
  it("preserves historical unknown payment and zero quantity while using only matching completed exchange evidence", () => {
    const row = { id: "source-sale", customerName: "", guest: true, totalPriceDinar: 100, totalPriceUSD: 0.6, paidNowDinar: 0, remainingDinar: 0, items: [{ id: "source-line", quantity: 0, priceUSD: "0.3" }] };
    const evidence = [{ saleId: "source-sale", status: "completed", originalItemId: "source-line" }];
    const [entry] = projectSalesEntries([row], "en", true, evidence);
    expect(entry).toMatchObject({ customerDisplayName: "Walk-in guest", priceDinar: 100, priceUSD: 0.6, paidNowDinar: 0, remainingDinar: 0, items: [{ quantity: 0, priceUSD: 0.3, exchangedOut: true }] });
    expect(entry.paymentMethod).toBeUndefined(); expect(entry.saleType).toBeUndefined();
    expect(projectSalesEntries([row], "ar", false, evidence)[0].items![0].exchangedOut).toBe(false);
    expect(projectSalesEntries([row], "ar", true, [{ ...evidence[0], saleId: "other" }])[0].items![0].exchangedOut).toBe(false);
    expect(saleCustomerDisplayName({ guest: false, customerName: "Walk-in guest" }, "ar")).toBe("Walk-in guest");
    expect(saleCustomerDisplayName({ guest: true }, "ckb")).toBe("کڕیاری میوان");
  });
});

const availability = (state = "available", recordedQuantity: number | null = 3, availableQuantity: number | null = 2, linkedInventoryCount = 1) => ({ state, recordedQuantity, availableQuantity, linkedInventoryCount });
const filters = { searchQuery: "", statusFilter: "all", typeFilter: "all", linkedPurchaseId: "", linkedSupplierId: "" };
describe("XM-14-03 purchase stock and dual-currency projections", () => {
  it.each([undefined, [], {}, availability("unknown"), availability("available", 1, 2), availability("available", 3, 2, 0), availability("available", 3, 0), availability("available", 3, 0.5), availability("unlinked", 0, null, 0), availability("depleted", 1, 0), availability("unavailable", 0, 0)])("retains review rather than inferring stock for %j", inventoryAvailability => {
    expect(getInventoryAvailability({ inventoryAvailability })).toEqual({ state: "review", availableQuantity: null });
  });
  it.each([availability(), availability("depleted", 0, 0), availability("unavailable", 3, 0), availability("unlinked", null, null, 0)])("retains valid server availability evidence %j", inventoryAvailability => {
    expect(getInventoryAvailability({ inventoryAvailability })).toEqual({ state: inventoryAvailability.state, availableQuantity: inventoryAvailability.availableQuantity });
  });
  it("preserves source-ID and supplier isolation, stock filters and original row identity", () => {
    const rows = [{ id: "p-a", supplierId: "s-a", name: "Phone", productType: "phone", status: "in_inventory", inventoryAvailability: availability() }, { id: "p-b", supplierId: "s-b", name: "Phone", productType: "phone", status: "in_stock", inventoryAvailability: availability("depleted", 0, 0) }];
    expect(filterPurchases(rows, { ...filters, statusFilter: "in_inventory" })).toEqual([rows[0]]);
    expect(filterPurchases(rows, { ...filters, statusFilter: "depleted" })).toEqual([rows[1]]);
    expect(filterPurchases(rows, { ...filters, linkedSupplierId: "s-a", searchQuery: "p-b", linkedPurchaseId: "p-b" })).toEqual([]);
    expect(filterPurchases(rows, { ...filters, searchQuery: "p-a", linkedPurchaseId: "p-a" })[0]).toBe(rows[0]);
  });
  it("keeps legacy price fallback and independent native-currency page totals without FX or ledger reinterpretation", () => {
    const rows = [{ status: "in_stock", inventoryAvailability: availability(), priceOriginal: "0.3", quantity: 2, purchaseCurrency: "USD" }, { status: "pending_maintenance", priceOriginal: 1200, quantity: 3, purchaseCurrency: "IQD" }, { status: "in_maintenance", priceOriginal: 0, priceUSD: 2, quantity: 0 }];
    expect(purchaseStats(rows)).toEqual({ pending: 1, inMaintenance: 1, inStock: 1, totalUSD: 2.6, totalIQD: 3600 });
    expect(getPriceDisplay(rows[0])).toEqual({ primary: "$0.6 (2×$0.3)", primaryColor: "text-foreground" });
    expect(getPriceDisplay(rows[1]).primary).toBe("3,600 IQD (3×1,200)");
  });
});

describe("XM-14-03 isolated inventory form parity", () => {
  it("preserves initial/reset defaults and exact edit fields including zero quantity", () => {
    expect(inventoryDraft()).toMatchObject({ productType: "phone", quantity: 1, imageUrl: "", salePriceDinar: 0 });
    expect(inventoryDraft(false)).not.toHaveProperty("imageUrl"); expect(inventoryDraft(false)).not.toHaveProperty("salePriceDinar");
    const item = { id: "stock-a", name: "", model: "Original model", quantity: 0, supplierId: "s-a", color: "Blue", imei: "original-imei", salePriceDinar: 1500 } as InventoryItem;
    expect(inventoryEditDraft(item)).toMatchObject({ name: "Original model", quantity: 0, supplierId: "s-a", supplierName: "", salePriceDinar: 1500, imei: "original-imei" });
  });
  it("resizes bulk phone fields without modifying original arrays or losing corresponding colors", () => {
    const imeis = ["first", "second"], colors = ["Blue", "Green"];
    expect(resizeInventoryPhoneFields(3, imeis, colors)).toEqual({ imeiList: ["first", "second", ""], colorList: ["Blue", "Green", "Blue"] });
    expect(resizeInventoryPhoneFields(1, imeis, colors)).toEqual({ imeiList: ["first"], colorList: ["Blue"] });
    expect(imeis).toEqual(["first", "second"]); expect(colors).toEqual(["Blue", "Green"]);
  });
  it("retains editing and bulk draft across unrelated rendering and resets only on explicit reset", async () => {
    await render(); const item = { id: "stock-a", model: "Original", quantity: 2, imei: "imei-a", color: "Blue", status: "sold" } as InventoryItem;
    await act(async () => api.editDraft(item)); await render();
    expect(api.editingItem).toBe(item); expect(api.showForm).toBe(true); expect(api.imeiList).toEqual(["imei-a"]);
    await act(async () => api.handleQuantityChange(3)); await act(async () => api.handleImeiChange(1, "imei-b"));
    await act(async () => api.handleColorChange(1, "Green")); await render();
    expect(api.imeiList).toEqual(["imei-a", "imei-b", ""]); expect(api.colorList).toEqual(["Blue", "Green", "Blue"]);
    await act(async () => api.resetDraft()); expect(api.editingItem).toBeNull(); expect(api.showForm).toBe(false); expect(api.imeiList).toEqual([""]);
  });
});
