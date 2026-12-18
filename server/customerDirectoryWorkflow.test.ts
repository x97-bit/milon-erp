import { beforeEach, describe, expect, it, vi } from "vitest";
import { customerCreatePrefill, normalizeNewCustomerPhone, customerDirectoryUpdateSchema } from "../shared/customerDirectory";
import { directoryProfileVersion, exactDirectoryPhone, searchCustomerDirectory, updateDirectoryCustomer } from "./customerDirectoryService";

const profile = { id: "profile-a", publicCode: "C-12345-ABCDE", name: "Same name", phone: "07701234567", note: "Private note" };
function fixture(results: unknown[][]) {
  const conditions: unknown[] = [];
  const projections: unknown[] = [];
  const updates: unknown[] = [];
  const audits: unknown[] = [];
  const transaction = {
    select: vi.fn((projection: unknown) => {
      projections.push(projection);
      const rows = results.shift() || [];
      const chain: any = { from: () => chain, where: (value: unknown) => { conditions.push(value); return chain; }, orderBy: () => chain, limit: () => chain, offset: () => chain, for: () => Promise.resolve(rows), then: (resolve: any) => Promise.resolve(rows).then(resolve) };
      return chain;
    }),
    update: vi.fn(() => ({ set: (values: unknown) => { updates.push(values); return { where: vi.fn(async () => undefined) }; } })),
    insert: vi.fn(() => ({ values: vi.fn(async (values: unknown) => { audits.push(values); }) })),
  };
  return { ...transaction, transaction: vi.fn(async (action: any) => action(transaction)), updates, audits, conditions, projections };
}

describe("customer workflow directory contracts (synthetic, no DB)", () => {
  it.each(["07701234567", "+9647701234567", "009647701234567", "٠٧٧٠١٢٣٤٥٦٧", "۰۰۹۶۴۷۷۰۱۲۳۴۵۶۷"])("validates the new Iraqi phone form %s", input => {
    expect(normalizeNewCustomerPhone(input)).toBe("07701234567");
  });
  it("does not convert invalid new numbers or public codes into customer names", () => {
    expect(normalizeNewCustomerPhone("123456")).toBeNull();
    expect(normalizeNewCustomerPhone(" ")).toBe("");
    expect(customerCreatePrefill("C-12345-ABCDE")).toEqual({ name: "", phone: "" });
    expect(customerCreatePrefill("+9647701234567")).toEqual({ name: "", phone: "+9647701234567" });
    expect(customerCreatePrefill("Ali Ahmed")).toEqual({ name: "Ali Ahmed", phone: "" });
  });
  it("returns no private notes, balances or hashes in ordinary suggestions", async () => {
    const db = fixture([[{ id: profile.id, name: profile.name, phone: profile.phone, publicCode: profile.publicCode }], [{ total: 31 }]]);
    const response = await searchCustomerDirectory(db as any, "store-a", { query: profile.name, scope: "sale" });
    expect(response.exactNameCount).toBe(31);
    expect(Object.keys(db.projections[0] as object).sort()).toEqual(["id", "name", "phone", "publicCode"]);
    expect(response.items).toHaveLength(1);
    expect(response.items[0]).not.toHaveProperty("note");
  });
  it("checks total exact-phone matches independently of the visible page", async () => {
    const db = fixture([[{ ...profile, note: undefined }], [{ total: 25 }]]);
    const response = await exactDirectoryPhone(db as any, "store-a", { phone: "+9647701234567", offset: 20, scope: "debt" });
    expect(response.total).toBe(25);
    expect(response.items).toHaveLength(1);
    expect(db.select).toHaveBeenCalledTimes(2);
    expect(Object.keys(db.projections[0] as object)).not.toContain("note");
  });
  it("requires an explicit version and rejects immutable/public identity fields", () => {
    expect(customerDirectoryUpdateSchema.safeParse({ id: profile.id, name: "New name" }).success).toBe(false);
    expect(customerDirectoryUpdateSchema.safeParse({ id: profile.id, name: "New name", version: directoryProfileVersion(profile), publicCode: "HACK" }).success).toBe(false);
  });
  it("only updates the current same-store owner profile and atomically records changed fields", async () => {
    const db = fixture([[{ id: "store-a", owner: "owner-a" }], [profile]]);
    const response = await updateDirectoryCustomer(db as any, "store-a", "owner-a", { id: profile.id, version: directoryProfileVersion(profile), name: "Renamed profile", phone: "+9647701234567", note: profile.note });
    expect(response.id).toBe(profile.id);
    expect(response.publicCode).toBe(profile.publicCode);
    expect(response.phone).toBe(profile.phone);
    expect(response.version).not.toBe(directoryProfileVersion(profile));
    expect(db.updates).toEqual([{ name: "Renamed profile", nameKey: "renamed profile", phone: profile.phone, phoneKey: profile.phone, note: profile.note }]);
    expect(db.audits).toEqual([expect.objectContaining({ action: "customer_profile.updated", resourceId: profile.id, storeId: "store-a", userId: "owner-a" })]);
    expect(JSON.stringify(db.audits)).not.toContain("Private note");
  });
  it("rejects a foreign profile and a stale version without any write", async () => {
    const foreign = fixture([[{ id: "store-a", owner: "owner-a" }], []]);
    await expect(updateDirectoryCustomer(foreign as any, "store-a", "owner-a", { id: "foreign", version: "old", name: "Wrong" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const stale = fixture([[{ id: "store-a", owner: "owner-a" }], [profile]]);
    await expect(updateDirectoryCustomer(stale as any, "store-a", "owner-a", { id: profile.id, version: "stale", name: "Wrong" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(foreign.updates).toEqual([]);
    expect(stale.updates).toEqual([]);
  });
  it("does not grant editing to a nonowner administrator", async () => {
    const db = fixture([[{ id: "store-a", owner: "owner-a" }]]);
    await expect(updateDirectoryCustomer(db as any, "store-a", "not-owner", { id: profile.id, version: "stale", name: "Wrong" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.updates).toEqual([]);
  });
  it("preserves an unchanged historical phone and retries the already-saved exact edit safely", async () => {
    const historical = { ...profile, phone: "Historical extension 12345678901234567890" };
    const db = fixture([[{ id: "store-a", owner: "owner-a" }], [historical]]);
    const response = await updateDirectoryCustomer(db as any, "store-a", "owner-a", { id: profile.id, version: "lost-ack-version", name: profile.name, phone: historical.phone, note: historical.note });
    expect(response.phone).toBe(historical.phone);
    expect(db.updates).toEqual([]);
    expect(db.audits).toEqual([]);
  });
});
