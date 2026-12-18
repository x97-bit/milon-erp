import { describe, expect, it } from "vitest";
import { businessDate } from "../shared/businessDate";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

const enabled = process.env.RUN_LOCAL_FINANCIAL_RACE === "1";
if (enabled) {
  assertDatabaseIntegrationEnvironment();
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== "127.0.0.1" || url.port !== "3307" || url.pathname !== "/milon_current_test") {
    throw new Error("Debt concurrency tests require the dedicated local synthetic MySQL database.");
  }
}

(enabled ? describe : describe.skip)("debt collections on isolated MySQL 8", () => {
  it("accepts only one full-balance payment, with exactly one cash and journal posting", async () => {
    const { db, schema } = await import("./db");
    const { debtRouter } = await import("./debtRouter");
    const storeId = `debt-race-${nanoid(12)}`;
    const userId = `debt-owner-${nanoid(8)}`;
    const debtId = `debt-race-${nanoid(12)}`;
    const sessionId = `debt-cash-${nanoid(12)}`;
    const date = businessDate();
    await db.insert(schema.debts).values({
      id: debtId, storeId, userId, customerName: "LAB customer", currency: "IQD",
      totalAmount: "10000.00", paidAmount: "0.00", remainingAmount: "10000.00", status: "active",
    });
    await db.insert(schema.cashRegisterSessions).values({
      id: sessionId, storeId, sessionDate: date, openedBy: "LAB", status: "open", openingBalanceIQD: 0,
    });
    const caller = debtRouter.createCaller({
      req: {} as any, res: {} as any,
      user: { userId, storeId, role: "store_admin", name: "LAB owner" },
    });
    const input = { debtId, amount: 10_000, paymentDate: date, paymentMethod: "cash" };
    const outcomes = await Promise.allSettled([caller.recordPayment(input), caller.recordPayment(input)]);
    expect(outcomes.filter((item) => item.status === "fulfilled"), JSON.stringify(outcomes.map((o) => o.status === "rejected" ? String(o.reason?.message ?? o.reason) : "fulfilled"))).toHaveLength(1);
    expect(outcomes.filter((item) => item.status === "rejected")).toHaveLength(1);
    const [debt] = await db.select().from(schema.debts).where(eq(schema.debts.id, debtId));
    const payments = await db.select().from(schema.debtPayments).where(eq(schema.debtPayments.debtId, debtId));
    const cash = await db.select().from(schema.cashRegisterTransactions)
      .where(and(eq(schema.cashRegisterTransactions.storeId, storeId), eq(schema.cashRegisterTransactions.referenceType, "debt_payment")));
    const journal = await db.select().from(schema.journalEntries)
      .where(and(eq(schema.journalEntries.storeId, storeId), eq(schema.journalEntries.referenceType, "debt_payment")));
    expect(debt.status).toBe("paid");
    expect(debt.paidAmount).toBe("10000.00");
    expect(debt.remainingAmount).toBe("0.00");
    expect(payments).toHaveLength(1);
    expect(cash).toHaveLength(1);
    expect(cash[0].amountIQD).toBe(10_000);
    expect(journal).toHaveLength(1);
    expect(journal[0].debitAmountIQD).toBe(10_000);
  }, 25_000);

  it("retains both concurrent debt additions without losing either balance change", async () => {
    const { db, schema } = await import("./db");
    const { debtRouter } = await import("./debtRouter");
    const storeId = `debt-add-${nanoid(12)}`;
    const userId = `debt-owner-${nanoid(8)}`;
    const debtId = `debt-add-${nanoid(12)}`;
    const date = businessDate();
    await db.insert(schema.debts).values({
      id: debtId, storeId, userId, customerName: "LAB customer", currency: "IQD",
      totalAmount: "1000.00", paidAmount: "0.00", remainingAmount: "1000.00", status: "active",
    });
    const caller = debtRouter.createCaller({
      req: {} as any, res: {} as any,
      user: { userId, storeId, role: "store_admin", name: "LAB owner" },
    });
    const input = { debtId, amount: 500, transactionDate: date, description: "LAB additional purchase" };
    const outcomes = await Promise.allSettled([caller.addTransaction(input), caller.addTransaction(input)]);
    expect(outcomes.map((o) => o.status)).toEqual(["fulfilled", "fulfilled"]);
    const [debt] = await db.select().from(schema.debts).where(eq(schema.debts.id, debtId));
    const additions = await db.select().from(schema.debtTransactions).where(eq(schema.debtTransactions.debtId, debtId));
    expect(debt.totalAmount).toBe("2000.00");
    expect(debt.remainingAmount).toBe("2000.00");
    expect(additions).toHaveLength(2);
  }, 25_000);

  it("repays a debt we owe (علينا) as money out, and only accounting managers may pay it", async () => {
    const { db, schema } = await import("./db");
    const { debtRouter } = await import("./debtRouter");
    const storeId = `debt-pay-${nanoid(12)}`;
    const ownerId = `debt-owner-${nanoid(8)}`;
    const employeeId = `debt-emp-${nanoid(8)}`;
    const sessionId = `debt-cash-${nanoid(12)}`;
    const date = businessDate();
    await db.insert(schema.cashRegisterSessions).values({
      id: sessionId, storeId, sessionDate: date, openedBy: "LAB", status: "open", openingBalanceIQD: 500_000,
    });
    await db.insert(schema.userPermissions).values({
      id: `perm-${nanoid(10)}`, userId: employeeId, debtsView: true, debtsManage: true, accountingManage: false,
    });
    const owner = debtRouter.createCaller({ req: {} as any, res: {} as any, user: { userId: ownerId, storeId, role: "store_admin", name: "LAB owner" } });
    const employee = debtRouter.createCaller({ req: {} as any, res: {} as any, user: { userId: employeeId, storeId, role: "user", name: "LAB employee" } });

    const payable = await owner.create({ direction: "payable", customerName: "LAB creditor shop", currency: "IQD", totalAmount: 300_000 });
    const receivable = await owner.create({ customerName: "LAB customer", currency: "IQD", totalAmount: 80_000 });
    expect(payable.direction).toBe("payable");
    expect(receivable.direction).toBe("receivable");

    // Recording a debt moves no money.
    const before = await db.select().from(schema.cashRegisterTransactions).where(eq(schema.cashRegisterTransactions.storeId, storeId));
    expect(before).toHaveLength(0);

    // An employee who manages debts but not accounts cannot take money out...
    await expect(employee.recordPayment({ debtId: payable.id, amount: 100_000, paymentDate: date, paymentMethod: "cash" }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    // ...but can still collect a debt owed to us.
    await employee.recordPayment({ debtId: receivable.id, amount: 30_000, paymentDate: date, paymentMethod: "cash" });

    const paid = await owner.recordPayment({ debtId: payable.id, amount: 120_000, paymentDate: date, paymentMethod: "cash" });
    expect(paid.direction).toBe("payable");

    const [row] = await db.select().from(schema.debts).where(eq(schema.debts.id, payable.id));
    expect(row.direction).toBe("payable");
    expect(row.paidAmount).toBe("120000.00");
    expect(row.remainingAmount).toBe("180000.00");

    const cash = await db.select().from(schema.cashRegisterTransactions)
      .where(and(eq(schema.cashRegisterTransactions.storeId, storeId), eq(schema.cashRegisterTransactions.referenceType, "debt_payment")));
    const out = cash.filter((c) => c.direction === "out");
    const incoming = cash.filter((c) => c.direction === "in");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ transactionType: "debt_repayment", amountIQD: 120_000 });
    expect(incoming).toHaveLength(1);
    expect(incoming[0]).toMatchObject({ transactionType: "debt_collection", amountIQD: 30_000 });

    const journal = await db.select().from(schema.journalEntries)
      .where(and(eq(schema.journalEntries.storeId, storeId), eq(schema.journalEntries.referenceType, "debt_payment")));
    expect(journal.find((j) => j.entryType === "debt_repayment")).toMatchObject({ creditAmountIQD: 120_000, debitAmountIQD: 0 });
    expect(journal.find((j) => j.entryType === "debt_collection")).toMatchObject({ debitAmountIQD: 30_000, creditAmountIQD: 0 });

    // Stats keep the flat fields as "owed to us" and add each side and the net.
    const stats = await owner.stats();
    expect(stats.remainingIQD).toBe(50_000);
    expect(stats.totalDebts).toBe(1);
    expect(stats.receivable.remainingIQD).toBe(50_000);
    expect(stats.payable.remainingIQD).toBe(180_000);
    expect(stats.netIQD).toBe(-130_000);
    expect(stats.allRecords).toBe(2);
  }, 25_000);
});
