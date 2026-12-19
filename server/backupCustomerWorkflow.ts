import { getTableColumns } from "drizzle-orm";
import { customerGuestSales } from "../drizzle/customerGuests";
import { customerContractLinks } from "../drizzle/customerContractLinks";

export const CUSTOMER_WORKFLOW_BACKUP_TABLES = {
  customer_guest_sales: customerGuestSales,
  customer_contract_links: customerContractLinks,
};
type Column = { tableName: string; columnName: string };
type Data = Record<string, { rows: unknown[] }>;
const names = Object.keys(CUSTOMER_WORKFLOW_BACKUP_TABLES);
const identifier = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 64 && value.trim() === value && !/[\s\u0000-\u001f\u007f]/u.test(value);
const rowObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** Installed evidence remains recoverable with creation OFF; partial migrations fail closed. */
export function assessCustomerWorkflowBackupShape(tableNames: readonly string[], columns: readonly Column[], directoryInstalled: boolean, enabled = false): boolean {
  const present = names.filter(name => tableNames.includes(name) || columns.some(column => column.tableName === name));
  if (!present.length && !enabled) return false;
  if (present.length !== names.length || !directoryInstalled || names.some(name => {
    const table = CUSTOMER_WORKFLOW_BACKUP_TABLES[name as keyof typeof CUSTOMER_WORKFLOW_BACKUP_TABLES];
    return Object.values(getTableColumns(table)).some(column => !columns.some(actual => actual.tableName === name && actual.columnName === column.name));
  })) throw new Error("Customer workflow schema is incomplete; refusing a partial backup or restore");
  return true;
}

/** FK checks are disabled during full restore, so validate evidence and ownership before writes. */
export function validateCustomerWorkflowSnapshot(data: Data): void {
  const present = names.filter(name => Object.hasOwn(data, name));
  if (!present.length) return;
  if (present.length !== names.length || !["stores", "store_customers", "sales", "installments", "installment_payments", "installment_transactions"].every(name => Object.hasOwn(data, name))) {
    throw new Error("Customer workflow snapshot requires complete evidence and companion tables");
  }
  const stores = new Set(data.stores.rows.filter(rowObject).map(row => row.id));
  const profiles = new Map(data.store_customers.rows.filter(rowObject).map(row => [row.id, row.storeId]));
  const sales = new Map(data.sales.rows.filter(rowObject).map(row => [row.id, row]));
  const installments = new Map<string, Record<string, unknown>>();
  const saleContracts = new Set<unknown>();
  for (const row of data.sales.rows) {
    if (!rowObject(row) || !Object.hasOwn(row, "linkedInstallmentId")) {
      throw new Error("Customer workflow backup has omitted sale installment ownership columns");
    }
    if (row.linkedInstallmentId != null) saleContracts.add(row.linkedInstallmentId);
  }
  for (const row of data.installments.rows) {
    if (!rowObject(row) || !identifier(row.id) || !identifier(row.storeId) || !stores.has(row.storeId) || installments.has(row.id)) {
      throw new Error("Invalid, duplicate or incomplete workflow installment in backup");
    }
    installments.set(row.id, row);
  }
  for (const name of names) {
    const table = CUSTOMER_WORKFLOW_BACKUP_TABLES[name as keyof typeof CUSTOMER_WORKFLOW_BACKUP_TABLES];
    const keys = Object.keys(getTableColumns(table));
    const seen = new Set<string>();
    for (const row of data[name].rows) {
      if (!rowObject(row) || Object.keys(row).length !== keys.length || keys.some(key => !Object.hasOwn(row, key) || !identifier(row[key]))) {
        throw new Error("Customer workflow snapshot must preserve every evidence column");
      }
      const storeId = row.storeId as string;
      const parentId = name === "customer_guest_sales" ? row.saleId : row.installmentId;
      const key = JSON.stringify([storeId, parentId]);
      if (!stores.has(storeId) || seen.has(key)) throw new Error("Invalid or duplicate store-scoped customer workflow evidence in backup");
      seen.add(key);
      if (name === "customer_guest_sales") {
        const sale = sales.get(parentId);
        if (!sale || sale.storeId !== storeId || sale.customerProfileId !== null) {
          throw new Error("Invalid, cross-store or profiled guest sale evidence in backup");
        }
      } else {
        const installment = installments.get(parentId as string);
        if (!installment || installment.storeId !== storeId || profiles.get(row.customerProfileId) !== storeId || saleContracts.has(parentId)) {
          throw new Error("Invalid, cross-store or non-standalone customer contract evidence in backup");
        }
      }
    }
  }
}

export function validateCustomerWorkflowRestoreTarget(data: Data, columns: readonly Column[], directoryInstalled: boolean): void {
  const installed = assessCustomerWorkflowBackupShape(columns.map(column => column.tableName), columns, directoryInstalled);
  if (names.some(name => installed !== Object.hasOwn(data, name))) {
    throw new Error("Restore target and snapshot must match the customer workflow schema; refusing omitted evidence");
  }
  validateCustomerWorkflowSnapshot(data);
}
