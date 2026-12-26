import { TRPCError } from "@trpc/server";

export type BackupRow = Record<string, unknown>;
export type PortableData = Record<string, BackupRow[] | undefined>;
const fail = (field: string): never => { throw new TRPCError({ code: "BAD_REQUEST", message: `بيانات الاستيراد غير متسقة (${field})؛ استخدم الاستعادة الكاملة للأدلة المالية ولا تعدّل التاريخ تلقائياً` }); };

/** Decimal arithmetic only; signed ledgers are deliberately NOT subject to the nonnegative row rules. */
export function backupMinor(value: unknown, field: string, fallback?: unknown): bigint {
  const v = value === undefined || value === null ? fallback : value;
  if ((typeof v !== "string" && typeof v !== "number") || !/^-?\d+(?:\.\d{1,2})?$/.test(String(v))) return fail(field);
  const negative = String(v).startsWith("-");
  const [whole, fraction = ""] = String(v).replace(/^-/, "").split(".");
  return (negative ? -1n : 1n) * (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0")));
}
function integer(value: unknown, field: string, fallback: number, min = 0): number {
  const v = value === undefined ? fallback : value;
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min) return fail(field);
  return v;
}
function nonnegative(row: BackupRow, fields: string[], table: string) {
  for (const field of fields) if (row[field] !== undefined && row[field] !== null && backupMinor(row[field], `${table}.${field}`) < 0n) fail(`${table}.${field}`);
}
function integerMoney(row: BackupRow, fields: string[], table: string) {
  for (const field of fields) if (row[field] !== undefined && row[field] !== null) {
    const amount = backupMinor(row[field], `${table}.${field}`);
    if (amount < 0n || amount % 100n !== 0n || amount > 214748364700n) fail(`${table}.${field}.INT`);
  }
}

/** Portable exports do not carry financing ledgers or cash/journal evidence. Even an existing
 * parent id is not enough to prove their source history, so no financed sale is imported here. */
export function assertPortableFinancialClosure(data: PortableData): void {
  for (const row of data.sales || []) {
    if (row.saleType !== undefined && row.saleType !== null && row.saleType !== "cash" ||
        ["linkedDebtId", "linkedInstallmentId", "linkedDeliveryId", "deliveryCompanyId"].some(key => row[key] !== undefined && row[key] !== null && row[key] !== "")) fail("sales.financialClosure");
  }
  for (const row of data.supplierPayments || []) if (["cashTransactionId", "journalEntryId"].some(key => row[key] !== undefined && row[key] !== null && row[key] !== "")) fail("supplierPayments.financialClosure");
  for (const table of ["customerPurchases", "purchasePaymentTerms"]) for (const row of data[table] || []) {
    if (["cashTransactionId", "journalEntryId", "debtId", "debtTransactionId", "reversalId"].some(key => row[key] !== undefined && row[key] !== null && row[key] !== "")) fail(`${table}.financialClosure`);
    if (table === 'customerPurchases' && ['payable','partial'].includes(String(row.settlement)) ||
        table === 'purchasePaymentTerms' && row.sourceType === 'customer' && ['credit','partial'].includes(String(row.method))) fail(`${table}.financialClosure`);
  }
}

export function assertPortableRowValues(data: PortableData): void {
  for (const [table, rows] of Object.entries(data)) {
    const ids = new Set<unknown>();
    for (const row of rows || []) {
      // Settings historically have a key primary identity rather than id.
      const id = row.id ?? (table === "settings" ? row.key : undefined);
      if (typeof id !== "string" || !id.trim() || ids.has(id)) fail(`${table}.id`);
      ids.add(id);
    }
  }
  for (const row of data.inventory || []) {
    const quantity = integer(row.quantity, "inventory.quantity", 1);
    const reserved = integer(row.reservedQuantity, "inventory.reservedQuantity", 0);
    integer(row.minQuantity === null ? undefined : row.minQuantity, "inventory.minQuantity", 0);
    if (reserved > quantity) fail("inventory.reservedQuantity");
    nonnegative(row, ["purchasePricePerUnit", "purchasePriceOriginal", "purchasePriceUSD", "purchasePriceDinar", "maintenanceCostDinar", "partsCost", "laborCost", "totalCostDinar", "salePriceDinar", "salePriceUSD", "exchangeRateAtPurchase"], "inventory");
    integerMoney(row, ["purchasePriceDinar", "maintenanceCostDinar", "partsCost", "laborCost", "totalCostDinar", "salePriceDinar", "salePriceUSD"], "inventory");
  }
  for (const row of data.supplierPurchases || []) {
    integer(row.quantity, "supplierPurchases.quantity", 1, 1);
    nonnegative(row, ["priceOriginal", "priceUSD", "priceIQD", "exchangeRateAtPurchase"], "supplierPurchases");
    integerMoney(row, ["priceIQD"], "supplierPurchases");
  }
  for (const row of data.customerPurchases || []) nonnegative(row, ["amount"], "customerPurchases");
  for (const row of data.purchasePaymentTerms || []) {
    nonnegative(row, ["totalAmount", "paidNow"], "purchasePaymentTerms");
    if (row.totalAmount !== undefined && backupMinor(row.paidNow, "purchasePaymentTerms.paidNow", 0) > backupMinor(row.totalAmount, "purchasePaymentTerms.totalAmount")) fail("purchasePaymentTerms.total/paid");
  }
  for (const row of data.saleItems || []) {
    const quantity = integer(row.quantity, "saleItems.quantity", 1, 1);
    const returned = integer(row.returnedQuantity, "saleItems.returnedQuantity", 0);
    if (returned > quantity) fail("saleItems.returnedQuantity");
    nonnegative(row, ["priceDinar", "priceUSD", "purchaseCostDinar"], "saleItems");
    integerMoney(row, ["priceDinar", "priceUSD", "purchaseCostDinar"], "saleItems");
  }
  for (const row of data.sales || []) integerMoney(row, ["totalPriceDinar", "totalPriceUSD", "subtotalDinar", "discountAmount", "discountValue", "deliveryFee"], "sales");
  for (const row of data.returns || []) {
    integer(row.quantity, "returns.quantity", 1, 1);
    integerMoney(row, ["refundAmountDinar", "refundAmountUSD"], "returns");
  }
}

