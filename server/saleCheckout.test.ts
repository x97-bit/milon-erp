import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { saleCheckoutIdentityError, saleIntentFingerprint } from "../shared/saleCheckout";
import { createSaleSchema, updateSaleSchema } from "./schemas";

const input = { sellerName: "Cashier", customerName: "", saleDate: "2026-12-15", items: [{ inventoryId: "fixture-stock", name: "Charger", quantity: 1, priceDinar: 25000, priceUSD: 0 }], saleType: "cash" as const };
describe("POS workflow checkout contract", () => {
  it.each(["credit", "partial", "installment"])("never finances an explicit guest for %s", saleType => {
    expect(saleCheckoutIdentityError({ customerName: "Guest", guest: true, saleType }, true)).toBe("profile");
    expect(saleCheckoutIdentityError({ customerName: "Profile", customerProfileId: "profile-a", saleType }, true)).toBeNull();
  });
  it("requires a deliberate identity, not silently converted typed text", () => {
    expect(saleCheckoutIdentityError({ customerName: "Typed search" }, true)).toBe("identity");
    expect(saleCheckoutIdentityError({ customerName: "", guest: true }, true)).toBeNull();
    expect(saleCheckoutIdentityError({ customerName: "", guest: true, customerProfileId: "p-a" }, true)).toBe("conflict");
  });
  it("keeps named guests and recipient requirements separate from profile identity", () => {
    expect(saleCheckoutIdentityError({ customerName: "Named recipient", guest: true, saleType: "delivery" }, true)).toBeNull();
    expect(saleCheckoutIdentityError({ customerName: "", guest: true, saleType: "delivery" }, true)).toBe("recipient");
  });
  it.each(["credit", "partial", "installment", "cash", "delivery"])("does not change legacy %s policy when workflow is off", saleType => {
    expect(saleCheckoutIdentityError({ customerName: "Legacy", saleType }, false)).toBeNull();
  });
  it("accepts additive guest/revision/request fields without injecting them into old receipts", () => {
    expect(createSaleSchema.parse(input)).not.toHaveProperty("guest");
    const parsed = createSaleSchema.parse({ ...input, guest: true, requestId: "123e4567-e89b-42d3-a456-426614174000", customerBalanceVersion: "opaque-v1" });
    expect(parsed).toMatchObject({ guest: true, customerBalanceVersion: "opaque-v1" });
    expect(updateSaleSchema.parse({ id: "old-sale", guest: true, requestId: "new" })).toEqual({ id: "old-sale" });
  });
  it("retains the same intent across timeout retries and refreshed balance revisions", () => {
    const before = { ...input, guest: true, customerBalanceVersion: "old", requestId: "r1" };
    expect(saleIntentFingerprint(before)).toBe(saleIntentFingerprint({ requestId: "r2", customerBalanceVersion: "new", guest: true, ...input }));
    expect(saleIntentFingerprint(before)).not.toBe(saleIntentFingerprint({ ...before, guest: false }));
    expect(saleIntentFingerprint(before)).not.toBe(saleIntentFingerprint({ ...before, customerProfileId: "p-a" }));
    expect(saleIntentFingerprint(before)).not.toBe(saleIntentFingerprint({ ...before, items: [{ ...input.items[0], priceDinar: 25001 }] }));
  });
  it("preserves item order and canonicalizes object field order", () => {
    expect(saleIntentFingerprint({ a: 1, b: undefined, c: { y: 2, x: 1 } })).toBe(saleIntentFingerprint({ c: { x: 1, y: 2 }, a: 1 }));
    expect(saleIntentFingerprint({ items: [1, 2] })).not.toBe(saleIntentFingerprint({ items: [2, 1] }));
  });
  it("keeps durable replay ahead of current profile/stock checks and guest marker inside the posting transaction", () => {
    const source = readFileSync("server/salesRouter.ts", "utf8");
    const create = source.slice(source.indexOf("create: protectedProcedure"), source.indexOf("// Update sale"));
    expect(create.indexOf("return { replay: previous")).toBeLessThan(create.indexOf("const identity = await lockCustomerSaleIdentity"));
    expect(create).toContain("previous.userId !== userId");
    expect(create).toContain("receipt?.description?.endsWith(receiptTag)");
    expect(create).toContain("tx.insert(customerGuestSales)");
    expect(create.indexOf("await readCustomerBalance")).toBeLessThan(create.indexOf("await tx.insert(schema.sales)"));
    expect(create).toContain("balance.version !== input.customerBalanceVersion");
    expect(create).toContain("const loyalty = isGuest ?");
  });
  it("guards header drafts and picker mode/shortcuts without changing legacy receipts", () => {
    const source = readFileSync("client/src/components/SalesForm.tsx", "utf8");
    expect(source).toContain("legacy={true}");
    expect(source).toContain('!workflow && directoryEnabled ? <div className="frow extra"');
    expect(source).toContain("selected={trustedCustomerProfile}");
    expect(source).toContain("customerSearchDirty");
    expect(source).toContain("useWorkspaceLeaveGuard(isOpen && draftDirty");
    expect(source).toContain("event.isComposing");
    expect(source).toContain('window.addEventListener("xm:customer-return"');
    expect(source).toContain("reviewBalance.current !== fresh.data.version");
  });
});
