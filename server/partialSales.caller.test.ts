import { describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ schema: {} }));
import { runPartialSaleTransaction } from "./partialSaleSettlement";
import { paymentReferenceError, saleNeedsPaymentReference } from "../shared/saleRules";
import { createSaleSchema } from "./schemas";

const minimal = { sellerName: "Seller", customerName: "Customer", saleDate: "2026-11-25", saleType: "partial", paidNow: 30,
  items: [{ inventoryId: "synthetic", productType: "phone", name: "Phone", priceDinar: 100, quantity: 1 }] };

describe("partial sale retry and validation contract", () => {
  it("retries only fully aborted MySQL deadlock transactions before returning a single committed result", async () => {
    const callback = vi.fn(async (tx: any) => tx.value);
    const transaction = vi.fn().mockRejectedValueOnce({ cause: { code: "ER_LOCK_DEADLOCK", errno: 1213 } })
      .mockImplementationOnce((fn) => fn({ value: "committed-once" }));
    expect(await runPartialSaleTransaction({ transaction }, callback)).toBe("committed-once");
    expect(transaction).toHaveBeenCalledTimes(2); expect(callback).toHaveBeenCalledTimes(1);
  });
  it("deadlock retry is bounded at three attempts", async () => {
    const error = { cause: { cause: { errno: 1213 } } };
    const transaction = vi.fn().mockRejectedValue(error);
    await expect(runPartialSaleTransaction({ transaction }, async () => undefined)).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledTimes(3);
  });
  it.each([{ code: "BAD_REQUEST" }, { errno: 1205 }, { code: "CONFLICT" }, { code: "ECONNRESET" }])("never retries non-deadlock failure %j", async error => {
    const transaction = vi.fn().mockRejectedValue(error);
    await expect(runPartialSaleTransaction({ transaction }, async () => undefined)).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledTimes(1);
  });
  it("cash upfront needs no transfer reference; electronic upfront does", () => {
    expect(saleNeedsPaymentReference({ saleType: "partial", paymentMethod: "cash", paidNow: 30 })).toBe(false);
    expect(saleNeedsPaymentReference({ saleType: "partial", paymentMethod: "electronic", paidNow: 30 })).toBe(true);
    expect(paymentReferenceError({ saleType: "partial", paymentMethod: "electronic", paidNow: 30, paymentReference: " AB " })).toContain("رقم الحوالة");
    expect(paymentReferenceError({ saleType: "partial", paymentMethod: "electronic", paidNow: 30, paymentReference: " ABC " })).toBeNull();
  });
  it("valid partial creation retains explicit existing account and rejects extraneous paidNow on other sale types", () => {
    expect(createSaleSchema.parse({ ...minimal, existingDebtId: "same-store-account" })).toMatchObject({ paidNow: 30, existingDebtId: "same-store-account" });
    expect(createSaleSchema.safeParse({ ...minimal, saleType: "credit" }).success).toBe(false);
    expect(createSaleSchema.safeParse({ ...minimal, paidNow: undefined }).success).toBe(false);
  });
});
