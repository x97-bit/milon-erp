import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (relativePath: string) => readFileSync(new URL(relativePath, import.meta.url), "utf8");

describe("sales and inventory source contracts", () => {
  it("keeps the new-sale page on one server-authoritative inventory mutation", () => {
    const source = read("../client/src/pages/NewSale.tsx");
    expect(source).toContain("await addEntryAsync(data, { throwOnError: true })");
    expect(source.match(/await addEntryAsync\(/g)).toHaveLength(1);
    expect(source).not.toContain("markAsSold");
    expect(source).not.toContain("addEntry(data)");
  });

  it("retires the standalone markAsSold mutation so stale clients cannot hide remaining stock", () => {
    const source = read("./inventoryRouter.ts");
    const section = source.slice(source.indexOf("markAsSold:"), source.indexOf("markAsSold:") + 600);
    expect(section).toContain('code: "METHOD_NOT_SUPPORTED"');
    expect(section).not.toContain('.set({ status: "sold"');
  });

  it("locks and scopes inventory before sale writes and uses the same transaction for finance", () => {
    const source = read("./salesRouter.ts");
    const debtLedgerSource = read("./debtAccountLedger.ts");
    const createSection = source.slice(source.indexOf("create: protectedProcedure"), source.indexOf("// Update sale"));
    const selectedDebtSection = debtLedgerSource.slice(
      debtLedgerSource.indexOf("export async function lockSelectedReceivableDebtAccount"),
      debtLedgerSource.indexOf("/**\n * Legacy automatic reuse")
    );
    const automaticDebtSection = debtLedgerSource.slice(
      debtLedgerSource.indexOf("export async function findAndLockAutomaticReceivableDebtAccount"),
      debtLedgerSource.indexOf("export async function resolveReceivableDebtAccount")
    );
    expect(createSection).toContain('.for("update")');
    expect(createSection).toContain("eq(schema.inventory.storeId, ctx.user.storeId)");
    expect(createSection).toContain("calculateSaleInventoryDecision");
    expect(createSection).toContain("executor: tx");
    expect(createSection).toContain("soldItems");
    // Debt-account lookup/mutation must share the sale transaction but live in
    // the ledger, where identity and account lifecycle rules are centralized.
    expect(createSection).toContain("resolveReceivableDebtAccount(tx");
    expect(createSection).toContain("appendDebtIncrease(tx");
    expect(createSection).toContain("createReceivableDebtAccountWithIncrease(tx");
    expect(createSection).toContain("source: { saleId }");
    expect(debtLedgerSource).toContain(".insert(schema.debtTransactions)");
    expect(debtLedgerSource).toContain("saleId: input.source?.saleId || null");
    expect(selectedDebtSection).toContain("eq(schema.debts.storeId, input.storeId)");
    expect(selectedDebtSection).toContain('eq(schema.debts.direction, "receivable")');
    expect(selectedDebtSection).toContain('eq(schema.debts.currency, "IQD")');
    expect(selectedDebtSection).toContain('.for("update")');
    expect(selectedDebtSection).toContain("debtMatchesSourceIdentity(debt, input.source)");
    expect(automaticDebtSection).toContain("const canonicalPhone = normalizeDebtPhone(input.source.customerPhone)");
    expect(automaticDebtSection).toContain("if (!canonicalPhone) return null");
    expect(automaticDebtSection).toContain("eq(schema.debts.storeId, input.storeId)");
    expect(automaticDebtSection).toContain('.for("update")');
    expect(automaticDebtSection).toContain("if (normalizedMatches.length !== 1) return null");
    expect(automaticDebtSection).not.toContain("eq(schema.debts.customerName");
    // Locking remains comprehensive after the debt work moved out of the
    // router: inventory/delivery rows lock in the sale transaction and each
    // eligible debt-account resolution path locks before its ledger mutation.
    const saleAndLedgerLocks = [createSection, selectedDebtSection, automaticDebtSection]
      .reduce((count, section) => count + (section.match(/\.for\("update"\)/g) || []).length, 0);
    expect(saleAndLedgerLocks).toBeGreaterThanOrEqual(4);
  });

  it("subtracts maintenance reservations from the sale picker", () => {
    const routerSource = read("./inventoryRouter.ts");
    const formSource = read("../client/src/components/SalesForm.tsx");
    const balanceSource = read("../client/src/components/sales/SaleStockBalance.tsx");
    expect(routerSource).toContain("item.quantity || 0) - (item.reservedQuantity || 0");
    expect(formSource).toContain("inventoryItem?.reservedQuantity ?? 0");
    expect(balanceSource).toContain("متاح للبيع الآن");
  });

  it("renders the live stock balance in product selection and both cart layouts", () => {
    const formSource = read("../client/src/components/SalesForm.tsx");
    const balanceSource = read("../client/src/components/sales/SaleStockBalance.tsx");
    expect((formSource.match(/<SaleStockBalance/g) || []).length).toBeGreaterThanOrEqual(3);
    expect(formSource).toContain("selectedQuantitiesByInventoryId");
    expect(formSource).toContain("stockConflictItem");
    expect((formSource.match(/Boolean\(stockConflictItem\)/g) || []).length).toBeGreaterThanOrEqual(2);
    expect(balanceSource).toContain("في المخزون");
    expect(balanceSource).toContain("محدد للبيع");
    expect(balanceSource).toContain("يبقى بعد البيع");
    expect(balanceSource).toContain("محجوز للصيانة");
    expect(balanceSource).toContain('aria-live="polite"');
    expect(balanceSource).toContain("data-stock-status");
  });

  it("locks sale, sale item, return, and inventory rows before reversals", () => {
    const source = read("./returnsRouter.ts");
    expect((source.match(/\.for\("update"\)/g) || []).length).toBeGreaterThanOrEqual(4);
    expect(source).toContain("creditAmountIQD: amount");
  });

  it("multiplies unit COGS by sold quantity and excludes voided sales in every accounting view", () => {
    const source = read("./accountingRouter.ts");
    expect(source.match(/await loadAccountingItemBreakdown\(/g)).toHaveLength(4);
    const categories = read("./accountingItemCategories.ts");
    expect(categories).toContain("category.cost += number(row.purchaseCostDinar) * Math.max(0, number(row.quantity))");
    expect(categories).toContain("category.returnedCost += number(row.purchaseCostDinar) * Math.max(0, number(row.quantity))");
    expect(read("./accountingItemCategoryQuery.ts")).toContain("saleItemNotExchangedOut()");
    expect((source.match(/eq\(sales\.status, "posted"\)/g) || []).length).toBeGreaterThanOrEqual(9);
  });

  it("keeps voided invoices out of active sales and statement consumers by default while preserving an explicit audit filter", () => {
    const source = read("./salesRouter.ts");
    const listSection = source.slice(source.indexOf("list: protectedProcedure"), source.indexOf("// Get single sale by ID"));
    const register = read("./salesRegisterQuery1218.ts");
    expect(listSection).toContain('list: protectedProcedure.use(requirePermission("salesView"))');
    expect(listSection).toContain("readSalesRegisterPage1218(db, schema, storeId, input)");
    expect(listSection).toContain("const storeId = ctx.user.storeId");
    expect(register).toContain('status: z.enum(["posted", "voided", "all"]).default("posted").optional()');
    expect(register).toContain('const status = input?.status ?? "posted"');
    expect(register).toContain('if (status !== "all") conditions.push(eq(sales.status, status))');
    expect(register).toContain("const conditions: SQL[] = [eq(sales.storeId, storeId)]");
    expect((register.match(/\.where\(where\)/g) || []).length).toBe(2);
  });
});
