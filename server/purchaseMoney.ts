import { TRPCError } from "@trpc/server";
/**
 * Purchase and supplier-payment money validation.
 * IQD amounts are whole dinars stored in INT / DECIMAL(…,2) columns; USD amounts are exact cents.
 * Anything the column would silently round, truncate or overflow is rejected instead of being persisted.
 * IQD and USD stay separate: no conversion happens here.
 */
export const PURCHASE_INT_MAX = 2_147_483_647;
/** DECIMAL(12,2) holds at most 10 integer digits (purchase totals, supplier balances, original-currency prices). */
export const PURCHASE_DECIMAL_MAX = 9_999_999_999.99;
/** DECIMAL(10,2) holds at most 8 integer digits: the persisted USD price, inventory USD cost and payment USD columns. */
export const PURCHASE_USD_COLUMN_MAX = 99_999_999.99;
export type PurchaseMoneyCurrency = "IQD" | "USD";

function fail(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

/** True when the value is an exact multiple of the currency's smallest unit (1 IQD, 0.01 USD). */
export function isExactMoney(amount: number, currency: PurchaseMoneyCurrency): boolean {
  if (!Number.isFinite(amount)) return false;
  if (currency === "IQD") return Number.isInteger(amount);
  // No tolerance: the number must be exactly the value its two-decimal rendering parses back to (1.15 passes, 1.0000001 and 1.005 do not).
  return Number(amount.toFixed(2)) === amount;
}

/** Validates one monetary amount (unit price, total or payment) for its currency. */
export function assertPurchaseMoney(amount: number, currency: PurchaseMoneyCurrency, label = "المبلغ"): void {
  if (!Number.isFinite(amount) || amount < 0) fail(`${label} غير صالح`);
  if (!isExactMoney(amount, currency)) {
    fail(currency === "IQD" ? `${label} بالدينار يجب أن يكون رقماً صحيحاً` : `${label} بالدولار يجب ألا يتجاوز منزلتين عشريتين`);
  }
  if (amount > PURCHASE_DECIMAL_MAX) fail(`${label} أكبر من الحد المسموح`);
  if (currency === "USD" && amount > PURCHASE_USD_COLUMN_MAX) fail(`${label} بالدولار أكبر من الحد المسموح`);
}
/** USD totals are stored in DECIMAL(12,2) (the supplier balance and payment terms), unit prices in DECIMAL(10,2). */
function assertUsdTotal(total: number): void {
  if (!isExactMoney(total, "USD") || total > PURCHASE_DECIMAL_MAX) fail("إجمالي الشراء بالدولار أكبر من الحد المسموح أو غير دقيق");
}

/** Validates a unit price and the extended total (price x quantity) the purchase will record. */
export function assertPurchaseUnitAndTotal(unitPrice: number, quantity: number, currency: PurchaseMoneyCurrency): void {
  assertPurchaseMoney(unitPrice, currency, "سعر الوحدة");
  const total = unitPrice * quantity;
  if (currency === "USD") assertUsdTotal(Math.round(total * 100) / 100);
  else assertPurchaseMoney(total, currency, "إجمالي الشراء");
  if (currency === "IQD" && total > PURCHASE_INT_MAX) fail("إجمالي الشراء بالدينار أكبر من الحد المسموح");
}
/** The IQD cost derived from a USD price x rate is written to an INT column; refuse anything that would not fit. */
export function assertDerivedIqdCost(costDinar: number, label = "التكلفة بالدينار المحسوبة من سعر الصرف"): void {
  if (!Number.isSafeInteger(costDinar) || costDinar < 0 || costDinar > PURCHASE_INT_MAX) fail(`${label} خارج النطاق المسموح`);
}
/** A supplier balance after a purchase must still fit its column (INT for IQD, DECIMAL(12,2) for USD). */
export function assertSupplierBalanceFits(current: unknown, added: number, currency: PurchaseMoneyCurrency): void {
  const next = Number(current || 0) + added;
  const limit = currency === "IQD" ? PURCHASE_INT_MAX : PURCHASE_DECIMAL_MAX;
  if (!Number.isFinite(next) || next > limit) fail("رصيد المورد الناتج أكبر من الحد المسموح");
}

/** Preset sale prices are stored in INT columns (the USD preset is whole dollars until the DECIMAL migration). */
export function assertWholeSalePrice(amount: number | undefined, label: string): void {
  if (amount === undefined) return;
  if (!Number.isFinite(amount) || amount < 0 || !Number.isInteger(amount) || amount > PURCHASE_INT_MAX) {
    fail(`${label} يجب أن يكون عدداً صحيحاً ضمن النطاق المسموح`);
  }
}
type InventoryMoneyFields = {
  purchaseCurrency?: string; purchasePricePerUnit?: number; purchasePriceDinar?: number; purchasePriceUSD?: number;
  salePriceDinar?: number; salePriceUSD?: number;
};
/**
 * A standalone inventory row stores whole-dinar costs and prices in INT columns and USD costs in DECIMAL(…,2).
 * Anything those columns would silently round (a fraction into INT, a sub-cent USD value) is refused up front.
 * The per-unit price follows the item's own purchase currency; IQD and USD are never converted here.
 */
export function assertInventoryCreateMoney(item: InventoryMoneyFields): void {
  if (item.purchasePriceDinar !== undefined) assertPurchaseMoney(item.purchasePriceDinar, "IQD", "تكلفة الشراء بالدينار");
  if (item.purchasePriceDinar !== undefined && item.purchasePriceDinar > PURCHASE_INT_MAX) fail("تكلفة الشراء بالدينار أكبر من الحد المسموح");
  if (item.purchasePriceUSD !== undefined) assertPurchaseMoney(item.purchasePriceUSD, "USD", "تكلفة الشراء بالدولار");
  if (item.purchasePricePerUnit !== undefined) assertPurchaseMoney(item.purchasePricePerUnit, item.purchaseCurrency === "IQD" ? "IQD" : "USD", "سعر الوحدة");
  assertWholeSalePrice(item.salePriceDinar, "سعر البيع بالدينار");
  assertWholeSalePrice(item.salePriceUSD, "سعر البيع بالدولار");
}
/**
 * Same checks for the fields an edit actually sends. A per-unit price whose currency is not part of the edit is judged
 * against the item's stored currency by the locked cost writer, so it is not guessed here.
 */
export function assertInventoryEditMoney(item: InventoryMoneyFields): void {
  const { purchasePricePerUnit, ...rest } = item;
  assertInventoryCreateMoney(item.purchaseCurrency === undefined ? rest : { ...rest, purchasePricePerUnit });
}
