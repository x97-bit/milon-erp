import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inventoryItemSchema, saleItemUpdateSchema, supplierUpdateSchema, updateShape } from "./schemas";
import { z } from "zod";

// Zod 4 keeps `.default()` values inside `.partial()`. Before this fix every
// inventory edit carried `quantity: 1` and was refused as a direct stock change,
// every sale-line edit carried price/quantity defaults and was refused, and every
// supplier edit silently reset the preferred currency to USD.

const mocks = vi.hoisted(() => ({ queue: [] as unknown[][], select: vi.fn(), update: vi.fn(), set: vi.fn(), where: vi.fn(), insert: vi.fn(), values: vi.fn() }));
function chain(): any {
  const result: any = {};
  result.from = vi.fn(() => result); result.where = vi.fn(() => result); result.limit = vi.fn(() => Promise.resolve(mocks.queue.shift() || []));
  result.then = (resolveFn: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolveFn, reject);
  return result;
}
vi.mock("./db", () => ({
  db: { select: mocks.select, update: mocks.update, insert: mocks.insert, transaction: vi.fn(async (callback: any) => callback({ select: mocks.select, update: mocks.update, insert: mocks.insert })) },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: { inventory: { id: "id", storeId: "storeId", status: "status" }, inventoryMovements: { id: "id" }, subscriptions: { storeId: "storeId" } },
}));
vi.mock("drizzle-orm", () => ({ eq: vi.fn(), and: vi.fn(), desc: vi.fn(), sql: vi.fn(), like: vi.fn(), or: vi.fn(), inArray: vi.fn() }));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
vi.mock("./middleware/auditTrail", () => ({ auditInventoryCreate: async ({ next }: any) => next(), auditInventoryUpdate: async ({ next }: any) => next(), auditInventoryDelete: async ({ next }: any) => next() }));
const { inventoryRouter } = await import("./inventoryRouter");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" } };

describe("update schemas carry only the fields that were sent", () => {
  it("unwraps defaults but still validates sent values", () => {
    const shape = updateShape({ quantity: z.number().int().min(1).default(1), kind: z.enum(["a", "b"]).default("a"), name: z.string() });
    const schema = z.object(shape);
    expect(schema.parse({ name: "x" })).toEqual({ name: "x" });
    expect(schema.parse({})).toEqual({});
    expect(() => schema.parse({ quantity: 0 })).toThrow();
    expect(() => schema.parse({ kind: "zz" })).toThrow();
  });

  it("inventory edit with only a photo has no quantity, price or type", () => {
    const parsed = z.object(updateShape(inventoryItemSchema.shape)).parse({ imageUrl: "/manus-storage/product-images/s/1-case.jpg" });
    expect(parsed).toEqual({ imageUrl: "/manus-storage/product-images/s/1-case.jpg" });
  });

  it("sale-line edit keeps price and quantity absent and stays strict", () => {
    expect(saleItemUpdateSchema.parse({ color: "أسود" })).toEqual({ color: "أسود" });
    expect(() => saleItemUpdateSchema.parse({ color: "أسود", unknownField: 1 })).toThrow();
    expect(saleItemUpdateSchema.parse({ priceDinar: 5000 })).toEqual({ priceDinar: 5000 });
  });

  it("supplier edit no longer resets the preferred currency", () => {
    expect(supplierUpdateSchema.parse({ name: "مورد" })).toEqual({ name: "مورد" });
    expect(supplierUpdateSchema.parse({ preferredCurrency: "IQD" })).toEqual({ preferredCurrency: "IQD" });
  });
});

describe("inventory.update through the router", () => {
  beforeEach(() => {
    vi.clearAllMocks(); mocks.queue.length = 0; mocks.select.mockImplementation(chain);
    mocks.where.mockResolvedValue({ affectedRows: 1 });
    mocks.set.mockReturnValue({ where: mocks.where }); mocks.update.mockImplementation(() => ({ set: mocks.set }));
  });

  it("saves a photo on an existing product without touching stock", async () => {
    const caller = inventoryRouter.createCaller(context);
    await expect(caller.update({ id: "item-a", data: { imageUrl: "/manus-storage/product-images/s/1-case.jpg" } })).resolves.toEqual({ success: true });
    expect(mocks.set).toHaveBeenCalledWith({ imageUrl: "/manus-storage/product-images/s/1-case.jpg" });
  });

  it("saves descriptive edits without resetting prices or the product type", async () => {
    const caller = inventoryRouter.createCaller(context);
    await caller.update({ id: "item-a", data: { name: "كفر سيليكون", color: "أزرق", minQuantity: 2 } });
    const sent = mocks.set.mock.calls[0][0];
    expect(sent).toEqual({ name: "كفر سيليكون", color: "أزرق", minQuantity: 2 });
    expect(sent).not.toHaveProperty("quantity");
    expect(sent).not.toHaveProperty("salePriceDinar");
    expect(sent).not.toHaveProperty("productType");
  });

  it("still refuses a direct quantity change", async () => {
    const caller = inventoryRouter.createCaller(context);
    await expect(caller.update({ id: "item-a", data: { quantity: 9 } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

describe("edit forms wait for the server and never send fixed fields", () => {
  const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");
  it("inventory store sends no quantity and resolves after the server", () => {
    const hook = read("client/src/hooks/useInventoryStore.ts");
    const updateBlock = hook.slice(hook.indexOf("const updateItem = useCallback"), hook.indexOf("const deleteItem"));
    expect(updateBlock).toContain("updateMutation.mutateAsync(");
    expect(updateBlock).toContain("updateWithSyncMutation.mutateAsync(");
    expect(updateBlock).not.toMatch(/quantity: data\.quantity/);
    const page = read("client/src/pages/Inventory.tsx");
    expect(page).toContain("await updateItem(editingItem.id");
    expect(page).toContain("await updateItemWithSync(editingItem.id");
    expect(page).toContain("readOnly={!!editingItem}");
  });
  it("sale-line edit sends no price and keeps the dialog open on failure", () => {
    const store = read("client/src/hooks/useSalesStore.ts");
    const block = store.slice(store.indexOf("const updateItem = useCallback"), store.indexOf("const deleteEntry"));
    expect(block).toContain("await updateItemMutation.mutateAsync(");
    expect(block).not.toContain("priceDinar");
    const modal = read("client/src/components/ItemEditModal.tsx");
    expect(modal).toContain("await onSave(formData);");
    expect(modal).toContain("readOnly");
  });
});
