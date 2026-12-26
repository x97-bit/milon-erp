import {rem24InventoryLedger} from "../drizzle/rem24inventory";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Exercise the actual restoration helper without opening the application DB.
vi.mock("./db", async () => ({ schema: await import("../drizzle/schema") }));
import { schema } from "./db";
import { restoreConfirmedMaintenanceParts } from "./maintenanceUnrepairedReturn";

const ctx = { user: { storeId: "store-a", userId: "owner-a", name: "Owner" } };
const actor = { userId: "owner-a", employeeId: "employee-a" };
const repair = { id: "repair-a", chargeAmount: 30000, partsCost: 14000 };
const part = { id: "consumed-a", inventoryId: "stock-a", partName: "Historical accessory", quantity: 2, costDinar: 7000 };
const confirmation = { partId: part.id, quantity: part.quantity, confirmationReference: "signed-return-a" };
const stock = { id: "stock-a", storeId: "store-a", productType: "accessory", status: "sold", quantity: 0, reservedQuantity: 0, purchasePriceDinar: 7000 };
const writes: Array<{ table: any; kind: string; value: any }> = [];
const locks: string[] = [];
function executor(inventory: any) {
  const tx: any = {
    select: vi.fn(() => {
      const chain: any = {
        from: vi.fn(() => chain), where: vi.fn(() => chain), limit: vi.fn(() => chain),
        for: vi.fn((mode: string) => { locks.push(mode); return Promise.resolve(inventory ? [inventory] : []); }),
      };
      return chain;
    }),
    update: vi.fn((table: any) => ({ set: (value: any) => ({ where: async () => { writes.push({ table, kind: "update", value }); } }) })),
    insert: vi.fn((table: any) => ({ values: async (value: any) => { writes.push({ table, kind: "insert", value }); } })),
  };
  return tx;
}
beforeEach(() => { vi.clearAllMocks(); writes.length = 0; locks.length = 0; });

describe("V3 confirmed historical maintenance-part returns", () => {
  it("restores only the original accessory row with one attributed physical-return movement and retained cost proof", async () => {
    const originalPart = structuredClone(part), originalRepair = structuredClone(repair), originalStock = structuredClone(stock);
    const tx = executor(stock);
    const returned = await restoreConfirmedMaintenanceParts(tx, ctx, repair, actor, [part], [confirmation]);
    expect(returned).toEqual([{ partId: part.id, inventoryId: stock.id, quantity: 2, unitCostIqd: 7000, confirmationReference: "signed-return-a" }]);
    expect(locks).toEqual(["update"]);
    expect(writes).toHaveLength(3);
    expect(writes[2].table).toBe(rem24InventoryLedger);
    expect(writes[2]).toMatchObject({kind:'insert',value:{eventType:'in',sourceDocument:'repair-a',sourceType:'maintenance_part_return',storeId:'store-a',postingId:writes[1].value.id}});
    expect(writes[0]).toEqual({ table: schema.inventory, kind: "update", value: { quantity: 2, status: "in_stock" } });
    expect(writes[1]).toMatchObject({ table: schema.inventoryMovements, kind: "insert", value: {
      storeId: "store-a", inventoryItemId: "stock-a", productType: "accessory", movementType: "in", quantity: 2,
      source: "external_maintenance", destination: "inventory", referenceType: "maintenance_part_return", referenceId: "repair-a",
      performedByUserId: "owner-a", performedByEmployeeId: "employee-a", notes: "استرجاع فعلي للقطعة consumed-a — signed-return-a",
    } });
    expect(part).toEqual(originalPart); expect(repair).toEqual(originalRepair); expect(stock).toEqual(originalStock);
    expect(writes.every(write => [schema.inventory, schema.inventoryMovements, rem24InventoryLedger].includes(write.table))).toBe(true);
  });
  it.each([undefined, [], [{ ...confirmation, quantity: 1 }], [{ ...confirmation, partId: "unknown" }], [confirmation, confirmation]])("requires complete physical proof even for an old accessory (%j)", async confirmations => {
    const tx = executor(stock);
    await expect(restoreConfirmedMaintenanceParts(tx, ctx, repair, actor, [part], confirmations)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(tx.select).not.toHaveBeenCalled(); expect(writes).toEqual([]);
  });
  it.each([
    { productType: "phone" }, { productType: "unknown" }, { status: "in_maintenance" },
    { quantity: -1 }, { quantity: 0.5 }, { reservedQuantity: 1 }, { quantity: 2147483647 },
  ])("does not use historical compatibility to bypass inventory safety (%j)", async changes => {
    await expect(restoreConfirmedMaintenanceParts(executor({ ...stock, ...changes }), ctx, repair, actor, [part], [confirmation])).rejects.toMatchObject({ code: "CONFLICT" });
    expect(writes).toEqual([]);
  });
  it("fails with the missing-stock contract and never creates a substitute row", async () => {
    await expect(restoreConfirmedMaintenanceParts(executor(null), ctx, repair, actor, [part], [confirmation])).rejects.toMatchObject({ code: "CONFLICT", message: "قطعة الاستعادة مفقودة من المتجر؛ لم يتغير الإلغاء" });
    expect(writes).toEqual([]);
  });
  it("restores duplicate-stock consumption once in aggregate while proving each consumed row", async () => {
    const second = { ...part, id: "consumed-b", quantity: 1 };
    const tx = executor(stock);
    const returned = await restoreConfirmedMaintenanceParts(tx, ctx, repair, actor, [part, second], [confirmation, { ...confirmation, partId: second.id, quantity: 1, confirmationReference: "signed-return-b" }]);
    expect(tx.select).toHaveBeenCalledTimes(1);
    expect(writes.filter(write => write.table === schema.inventory)).toEqual([{ table: schema.inventory, kind: "update", value: { quantity: 3, status: "in_stock" } }]);
    expect(writes.filter(write => write.table === schema.inventoryMovements)).toHaveLength(2);
    expect(returned.map(value => value.partId)).toEqual(["consumed-a", "consumed-b"]);
  });
});
