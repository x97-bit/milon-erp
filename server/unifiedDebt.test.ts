import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { CustomerDirectoryItem } from "../shared/customerDirectory";
import { resolveUnifiedDebtCustomer } from "../client/src/components/debts/unifiedDebtCustomer";

const profile = { id: "customer-profile", name: "Authoritative customer", publicCode: "C-1", phone: "07700000001" };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe("manual debt customer ID verification (no server or database)", () => {
  it("recovers authoritative customer data with the exact ID using only debt-scoped detail", async () => {
    const debtById = vi.fn(async () => profile);
    expect(await resolveUnifiedDebtCustomer(profile.id, debtById, () => true)).toEqual(profile);
    expect(debtById).toHaveBeenCalledTimes(1); expect(debtById).toHaveBeenCalledWith({ id: profile.id });
  });
  it.each(["party-not-profile", "supplier-id", "C-1"])("never substitutes %s for the operational customer ID", async id => {
    const debtById = vi.fn(async () => profile);
    expect(await resolveUnifiedDebtCustomer(id, debtById, () => true)).toBeNull();
    expect(debtById).toHaveBeenCalledTimes(1); expect(debtById).toHaveBeenCalledWith({ id });
  });
  it("accepts a freshly attached customer role by operational ID without requiring a party snapshot or a name", async () => {
    const debtById = vi.fn(async () => ({ ...profile, name: "Renamed customer", publicCode: "C-9", phone: null }));
    expect(await resolveUnifiedDebtCustomer(profile.id, debtById, () => true)).toEqual({ ...profile, name: "Renamed customer", publicCode: "C-9", phone: null });
    expect(debtById).toHaveBeenCalledTimes(1); expect(debtById).toHaveBeenCalledWith({ id: profile.id });
  });
  it("rejects namesakes and matching phones with a different operational ID", async () => {
    const debtById = vi.fn(async () => ({ ...profile, id: "namesake" }));
    expect(await resolveUnifiedDebtCustomer(profile.id, debtById, () => true)).toBeNull();
    expect(debtById).toHaveBeenCalledTimes(1);
  });
  it("needs no pagination or search-name hint, including for an older customer", async () => {
    const debtById = vi.fn(async () => profile);
    expect(await resolveUnifiedDebtCustomer(profile.id, debtById, () => true)).toEqual(profile);
    expect(Object.keys(debtById.mock.calls[0][0])).toEqual(["id"]);
    expect(debtById).toHaveBeenCalledTimes(1);
  });
  it("never applies a late response after cancellation, permission loss or store change", async () => {
    const response = deferred<CustomerDirectoryItem | null>();
    let current = true;
    const debtById = vi.fn(() => response.promise);
    const selected = resolveUnifiedDebtCustomer(profile.id, debtById, () => current);
    current = false; response.resolve(profile);
    expect(await selected).toBeNull();
    expect(debtById).toHaveBeenCalledTimes(1);
  });
  it("rejects unavailable lookup and never queries an already invalid request", async () => {
    const debtById = vi.fn(async (): Promise<CustomerDirectoryItem | null> => { throw new Error("denied"); });
    expect(await resolveUnifiedDebtCustomer(profile.id, debtById, () => false)).toBeNull();
    expect(debtById).not.toHaveBeenCalled();
    await expect(resolveUnifiedDebtCustomer(profile.id, debtById, () => true)).rejects.toThrow("denied");
  });
  it("fails closed on unavailable or malformed customer identities", async () => {
    const debtById = vi.fn(async () => null);
    expect(await resolveUnifiedDebtCustomer(profile.id, debtById, () => true)).toBeNull();
    expect(debtById).toHaveBeenCalledTimes(1);
    for (const id of ["", " customer-profile", "customer-profile ", "x".repeat(65)]) {
      expect(await resolveUnifiedDebtCustomer(id, debtById, () => true)).toBeNull();
    }
    expect(debtById).toHaveBeenCalledTimes(1);
  });
});

describe("manual debt frontend integration contract", () => {
  const source = readFileSync(new URL("../client/src/pages/Debts.tsx", import.meta.url), "utf8");
  it("uses one debt-scoped profile picker per direction and sends only the recovered current-context operational profile to create", () => {
    expect(source).not.toContain("GlobalPartySelector");
    const payableStart = source.indexOf('{!editingDebt && !secondaryAccountMode && formData.direction === "payable" && profileAvailable');
    const receivableStart = source.indexOf('{!editingDebt && secondaryAccountMode ? null : !editingDebt && formData.direction === "receivable" && (profileRequired');
    expect(payableStart).toBeGreaterThanOrEqual(0);
    expect(receivableStart).toBeGreaterThan(payableStart);
    const payable = source.slice(payableStart, receivableStart);
    const receivable = source.slice(receivableStart, source.indexOf('id="debt-party-name"'));
    expect(payable.match(/<PosCustomerPicker /g)).toHaveLength(1);
    expect(receivable.match(/<PosCustomerPicker /g)).toHaveLength(1);
    expect(source.match(/<PosCustomerPicker /g)).toHaveLength(2);
    expect(payable).toContain('scope="debt"');
    expect(payable).toContain("onSelect={selectUnifiedCustomer}");
    expect(payable).not.toContain('required scope="debt"');
    expect(receivable).toContain('required scope="debt"');
    expect(receivable).toContain("onSelect={selectUnifiedCustomer}");
    expect(source).toContain('required scope="debt"');
    expect(source).toContain("onSelect={selectUnifiedCustomer}");
    expect(source).toContain("setSelectedProfile(profile)");
    expect(source).toContain('customerProfileId: selectedProfileContext.current === identityContext ? selectedProfile?.id : undefined');
    expect(source).toContain("utils.customerDirectory.debtById.fetch(input");
    expect(source).not.toContain("utils.customerDirectory.search.fetch");
  });
  it("blocks pending selections, duplicates and failed verification and invalidates stale contexts", () => {
    expect(source).toContain("blockNewAccount || unifiedCustomerRequest.current.pending) return");
    expect(source).toContain("formBlocked || blockNewAccount || unifiedCustomerLoading");
    expect(source).toContain("accountLookup.isError || accountLookup.isPlaceholderData || !accountLookup.data");
    expect(source).toContain("profileAccounts.length > 0");
    expect(source).toContain('sessionStorage.getItem("currentStoreId") === storeId');
    expect(source).toContain("latestUnifiedCustomerContext.current === unifiedCustomerContext");
    expect(source).toContain("return () => { unifiedCustomerRequest.current.version++");
    expect(source).toContain("cancelUnifiedCustomer(); setShowAddDialog(false)");
    expect(source).toContain("selectedProfileContext.current === identityContext");
  });
  it("keeps OFF labels and exposes one enabled registration action plus an in-dialog secondary route", () => {
    expect(source).toContain('manualCopy("تسجيل دين", "Register debt", "تۆمارکردنی قەرز")');
    expect(source).toContain('text("إضافة دين جديد", "Register new debt")');
    expect(source).toContain('text("إضافة إلى حساب سابق", "Add to existing account")');
    expect(source).toContain('data-testid="debt-secondary-route"');
    expect(source).toContain("continueAccountAddition(account)");
    expect(source).toContain("amount: formData.totalAmount, description: formData.description, notes: formData.notes");
    expect(source).toContain('data-testid={`debt-add-to-${debt.id}`}');
    expect(source).toContain('manualCopy("أول دين", "First debt", "یەکەم قەرز")');
    expect(source).toContain('manualCopy("الرصيد السابق:", "Previous balance:", "باڵانسی پێشوو:")');
  });
});
