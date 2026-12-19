import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function source(file: string) {
  return readFileSync(resolve(process.cwd(), "server", file), "utf8");
}

function section(code: string, start: string, end: string) {
  const from = code.indexOf(start);
  const to = code.indexOf(end, from + start.length);
  return code.slice(from, to === -1 ? undefined : to);
}

describe("cross-module traceability contracts", () => {
  it("keeps every sale source and its inventory, receivable, delivery, cash, and journal effects linked", () => {
    const salesRouter = source("salesRouter.ts");
    const debtAccountLedger = source("debtAccountLedger.ts");
    const createSale = section(salesRouter, "// Create new sale", "// Update sale");
    const lockSelectedDebt = section(
      debtAccountLedger,
      "export async function lockSelectedReceivableDebtAccount",
      "/**\n * Legacy automatic reuse"
    );
    const automaticDebtReuse = section(
      debtAccountLedger,
      "export async function findAndLockAutomaticReceivableDebtAccount",
      "export async function resolveReceivableDebtAccount"
    );
    const appendDebtIncrease = section(
      debtAccountLedger,
      "export async function appendDebtIncrease",
      "/** Creates a fresh account"
    );

    // Partial sales retry only a MySQL deadlock around the same single atomic transaction.
    expect(createSale).toContain("db.transaction(callback)");
    expect(createSale).toContain("runPartialSaleTransaction(db, callback)");
    expect(createSale).toContain("await runSaleTransaction(async (tx)");
    expect(createSale).toContain("referenceType: \"sale\"");
    expect(createSale).toContain("referenceId: saleId");
    expect(createSale).toContain("linkedInstallmentId: installmentId");
    // Credit-sale receivables are delegated to the ledger so a debt movement,
    // not an inline SQL fragment, remains the source-of-truth trace.
    expect(createSale).toContain("resolveReceivableDebtAccount(tx");
    expect(createSale).toContain("appendDebtIncrease(tx");
    expect(createSale).toContain("createReceivableDebtAccountWithIncrease(tx");
    expect(createSale).toContain("source: { saleId }");
    expect(createSale).toContain("linkedDebtId: existingDebt.id");
    expect(createSale).toContain("linkedDebtId: created.debtId");
    expect(appendDebtIncrease).toContain(".insert(schema.debtTransactions)");
    expect(appendDebtIncrease).toContain("saleId: input.source?.saleId || null");
    expect(appendDebtIncrease).toContain("eq(schema.debts.storeId, input.storeId)");

    // Explicit account selection is same-store, receivable-IQD scoped, locked,
    // and identity checked. Automatic reuse remains phone-only, locked, and
    // refuses ambiguous matches rather than merging by customer name.
    expect(lockSelectedDebt).toContain("eq(schema.debts.storeId, input.storeId)");
    expect(lockSelectedDebt).toContain('eq(schema.debts.direction, "receivable")');
    expect(lockSelectedDebt).toContain('eq(schema.debts.currency, "IQD")');
    expect(lockSelectedDebt).toContain('.for("update")');
    expect(lockSelectedDebt).toContain("debtMatchesSourceIdentity(debt, input.source)");
    expect(automaticDebtReuse).toContain("const canonicalPhone = normalizeDebtPhone(input.source.customerPhone)");
    expect(automaticDebtReuse).toContain("if (!canonicalPhone) return null");
    expect(automaticDebtReuse).toContain("eq(schema.debts.storeId, input.storeId)");
    expect(automaticDebtReuse).toContain('eq(schema.debts.direction, "receivable")');
    expect(automaticDebtReuse).toContain('eq(schema.debts.currency, "IQD")');
    expect(automaticDebtReuse).toContain('.for("update")');
    expect(automaticDebtReuse).toContain("normalizeDebtPhone(debt.customerPhone) === canonicalPhone");
    expect(automaticDebtReuse).toContain("if (normalizedMatches.length !== 1) return null");
    expect(automaticDebtReuse).not.toContain("eq(schema.debts.customerName");
    expect(createSale).toContain("deliveryTransactions");
    expect(createSale).toContain("linkedDeliveryId");
    // A cash sale must reach the till: the strict helper refuses the sale when the register is closed.
    expect(createSale).toContain("requireCashTransaction");
    expect(createSale).toContain("postInstallmentReceipt");
    expect(createSale).toContain('input.paymentMethod === "cash" && input.saleType === "cash"');
    expect(createSale).toContain("addJournalEntry");
  });

  it("makes external maintenance parts, receivable/cash, journal, and reverse references traceable", () => {
    const maintenanceRouter = source("maintenanceRouter.ts");
    const complete = section(maintenanceRouter, "complete: protectedProcedure", "deliver: protectedProcedure");
    const deliver = section(maintenanceRouter, "deliver: protectedProcedure", "delete: protectedProcedure");

    expect(complete).toContain("await db.transaction");
    expect(complete).toContain("externalMaintenanceParts");
    expect(complete).toContain("inventoryMovements");
    expect(complete).toContain('referenceType: "external_maintenance"');
    expect(deliver).toContain("settleExternalMaintenanceDelivery");
    expect(maintenanceRouter).toContain("linkedDebtId");
    expect(maintenanceRouter).toContain("cashTransactionId");
    expect(maintenanceRouter).toContain("journalEntryId");
    expect(maintenanceRouter).toContain("externalMaintenanceId: input.record.id");
  });

  it("keeps card and credit repair delivery out of drawer cash flow while retaining cash and receivable traces", () => {
    const maintenanceRouter = source("maintenanceRouter.ts");
    const accountingRouter = source("accountingRouter.ts");
    const settlement = section(maintenanceRouter, "async function settleExternalMaintenanceDelivery(", "export const maintenanceRouter");
    const cashFlow = section(accountingRouter, "// Cash Flow Report", "// Receivables Report");

    // Only physical cash reaches the drawer. A card delivery still has its journal trace,
    // and a credit delivery creates a receivable instead of either being treated as cash.
    expect(maintenanceRouter).toContain('debitAmountIQD: effectivePaymentMethod === "credit" ? 0 : amount');
    expect(settlement).toContain('effectivePaymentMethod === "cash" && amount > 0');
    expect(settlement).toContain('transactionType: "maintenance_collection"');
    expect(settlement).toContain("linkedDebtId = await addExternalMaintenanceReceivable");

    // Cash flow derives solely from drawer movements, independently for inflows and outflows,
    // and each query is tenant-scoped from the authenticated context.
    expect(cashFlow).toContain(".from(schema.cashRegisterTransactions)");
    expect(cashFlow).toContain("eq(schema.cashRegisterTransactions.storeId, storeId)");
    expect(cashFlow).toContain('eq(schema.cashRegisterTransactions.direction, "in")');
    expect(cashFlow).toContain('eq(schema.cashRegisterTransactions.direction, "out")');
    expect(cashFlow).toContain("schema.cashRegisterTransactions.createdAt");
    expect(cashFlow).toContain('source: "direct" as const');
    expect(cashFlow).not.toContain("journalEntries");
    expect(cashFlow).not.toContain("externalMaintenance");
  });
});
