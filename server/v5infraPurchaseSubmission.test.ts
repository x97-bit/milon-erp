/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const messages = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast: messages }));
vi.mock("@/lib/displayCopy", () => ({ useDisplayCopy: () => (value: string | TemplateStringsArray, ...args: unknown[]) => typeof value === "string" ? value : value.reduce((out, part, i) => out + part + (args[i] ?? ""), "") }));
vi.mock("@/lib/trpc", () => { throw new Error("injected submission loaded transport"); });
import { useV5containerPurchaseSubmission } from "@/hooks/v5containerPurchaseSubmission";
import { computePaymentSplit, PAYMENT_SPLIT_ERRORS_EN, dueDateProblem, DUE_DATE_ERRORS_EN } from "@shared/purchasePayment";
import type { PurchasePaymentValue, buildPaymentPayload, validatePurchasePayment } from "@/components/purchases/PurchasePaymentSection";
let host: HTMLDivElement, root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); messages.error.mockReset(); messages.success.mockReset(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const event = () => ({ preventDefault: vi.fn() }) as any;
function fixture() {
  const input = {
    stockGrantRef: { current: { purchases: true } }, purchaseBusy: false,
    purchaseInFlight: { current: false }, bulkInFlight: { current: false }, bulkReviewRequired: false,
    isLoading: false, hasPrimaryError: false, purchaseOperationKey: { current: null as string | null },
    formData: { supplierId: "original-supplier", purchaseDate: "2026-12-24", productType: "phone" as "phone" | "accessory", name: "Original item", model: "Original model", color: "Blue", imei: "original-imei", storage: "128GB", quantity: 4, purchaseCurrency: "USD" as const, priceOriginal: 0.3, salePriceDinar: 1500, imageUrl: "/uploads/original.png", notes: "Original note", destination: "inventory" as const },
    paymentTerms: { method: "credit", paidAmount: "", dueDate: "", channel: "cash", reference: "" } as PurchasePaymentValue, enhancedBulkMode: false,
    bulkItems: [{ id: "row-a", color: "Red", imei: "imei-a" }, { id: "row-b", color: "Green", imei: "imei-b" }, { id: "row-c", color: "White", imei: "imei-c" }],
    language: "en", text: (_ar: string, en: string) => en,
    createPurchase: { mutate: vi.fn<(payload: any) => void>(), mutateAsync: vi.fn<(payload: any) => Promise<any>>().mockResolvedValue({ id: "confirmed" }) },
    validatePurchasePayment: (({ value, total, currency, purchaseDate }) => {
      const split = computePaymentSplit({ total, currency, method: value.method, paidAmount: value.paidAmount === "" ? undefined : Number(value.paidAmount) });
      if (!split.ok) return PAYMENT_SPLIT_ERRORS_EN[split.error];
      const due = dueDateProblem(value.dueDate || undefined, purchaseDate, split.remaining);
      return due === "none" ? null : DUE_DATE_ERRORS_EN[due];
    }) as typeof validatePurchasePayment,
    buildPaymentPayload: ((value, split, allowBankTransfer) => ({ method: value.method, paidAmount: value.method === "partial" ? split.paid : undefined, channel: allowBankTransfer && split.paid > 0 ? value.channel : undefined, reference: allowBankTransfer && split.paid > 0 && value.channel === "bank_transfer" ? value.reference.trim() : undefined, dueDate: split.remaining > 0 && value.dueDate ? value.dueDate : undefined })) as typeof buildPaymentPayload,
    setPurchaseSaveError: vi.fn(), setBulkPending: vi.fn(), setBulkReviewRequired: vi.fn(), setBulkItems: vi.fn(),
    resetForm: vi.fn(), refetchPurchases: vi.fn(), refetchSuppliers: vi.fn(),
  };
  let api!: ReturnType<typeof useV5containerPurchaseSubmission>;
  function Probe() { api = useV5containerPurchaseSubmission(input); return null; }
  return { input, api: () => api, render: async () => { await act(async () => root.render(React.createElement(Probe))); } };
}

describe("XM-14-03 injected purchase submission preserves policy", () => {
  it("preserves one phone quantity, stable request, supplier, original price and bank/cash terms without mutating draft", async () => {
    const f = fixture(), before = structuredClone(f.input.formData); await f.render();
    await f.api().handleSubmit(event()); await f.api().handleSubmit(event());
    expect(f.input.createPurchase.mutate).toHaveBeenCalledOnce();
    expect(f.input.createPurchase.mutate.mock.calls[0][0]).toMatchObject({ requestId: f.input.purchaseOperationKey.current, supplierId: "original-supplier", name: "Original model", productType: "phone", quantity: 1, priceOriginal: 0.3, purchaseCurrency: "USD", color: "Blue", imei: "original-imei", imageUrl: "/uploads/original.png", salePriceDinar: 1500 });
    expect(f.input.formData).toEqual(before); expect(f.input.resetForm).not.toHaveBeenCalled();
  });
  it("preserves quantity-based non-phone payload and deliberately clears phone-only fields", async () => {
    const f = fixture(); f.input.formData.productType = "accessory"; await f.render(); await f.api().handleSubmit(event());
    expect(f.input.createPurchase.mutate.mock.calls[0][0]).toMatchObject({ name: "Original item", productType: "accessory", quantity: 4, model: "", imei: "", storage: "", priceOriginal: 0.3, color: "Blue" });
  });
  it.each(["permission", "busy", "single-flight", "bulk-flight", "review", "pending-read", "failed-read"])("blocks %s before any write, identity allocation or draft reset", async reason => {
    const f = fixture();
    if (reason === "permission") f.input.stockGrantRef.current.purchases = false;
    if (reason === "busy") f.input.purchaseBusy = true;
    if (reason === "single-flight") f.input.purchaseInFlight.current = true;
    if (reason === "bulk-flight") f.input.bulkInFlight.current = true;
    if (reason === "review") f.input.bulkReviewRequired = true;
    if (reason === "pending-read") f.input.isLoading = true;
    if (reason === "failed-read") f.input.hasPrimaryError = true;
    await f.render(); await f.api().handleSubmit(event());
    expect(f.input.createPurchase.mutate).not.toHaveBeenCalled(); expect(f.input.createPurchase.mutateAsync).not.toHaveBeenCalled();
    expect(f.input.purchaseOperationKey.current).toBeNull(); expect(f.input.resetForm).not.toHaveBeenCalled();
  });
  it.each(["supplier", "price", "imei", "name", "quantity"])("retains original %s validation without mutation", async reason => {
    const f = fixture();
    if (reason === "supplier") f.input.formData.supplierId = "";
    if (reason === "price") f.input.formData.priceOriginal = 0;
    if (reason === "imei") f.input.formData.imei = "";
    if (reason === "name") { f.input.formData.productType = "accessory"; f.input.formData.name = ""; }
    if (reason === "quantity") { f.input.formData.productType = "accessory"; f.input.formData.quantity = 0; }
    await f.render(); await f.api().handleSubmit(event());
    expect(f.input.createPurchase.mutate).not.toHaveBeenCalled(); expect(f.input.resetForm).not.toHaveBeenCalled(); expect(messages.error).toHaveBeenCalled();
  });
  it("keeps partial terms unavailable for bulk phone entry before any ordered request", async () => {
    const f = fixture(); f.input.enhancedBulkMode = true; f.input.paymentTerms = { ...f.input.paymentTerms, method: "partial", paidAmount: "0.1" };
    await f.render(); await f.api().handleSubmit(event());
    expect(f.input.createPurchase.mutateAsync).not.toHaveBeenCalled(); expect(f.input.setPurchaseSaveError).toHaveBeenCalledWith("Partial payment is not available for multi-unit entry; choose cash or credit");
  });
  it("orders bulk writes, stops at the first uncertain result, keeps only unconfirmed rows and unlocks in finally", async () => {
    const f = fixture(); f.input.enhancedBulkMode = true;
    f.input.createPurchase.mutateAsync.mockResolvedValueOnce({ id: "confirmed-a" }).mockRejectedValueOnce(new Error("response lost after possible commit"));
    const before = structuredClone(f.input.bulkItems); await f.render(); await f.api().handleSubmit(event());
    expect(f.input.createPurchase.mutateAsync).toHaveBeenCalledTimes(2);
    const [first, second] = f.input.createPurchase.mutateAsync.mock.calls.map(call => call[0]);
    expect(first).toMatchObject({ imei: "imei-a", color: "Red", quantity: 1, supplierId: "original-supplier", priceOriginal: 0.3 });
    expect(second).toMatchObject({ imei: "imei-b", color: "Green", quantity: 1 }); expect(first.requestId).not.toBe(second.requestId);
    expect(f.input.setBulkItems.mock.calls[0][0](before)).toEqual(before.slice(1));
    expect(f.input.bulkItems).toEqual(before); expect(f.input.setBulkReviewRequired).toHaveBeenCalledWith(true);
    expect(f.input.resetForm).not.toHaveBeenCalled(); expect(f.input.bulkInFlight.current).toBe(false);
    expect(f.input.setBulkPending.mock.calls).toEqual([[true], [false]]);
    expect(f.input.refetchPurchases).toHaveBeenCalledOnce(); expect(f.input.refetchSuppliers).toHaveBeenCalledOnce();
  });
  it("blocks same-turn duplicate bulk submits until completion and resets only after all rows are confirmed", async () => {
    const f = fixture(); f.input.enhancedBulkMode = true;
    let resolve!: (value: unknown) => void;
    f.input.createPurchase.mutateAsync.mockImplementationOnce(() => new Promise(yes => { resolve = yes; }));
    await f.render(); const first = f.api().handleSubmit(event()); await f.api().handleSubmit(event());
    expect(f.input.createPurchase.mutateAsync).toHaveBeenCalledOnce(); expect(f.input.resetForm).not.toHaveBeenCalled();
    resolve({ id: "confirmed-a" }); await first;
    expect(f.input.createPurchase.mutateAsync).toHaveBeenCalledTimes(3); expect(f.input.resetForm).toHaveBeenCalledOnce();
    expect(f.input.setBulkReviewRequired).not.toHaveBeenCalled(); expect(f.input.bulkInFlight.current).toBe(false);
  });
});
