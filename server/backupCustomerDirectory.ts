import { getTableColumns, sql } from "drizzle-orm";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { assessCustomerWorkflowBackupShape, validateCustomerWorkflowRestoreTarget, validateCustomerWorkflowSnapshot } from "./backupCustomerWorkflow";

export const CUSTOMER_DIRECTORY_BACKUP_TABLE = "store_customers";
export const CUSTOMER_DIRECTORY_BACKUP_VERSION = "2.1";
export const LEGACY_BACKUP_VERSION = "2.0";
const LINK_TABLES = ["sales", "debts"] as const;
const LINK_PHYSICAL_COLUMN = "customer_profile_id";
const LOYALTY_LINK_TABLES = ["loyalty_customers", "points_transactions"] as const;
const MAINTENANCE_LINK_TABLE = "external_maintenance";

export type DirectoryPhysicalColumn = { tableName: string; columnName: string };
export type DirectoryBackupShape = { installed: boolean; externalMaintenanceInstalled?: boolean };

/** Maintenance ownership is a later optional generation, never inferred from the directory gate. */
export function assessExternalMaintenanceProfileBackupShape(columns: readonly DirectoryPhysicalColumn[], directoryInstalled: boolean): boolean {
  const installed = columns.some(column => column.tableName === MAINTENANCE_LINK_TABLE && column.columnName === LINK_PHYSICAL_COLUMN);
  if (installed && !directoryInstalled) {
    throw new Error("External maintenance customer profile schema is incomplete; refusing a partial backup or restore");
  }
  return installed;
}

/** Full collectors must not mix a single deployed loyalty link with legacy projection. */
export function assessLoyaltyProfileBackupShape(columns: readonly DirectoryPhysicalColumn[], directoryInstalled: boolean): boolean {
  const installed = LOYALTY_LINK_TABLES.filter(table => columns.some(column => column.tableName === table && column.columnName === LINK_PHYSICAL_COLUMN));
  if (installed.length && (installed.length !== LOYALTY_LINK_TABLES.length || !directoryInstalled)) {
    throw new Error("Loyalty customer profile schema is incomplete; refusing a partial backup or restore");
  }
  return installed.length === LOYALTY_LINK_TABLES.length;
}

/** No inferred migration: a partial installation is never a complete backup. */
export function assessCustomerDirectoryBackupShape(
  tableNames: readonly string[], columns: readonly DirectoryPhysicalColumn[], enabled: boolean,
): DirectoryBackupShape {
  const tablePresent = tableNames.includes(CUSTOMER_DIRECTORY_BACKUP_TABLE);
  const links = LINK_TABLES.filter(table => columns.some(column =>
    column.tableName === table && column.columnName === LINK_PHYSICAL_COLUMN));
  if (tablePresent && links.length === LINK_TABLES.length) return { installed: true };
  if (tablePresent || links.length || enabled) {
    throw new Error("Customer directory schema is incomplete; refusing a partial backup or import");
  }
  return { installed: false };
}

/** This metadata read is called only on the operation's executor (fixtures in tests). */
export async function readCustomerDirectoryBackupShape(executor: any, enabled: boolean): Promise<DirectoryBackupShape> {
  const result = await executor.execute(sql`
    SELECT table_name AS tableName, column_name AS columnName
    FROM information_schema.columns WHERE table_schema = DATABASE()
    AND (table_name = ${CUSTOMER_DIRECTORY_BACKUP_TABLE}
      OR table_name IN ('customer_guest_sales', 'customer_contract_links')
      OR (table_name IN ('sales', 'debts', 'external_maintenance') AND column_name = ${LINK_PHYSICAL_COLUMN}))
  `);
  // mysql2/Drizzle returns [rows, fields]. Refuse an unrecognised driver response.
  if (!Array.isArray(result) || !Array.isArray(result[0])) {
    throw new Error("Customer directory schema could not be verified");
  }
  const columns = result[0] as DirectoryPhysicalColumn[];
  if (columns.some(column => !column || typeof column.tableName !== "string" || typeof column.columnName !== "string")) {
    throw new Error("Customer directory schema could not be verified");
  }
  const shape = assessCustomerDirectoryBackupShape(columns.map(column => column.tableName), columns, enabled);
  assessCustomerWorkflowBackupShape(columns.map(column => column.tableName), columns, shape.installed,
    enabled && process.env.MILON_CUSTOMER_WORKFLOW_ENABLED === "1");
  const maintenanceInstalled = assessExternalMaintenanceProfileBackupShape(columns, shape.installed);
  return maintenanceInstalled ? { ...shape, externalMaintenanceInstalled: true } : shape;
}

function boundedIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 64 &&
    value.trim() === value && !/[\s\u0000-\u001f\u007f]/u.test(value);
}

function objectRow(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

type SnapshotData = Record<string, { rows: unknown[] }>;

/** The isolated full restore disables FK checks, so validate these references ourselves. */
export function validateCustomerDirectorySnapshot(data: SnapshotData, version: unknown): void {
  if (version !== undefined && version !== LEGACY_BACKUP_VERSION && version !== CUSTOMER_DIRECTORY_BACKUP_VERSION) {
    throw new Error("Unsupported backup version");
  }
  const hasDirectory = Object.hasOwn(data, CUSTOMER_DIRECTORY_BACKUP_TABLE);
  if (version === CUSTOMER_DIRECTORY_BACKUP_VERSION && !hasDirectory) {
    throw new Error("Customer directory backup version requires its profile table");
  }
  if (hasDirectory && version !== CUSTOMER_DIRECTORY_BACKUP_VERSION) {
    throw new Error("Customer directory snapshot requires a supported directory backup version");
  }
  validateCustomerWorkflowSnapshot(data);
  const linkedRows = LINK_TABLES.flatMap(table => (data[table]?.rows || []).map(row => ({ table, row })));
  const loyaltyRows = LOYALTY_LINK_TABLES.flatMap(table => (data[table]?.rows || []).map(row => ({ table, row })));
  const maintenanceRows = data[MAINTENANCE_LINK_TABLE]?.rows || [];
  for (const { row } of [...linkedRows, ...loyaltyRows, ...maintenanceRows.map(row => ({ row }))]) {
    if (!objectRow(row)) throw new Error("Invalid customer account row in backup");
    // Full snapshots use Drizzle property names, not SQL column aliases.
    if (Object.hasOwn(row, LINK_PHYSICAL_COLUMN)) throw new Error("Unsupported customer link column in backup");
    if (row.customerProfileId !== null && row.customerProfileId !== undefined && !hasDirectory) {
      throw new Error("Backup customer links require the profile table");
    }
  }
  if (!hasDirectory) return;
  if (!["stores", ...LINK_TABLES].every(table => Object.hasOwn(data, table))) {
    throw new Error("Customer directory backup requires stores, sales and debts companion tables");
  }
  const stores = new Set<string>();
  for (const row of data.stores.rows) {
    if (!objectRow(row) || !boundedIdentifier(row.id) || stores.has(row.id)) {
      throw new Error("Invalid or duplicate store identifier in customer directory backup");
    }
    stores.add(row.id);
  }
  const profiles = new Map<string, string>();
  const profileColumns = Object.keys(getTableColumns(storeCustomers));
  const publicCodes = new Set<string>();
  const requestKeys = new Set<string>();
  for (const row of data[CUSTOMER_DIRECTORY_BACKUP_TABLE].rows) {
    if (!objectRow(row) || !boundedIdentifier(row.id) || !boundedIdentifier(row.storeId) ||
        !stores.has(row.storeId) || profiles.has(row.id)) {
      throw new Error("Invalid, duplicate or unowned profile identifier in customer directory backup");
    }
    if (Object.keys(row).length !== profileColumns.length || profileColumns.some(column => !Object.hasOwn(row, column))) {
      throw new Error("Customer directory snapshot must preserve every profile column; use the complete encrypted backup");
    }
    if (!boundedIdentifier(row.publicCode)) throw new Error("Invalid public profile identifier in backup");
    if (typeof row.requestKeyHash !== "string" || !/^[a-f0-9]{64}$/.test(row.requestKeyHash) ||
        typeof row.payloadHash !== "string" || !/^[a-f0-9]{64}$/.test(row.payloadHash)) {
      throw new Error("Invalid customer directory idempotency hashes in backup");
    }
    const codeKey = JSON.stringify([row.storeId, row.publicCode]);
    const requestKey = JSON.stringify([row.storeId, row.requestKeyHash]);
    if (publicCodes.has(codeKey) || requestKeys.has(requestKey)) throw new Error("Duplicate store-scoped customer identifier in backup");
    publicCodes.add(codeKey); requestKeys.add(requestKey);
    profiles.set(row.id, row.storeId);
  }
  const accountIds = new Map<string, Set<string>>();
  const saleOwners = new Map<string, { storeId: string; profileId: unknown }>();
  const debtOwners = new Map<string, { storeId: string; profileId: unknown }>();
  for (const { table, row } of linkedRows) {
    const account = row as Record<string, unknown>;
    const id = account.customerProfileId;
    if (!boundedIdentifier(account.id) || !boundedIdentifier(account.storeId) || !stores.has(account.storeId) ||
        !Object.hasOwn(account, "customerProfileId")) {
      throw new Error("Customer directory backup has invalid account identifiers or omitted link columns");
    }
    const ids = accountIds.get(table) || new Set<string>();
    if (ids.has(account.id)) throw new Error("Duplicate customer account identifier in backup");
    ids.add(account.id); accountIds.set(table, ids);
    if (table === "sales") saleOwners.set(account.id, { storeId: account.storeId, profileId: id });
    if (table === "debts") debtOwners.set(account.id, { storeId: account.storeId, profileId: id });
    if (id === null) continue;
    if (!boundedIdentifier(id) || profiles.get(id) !== account.storeId) {
      throw new Error("Invalid or cross-store customer profile reference in backup");
    }
  }
  const linkedLoyalty = new Set<string>();
  const seenIds = new Map<string, Set<number>>();
  for (const { table, row } of loyaltyRows) {
    const account = row as Record<string, unknown>;
    if (!Number.isSafeInteger(account.id) || Number(account.id) <= 0 || !boundedIdentifier(account.storeId) || !stores.has(account.storeId)) {
      throw new Error("Invalid or unowned loyalty account identifier in backup");
    }
    const ids = seenIds.get(table) || new Set<number>();
    if (ids.has(Number(account.id))) throw new Error("Duplicate loyalty account identifier in backup");
    ids.add(Number(account.id)); seenIds.set(table, ids);
    const id = account.customerProfileId;
    if (table === "points_transactions" && account.invoiceId !== undefined && account.invoiceId !== null && account.invoiceId !== "") {
      const sale = typeof account.invoiceId === "string" ? saleOwners.get(account.invoiceId) : undefined;
      if ((id !== undefined && id !== null || sale?.profileId !== undefined && sale.profileId !== null) &&
          (!sale || sale.storeId !== account.storeId || sale.profileId !== id)) throw new Error("Invalid or cross-store profiled points invoice ownership in backup");
    }
    if (id === undefined || id === null) continue; // Old-generation loyalty snapshots remain readable, never promoted by phone.
    if (!boundedIdentifier(id) || profiles.get(id) !== account.storeId) throw new Error("Invalid or cross-store loyalty profile reference in backup");
    if (table === "loyalty_customers") {
      const key = JSON.stringify([account.storeId, id]);
      if (linkedLoyalty.has(key)) throw new Error("Duplicate store-scoped loyalty profile reference in backup");
      linkedLoyalty.add(key);
    }
  }
  const maintenanceHasLinks = maintenanceRows.some(row => objectRow(row) && Object.hasOwn(row, "customerProfileId"));
  const maintenanceIds = new Set<string>();
  for (const row of maintenanceRows) {
    const account = row as Record<string, unknown>;
    const id = account.customerProfileId;
    const debt = typeof account.linkedDebtId === "string" ? debtOwners.get(account.linkedDebtId) : undefined;
    // Old-generation repairs stay unclaimed: never promote them by phone or by their debt.
    if (maintenanceHasLinks) {
      if (!boundedIdentifier(account.id) || !boundedIdentifier(account.storeId) || !stores.has(account.storeId) ||
          !Object.hasOwn(account, "customerProfileId") || !Object.hasOwn(account, "linkedDebtId")) {
        throw new Error("External maintenance backup has invalid identifiers or omitted profile ownership");
      }
      if (maintenanceIds.has(account.id)) throw new Error("Duplicate external maintenance identifier in backup");
      maintenanceIds.add(account.id);
      if (id !== null && (!boundedIdentifier(id) || profiles.get(id) !== account.storeId)) {
        throw new Error("Invalid or cross-store external maintenance profile reference in backup");
      }
    }
    if (account.linkedDebtId !== undefined && account.linkedDebtId !== null && account.linkedDebtId !== "") {
      if (!boundedIdentifier(account.linkedDebtId) || !debt || debt.storeId !== account.storeId || debt.profileId !== (id ?? null)) {
        throw new Error("Invalid, orphan, cross-store or mismatched external maintenance linked debt ownership in backup");
      }
    }
  }
}

export function validateCustomerDirectoryRestoreTarget(data: SnapshotData, columns: readonly DirectoryPhysicalColumn[]): void {
  const shape = assessCustomerDirectoryBackupShape(columns.map(column => column.tableName), columns, false);
  if (shape.installed !== Object.hasOwn(data, CUSTOMER_DIRECTORY_BACKUP_TABLE)) {
    throw new Error("Restore target and snapshot must match the customer directory schema; refusing to mix or lose profiles");
  }
  validateCustomerWorkflowRestoreTarget(data, columns, shape.installed);
  const maintenanceInstalled = assessExternalMaintenanceProfileBackupShape(columns, shape.installed);
  if (maintenanceInstalled && !Object.hasOwn(data, MAINTENANCE_LINK_TABLE)) {
    throw new Error("Customer profile restore requires the complete external maintenance companion table");
  }
  for (const row of data[MAINTENANCE_LINK_TABLE]?.rows || []) {
    if (!objectRow(row) || maintenanceInstalled !== Object.hasOwn(row, "customerProfileId")) {
      throw new Error("Restore target and snapshot must match the external maintenance profile schema; refusing omitted ownership");
    }
  }
  const loyaltyInstalled = assessLoyaltyProfileBackupShape(columns, shape.installed);
  for (const table of LOYALTY_LINK_TABLES) {
    const installed = loyaltyInstalled;
    if (installed && !Object.hasOwn(data, table)) throw new Error("Customer profile restore requires both complete loyalty companion tables");
    for (const row of data[table]?.rows || []) {
      if (!objectRow(row) || installed !== Object.hasOwn(row, "customerProfileId")) {
        throw new Error("Restore target and snapshot must match the loyalty profile schema; refusing omitted ownership");
      }
    }
  }
}

const PROFILE_COLLECTION_KEYS = new Set(["storecustomers", "customerprofiles", "customerdirectory", "debtprofilelinks", "loyaltycustomers", "pointstransactions", "customerguestsales", "customercontractlinks"]);
const normalizeKey = (key: string) => key.replace(/[_-]/g, "").toLowerCase();

/** Inspect raw JSON BEFORE Zod strips unsupported sections. No values enter the error. */
export function assertPortableCustomerDirectoryPayload(value: Record<string, unknown>): void {
  if (value.version !== undefined && value.version !== LEGACY_BACKUP_VERSION) {
    throw new Error("Unsupported portable backup version; use the complete encrypted restore for customer directory backups");
  }
  const visit = (item: unknown): void => {
    if (!item || typeof item !== "object") return;
    if (Array.isArray(item)) { item.forEach(visit); return; }
    for (const [key, child] of Object.entries(item)) {
      const normalized = normalizeKey(key);
      if (PROFILE_COLLECTION_KEYS.has(normalized) || normalized === "customerprofileid") {
        throw new Error("Portable import cannot preserve customer profiles or account links; use the complete encrypted restore");
      }
      visit(child);
    }
  };
  visit(value);
}

/** Portable exports omit notes, search keys and durable idempotency hashes. */
export const PORTABLE_CUSTOMER_COLUMNS = {
  id: storeCustomers.id, storeId: storeCustomers.storeId, name: storeCustomers.name,
  phone: storeCustomers.phone, publicCode: storeCustomers.publicCode, createdAt: storeCustomers.createdAt,
};
