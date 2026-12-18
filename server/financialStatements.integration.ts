import { describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";
const enabled = process.env.RUN_LOCAL_STATEMENT_TEST === "1";
if (enabled) {
  assertDatabaseIntegrationEnvironment();
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== "127.0.0.1" || url.port !== "3307" || url.pathname !== "/milon_att_20261021_test") throw new Error("Statements require the dedicated local synthetic MySQL database");
}
vi.mock("./infrastructure/redis", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./infrastructure/redis")>();
  return { ...actual, getRedis: () => { throw new Error("Redis disabled for isolated statement tests; memory only"); } };
});
(enabled ? describe : describe.skip)("read-only financial statements on isolated MySQL", () => {
  it("reads payable USD cents and installment first payments without double counting, filters by day, and refuses another store", async () => {
    const { db, schema } = await import("./db");
    const { debtRouter } = await import("./debtRouter");
    const { installmentsInlineRouter } = await import("./installmentsInlineRouter");
    const storeId = `statement-${nanoid(12)}`;
    const debtId = `debt-${nanoid(12)}`, contractId = `inst-${nanoid(12)}`;
    const userId = `lab-${nanoid(12)}`;
    await db.insert(schema.stores).values({ id: storeId, name: "LAB statement store", slug: storeId, ownerOpenId: userId, phone: "LAB", address: "Synthetic lab" });
    try {
      await db.insert(schema.debts).values({ id: debtId, storeId, userId, customerName: "LAB creditor", direction: "payable", currency: "USD", totalAmount: "150.50", paidAmount: "20.25", remainingAmount: "130.25", status: "active", createdAt: new Date("2026-10-01T07:00:00Z") });
      await db.insert(schema.debtTransactions).values([
        { id: `p-${nanoid()}`, debtId, type: "purchase", amount: "100.50", description: "LAB initial", transactionDate: "2026-10-01" },
        { id: `a-${nanoid()}`, debtId, type: "purchase", amount: "50.00", description: "LAB additional", transactionDate: "2026-10-03" },
      ]);
      await db.insert(schema.debtPayments).values({ id: `dp-${nanoid()}`, debtId, amount: "20.25", paymentDate: "2026-10-02", paymentMethod: "transfer" });
      await db.insert(schema.installments).values({ id: contractId, storeId, userId, customerName: "LAB installment", itemDescription: "Synthetic phone", currency: "IQD", totalPrice: "600000", downPayment: "100000", paidAmount: "200000", remainingAmount: "400000", monthlyPayment: "100000", numberOfMonths: 5, paidMonths: 1, startDate: "2026-10-01", nextPaymentDate: "2026-11-01" });
      await db.insert(schema.installmentPayments).values([
        { id: `ip0-${nanoid()}`, installmentId: contractId, amount: "100000", paymentDate: "2026-10-01", monthNumber: 0, paymentMethod: "cash", notes: "دفعة أولى" },
        { id: `ip1-${nanoid()}`, installmentId: contractId, amount: "100000", paymentDate: "2026-10-02", monthNumber: 1, paymentMethod: "transfer" },
      ]);
      const context = { req: {} as any, res: {} as any, user: { userId, storeId, role: "store_admin" as const, name: "LAB owner" } };
      const debtCaller = debtRouter.createCaller(context), installmentCaller = installmentsInlineRouter.createCaller(context);
      const snapshot = async () => ({ debts: await db.select().from(schema.debts).where(eq(schema.debts.id, debtId)), payments: await db.select().from(schema.debtPayments).where(eq(schema.debtPayments.debtId, debtId)), transactions: await db.select().from(schema.debtTransactions).where(eq(schema.debtTransactions.debtId, debtId)), installments: await db.select().from(schema.installments).where(eq(schema.installments.id, contractId)), installmentPayments: await db.select().from(schema.installmentPayments).where(eq(schema.installmentPayments.installmentId, contractId)) });
      const before = await snapshot();
      const debt = await debtCaller.statement({ id: debtId });
      expect(debt).toMatchObject({ kind: "debt", currency: "USD", direction: "payable", openingBalance: 0, periodIncreases: 150.5, periodDecreases: 20.25, closingBalance: 130.25, currentBalance: 130.25, storeName: "LAB statement store" });
      expect(debt.rows).toHaveLength(3);
      expect(debt.warnings).toEqual([]);
      const period = await debtCaller.statement({ id: debtId, dateFrom: "2026-10-02", dateTo: "2026-10-02" });
      expect(period).toMatchObject({ openingBalance: 100.5, periodIncreases: 0, periodDecreases: 20.25, closingBalance: 80.25, currentBalance: 130.25 });
      expect(period.rows).toHaveLength(1);
      const contract = await installmentCaller.statement({ id: contractId });
      expect(contract).toMatchObject({ kind: "installment", currency: "IQD", openingBalance: 0, periodIncreases: 600000, periodDecreases: 200000, closingBalance: 400000, currentBalance: 400000 });
      expect(contract.rows.filter(row => row.decrease === 100000)).toHaveLength(2);
      expect(contract.schedule?.downPayment).toBe(100000);
      const alien = { ...context, user: { ...context.user, storeId: `other-${storeId}` } };
      await expect(debtRouter.createCaller(alien).statement({ id: debtId })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(installmentsInlineRouter.createCaller(alien).statement({ id: contractId })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(debtCaller.statement({ id: debtId, dateFrom: "2026-02-30" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(await snapshot()).toEqual(before);
    } finally {
      await db.delete(schema.installmentPayments).where(eq(schema.installmentPayments.installmentId, contractId));
      await db.delete(schema.installmentTransactions).where(eq(schema.installmentTransactions.installmentId, contractId));
      await db.delete(schema.installments).where(and(eq(schema.installments.id, contractId), eq(schema.installments.storeId, storeId)));
      await db.delete(schema.debtPayments).where(eq(schema.debtPayments.debtId, debtId));
      await db.delete(schema.debtTransactions).where(eq(schema.debtTransactions.debtId, debtId));
      await db.delete(schema.debts).where(and(eq(schema.debts.id, debtId), eq(schema.debts.storeId, storeId)));
      await db.delete(schema.stores).where(eq(schema.stores.id, storeId));
    }
  }, 30_000);
});
