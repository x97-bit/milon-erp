import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { randomUUID } from "node:crypto";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";
import { businessDate } from "../shared/businessDate";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";

// This suite writes only uniquely named synthetic fixtures to the designated
// local MySQL lab. It is deliberately separate from the general DB suite.
const enabled = process.env.RUN_LOCAL_MAINTENANCE_STOCK_TEST === "1";
if (enabled) {
  assertDatabaseIntegrationEnvironment();
  const url = new URL(process.env.DATABASE_URL!);
  if (
    url.hostname !== "127.0.0.1" ||
    url.port !== "3307" ||
    url.pathname !== "/milon_att_20261021_test"
  ) {
    throw new Error(
      "Maintenance stock requires the designated local synthetic MySQL database only."
    );
  }
}

vi.mock("./infrastructure/redis", async importOriginal => {
  const actual =
    await importOriginal<typeof import("./infrastructure/redis")>();
  return {
    ...actual,
    getRedis: () => {
      throw new Error(
        "Synthetic maintenance stock lab uses memory fallback only"
      );
    },
  };
});
vi.mock("./_core/notification", () => ({
  notifyOwner: vi.fn(async () => false),
}));

const integration = enabled ? describe : describe.skip;

integration("simple-maintenance inventory stock on isolated MySQL", () => {
  let db: (typeof import("./db"))["db"];
  let schema: (typeof import("./db"))["schema"];
  let repairRouter: (typeof import("./maintenanceRouter"))["externalMaintenanceRouter"];

  const fixture = `ms-lab-${nanoid(10)}`;
  const storeId = `${fixture}-store`;
  const foreignStoreId = `${fixture}-foreign`;
  const userId = `${fixture}-owner`;
  const employeeId = `${fixture}-employee`;
  const inventoryId = `${fixture}-spare`;
  const rollbackInventoryId = `${fixture}-rollback-spare`;
  const accessoryInventoryId = `${fixture}-accessory`;
  const soldInventoryId = `${fixture}-sold`;
  const foreignInventoryId = `${fixture}-foreign-spare`;

  const context = (id = storeId) =>
    ({
      req: { socket: { remoteAddress: "127.0.0.1" } } as any,
      res: {} as any,
      // The persisted synthetic user retains the requested owner role. tRPC
      // uses store_admin as the canonical owner/session role for permission bypass.
      user: {
        userId,
        storeId: id,
        role: "store_admin",
        name: "LAB maintenance stock owner",
      },
    }) as any;
  const caller = () => repairRouter.createCaller(context());

  const intake = (
    inventoryItemId: string,
    over: Record<string, unknown> = {}
  ) => ({
    clientRequestId: randomUUID(),
    customerName: "زبون مخزون صناعي",
    deviceModel: "جهاز مخزون صناعي",
    issueDescription: "صيانة لصرف قطعة صناعية",
    privacyAcknowledged: true as const,
    pricing: {
      partSource: "inventory" as const,
      inventoryId: inventoryItemId,
      quantity: 1,
      partCharge: 25_000,
      laborCharge: 10_000,
      actualPartCost: null,
      actualLaborCost: 0,
    },
    ...over,
  });

  const ownedStoreIds = [storeId, foreignStoreId];
  const stock = async (id = inventoryId) =>
    (
      await db
        .select()
        .from(schema.inventory)
        .where(eq(schema.inventory.id, id))
        .limit(1)
    )[0];
  const records = async () =>
    db
      .select()
      .from(schema.externalMaintenance)
      .where(eq(schema.externalMaintenance.storeId, storeId));
  const financialEffects = async (id: string) => ({
    cash: await db
      .select()
      .from(schema.cashRegisterTransactions)
      .where(
        and(
          eq(schema.cashRegisterTransactions.storeId, storeId),
          eq(schema.cashRegisterTransactions.referenceId, id)
        )
      ),
    journal: await db
      .select()
      .from(schema.journalEntries)
      .where(
        and(
          eq(schema.journalEntries.storeId, storeId),
          eq(schema.journalEntries.referenceId, id)
        )
      ),
  });
  const movements = async (id: string) =>
    db
      .select()
      .from(schema.inventoryMovements)
      .where(
        and(
          eq(schema.inventoryMovements.storeId, storeId),
          eq(schema.inventoryMovements.referenceId, id),
          inArray(schema.inventoryMovements.referenceType, ["external_maintenance", "maintenance_part_return"])
        )
      );
  const ledgerCounts = async () => ({
    cash: (
      await db
        .select({ id: schema.cashRegisterTransactions.id })
        .from(schema.cashRegisterTransactions)
        .where(eq(schema.cashRegisterTransactions.storeId, storeId))
    ).length,
    journal: (
      await db
        .select({ id: schema.journalEntries.id })
        .from(schema.journalEntries)
        .where(eq(schema.journalEntries.storeId, storeId))
    ).length,
  });
  const inventoryMovements = async (inventoryItemId: string) =>
    db
      .select()
      .from(schema.inventoryMovements)
      .where(
        and(
          eq(schema.inventoryMovements.storeId, storeId),
          eq(schema.inventoryMovements.inventoryItemId, inventoryItemId)
        )
      );

  const cleanOwnedFixtures = async () => {
    if (!db) return;

    const repairs = await db
      .select({ id: schema.externalMaintenance.id })
      .from(schema.externalMaintenance)
      .where(inArray(schema.externalMaintenance.storeId, ownedStoreIds));
    const repairIds = repairs.map(row => row.id);
    if (repairIds.length) {
      await db
        .delete(schema.externalMaintenanceParts)
        .where(
          inArray(
            schema.externalMaintenanceParts.externalMaintenanceId,
            repairIds
          )
        );
      await db
        .delete(schema.externalMaintenancePhotos)
        .where(
          inArray(
            schema.externalMaintenancePhotos.externalMaintenanceId,
            repairIds
          )
        );
    }

    // Delete dependent records before their scoped parent fixtures. Every
    // predicate uses this suite's generated IDs or its generated store IDs.
    await db
      .delete(schema.inventoryMovements)
      .where(inArray(schema.inventoryMovements.storeId, ownedStoreIds));
    await db
      .delete(schema.maintenanceEvents)
      .where(inArray(schema.maintenanceEvents.storeId, ownedStoreIds));
    await db
      .delete(schema.cashRegisterTransactions)
      .where(inArray(schema.cashRegisterTransactions.storeId, ownedStoreIds));
    await db
      .delete(schema.journalEntries)
      .where(inArray(schema.journalEntries.storeId, ownedStoreIds));
    await db
      .delete(schema.journalSequences)
      .where(inArray(schema.journalSequences.storeId, ownedStoreIds));
    await db
      .delete(schema.externalMaintenance)
      .where(inArray(schema.externalMaintenance.storeId, ownedStoreIds));
    await db
      .delete(schema.cashRegisterSessions)
      .where(inArray(schema.cashRegisterSessions.storeId, ownedStoreIds));
    await db
      .delete(schema.inventory)
      .where(inArray(schema.inventory.storeId, ownedStoreIds));
    await db
      .delete(schema.auditLog)
      .where(inArray(schema.auditLog.storeId, ownedStoreIds));
    await db
      .delete(schema.users)
      .where(inArray(schema.users.openId, [userId, `${userId}-foreign`]));
    await db
      .delete(schema.hrEmployees)
      .where(
        inArray(schema.hrEmployees.id, [employeeId, `${employeeId}-foreign`])
      );
    await db
      .delete(schema.stores)
      .where(inArray(schema.stores.id, ownedStoreIds));
  };

  beforeAll(async () => {
    ({ db, schema } = await import("./db"));
    ({ externalMaintenanceRouter: repairRouter } =
      await import("./maintenanceRouter"));

    // Run an owned-fixture cleanup before setup in case an interrupted local
    // execution left only this suite's deterministic prefix behind.
    await cleanOwnedFixtures();

    await db.insert(schema.stores).values([
      {
        id: storeId,
        name: "LAB maintenance stock store",
        slug: storeId,
        ownerOpenId: userId,
      },
      {
        id: foreignStoreId,
        name: "LAB maintenance stock foreign store",
        slug: foreignStoreId,
        ownerOpenId: `${userId}-foreign`,
      },
    ]);
    await db.insert(schema.hrEmployees).values([
      {
        id: employeeId,
        storeId,
        name: "LAB maintenance stock employee",
        hireDate: businessDate(),
        status: "active",
      },
      {
        id: `${employeeId}-foreign`,
        storeId: foreignStoreId,
        name: "LAB maintenance stock foreign employee",
        hireDate: businessDate(),
        status: "active",
      },
    ]);
    await db.insert(schema.users).values([
      {
        openId: userId,
        storeId,
        employeeId,
        name: "LAB maintenance stock owner",
        displayName: "LAB maintenance stock owner",
        role: "owner",
        isActive: true,
      },
      {
        openId: `${userId}-foreign`,
        storeId: foreignStoreId,
        employeeId: `${employeeId}-foreign`,
        name: "LAB maintenance stock foreign owner",
        displayName: "LAB maintenance stock foreign owner",
        role: "owner",
        isActive: true,
      },
    ]);
    await db.insert(schema.inventory).values([
      {
        id: inventoryId,
        storeId,
        userId,
        name: "LAB spare with one available unit",
        productType: "spare_part",
        quantity: 2,
        reservedQuantity: 1,
        totalCostDinar: 9_000,
        purchasePriceDinar: 9_000,
        status: "in_stock",
      },
      {
        id: rollbackInventoryId,
        storeId,
        userId,
        name: "LAB spare for cancellation rollback",
        productType: "spare_part",
        quantity: 2,
        reservedQuantity: 1,
        totalCostDinar: 9_000,
        purchasePriceDinar: 9_000,
        status: "in_stock",
      },
      {
        id: accessoryInventoryId,
        storeId,
        userId,
        name: "LAB accessory not eligible for maintenance",
        productType: "accessory",
        quantity: 2,
        reservedQuantity: 0,
        totalCostDinar: 9_000,
        purchasePriceDinar: 9_000,
        status: "in_stock",
      },
      {
        id: soldInventoryId,
        storeId,
        userId,
        name: "LAB unavailable spare",
        productType: "spare_part",
        quantity: 2,
        reservedQuantity: 0,
        totalCostDinar: 9_000,
        purchasePriceDinar: 9_000,
        status: "sold",
      },
      {
        id: foreignInventoryId,
        storeId: foreignStoreId,
        userId: `${userId}-foreign`,
        name: "LAB foreign spare",
        productType: "spare_part",
        quantity: 2,
        reservedQuantity: 0,
        totalCostDinar: 9_000,
        purchasePriceDinar: 9_000,
        status: "in_stock",
      },
    ]);
  }, 30_000);

  afterAll(async () => {
    try {
      await cleanOwnedFixtures();
    } finally {
      // A second idempotent pass makes the ownership-only cleanup resilient if
      // a partial operation or future fixture adds an ordered dependency.
      await cleanOwnedFixtures();
    }
  }, 30_000);

  it("consumes the single unreserved unit for exactly one concurrent simple completion and writes an attributed out movement", async () => {
    const first = await caller().simpleReceive(intake(inventoryId));
    const second = await caller().simpleReceive(intake(inventoryId));
    const firstId = first.record.id;
    const secondId = second.record.id;
    expect(await financialEffects(firstId)).toEqual({ cash: [], journal: [] });
    expect(await financialEffects(secondId)).toEqual({ cash: [], journal: [] });
    await Promise.all([
      caller().simpleStart({ id: firstId }),
      caller().simpleStart({ id: secondId }),
    ]);

    const outcomes = await Promise.all(
      [firstId, secondId].map(id =>
        caller()
          .simpleComplete({ id })
          .then(
            result => ({ status: "fulfilled" as const, result }),
            error => ({ status: "rejected" as const, error })
          )
      )
    );
    const fulfilled = outcomes.filter(
      outcome => outcome.status === "fulfilled"
    );
    const rejected = outcomes.filter(outcome => outcome.status === "rejected");
    const successfulId = fulfilled[0]?.result.record.id;

    expect(
      fulfilled,
      JSON.stringify(outcomes.map(outcome => outcome.status))
    ).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(successfulId).toBeTruthy();
    expect(await stock()).toMatchObject({
      quantity: 1,
      reservedQuantity: 1,
      status: "in_stock",
    });

    const finished = (await records()).filter(
      record => record.status === "completed"
    );
    expect(finished).toHaveLength(1);
    expect(finished[0].id).toBe(successfulId);
    expect(finished[0]).toMatchObject({
      completedByUserId: userId,
      completedByEmployeeId: employeeId,
      partsCost: 9_000,
    });

    const parts = await db
      .select()
      .from(schema.externalMaintenanceParts)
      .where(
        eq(schema.externalMaintenanceParts.externalMaintenanceId, successfulId!)
      );
    expect(parts).toEqual([
      expect.objectContaining({
        inventoryId,
        quantity: 1,
        costDinar: 9_000,
      }),
    ]);

    const out = await movements(successfulId!);
    expect(out).toEqual([
      expect.objectContaining({
        inventoryItemId: inventoryId,
        movementType: "out",
        quantity: 1,
        source: "inventory",
        destination: "external_maintenance",
        referenceType: "external_maintenance",
        referenceId: successfulId,
        performedByUserId: userId,
        performedByEmployeeId: employeeId,
      }),
    ]);
    expect(await financialEffects(successfulId!)).toEqual({
      cash: [],
      journal: [],
    });
  }, 30_000);

  it("restores a consumed part once on repeated cancellation with an attributed in movement and no financial CRUD", async () => {
    const repair = await caller().simpleReceive(intake(rollbackInventoryId));
    const id = repair.record.id;
    expect(await financialEffects(id)).toEqual({ cash: [], journal: [] });
    await caller().simpleStart({ id });
    await caller().simpleComplete({ id });
    expect(await stock(rollbackInventoryId)).toMatchObject({
      quantity: 1,
      reservedQuantity: 1,
    });
    expect(await financialEffects(id)).toEqual({ cash: [], journal: [] });

    const consumedParts = await db.select().from(schema.externalMaintenanceParts)
      .where(eq(schema.externalMaintenanceParts.externalMaintenanceId, id));
    expect(consumedParts).toHaveLength(1);
    const returnedParts = consumedParts.map(part => ({ partId: part.id, quantity: part.quantity,
      confirmationReference: `LAB-physical-return-${part.id}` }));
    const beforeCancellation = { stock: await stock(rollbackInventoryId), movements: await movements(id), records: await records() };
    for (const confirmations of [undefined, [{ ...returnedParts[0], quantity: 2 }],
      [{ ...returnedParts[0], partId: "LAB-unknown-consumed-part" }], [returnedParts[0], returnedParts[0]]]) {
      await expect(caller().simpleCancel({ id, reason: "إلغاء صناعي لاختبار استعادة قطعة", returnedParts: confirmations }))
        .rejects.toMatchObject({ code: "CONFLICT" });
      expect({ stock: await stock(rollbackInventoryId), movements: await movements(id), records: await records() }).toEqual(beforeCancellation);
      expect(await financialEffects(id)).toEqual({ cash: [], journal: [] });
    }
    const cancellations = await Promise.all([
      caller().simpleCancel({ id, reason: "إلغاء صناعي لاختبار استعادة قطعة", returnedParts }),
      caller().simpleCancel({ id, reason: "إلغاء صناعي لاختبار استعادة قطعة", returnedParts }),
    ]);
    expect(
      cancellations.filter(result => result.alreadyCancelled === false)
    ).toHaveLength(1);
    expect(
      cancellations.filter(result => result.alreadyCancelled === true)
    ).toHaveLength(1);
    expect(await stock(rollbackInventoryId)).toMatchObject({
      quantity: 2,
      reservedQuantity: 1,
      status: "in_stock",
    });

    const allMovements = await movements(id);
    expect(allMovements).toHaveLength(2);
    expect(
      allMovements.filter(movement => movement.movementType === "out")
    ).toEqual([
      expect.objectContaining({
        inventoryItemId: rollbackInventoryId,
        quantity: 1,
        source: "inventory",
        destination: "external_maintenance",
        referenceType: "external_maintenance",
        referenceId: id,
        performedByUserId: userId,
        performedByEmployeeId: employeeId,
      }),
    ]);
    expect(
      allMovements.filter(movement => movement.movementType === "in")
    ).toEqual([
      expect.objectContaining({
        inventoryItemId: rollbackInventoryId,
        quantity: 1,
        source: "external_maintenance",
        destination: "inventory",
        referenceType: "maintenance_part_return",
        referenceId: id,
        performedByUserId: userId,
        performedByEmployeeId: employeeId,
        notes: `استرجاع فعلي للقطعة ${consumedParts[0].id} — ${returnedParts[0].confirmationReference}`,
      }),
    ]);
    expect(
      await db
        .select()
        .from(schema.externalMaintenanceParts)
        .where(eq(schema.externalMaintenanceParts.externalMaintenanceId, id))
    ).toEqual(consumedParts);
    expect((await records()).find(record => record.id === id)).toMatchObject({ status: "cancelled", partsCost: 9_000 });
    const cancellationEvents = await db.select().from(schema.maintenanceEvents).where(and(
      eq(schema.maintenanceEvents.storeId, storeId), eq(schema.maintenanceEvents.maintenanceId, id),
      eq(schema.maintenanceEvents.eventType, "simple_cancelled"),
    ));
    expect(cancellationEvents).toHaveLength(1);
    expect(JSON.parse(cancellationEvents[0].metadata!)).toMatchObject({ returnedParts: [
      { ...returnedParts[0], inventoryId: rollbackInventoryId, unitCostIqd: 9_000 },
    ], repairRevenueIqd: 0, diagnosticFeeIqd: 0 });
    expect(await financialEffects(id)).toEqual({ cash: [], journal: [] });
  }, 30_000);

  it("accepts available spare parts but rejects accessory receive, update, and completion without stock, movement, or journal effects", async () => {
    const accessoryBefore = await stock(accessoryInventoryId);
    const spareBefore = await stock(rollbackInventoryId);
    const ledgerBefore = await ledgerCounts();
    const recordCountBefore = (await records()).length;
    const accessoryMovementsBefore = await inventoryMovements(accessoryInventoryId);

    await expect(
      caller().simpleReceive(intake(accessoryInventoryId))
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await records()).toHaveLength(recordCountBefore);
    expect(await stock(accessoryInventoryId)).toMatchObject(accessoryBefore);
    expect(await inventoryMovements(accessoryInventoryId)).toEqual(
      accessoryMovementsBefore
    );
    expect(await ledgerCounts()).toEqual(ledgerBefore);

    const repair = await caller().simpleReceive(intake(rollbackInventoryId));
    const originalSnapshot = repair.record.workflowTemplateSnapshot;
    await expect(
      caller().simpleUpdate({
        id: repair.record.id,
        customerName: "زبون مخزون صناعي",
        deviceModel: "جهاز مخزون صناعي",
        issueDescription: "تعديل غير صالح بملحق",
        pricing: {
          ...intake(accessoryInventoryId).pricing,
          inventoryId: accessoryInventoryId,
        },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await records()).find(row => row.id === repair.record.id))
      .toMatchObject({ workflowTemplateSnapshot: originalSnapshot });

    await caller().simpleStart({ id: repair.record.id });
    const tamperedSnapshot = JSON.parse(originalSnapshot!);
    tamperedSnapshot.pricing.inventoryId = accessoryInventoryId;
    await db
      .update(schema.externalMaintenance)
      .set({ workflowTemplateSnapshot: JSON.stringify(tamperedSnapshot) })
      .where(
        and(
          eq(schema.externalMaintenance.storeId, storeId),
          eq(schema.externalMaintenance.id, repair.record.id)
        )
      );
    await expect(
      caller().simpleComplete({ id: repair.record.id })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(await stock(accessoryInventoryId)).toMatchObject(accessoryBefore);
    expect(await stock(rollbackInventoryId)).toMatchObject(spareBefore);
    expect(await inventoryMovements(accessoryInventoryId)).toEqual(
      accessoryMovementsBefore
    );
    expect(await movements(repair.record.id)).toEqual([]);
    expect(await financialEffects(repair.record.id)).toEqual({ cash: [], journal: [] });
    expect(await ledgerCounts()).toEqual(ledgerBefore);
  }, 30_000);

  it("does not offer non-in-stock or foreign parts, and rejects tampered selections at consumption without financial effects", async () => {
    const options = await caller().partInventoryOptions();
    const optionIds = options.map(option => option.id);
    expect(optionIds).toContain(rollbackInventoryId);
    expect(optionIds).not.toContain(inventoryId);
    expect(optionIds).not.toContain(accessoryInventoryId);
    expect(optionIds).not.toContain(soldInventoryId);
    expect(optionIds).not.toContain(foreignInventoryId);
    const selectedAccessoryOptions = await caller().partInventoryOptions({
      selectedId: accessoryInventoryId,
    });
    expect(selectedAccessoryOptions.map(option => option.id)).not.toContain(
      accessoryInventoryId
    );

    const beforeCount = (await records()).length;
    await expect(
      caller().simpleReceive(intake(soldInventoryId))
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller().simpleReceive(intake(foreignInventoryId))
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await records()).toHaveLength(beforeCount);
    // A valid selection can become unavailable after intake. Completion must
    // still re-check under its lock; a legacy/tampered foreign link cannot pass.
    const soldRepair = await caller().simpleReceive(
      intake(rollbackInventoryId)
    );
    const foreignRepair = await caller().simpleReceive(
      intake(rollbackInventoryId)
    );
    const foreignSnapshot = JSON.parse(
      foreignRepair.record.workflowTemplateSnapshot!
    );
    foreignSnapshot.pricing.inventoryId = foreignInventoryId;
    await db
      .update(schema.externalMaintenance)
      .set({ workflowTemplateSnapshot: JSON.stringify(foreignSnapshot) })
      .where(
        and(
          eq(schema.externalMaintenance.storeId, storeId),
          eq(schema.externalMaintenance.id, foreignRepair.record.id)
        )
      );
    await db
      .update(schema.inventory)
      .set({ status: "sold" })
      .where(
        and(
          eq(schema.inventory.storeId, storeId),
          eq(schema.inventory.id, rollbackInventoryId)
        )
      );
    expect(await financialEffects(soldRepair.record.id)).toEqual({
      cash: [],
      journal: [],
    });
    expect(await financialEffects(foreignRepair.record.id)).toEqual({
      cash: [],
      journal: [],
    });
    await Promise.all([
      caller().simpleStart({ id: soldRepair.record.id }),
      caller().simpleStart({ id: foreignRepair.record.id }),
    ]);
    await expect(
      caller().simpleComplete({ id: soldRepair.record.id })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller().simpleComplete({ id: foreignRepair.record.id })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(await stock(soldInventoryId)).toMatchObject({
      quantity: 2,
      status: "sold",
    });
    expect(await stock(rollbackInventoryId)).toMatchObject({
      quantity: 2,
      reservedQuantity: 1,
      status: "sold",
    });
    expect(await stock(foreignInventoryId)).toMatchObject({
      quantity: 2,
      storeId: foreignStoreId,
      status: "in_stock",
    });
    expect(await movements(soldRepair.record.id)).toEqual([]);
    expect(await movements(foreignRepair.record.id)).toEqual([]);
    expect(await financialEffects(soldRepair.record.id)).toEqual({
      cash: [],
      journal: [],
    });
    expect(await financialEffects(foreignRepair.record.id)).toEqual({
      cash: [],
      journal: [],
    });
  }, 30_000);

  it("restores an already-consumed historical accessory on cancellation while retaining its original movement history", async () => {
    const historicalRepairId = `${fixture}-historical-accessory`;
    const historicalPartId = `${fixture}-historical-accessory-part`;
    const historicalOutMovementId = `${fixture}-historical-accessory-out`;
    const historicalSnapshot = JSON.stringify(
      createSimpleMaintenanceSnapshot({
        partDescription: "LAB historical accessory",
        partSource: "inventory",
        inventoryId: accessoryInventoryId,
        quantity: 1,
        partCharge: 25_000,
        laborCharge: 10_000,
        actualPartCost: 9_000,
        actualLaborCost: 0,
        chargeAmount: 35_000,
      })
    );
    const ledgerBefore = await ledgerCounts();

    await db
      .update(schema.inventory)
      .set({ quantity: 0, status: "sold" })
      .where(
        and(
          eq(schema.inventory.storeId, storeId),
          eq(schema.inventory.id, accessoryInventoryId)
        )
      );
    await db.insert(schema.externalMaintenance).values({
      id: historicalRepairId,
      storeId,
      customerName: "LAB historical maintenance customer",
      deviceModel: "LAB historical maintenance device",
      issueDescription: "Historical accessory was consumed before type restriction",
      privacyAcknowledged: true,
      receivedDate: businessDate(),
      workflowTemplateSnapshot: historicalSnapshot,
      partsCost: 9_000,
      laborCost: 0,
      chargeAmount: 35_000,
      status: "completed",
      receivedByUserId: userId,
      receivedByEmployeeId: employeeId,
      completedByUserId: userId,
      completedByEmployeeId: employeeId,
    });
    await db.insert(schema.externalMaintenanceParts).values({
      id: historicalPartId,
      externalMaintenanceId: historicalRepairId,
      inventoryId: accessoryInventoryId,
      partName: "LAB historical accessory",
      quantity: 1,
      costDinar: 9_000,
    });
    await db.insert(schema.inventoryMovements).values({
      id: historicalOutMovementId,
      storeId,
      inventoryItemId: accessoryInventoryId,
      movementType: "out",
      quantity: 1,
      productName: "LAB historical accessory",
      productType: "accessory",
      source: "inventory",
      destination: "external_maintenance",
      referenceType: "external_maintenance",
      referenceId: historicalRepairId,
      performedBy: "LAB historical maintenance owner",
      performedByUserId: userId,
      performedByEmployeeId: employeeId,
      notes: "Historical accessory consumption fixture",
      movementDate: businessDate(),
    });

    await expect(
      caller().simpleCancel({
        id: historicalRepairId,
        reason: "إلغاء صيانة تاريخية لاستعادة الملحق",
        returnedParts: [{ partId: historicalPartId, quantity: 1, confirmationReference: "LAB-signed-historical-accessory-return" }],
      })
    ).resolves.toMatchObject({ alreadyCancelled: false });
    expect(await stock(accessoryInventoryId)).toMatchObject({
      quantity: 1,
      status: "in_stock",
    });
    const historicalMovements = await movements(historicalRepairId);
    expect(historicalMovements).toHaveLength(2);
    expect(historicalMovements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: historicalOutMovementId,
          movementType: "out",
          productType: "accessory",
        }),
        expect.objectContaining({
          movementType: "in",
          productType: "accessory",
          quantity: 1,
          referenceType: "maintenance_part_return",
          notes: `استرجاع فعلي للقطعة ${historicalPartId} — LAB-signed-historical-accessory-return`,
          performedByUserId: userId,
          performedByEmployeeId: employeeId,
        }),
      ])
    );
    expect(await financialEffects(historicalRepairId)).toEqual({
      cash: [],
      journal: [],
    });
    const historicalParts = await db.select().from(schema.externalMaintenanceParts)
      .where(eq(schema.externalMaintenanceParts.externalMaintenanceId, historicalRepairId));
    expect(historicalParts).toEqual([expect.objectContaining({ id: historicalPartId, inventoryId: accessoryInventoryId, quantity: 1, costDinar: 9_000 })]);
    expect(await ledgerCounts()).toEqual(ledgerBefore);
  }, 30_000);
});
