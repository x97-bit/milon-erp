import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { randomUUID } from "node:crypto";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";
import { businessDate } from "../shared/businessDate";
import {
  createSimpleMaintenanceSnapshot,
  readSimpleMaintenanceSnapshot,
} from "../shared/simpleMaintenance";

const enabled = process.env.RUN_LOCAL_SIMPLE_MAINTENANCE_TEST === "1";
if (enabled) {
  assertDatabaseIntegrationEnvironment();
  const url = new URL(process.env.DATABASE_URL!);
  if (
    url.hostname !== "127.0.0.1" ||
    url.port !== "3307" ||
    url.pathname !== "/milon_att_20261021_test"
  )
    throw new Error(
      "Simple maintenance requires the designated local synthetic MySQL database only."
    );
}
vi.mock("./infrastructure/redis", async importOriginal => {
  const actual =
    await importOriginal<typeof import("./infrastructure/redis")>();
  return {
    ...actual,
    getRedis: () => {
      throw new Error("Synthetic maintenance lab uses memory fallback only");
    },
  };
});
vi.mock("./_core/notification", () => ({
  notifyOwner: vi.fn(async () => false),
}));

(enabled ? describe : describe.skip)(
  "simple maintenance on isolated MySQL",
  () => {
    let db: (typeof import("./db"))["db"],
      schema: (typeof import("./db"))["schema"];
    let repairRouter: (typeof import("./maintenanceRouter"))["externalMaintenanceRouter"];
    let inventoryRouter: (typeof import("./inventoryRouter"))["inventoryRouter"];
    const storeA = `sm-lab-a-${nanoid(9)}`,
      storeB = `sm-lab-b-${nanoid(9)}`;
    const owner = `sm-owner-${nanoid(9)}`,
      supplier = `sm-supplier-${nanoid(9)}`;
    const partId = `sm-part-${nanoid(9)}`,
      purchaseId = `sm-purchase-${nanoid(9)}`;
    const context = (storeId = storeA, role = "store_admin") =>
      ({
        req: { socket: { remoteAddress: "127.0.0.1" } } as any,
        res: {} as any,
        user: { userId: owner, storeId, role, name: "LAB maintenance owner" },
      }) as any;
    const caller = () => repairRouter.createCaller(context());
    const pricing = {
      partSource: "manual" as const,
      partDescription: "شاشة اختبار",
      quantity: 1,
      partCharge: 30000,
      laborCharge: 20000,
      actualPartCost: null,
      actualLaborCost: 0,
    };
    const intake = (over: Record<string, any> = {}) => ({
      clientRequestId: randomUUID(),
      customerName: "زبون صناعي",
      deviceModel: "جهاز صناعي",
      issueDescription: "عطل صناعي",
      privacyAcknowledged: true as const,
      pricing,
      ...over,
    });
    const getRecord = async (id: string) =>
      (
        await db
          .select()
          .from(schema.externalMaintenance)
          .where(
            and(
              eq(schema.externalMaintenance.storeId, storeA),
              eq(schema.externalMaintenance.id, id)
            )
          )
      )[0];
    const stock = async () =>
      (
        await db
          .select()
          .from(schema.inventory)
          .where(eq(schema.inventory.id, partId))
      )[0].quantity;
    const effects = async (id: string) => ({
      cash: await db
        .select()
        .from(schema.cashRegisterTransactions)
        .where(
          and(
            eq(schema.cashRegisterTransactions.storeId, storeA),
            eq(schema.cashRegisterTransactions.referenceId, id)
          )
        ),
      journal: await db
        .select()
        .from(schema.journalEntries)
        .where(
          and(
            eq(schema.journalEntries.storeId, storeA),
            eq(schema.journalEntries.referenceId, id)
          )
        ),
    });

    beforeAll(async () => {
      ({ db, schema } = await import("./db"));
      ({ externalMaintenanceRouter: repairRouter } =
        await import("./maintenanceRouter"));
      ({ inventoryRouter } = await import("./inventoryRouter"));
      await db.insert(schema.stores).values([
        {
          id: storeA,
          name: "LAB simple maintenance A",
          slug: storeA,
          ownerOpenId: owner,
        },
        {
          id: storeB,
          name: "LAB simple maintenance B",
          slug: storeB,
          ownerOpenId: `${owner}-b`,
        },
      ]);
      await db
        .insert(schema.inventory)
        .values({
          id: partId,
          storeId: storeA,
          userId: owner,
          name: "قطعة صناعية",
          productType: "spare_part",
          quantity: 8,
          purchasePriceDinar: 9000,
          totalCostDinar: 9000,
          status: "in_stock",
        });
      await db
        .insert(schema.cashRegisterSessions)
        .values({
          id: `sm-till-${nanoid(9)}`,
          storeId: storeA,
          openedBy: owner,
          sessionDate: businessDate(),
          status: "open",
        });
      await db
        .insert(schema.suppliers)
        .values({
          id: supplier,
          storeId: storeA,
          name: "مورد صناعي",
          preferredCurrency: "IQD",
        });
      await db
        .insert(schema.supplierPurchases)
        .values({
          id: purchaseId,
          storeId: storeA,
          supplierId: supplier,
          purchaseDate: businessDate(),
          name: "جهاز صناعي",
          purchaseCurrency: "IQD",
          priceOriginal: "1",
          priceIQD: 1,
          status: "in_stock",
        });
    }, 30000);

    afterAll(async () => {
      if (!db) return;
      const stores = [storeA, storeB];
      const repairs = await db
        .select({ id: schema.externalMaintenance.id })
        .from(schema.externalMaintenance)
        .where(inArray(schema.externalMaintenance.storeId, stores));
      const ids = repairs.map(row => row.id);
      if (ids.length) {
        await db
          .delete(schema.externalMaintenanceParts)
          .where(
            inArray(schema.externalMaintenanceParts.externalMaintenanceId, ids)
          );
        await db
          .delete(schema.maintenanceEstimates)
          .where(
            inArray(schema.maintenanceEstimates.externalMaintenanceId, ids)
          );
        await db
          .delete(schema.maintenanceQaInspections)
          .where(
            inArray(schema.maintenanceQaInspections.externalMaintenanceId, ids)
          );
      }
      const internal = await db
        .select({ id: schema.maintenance.id })
        .from(schema.maintenance)
        .where(inArray(schema.maintenance.storeId, stores));
      if (internal.length)
        await db.delete(schema.maintenanceParts).where(
          inArray(
            schema.maintenanceParts.maintenanceId,
            internal.map(row => row.id)
          )
        );
      const debts = await db
        .select({ id: schema.debts.id })
        .from(schema.debts)
        .where(inArray(schema.debts.storeId, stores));
      if (debts.length) {
        await db.delete(schema.debtPayments).where(
          inArray(
            schema.debtPayments.debtId,
            debts.map(row => row.id)
          )
        );
        await db.delete(schema.debtTransactions).where(
          inArray(
            schema.debtTransactions.debtId,
            debts.map(row => row.id)
          )
        );
      }
      for (const name of [
        "maintenanceEvents",
        "maintenanceReceivableLocks",
        "inventoryMovements",
        "cashRegisterTransactions",
        "journalEntries",
        "journalSequences",
        "maintenance",
        "externalMaintenance",
        "debts",
        "hrNotifications",
        "auditLog",
        "trash",
        "inventory",
        "supplierPurchases",
        "suppliers",
      ] as const) {
        const table = schema[name] as any;
        await db.delete(table).where(inArray(table.storeId, stores));
      }
      await db.delete(schema.stores).where(inArray(schema.stores.id, stores));
    }, 30000);

    it("receives concurrently once with 30k+20k prices, no cash or stock, and a tenant-scoped UUID", async () => {
      const payload = intake();
      const results = await Promise.all([
        caller().simpleReceive(payload),
        caller().simpleReceive(payload),
      ]);
      expect(results[0].record.id).toBe(results[1].record.id);
      const record = await getRecord(results[0].record.id);
      expect(record).toMatchObject({
        chargeAmount: 50000,
        laborCost: 0,
        status: "received",
      });
      expect(
        readSimpleMaintenanceSnapshot(record.workflowTemplateSnapshot)
          ?.costRecorded
      ).toBe(false);
      expect(await stock()).toBe(8);
      expect(await effects(record.id)).toEqual({ cash: [], journal: [] });
      expect(
        (
          await db
            .select()
            .from(schema.maintenanceEvents)
            .where(
              and(
                eq(schema.maintenanceEvents.storeId, storeA),
                eq(schema.maintenanceEvents.maintenanceId, record.id)
              )
            )
        ).filter(row => row.eventType === "simple_received")
      ).toHaveLength(1);
      const b = await repairRouter
        .createCaller(context(storeB))
        .simpleReceive(payload);
      expect(b.record.id).not.toBe(record.id);
      await expect(
        repairRouter
          .createCaller(context(storeB))
          .simpleStart({ id: record.id })
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        caller().simpleReceive({
          ...payload,
          pricing: { ...pricing, laborCharge: 21000 },
        })
      ).rejects.toMatchObject({ code: "CONFLICT" });
    });

    it("atomically consumes quantity two once, freezes actual total cost, then collects cash once", async () => {
      const received = await caller().simpleReceive(
        intake({
          pricing: {
            ...pricing,
            partSource: "inventory",
            inventoryId: partId,
            quantity: 2,
            actualPartCost: null,
          },
        })
      );
      const id = received.record.id;
      expect(await stock()).toBe(8);
      await caller().simpleStart({ id });
      const completed = await Promise.all([
        caller().simpleComplete({ id }),
        caller().simpleComplete({ id }),
      ]);
      expect(completed[0].record.id).toBe(id);
      expect(await stock()).toBe(6);
      const record = await getRecord(id);
      expect(record).toMatchObject({
        status: "completed",
        chargeAmount: 50000,
        partsCost: 18000,
        laborCost: 0,
      });
      expect(record.qaStatus).not.toBe("passed");
      expect(record.qaInspectionId).toBeNull();
      expect(
        readSimpleMaintenanceSnapshot(record.workflowTemplateSnapshot)?.pricing
          .actualPartCost
      ).toBe(18000);
      expect(
        await db
          .select()
          .from(schema.externalMaintenanceParts)
          .where(eq(schema.externalMaintenanceParts.externalMaintenanceId, id))
      ).toHaveLength(1);
      expect(await effects(id)).toEqual({ cash: [], journal: [] });
      const deliveries = await Promise.all([
        caller().deliver({ id, paymentMethod: "cash" }),
        caller().deliver({ id, paymentMethod: "cash" }),
      ]);
      expect(deliveries[0].cashTransactionId).toBe(
        deliveries[1].cashTransactionId
      );
      const written = await effects(id);
      expect(written.cash).toHaveLength(1);
      expect(written.journal).toHaveLength(1);
      expect(written.cash[0].amountIQD).toBe(50000);
      await expect(
        caller().deliver({ id, paymentMethod: "credit" })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await stock()).toBe(6);
      await expect(
        caller().simpleCancel({ id, reason: "طلب صناعي بعد التسليم" })
      ).rejects.toMatchObject({ code: "CONFLICT" });
    });

    it("restores an inventory part once on cancellation, retains the audit, and leaves finances untouched", async () => {
      const id = (
        await caller().simpleReceive(
          intake({
            pricing: {
              ...pricing,
              partSource: "inventory",
              inventoryId: partId,
              quantity: 1,
            },
          })
        )
      ).record.id;
      await caller().simpleStart({ id });
      await caller().simpleComplete({ id });
      expect(await stock()).toBe(5);
      const consumedParts = await db.select().from(schema.externalMaintenanceParts)
        .where(eq(schema.externalMaintenanceParts.externalMaintenanceId, id));
      expect(consumedParts).toHaveLength(1);
      const returnedParts = consumedParts.map(part => ({ partId: part.id, quantity: part.quantity,
        confirmationReference: `LAB-confirmed-return-${part.id}` }));
      await expect(caller().simpleCancel({ id, reason: "إلغاء صناعي للاختبار" }))
        .rejects.toMatchObject({ code: "CONFLICT" });
      expect(await stock()).toBe(5);
      expect((await getRecord(id)).status).toBe("completed");
      const first = await caller().simpleCancel({ id, reason: "إلغاء صناعي للاختبار", returnedParts });
      const again = await caller().simpleCancel({ id, reason: "إلغاء صناعي للاختبار", returnedParts });
      expect(first.alreadyCancelled).toBe(false);
      expect(again.alreadyCancelled).toBe(true);
      expect(await stock()).toBe(6);
      expect(await getRecord(id)).toMatchObject({ status: "cancelled", partsCost: 9000,
        cancellationReason: "إلغاء صناعي للاختبار", cancelledAt: expect.any(Date) });
      expect(await db.select().from(schema.externalMaintenanceParts)
        .where(eq(schema.externalMaintenanceParts.externalMaintenanceId, id))).toEqual(consumedParts);
      const returnMovements = await db.select().from(schema.inventoryMovements).where(and(
        eq(schema.inventoryMovements.storeId, storeA), eq(schema.inventoryMovements.referenceId, id),
        eq(schema.inventoryMovements.referenceType, "maintenance_part_return"),
      ));
      expect(returnMovements).toEqual([expect.objectContaining({ inventoryItemId: partId,
        movementType: "in", quantity: 1, source: "external_maintenance", destination: "inventory" })]);
      expect(await effects(id)).toEqual({ cash: [], journal: [] });
      const events = await db
        .select()
        .from(schema.maintenanceEvents)
        .where(
          and(
            eq(schema.maintenanceEvents.storeId, storeA),
            eq(schema.maintenanceEvents.maintenanceId, id)
          )
        );
      expect(
        events.filter(row => row.eventType === "simple_cancelled")
      ).toHaveLength(1);
      expect(events.filter(row => row.eventType === "simple_completed")).toHaveLength(1);
      expect(JSON.parse(events.find(row => row.eventType === "simple_cancelled")!.metadata!))
        .toMatchObject({ returnedParts: [{ ...returnedParts[0], inventoryId: partId, unitCostIqd: 9000 }],
          repairRevenueIqd: 0, diagnosticFeeIqd: 0 });
    });

    it("delivers unknown-cost manual work as credit without fictitious profit, cash or duplicate debt", async () => {
      const id = (
        await caller().simpleReceive(intake({ customerName: "زبون آجل صناعي" }))
      ).record.id;
      await caller().simpleStart({ id });
      await caller().simpleComplete({ id });
      const first = await caller().deliver({ id, paymentMethod: "credit" });
      const again = await caller().deliver({ id, paymentMethod: "credit" });
      expect(first.linkedDebtId).toBeTruthy();
      expect(again.linkedDebtId).toBe(first.linkedDebtId);
      expect((await effects(id)).cash).toHaveLength(0);
      const debt = (
        await db
          .select()
          .from(schema.debts)
          .where(eq(schema.debts.id, first.linkedDebtId!))
      )[0];
      expect(debt.direction).toBe("receivable");
      expect(Number(debt.remainingAmount)).toBe(50000);
      const summary = await caller().profitStats();
      expect(summary.missingCostCount).toBeGreaterThan(0);
      expect(summary.totalProfit).toBeNull();
    });

    it("keeps legacy QA mandatory and does not hide legacy, null or malformed snapshots during pagination", async () => {
      const legacyId = `sm-legacy-${nanoid(9)}`;
      await db
        .insert(schema.externalMaintenance)
        .values({
          id: legacyId,
          storeId: storeA,
          customerName: "طلب سابق صناعي",
          deviceModel: "جهاز سابق",
          issueDescription: "طلب سابق",
          receivedDate: businessDate(),
          chargeAmount: 50000,
          status: "completed",
          qaStatus: "pending",
          workflowTemplateSnapshot: null,
        });
      await expect(
        caller().deliver({ id: legacyId, paymentMethod: "cash" })
      ).rejects.toThrow();
      await expect(
        caller().simpleComplete({ id: legacyId })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      const legacy = await caller().list({
        workflow: "legacy",
        page: 1,
        limit: 50,
      });
      expect(legacy.items.some(row => row.id === legacyId)).toBe(true);
      const simple = await caller().list({
        workflow: "simple",
        page: 1,
        limit: 50,
      });
      expect(simple.items.some(row => row.id === legacyId)).toBe(false);
      await db
        .update(schema.externalMaintenance)
        .set({ workflowTemplateSnapshot: "{broken-json" })
        .where(eq(schema.externalMaintenance.id, legacyId));
      expect(
        (
          await caller().list({ workflow: "legacy", page: 1, limit: 50 })
        ).items.some(row => row.id === legacyId)
      ).toBe(true);
      await expect(
        caller().simpleReceive(intake({ expectedCompletionDate: "2026-02-30" }))
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(
        repairRouter
          .createCaller(context(storeA, "user"))
          .simpleReceive(intake())
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("rejects deleting a device whose internal maintenance has a purchase link, preserving both histories and creating no trash", async () => {
      const deviceId = `sm-device-${nanoid(9)}`,
        internalId = `sm-internal-${nanoid(9)}`,
        eventId = `sm-event-${nanoid(9)}`;
      await db
        .insert(schema.inventory)
        .values({
          id: deviceId,
          storeId: storeA,
          userId: owner,
          name: "جهاز حذف صناعي",
          productType: "phone",
          quantity: 1,
          status: "in_stock",
          purchaseId: null,
        });
      await db
        .insert(schema.maintenance)
        .values({
          id: internalId,
          storeId: storeA,
          inventoryId: deviceId,
          purchaseId,
          maintenanceDate: businessDate(),
          status: "pending",
          activePurchaseId: null,
        });
      await db.insert(schema.maintenanceEvents).values([
        {
          id: eventId,
          storeId: storeA,
          maintenanceId: internalId,
          maintenanceType: "internal",
          eventType: "received",
        },
        {
          id: `${eventId}-e`,
          storeId: storeA,
          maintenanceId: internalId,
          maintenanceType: "external",
          eventType: "received",
        },
      ]);
      const deviceBefore = await db.select().from(schema.inventory).where(eq(schema.inventory.id, deviceId));
      const maintenanceBefore = await db.select().from(schema.maintenance).where(eq(schema.maintenance.id, internalId));
      const eventsBefore = await db.select().from(schema.maintenanceEvents).where(inArray(schema.maintenanceEvents.id, [eventId, `${eventId}-e`]));
      const ledgerBefore = await effects(internalId);
      await expect(inventoryRouter.createCaller(context()).deletionInfo(deviceId))
        .resolves.toMatchObject({ allowed: false, reason: "maintenance", purchaseId: null });
      await expect(inventoryRouter.createCaller(context()).delete({ id: deviceId, expectedQuantity: 1 }))
        .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(await db.select().from(schema.inventory).where(eq(schema.inventory.id, deviceId))).toEqual(deviceBefore);
      expect(
        await db
          .select()
          .from(schema.maintenance)
          .where(eq(schema.maintenance.id, internalId))
      ).toEqual(maintenanceBefore);
      expect(
        await db
          .select()
          .from(schema.maintenanceEvents)
          .where(eq(schema.maintenanceEvents.id, eventId))
      ).toHaveLength(1);
      expect(
        await db
          .select()
          .from(schema.maintenanceEvents)
          .where(eq(schema.maintenanceEvents.id, `${eventId}-e`))
      ).toHaveLength(1);
      expect(await db.select().from(schema.maintenanceEvents).where(inArray(schema.maintenanceEvents.id, [eventId, `${eventId}-e`]))).toEqual(eventsBefore);
      expect(await effects(internalId)).toEqual(ledgerBefore);
      const archived = await db
        .select()
        .from(schema.trash)
        .where(
          and(
            eq(schema.trash.storeId, storeA),
            eq(schema.trash.originalId, deviceId)
          )
        );
      expect(archived).toHaveLength(0);
    });
  }
);