/** existing facts must be loaded under the same store finance lock and transaction. */
export function assertPortableComposites(data: PortableData, existing: PortableData = {}, voidUnits: ReadonlyMap<unknown, number> = new Map()): void {
  const items = new Map([...(existing.saleItems || []), ...(data.saleItems || [])].map(row => [row.id, row]));
  const allReturns = [...(existing.returns || []), ...(data.returns || [])];
  const returned = new Map<unknown, number>(voidUnits);
  for (const row of allReturns) {
    const item = items.get(row.saleItemId);
    if (!item || item.saleId !== row.saleId) return fail("returns.saleId/saleItemId");
    const quantity = BigInt(integer(row.quantity, "returns.quantity", 1, 1));
    if (backupMinor(row.refundAmountDinar, "returns.refundAmountDinar", 0) > backupMinor(item.priceDinar, "saleItems.priceDinar", 0) * quantity || backupMinor(row.refundAmountUSD, "returns.refundAmountUSD", 0) > backupMinor(item.priceUSD, "saleItems.priceUSD", 0) * quantity) fail("returns.refund/line");
    if (row.status === undefined || row.status === "completed") returned.set(row.saleItemId,
      (returned.get(row.saleItemId) || 0) + integer(row.quantity, "returns.quantity", 1, 1));
  }
  const importedItemIds = new Set((data.saleItems || []).map(row => row.id));
  for (const [id, total] of returned) {
    const item = items.get(id)!;
    const sold = integer(item.quantity, "saleItems.quantity", 1, 1);
    if (total > sold) fail("returns.cumulativeQuantity");
    // A new return cannot update a retained item through raw insert. Only a complete
    // imported item can carry its exact returned counter; otherwise full restore is required.
    if (!importedItemIds.has(id) && (data.returns || []).some(row => row.saleItemId === id)) fail("returns.retainedItemCounter");
    if (total !== (item.returnedQuantity ?? 0)) fail("saleItems.returnedQuantity/evidence");
  }
  for (const item of data.saleItems || []) if (item.returnedQuantity !== undefined && item.returnedQuantity !== (returned.get(item.id) || 0)) fail("saleItems.returnedQuantity/evidence");
  for (const row of data.exchanges || []) {
    const original = items.get(row.originalItemId);
    const replacement = row.newItemId ? items.get(row.newItemId) : undefined;
    if (!original || original.saleId !== row.saleId || row.newItemId && (!replacement || replacement.saleId !== row.saleId)) fail("exchanges.saleId/item");
  }
  for (const sale of data.sales || []) {
    const saleItems = (data.saleItems || []).filter(item => item.saleId === sale.id);
    // Legacy minimal rows keep DB defaults. Once a priced header is supplied, the
    // complete line set and exact totals are mandatory, never guessed or rewritten.
    if (sale.totalPriceDinar === undefined && sale.totalPriceUSD === undefined && sale.subtotalDinar === undefined) continue;
    if (!saleItems.length) fail("sales.lines");
    const exchanged = new Set((data.exchanges || []).filter(row => row.saleId === sale.id && (row.status === undefined || row.status === "completed")).map(row => row.originalItemId));
    let dinar = 0n, usd = 0n;
    for (const item of saleItems.filter(item => !exchanged.has(item.id))) {
      const q = BigInt(integer(item.quantity, "saleItems.quantity", 1, 1));
      dinar += backupMinor(item.priceDinar, "saleItems.priceDinar", 0) * q;
      usd += backupMinor(item.priceUSD, "saleItems.priceUSD", 0) * q;
    }
    const discount = backupMinor(sale.discountAmount, "sales.discountAmount", 0);
    if (discount > dinar || sale.subtotalDinar !== undefined && backupMinor(sale.subtotalDinar, "sales.subtotalDinar") !== dinar ||
        sale.totalPriceDinar !== undefined && backupMinor(sale.totalPriceDinar, "sales.totalPriceDinar") !== dinar - discount ||
        sale.totalPriceUSD !== undefined && backupMinor(sale.totalPriceUSD, "sales.totalPriceUSD") !== usd) fail("sales.header/lines");
    const completed = allReturns.filter(row => row.saleId === sale.id && (row.status === undefined || row.status === "completed"));
    const refundDinar = completed.reduce((sum, row) => sum + backupMinor(row.refundAmountDinar, "returns.refundAmountDinar", 0), 0n);
    const refundUSD = completed.reduce((sum, row) => sum + backupMinor(row.refundAmountUSD, "returns.refundAmountUSD", 0), 0n);
    if (refundDinar > dinar - discount || refundUSD > usd) fail("returns.invoiceNetRefund");
  }
}
