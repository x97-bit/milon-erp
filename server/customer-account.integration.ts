import { randomUUID } from "node:crypto";
import { nanoid } from "nanoid";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { businessDate } from "../shared/businessDate";

const enabled = process.env.RUN_LOCAL_CUSTOMER_ACCOUNT_TEST === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    url.hostname !== "127.0.0.1" ||
    url.port !== "3307" ||
    url.pathname !== "/milon_att_20261021_test" ||
    process.env.NODE_ENV !== "test"
  )
    throw new Error(
      "Only the dedicated local customer-account test database is permitted"
    );
}
vi.mock("./infrastructure/redis", async original => ({
  ...(await original<typeof import("./infrastructure/redis")>()),
  getRedis: () => {
    throw new Error("Synthetic account lab uses memory fallback");
  },
}));
vi.mock("./_core/notification", () => ({
  notifyOwner: vi.fn(async () => false),
}));

(enabled ? describe : describe.skip)(
  "customer account on isolated real MySQL",
  () => {
    let db: (typeof import("./db"))["db"],
      schema: (typeof import("./db"))["schema"];
    let debtRouter: (typeof import("./debtRouter"))["debtRouter"];
    let salesRouter: (typeof import("./salesRouter"))["salesRouter"];
    let repairRouter: (typeof import("./maintenanceRouter"))["externalMaintenanceRouter"];
    const storeA = `acct-lab-a-${nanoid(8)}`,
      storeB = `acct-lab-b-${nanoid(8)}`,
      owner = `acct-owner-${nanoid(8)}`;
    const usdId = `acct-usd-${nanoid(8)}`,
      iqdId = `acct-iqd-${nanoid(8)}`,
      itemId = `acct-item-${nanoid(8)}`;
    const context = (storeId = storeA) =>
      ({
        req: { socket: { remoteAddress: "127.0.0.1" } } as any,
        res: {} as any,
        user: {
          userId: owner,
          storeId,
          role: "store_admin",
          name: "LAB account owner",
        },
      }) as any;
    const caller = () => debtRouter.createCaller(context());
    const debt = async (id: string) =>
      (
        await db
          .select()
          .from(schema.debts)
          .where(and(eq(schema.debts.id, id), eq(schema.debts.storeId, storeA)))
      )[0];
    const movements = (id: string) =>
      db
        .select()
        .from(schema.debtTransactions)
        .where(eq(schema.debtTransactions.debtId, id));
    const cashRows = () =>
      db
        .select()
        .from(schema.cashRegisterTransactions)
        .where(eq(schema.cashRegisterTransactions.storeId, storeA));

    beforeAll(async () => {
      ({ db, schema } = await import("./db"));
      ({ debtRouter } = await import("./debtRouter"));
      ({ salesRouter } = await import("./salesRouter"));
      ({ externalMaintenanceRouter: repairRouter } =
        await import("./maintenanceRouter"));
      await db.insert(schema.stores).values([
        {
          id: storeA,
          name: "LAB customer account A",
          slug: storeA,
          ownerOpenId: owner,
        },
        {
          id: storeB,
          name: "LAB customer account B",
          slug: storeB,
          ownerOpenId: `${owner}-b`,
        },
      ]);
      await db.insert(schema.debts).values([
        {
          id: usdId,
          storeId: storeA,
          userId: owner,
          customerName: "زبون دولار صناعي",
          direction: "receivable",
          currency: "USD",
          totalAmount: "100.50",
          paidAmount: "20.25",
          remainingAmount: "80.25",
          status: "active",
        },
        {
          id: iqdId,
          storeId: storeA,
          userId: owner,
          customerName: "زبون دينار صناعي",
          customerPhone: "07701234567",
          direction: "receivable",
          currency: "IQD",
          totalAmount: "150.00",
          paidAmount: "150.00",
          remainingAmount: "0.00",
          status: "paid",
        },
      ]);
      await db.insert(schema.debtPayments).values([
        {
          id: `acct-old-usd-payment-${nanoid(8)}`,
          debtId: usdId,
          amount: "20.25",
          paymentDate: "2026-10-01",
          paymentMethod: "transfer",
        },
        {
          id: `acct-old-iqd-payment-${nanoid(8)}`,
          debtId: iqdId,
          amount: "150.00",
          paymentDate: "2026-10-01",
          paymentMethod: "transfer",
        },
      ]);
      await db
        .insert(schema.cashRegisterSessions)
        .values({
          id: `acct-till-${nanoid(8)}`,
          storeId: storeA,
          openedBy: owner,
          sessionDate: businessDate(),
          status: "open",
        });
      await db
        .insert(schema.inventory)
        .values({
          id: itemId,
          storeId: storeA,
          userId: owner,
          name: "جهاز صناعي",
          productType: "accessory",
          quantity: 3,
          status: "in_stock",
          purchasePriceDinar: 20,
          totalCostDinar: 20,
        });
    }, 30000);

    afterAll(async () => {
      if (!db) return;
      const stores = [storeA, storeB];
      const debtIds = (
        await db
          .select({ id: schema.debts.id })
          .from(schema.debts)
          .where(inArray(schema.debts.storeId, stores))
      ).map(row => row.id);
      const saleIds = (
        await db
          .select({ id: schema.sales.id })
          .from(schema.sales)
          .where(inArray(schema.sales.storeId, stores))
      ).map(row => row.id);
      const repairIds = (
        await db
          .select({ id: schema.externalMaintenance.id })
          .from(schema.externalMaintenance)
          .where(inArray(schema.externalMaintenance.storeId, stores))
      ).map(row => row.id);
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
          .delete(schema.maintenanceEstimates)
          .where(
            inArray(
              schema.maintenanceEstimates.externalMaintenanceId,
              repairIds
            )
          );
      }
      if (debtIds.length) {
        await db
          .delete(schema.debtPayments)
          .where(inArray(schema.debtPayments.debtId, debtIds));
        await db
          .delete(schema.debtTransactions)
          .where(inArray(schema.debtTransactions.debtId, debtIds));
      }
      if (saleIds.length)
        await db
          .delete(schema.saleItems)
          .where(inArray(schema.saleItems.saleId, saleIds));
      for (const table of [
        schema.maintenanceEvents,
        schema.maintenancePartRequests,
        schema.maintenanceReceivableLocks,
        schema.externalMaintenance,
        schema.sales,
        schema.debts,
        schema.inventoryMovements,
        schema.inventory,
        schema.cashRegisterTransactions,
        schema.cashRegisterSessions,
        schema.journalEntries,
        schema.journalSequences,
        schema.hrNotifications,
        schema.auditLog,
      ]) {
        if (table?.storeId)
          await db.delete(table).where(inArray(table.storeId, stores));
      }
      await db.delete(schema.stores).where(inArray(schema.stores.id, stores));
    }, 30000);

    it("keeps a known legacy opening, adds exact USD cents, collects once and renders a scoped period", async () => {
      const before = await caller().statement({ id: usdId });
      expect(before.openingBalance).toBe(100.5);
      expect(before.closingBalance).toBe(80.25);
      const request = {
        debtId: usdId,
        amount: 50.25,
        description: "زيادة صناعية",
        transactionDate: businessDate(),
        requestId: randomUUID(),
      };
      await caller().addTransaction(request);
      expect((await debt(usdId)).legacyOpeningTotalAmount).toBe("100.50");
      expect((await debt(usdId)).remainingAmount).toBe("130.50");
      expect(await cashRows()).toHaveLength(0);
      await caller().recordPayment({
        debtId: usdId,
        amount: 30.25,
        paymentDate: businessDate(),
        paymentMethod: "cash",
      });
      const statement = await caller().statement({
        id: usdId,
        dateFrom: businessDate(),
        dateTo: businessDate(),
      });
      expect(statement.openingBalance).toBe(80.25);
      expect(statement.rows).toHaveLength(2);
      expect(statement.closingBalance).toBe(100.25);
      expect(statement.currentBalance).toBe(100.25);
      expect(
        statement.warnings.filter(warning => warning.includes("لا يطابق"))
      ).toHaveLength(0);
      expect(await cashRows()).toHaveLength(1);
    });

    it("serializes the same request and independent increases, reopens a paid account without duplicate movements", async () => {
      const request = {
        debtId: iqdId,
        amount: 10,
        description: "طلب صناعي واحد",
        transactionDate: businessDate(),
        requestId: randomUUID(),
      };
      const attempts = await Promise.all([
        caller().addTransaction(request),
        caller().addTransaction(request),
      ]);
      expect(attempts.filter(result => result.alreadyAdded)).toHaveLength(1);
      expect(await movements(iqdId)).toHaveLength(1);
      await Promise.all([
        caller().addTransaction({
          ...request,
          amount: 15,
          requestId: randomUUID(),
        }),
        caller().addTransaction({
          ...request,
          amount: 20,
          requestId: randomUUID(),
        }),
      ]);
      const account = await debt(iqdId);
      expect(account.totalAmount).toBe("195.00");
      expect(account.legacyOpeningTotalAmount).toBe("150.00");
      expect(account.remainingAmount).toBe("45.00");
      expect(account.status).toBe("active");
      expect(await movements(iqdId)).toHaveLength(3);
      await expect(
        caller().addTransaction({ ...request, amount: 11 })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(
        debtRouter
          .createCaller(context(storeB))
          .addTransaction({ ...request, requestId: randomUUID() })
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        debtRouter.createCaller(context(storeB)).statement({ id: iqdId })
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(await cashRows()).toHaveLength(1);
    });

    it("attaches a real credit sale to the selected account, keeps stock and currency isolated", async () => {
      const before = await debt(iqdId);
      const sale = await salesRouter
        .createCaller(context())
        .create({
          sellerName: "بائع صناعي",
          customerName: before.customerName,
          customerPhone: before.customerPhone || undefined,
          saleDate: businessDate(),
          saleType: "credit",
          paymentMethod: "cash",
          warrantyDays: 0,
          existingDebtId: iqdId,
          items: [
            {
              inventoryId: itemId,
              productType: "accessory",
              name: "جهاز صناعي",
              quantity: 1,
              priceDinar: 100,
              priceUSD: 0,
            },
          ],
        });
      const savedSale = (
        await db
          .select()
          .from(schema.sales)
          .where(
            and(
              eq(schema.sales.storeId, storeA),
              eq(schema.sales.invoiceNumber, sale.invoiceNumber)
            )
          )
      )[0];
      expect(savedSale.linkedDebtId).toBe(iqdId);
      expect(
        (await movements(iqdId)).filter(row => row.saleId === savedSale.id)
      ).toHaveLength(1);
      expect((await debt(iqdId)).totalAmount).toBe("295.00");
      expect(
        (
          await db
            .select()
            .from(schema.inventory)
            .where(eq(schema.inventory.id, itemId))
        )[0].quantity
      ).toBe(2);
      await expect(
        salesRouter
          .createCaller(context())
          .create({
            sellerName: "بائع صناعي",
            customerName: "زبون دولار صناعي",
            saleDate: businessDate(),
            saleType: "credit",
            paymentMethod: "cash",
            warrantyDays: 0,
            existingDebtId: usdId,
            items: [
              {
                inventoryId: itemId,
                productType: "accessory",
                name: "جهاز صناعي",
                quantity: 1,
                priceDinar: 100,
                priceUSD: 0,
              },
            ],
          })
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(
        (
          await db
            .select()
            .from(schema.inventory)
            .where(eq(schema.inventory.id, itemId))
        )[0].quantity
      ).toBe(2);
      expect(await cashRows()).toHaveLength(1);
    });

    it("adds simple maintenance credit to the same account with its repair source and no cash collection", async () => {
      const repair = await repairRouter
        .createCaller(context())
        .simpleReceive({
          clientRequestId: randomUUID(),
          customerName: "زبون دينار صناعي",
          customerPhone: "07701234567",
          deviceModel: "جهاز صناعي",
          issueDescription: "عطل صناعي",
          privacyAcknowledged: true,
          pricing: {
            partSource: "manual",
            partDescription: "قطعة صناعية",
            quantity: 1,
            partCharge: 30,
            laborCharge: 20,
            actualPartCost: 10,
            actualLaborCost: 0,
          },
        });
      await repairRouter
        .createCaller(context())
        .simpleStart({ id: repair.record.id });
      await repairRouter
        .createCaller(context())
        .simpleComplete({ id: repair.record.id });
      await repairRouter
        .createCaller(context())
        .deliver({
          id: repair.record.id,
          paymentMethod: "credit",
          existingDebtId: iqdId,
        });
      expect((await debt(iqdId)).totalAmount).toBe("345.00");
      expect(
        (await movements(iqdId)).filter(
          row => row.externalMaintenanceId === repair.record.id
        )
      ).toHaveLength(1);
      expect(await cashRows()).toHaveLength(1);
      const statement = await caller().statement({ id: iqdId });
      expect(statement.currentBalance).toBe(195);
      expect(statement.closingBalance).toBe(195);
      expect(statement.rows).toHaveLength(6);
      expect(
        statement.warnings.filter(warning => warning.includes("لا يطابق"))
      ).toHaveLength(0);
    });
  }
);
