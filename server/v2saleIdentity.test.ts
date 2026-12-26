/* @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { withSalesRequestIdentity, confirmSalesRequestIdentity } from "../client/src/lib/salesRequestIdentity";

describe("XM-05-01 older hook consumers use operation identity, never basket similarity", () => {
  const form = () => ({ sellerName: "Seller", customerName: "Customer", saleDate: "2026-12-24", items: [{ inventoryId: "stock", priceDinar: 100, quantity: 1 }] } as any);
  it("keeps a stable UUID across retry, without mutating the caller's draft", () => {
    const data = form(); const first = withSalesRequestIdentity(data);
    expect(first.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(withSalesRequestIdentity(data).requestId).toBe(first.requestId);
    expect(data.requestId).toBeUndefined();
  });
  it("does not collapse independent identical forms; uncertain changed intent is blocked until confirmation", () => {
    const data = form(); const first = withSalesRequestIdentity(data);
    expect(withSalesRequestIdentity(form()).requestId).not.toBe(first.requestId);
    data.items[0].quantity = 2;
    expect(() => withSalesRequestIdentity(data)).toThrow("محاولة بيع غير مؤكدة");
    confirmSalesRequestIdentity(data,"not-the-current-operation");
    expect(() => withSalesRequestIdentity(data)).toThrow("محاولة بيع غير مؤكدة");
    confirmSalesRequestIdentity(data,first.requestId);
    expect(withSalesRequestIdentity(data).requestId).not.toBe(first.requestId);
  });
  it("explicit persistent POS identity remains owned by its caller", () => {
    const data = { ...form(), requestId: crypto.randomUUID() };
    expect(withSalesRequestIdentity(data)).toBe(data);
  });
});
