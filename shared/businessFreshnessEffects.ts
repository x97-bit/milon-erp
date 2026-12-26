import type { QueryKey } from "@tanstack/react-query";
import { defineBusinessOperationEffects } from "../client/src/lib/businessMutationEffects";

/** Cache effects are not authorization: the server still owns permissions/store scope.
 * Invalidate every retained filter/page, not only the currently mounted screen. */
export type BusinessEffect =
  | "sales" | "stock" | "purchases" | "returns" | "cash" | "ledger"
  | "statements" | "debts" | "installments" | "delivery" | "maintenance"
  | "warranties" | "customers" | "loyalty" | "catalog" | "settings"
  | "hr" | "attendance" | "salesPerformance" | "bank";

export const SALE_EFFECTS = ["sales", "stock", "purchases", "returns", "cash", "ledger", "statements", "debts", "installments", "delivery", "maintenance", "warranties", "customers", "loyalty", "catalog", "settings", "salesPerformance"] as const satisfies readonly BusinessEffect[];
const PURCHASE_EFFECTS = ["purchases", "stock", "cash", "ledger", "statements", "debts", "customers", "maintenance"] as const satisfies readonly BusinessEffect[];
const PAYMENT_EFFECTS = ["cash", "ledger", "statements", "debts", "installments", "customers"] as const satisfies readonly BusinessEffect[];
const VOUCHER_EFFECTS = ["cash", "ledger", "statements"] as const satisfies readonly BusinessEffect[];

/** Router-level contracts preserve old no-key clients and nested procedures.
 * Exact contracts below document operations with narrower financial effects. */
export const BUSINESS_MUTATION_EFFECTS = {
  v2ledger: ["ledger"],
  v2bank: ["bank", "ledger", "statements", "purchases", "debts", "customers"],
  v2preturn: ["purchases", "stock", "bank", "cash", "ledger", "statements"],
  v2freight: ["purchases", "stock", "ledger", "statements"],
  v2advances: ["purchases", "cash", "ledger", "statements"],
  v2party: ["statements", "customers", "cash", "ledger", "debts", "installments", "purchases", "maintenance", "delivery"],
  v2stock: ["stock", "ledger", "maintenance"],
  sales: SALE_EFFECTS,
  customerDirectory: ["customers", "statements", "loyalty"],
  customerPurchases: PURCHASE_EFFECTS,
  partyVouchers: VOUCHER_EFFECTS,
  inventory: ["stock", "ledger", "maintenance"],
  existingStock: ["stock", "ledger", "purchases"],
  inventoryMovements: ["stock", "ledger"],
  lowStockAlerts: ["stock"],
  suppliers: ["purchases", "statements"],
  supplierPurchases: PURCHASE_EFFECTS,
  supplierPayments: ["purchases", "cash", "ledger", "statements"],
  returns: SALE_EFFECTS,
  exchanges: SALE_EFFECTS,
  maintenance: ["maintenance", "stock", "cash", "ledger", "statements", "debts"],
  externalMaintenance: ["maintenance", "stock", "cash", "ledger", "statements", "debts"],
  maintenanceEngagement: ["maintenance", "stock", "cash", "ledger", "statements", "debts"],
  maintenanceEnterprise: ["maintenance", "stock", "cash", "ledger", "statements", "debts"],
  productCategories: ["catalog", "stock"],
  settings: ["settings", "catalog"],
  trash: SALE_EFFECTS,
  backup: [...SALE_EFFECTS, "hr", "attendance"],
  installments: PAYMENT_EFFECTS,
  accessories: ["stock", "sales", "ledger"],
  accounting: ["ledger", "cash", "statements"],
  debts: PAYMENT_EFFECTS,
  delivery: ["delivery", "sales", "cash", "ledger", "statements", "debts"],
  cashRegister: ["cash", "ledger", "statements"],
  warranties: ["warranties", "maintenance", "stock", "cash", "ledger", "statements", "debts"],
  loyalty: ["loyalty", "customers"],
  hr: ["hr", "attendance", "cash", "ledger", "statements"],
} as const satisfies Record<string, readonly BusinessEffect[]>;

export const COMPLETE_BUSINESS_OPERATION_EFFECTS = {
  ...defineBusinessOperationEffects(BUSINESS_MUTATION_EFFECTS),
  "customerPurchases.create": PURCHASE_EFFECTS,
  "customerPurchases.void": PURCHASE_EFFECTS,
  "partyVouchers.create": VOUCHER_EFFECTS,
  "partyVouchers.reverse": VOUCHER_EFFECTS,
  "supplierPurchases.create": PURCHASE_EFFECTS,
  "debts.recordPayment": PAYMENT_EFFECTS,
} as const satisfies Record<string, readonly BusinessEffect[]>;

export function procedurePath(key: QueryKey | undefined): string[] {
  const first = Array.isArray(key) ? key[0] : undefined;
  return Array.isArray(first) && first.every(part => typeof part === "string" && /^[A-Za-z][A-Za-z0-9]*$/.test(part)) ? first : [];
}
const ATTENDANCE_DATA_WRITES = new Set(["employee.punch", "admin.correctMissingCheckout", "admin.saveSettings"]);
const ATTENDANCE_EFFECTS = ["attendance", "hr", "ledger", "cash"] as const;
function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}
export function businessMutationEffects(key: QueryKey | undefined): readonly BusinessEffect[] {
  const path = procedurePath(key);
  if (path.length < 2 || path.slice(1).includes("notifications")) return [];
  const exact = own<readonly BusinessEffect[]>(COMPLETE_BUSINESS_OPERATION_EFFECTS, path.join("."));
  if (exact) return exact;
  if (path[0] === "attendance") return ATTENDANCE_DATA_WRITES.has(path.slice(1).join(".")) ? ATTENDANCE_EFFECTS : [];
  return own<readonly BusinessEffect[]>(BUSINESS_MUTATION_EFFECTS, path[0]) ?? [];
}

/** Same bounded path-only wire contract for local and shared hints. Unknown
 * operations on retained business routers keep the legacy router fallback. */
export function isBusinessMutationPath(path: unknown): path is string {
  return typeof path === "string" && path.length <= 160 &&
    /^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+$/.test(path) &&
    businessMutationEffects([path.split(".")]).length > 0;
}
