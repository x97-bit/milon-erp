/**
 * Scheduled Database Backup Handler
 * 
 * Triggered daily at 3:00 AM UTC via Heartbeat cron.
 * Exports all database tables to JSON and uploads to S3 storage.
 * Sends a notification to the project owner only when a backup fails.
 * 
 * Route: POST /api/scheduled/backup
 */

import type { Request, Response } from "express";
import { db, pool } from "./db";
import * as schema from "../drizzle/schema";
import { decryptBackupPayload, encryptBackupPayload } from "./backupEncryption";
import { and, desc, eq, getTableColumns, lte } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { nanoid } from "nanoid";
import mysql from "mysql2/promise";
import { optionalPlatformBackupTables, platformBackupTables, validatePlatformSnapshot } from "./platformBackupGroups";
import { renewalRequestsEnabled } from "./renewalRequestsFlag";
import { backupFailureAudit, redactedBackupFailure } from "./backupMonitoring";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { assessCustomerDirectoryBackupShape, assessExternalMaintenanceProfileBackupShape, assessLoyaltyProfileBackupShape, CUSTOMER_DIRECTORY_BACKUP_TABLE, CUSTOMER_DIRECTORY_BACKUP_VERSION, validateCustomerDirectoryRestoreTarget, validateCustomerDirectorySnapshot } from "./backupCustomerDirectory";
import { customerProfileBackupColumns } from "./customerFinancialSchema";
import { assessCustomerWorkflowBackupShape, CUSTOMER_WORKFLOW_BACKUP_TABLES } from "./backupCustomerWorkflow";
import { partyBackupColumns, partyRestoreColumns, assessPartyBackupShape, PARTY_BACKUP_TABLES, PARTY_DIRECTORY_BACKUP_TABLES, validatePartyRestoreTarget, validatePartySnapshot } from "./backupPartyDirectory";
import { operationReceipts } from "../drizzle/operationReceipts";
import { assertCompleteRestoreCatalog, assertRestoredRows, restoreManifest, validateRestoreManifest, validateCoreRestoreSnapshot, assertNoUnverifiedRestoreAttachments } from "./backupRestoreValidation";

import { REM24_BACKUP_TABLES, installedRem24BackupTables } from "./backupRem24";

export const BACKUP_RETENTION_DAYS = 30;
const RESTORE_INSERT_BATCH_SIZE = 250;

/** A weekly restore exercise remains current for one weekly interval plus grace. */
export const RESTORE_DRILL_MAX_AGE_MS = 8 * 24 * 60 * 60 * 1000;

export type RestoreDrillMonitoringStatus = "passed" | "not_configured" | "pending" | "failed" | "stale" | "unknown";

export function assessRestoreDrillHealth(input: {
  status: string | null | undefined;
  restoreDrillAt: Date | string | null | undefined;
  now?: Date;
}): { status: RestoreDrillMonitoringStatus; ok: boolean } {
  const status = input.status;
  if (!status) return { status: "pending", ok: false };
  if (status !== "passed") {
    if (status === "not_configured" || status === "pending" || status === "failed") {
      return { status, ok: false };
    }
    return { status: "unknown", ok: false };
  }

  const performedAt = input.restoreDrillAt ? new Date(input.restoreDrillAt) : null;
  const now = input.now || new Date();
  if (!performedAt || Number.isNaN(performedAt.getTime()) || performedAt > now || now.getTime() - performedAt.getTime() > RESTORE_DRILL_MAX_AGE_MS) {
    return { status: "stale", ok: false };
  }

  // A `passed` result is persisted only by runFullRestoreDrill after it has
  // refused DATABASE_URL and verified its separately configured target.
  return { status: "passed", ok: true };
}

// All tables to backup (table name -> drizzle table reference)
export const TABLES_TO_BACKUP: Record<string, any> = {
  agents: schema.agents,
  agent_commissions: schema.agentCommissions,
  agent_notifications: schema.agentNotifications,
  suppliers: schema.suppliers,
  supplier_purchases: schema.supplierPurchases,
  supplier_payments: schema.supplierPayments,
  maintenance: schema.maintenance,
  maintenance_parts: schema.maintenanceParts,
  maintenance_events: schema.maintenanceEvents,
  inventory: schema.inventory,
  sales: schema.sales,
  sale_items: schema.saleItems,
  returns: schema.returns,
  exchanges: schema.exchanges,
  external_maintenance: schema.externalMaintenance,
  external_maintenance_parts: schema.externalMaintenanceParts,
  external_maintenance_photos: schema.externalMaintenancePhotos,
  maintenance_diagnoses: schema.maintenanceDiagnoses,
  maintenance_estimates: schema.maintenanceEstimates,
  maintenance_estimate_items: schema.maintenanceEstimateItems,
  maintenance_part_requests: schema.maintenancePartRequests,
  maintenance_qa_inspections: schema.maintenanceQaInspections,
  maintenance_tracking_sessions: schema.maintenanceTrackingSessions,
  maintenance_tracking_accesses: schema.maintenanceTrackingAccesses,
  maintenance_communications: schema.maintenanceCommunications,
  maintenance_sla_policies: schema.maintenanceSlaPolicies,
  maintenance_sla_alerts: schema.maintenanceSlaAlerts,
  maintenance_sla_schedulers: schema.maintenanceSlaSchedulers,
  maintenance_appointments: schema.maintenanceAppointments,
  maintenance_business_accounts: schema.maintenanceBusinessAccounts,
  maintenance_service_agreements: schema.maintenanceServiceAgreements,
  maintenance_workflow_templates: schema.maintenanceWorkflowTemplates,
  maintenance_branch_transfer_packages: schema.maintenanceBranchTransferPackages,
  exchange_rate_history: schema.exchangeRateHistory,
  users: schema.users,
  settings: schema.settings,
  trash: schema.trash,
  user_permissions: schema.userPermissions,
  product_categories: schema.productCategories,
  expenses: schema.expenses,
  daily_financial_summary: schema.dailyFinancialSummary,
  cash_register_sessions: schema.cashRegisterSessions,
  cash_register_transactions: schema.cashRegisterTransactions,
  journal_entries: schema.journalEntries,
  journal_sequences: schema.journalSequences,
  debts: schema.debts,
  debt_payments: schema.debtPayments,
  debt_transactions: schema.debtTransactions,
  maintenance_receivable_locks: schema.maintenanceReceivableLocks,
  installments: schema.installments,
  installment_payments: schema.installmentPayments,
  installment_transactions: schema.installmentTransactions,
  delivery_companies: schema.deliveryCompanies,
  delivery_transactions: schema.deliveryTransactions,
  accessories_categories: schema.accessoriesCategories,
  accessories_inventory: schema.accessoriesInventory,
  accessories_sales: schema.accessoriesSales,
  store_members: schema.storeMembers,
  subscriptions: schema.subscriptions,
  trial_registrations: schema.trialRegistrations,
  renewal_requests: schema.renewalRequests,
  renewal_request_events: schema.renewalRequestEvents,
  stores: schema.stores,
  audit_log: schema.auditLog,
  inventory_movements: schema.inventoryMovements,
  loyalty_settings: schema.loyaltySettings,
  loyalty_customers: schema.loyaltyCustomers,
  points_transactions: schema.pointsTransactions,
  spin_log: schema.spinLog,
  wheel_prizes: schema.wheelPrizes,
  raffles: schema.raffles,
  prediction_contests: schema.predictionContests,
  prediction_entries: schema.predictionEntries,
  notification_preferences: schema.notificationPreferences,
  store_notifications: schema.storeNotifications,
  support_tickets: schema.supportTickets,
  support_replies: schema.supportReplies,
  warranties: schema.warranties,
  warranty_claims: schema.warrantyClaims,
  hr_departments: schema.hrDepartments,
  hr_employees: schema.hrEmployees,
  hr_attendance: schema.hrAttendance,
  attendance_settings: schema.attendanceSettings,
  attendance_enrollments: schema.attendanceEnrollments,
  attendance_devices: schema.attendanceDevices,
  attendance_challenges: schema.attendanceChallenges,
  attendance_profiles: schema.attendanceProfiles,
  attendance_punches: schema.attendancePunches,
  attendance_checkout_corrections: schema.attendanceCheckoutCorrections,
  attendance_full_day_approvals: schema.attendanceFullDayApprovals,
  customer_purchases: schema.customerPurchases,
  purchase_payment_terms: schema.purchasePaymentTerms,
  hr_holidays: schema.hrHolidays,
  hr_leave_types: schema.hrLeaveTypes,
  hr_leave_balances: schema.hrLeaveBalances,
  hr_leave_applications: schema.hrLeaveApplications,
  hr_shifts: schema.hrShifts,
  hr_shift_days: schema.hrShiftDays,
  hr_payroll: schema.hrPayroll,
  hr_advances: schema.hrAdvances,
  hr_advance_installments: schema.hrAdvanceInstallments,
  hr_rewards_penalties: schema.hrRewardsPenalties,
  hr_notifications: schema.hrNotifications,
  subscription_plans: schema.subscriptionPlans,
  subscription_plan_revisions: schema.subscriptionPlanRevisions,
  accounting_periods: schema.accountingPeriods,
  financial_reversals: schema.financialReversals,
  inventory_manual_batches: schema.inventoryManualBatches,
  inventory_manual_entries: schema.inventoryManualEntries,
  inventory_manual_audit: schema.inventoryManualAudit,
  inventory_imei_locks: schema.inventoryImeiLocks,
  backup_runs: schema.backupRuns,
  xm_operation_receipts: operationReceipts,
  [CUSTOMER_DIRECTORY_BACKUP_TABLE]: storeCustomers,
  ...CUSTOMER_WORKFLOW_BACKUP_TABLES,
  ...PARTY_BACKUP_TABLES,
  ...platformBackupTables,
  ...REM24_BACKUP_TABLES,
};

const REQUEST_TABLES = ["renewal_requests", "renewal_request_events"] as const;
/** Optional before the separately approved migration. Once present, the encrypted
 * backup includes both tables even when new requests have been switched off. */
export function backupCatalogForRequestSchema(physicalNames: readonly string[], requestsEnabled: boolean) {
  const names = new Set(physicalNames);
  if (REQUEST_TABLES.every(name => names.has(name))) return TABLES_TO_BACKUP;
  if (requestsEnabled || REQUEST_TABLES.some(name => names.has(name))) {
    throw new Error("Renewal request schema is incomplete; no complete backup was recorded");
  }
  return Object.fromEntries(Object.entries(TABLES_TO_BACKUP).filter(([name]) => !REQUEST_TABLES.some(t => t === name)));
}

const OPTIONAL_TABLE_NAMES = [...Object.keys(REM24_BACKUP_TABLES), ...REQUEST_TABLES, ...Object.keys(platformBackupTables), CUSTOMER_DIRECTORY_BACKUP_TABLE, ...Object.keys(CUSTOMER_WORKFLOW_BACKUP_TABLES), ...Object.keys(PARTY_BACKUP_TABLES)];
export function backupCatalogForInstalledSchema(physicalNames: readonly string[], requestsEnabled: boolean, flags: Record<string, string | undefined>, directoryColumns: readonly { tableName: string; columnName: string }[] = []) {
  const catalog = backupCatalogForRequestSchema(physicalNames, requestsEnabled);
  const rem24 = installedRem24BackupTables(physicalNames, directoryColumns);
  const present = optionalPlatformBackupTables(new Set(physicalNames), flags);
  const directory = assessCustomerDirectoryBackupShape(physicalNames, directoryColumns, flags.MILON_CUSTOMER_DIRECTORY_ENABLED === "1");
  assessExternalMaintenanceProfileBackupShape(directoryColumns, directory.installed);
  const workflow = assessCustomerWorkflowBackupShape(physicalNames, directoryColumns, directory.installed,
    flags.MILON_CUSTOMER_DIRECTORY_ENABLED === "1" && flags.MILON_CUSTOMER_WORKFLOW_ENABLED === "1");
  const partyEnabled = ["1", "read"].includes(flags.MILON_UNIFIED_PARTIES || "");
  const party = assessPartyBackupShape(physicalNames, directoryColumns, partyEnabled, partyEnabled);
  return Object.fromEntries(Object.entries(catalog).filter(([name]) =>
    (!Object.hasOwn(REM24_BACKUP_TABLES, name) || rem24.has(name)) &&
    (!Object.hasOwn(platformBackupTables, name) || present.has(name)) &&
    (!Object.hasOwn(CUSTOMER_WORKFLOW_BACKUP_TABLES, name) || workflow) &&
    (!Object.hasOwn(PARTY_DIRECTORY_BACKUP_TABLES, name) || party.directory) &&
    (name !== "xm_party_vouchers" || party.vouchers) &&
    (name !== CUSTOMER_DIRECTORY_BACKUP_TABLE || directory.installed)));
}

export type BackupSnapshotData = Record<string, { count: number; rows: unknown[] }>;

/**
 * Reads every table from a single explicit InnoDB consistent snapshot. A
 * read-only transaction both prevents accidental writes on this connection and
 * ensures related rows cannot be assembled from different points in time.
 */
export async function collectConsistentBackupSnapshot(): Promise<BackupSnapshotData> {
  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    await connection.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    transactionStarted = true;
    const snapshotDb = drizzle(connection, { schema, mode: "default" });
    const backupData: BackupSnapshotData = {};
    const [requestTables] = await connection.query<mysql.RowDataPacket[]>(
      `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN (${OPTIONAL_TABLE_NAMES.map(() => "?").join(", ")})`,
      OPTIONAL_TABLE_NAMES,
    );
    const [directoryColumns] = await connection.query<mysql.RowDataPacket[]>(
      "SELECT table_name AS tableName, column_name AS columnName FROM information_schema.columns WHERE table_schema = DATABASE()",
    );
    const catalog = backupCatalogForInstalledSchema(requestTables.map(row => String(row.name)), renewalRequestsEnabled(), process.env,
      directoryColumns.map(row => ({ tableName: String(row.tableName), columnName: String(row.columnName) })));
    const hasDirectory = Object.hasOwn(catalog, CUSTOMER_DIRECTORY_BACKUP_TABLE);
    const loyaltyInstalled = assessLoyaltyProfileBackupShape(directoryColumns.map(row => ({ tableName: String(row.tableName), columnName: String(row.columnName) })), hasDirectory);
    const maintenanceInstalled = assessExternalMaintenanceProfileBackupShape(directoryColumns.map(row => ({ tableName: String(row.tableName), columnName: String(row.columnName) })), hasDirectory);
    for (const [tableName, tableRef] of Object.entries(catalog)) {
      try {
        // Explicit physical-schema projection, independent of mutable runtime
        // OFF projections: old installs omit new columns; installed links NEVER vanish.
        const profileTable = ["sales", "debts", "external_maintenance", "loyalty_customers", "points_transactions"].includes(tableName);
        const installed = tableName === "external_maintenance" ? maintenanceInstalled : tableName === "sales" || tableName === "debts" ? hasDirectory : loyaltyInstalled;
        const columns = partyBackupColumns(tableRef, directoryColumns.map(row => ({ tableName: String(row.tableName), columnName: String(row.columnName) }))) ?? (profileTable ? installed ? customerProfileBackupColumns(tableRef)
          : Object.fromEntries(Object.entries(getTableColumns(tableRef) as Record<string, any>).filter(([name]) => name !== "customerProfileId")) : undefined);
        const rows = columns ? await snapshotDb.select(columns).from(tableRef) : await snapshotDb.select().from(tableRef);
        backupData[tableName] = { count: rows.length, rows };
      } catch (error) {
        throw new Error(`Could not export table "${tableName}" from the consistent snapshot`, { cause: error });
      }
    }

    validateCustomerDirectorySnapshot(backupData, hasDirectory ? CUSTOMER_DIRECTORY_BACKUP_VERSION : "2.0");
    validatePartySnapshot(backupData);
    assertCompleteRestoreCatalog(backupData, TABLES_TO_BACKUP, OPTIONAL_TABLE_NAMES);
    validateCoreRestoreSnapshot(backupData, TABLES_TO_BACKUP);
    await connection.commit();
    transactionStarted = false;
    return backupData;
  } catch (error) {
    if (transactionStarted) {
      try { await connection.rollback(); } catch { /* preserve the original failure */ }
    }
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Restore preflight: decrypts and validates the snapshot envelope without
 * writing any data to the live database.
 */
export function validateBackupForRestore(encryptedPayload: string): {
  metadata: { encryption: string; tables: number; totalRows: number };
  data: Record<string, { count: number; rows: unknown[] }>;
} {
  // DBP-08: v2 envelopes are opened by key id from the backup keyring; legacy
  // payloads with the JWT-derived key. Any authentication failure throws.
  let decrypted: string;
  try {
    decrypted = decryptBackupPayload(encryptedPayload);
  } catch (error) {
    throw new Error(`Backup payload could not be decrypted with the current key (${(error as Error).message})`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(decrypted);
  } catch {
    throw new Error("Backup payload is not valid JSON");
  }

  const snapshot = parsed as {
    metadata?: { encryption?: string; version?: unknown; tables?: number; totalRows?: number; manifest?: unknown };
    data?: Record<string, { count?: number; rows?: unknown[] }>;
  };
  if (snapshot.metadata?.encryption !== "aes-256-gcm" || !snapshot.data || typeof snapshot.data !== "object" || Array.isArray(snapshot.data)) {
    throw new Error("Backup payload has an invalid restore envelope");
  }

  const requestTables = REQUEST_TABLES.filter(name => Object.prototype.hasOwnProperty.call(snapshot.data, name));
  if (requestTables.length === 1) throw new Error("Backup must contain renewal requests and receipts together");
  validatePlatformSnapshot(new Set(Object.keys(snapshot.data)));
  assertCompleteRestoreCatalog(snapshot.data as BackupSnapshotData, TABLES_TO_BACKUP, OPTIONAL_TABLE_NAMES);
  let calculatedRows = 0;
  for (const [name, table] of Object.entries(snapshot.data)) {
    if (!Object.hasOwn(TABLES_TO_BACKUP, name)) throw new Error("Snapshot contains an unsupported table");
    if (!table || !Array.isArray(table.rows) || typeof table.count !== "number" || table.count !== table.rows.length) {
      throw new Error(`Backup table "${name}" has an invalid row count`);
    }
    calculatedRows += table.count;
  }
  const calculatedTables = Object.keys(snapshot.data).length;
  if (snapshot.metadata.tables !== calculatedTables) {
    throw new Error("Backup metadata table count does not match the snapshot");
  }
  if (snapshot.metadata.totalRows !== calculatedRows) {
    throw new Error("Backup metadata row count does not match the snapshot");
  }
  validateCustomerDirectorySnapshot(snapshot.data as BackupSnapshotData, snapshot.metadata.version);
  validatePartySnapshot(snapshot.data as BackupSnapshotData);
  validateRestoreManifest(snapshot.data as BackupSnapshotData, snapshot.metadata.manifest, Object.keys(TABLES_TO_BACKUP).filter(name => !OPTIONAL_TABLE_NAMES.includes(name)));
  validateCoreRestoreSnapshot(snapshot.data as BackupSnapshotData, TABLES_TO_BACKUP);

  return {
    metadata: {
      encryption: snapshot.metadata.encryption,
      tables: snapshot.metadata.tables,
      totalRows: snapshot.metadata.totalRows,
    },
    data: snapshot.data as Record<string, { count: number; rows: unknown[] }>,
  };
}

// Forge API helpers
const getForgeConfig = () => {
  const forgeBaseUrl = (process.env.BUILT_IN_FORGE_API_URL || "").replace(/\/+$/, "");
  const forgeKey = process.env.BUILT_IN_FORGE_API_KEY || "";
  return { forgeBaseUrl, forgeKey };
};

function retentionDate(from = new Date()): Date {
  const expires = new Date(from);
  expires.setUTCDate(expires.getUTCDate() + BACKUP_RETENTION_DAYS);
  return expires;
}

async function recordBackupRun(input: {
  backupKey: string;
  tableCount: number;
  totalRows: number;
  sizeBytes: number;
  createdAt?: Date;
}): Promise<void> {
  const createdAt = input.createdAt || new Date();
  await db.insert(schema.backupRuns).values({
    id: nanoid(), backupKey: input.backupKey, status: "succeeded", encryption: "aes-256-gcm",
    tableCount: input.tableCount, totalRows: input.totalRows, sizeBytes: input.sizeBytes,
    retentionUntil: retentionDate(createdAt), integrityCheckedAt: createdAt, restoreDrillStatus: "pending", createdAt, updatedAt: createdAt,
  });
}

/**
 * Retention is intentionally logical: storage does not expose object deletion.
 * Once expired, the live S3 key is replaced by an irreversible tombstone so the
 * application cannot retrieve or expose that encrypted object again, while the
 * manifest preserves an audit trail of expiry.
 */
export async function applyBackupRetention(now = new Date()): Promise<number> {
  const expiredRuns = await db.select().from(schema.backupRuns).where(and(
    eq(schema.backupRuns.status, "succeeded"),
    lte(schema.backupRuns.retentionUntil, now),
  ));
  for (const run of expiredRuns) {
    await db.update(schema.backupRuns).set({
      status: "expired", backupKey: `expired/${run.id}`, expiresAt: now, updatedAt: now,
    }).where(eq(schema.backupRuns.id, run.id));
  }
  return expiredRuns.length;
}

/**
 * Upload a buffer to S3 via Forge presigned URL
 */
async function uploadToS3(key: string, data: Buffer, contentType: string): Promise<{ url: string }> {
  const { forgeBaseUrl, forgeKey } = getForgeConfig();
  if (!forgeBaseUrl || !forgeKey) {
    throw new Error("Storage not configured (BUILT_IN_FORGE_API_URL / BUILT_IN_FORGE_API_KEY)");
  }

  // Step 1: Get presigned PUT URL
  const presignUrl = new URL("v1/storage/presign/put", forgeBaseUrl + "/");
  presignUrl.searchParams.set("path", key);
  presignUrl.searchParams.set("contentType", contentType);

  const presignResp = await fetch(presignUrl.toString(), {
    headers: { Authorization: `Bearer ${forgeKey}` },
  });

  if (!presignResp.ok) {
    const errText = await presignResp.text();
    throw new Error(`Presign PUT failed (${presignResp.status}): ${errText}`);
  }

  const { url: putUrl } = (await presignResp.json()) as { url: string };

  // Step 2: Upload to S3
  const uploadResp = await fetch(putUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: Uint8Array.from(data),
  });

  if (!uploadResp.ok) {
    throw new Error(`S3 PUT failed (${uploadResp.status})`);
  }

  // Return the storage path for later retrieval
  return { url: `/manus-storage/${key}` };
}

async function downloadFromS3(key: string): Promise<string> {
  const { forgeBaseUrl, forgeKey } = getForgeConfig();
  if (!forgeBaseUrl || !forgeKey) throw new Error("Storage not configured");
  const presignUrl = new URL("v1/storage/presign/get", forgeBaseUrl + "/");
  presignUrl.searchParams.set("path", key);
  const presignResponse = await fetch(presignUrl.toString(), { headers: { Authorization: `Bearer ${forgeKey}` } });
  if (!presignResponse.ok) throw new Error(`Presign GET failed (${presignResponse.status})`);
  const { url } = (await presignResponse.json()) as { url: string };
  const objectResponse = await fetch(url);
  if (!objectResponse.ok) throw new Error(`Backup download failed (${objectResponse.status})`);
  return objectResponse.text();
}

function databaseName(connectionUrl: string | undefined): string | null {
  if (!connectionUrl) return null;
  try { return new URL(connectionUrl).pathname.replace(/^\//, "") || null; } catch { return null; }
}

function quoteIdentifier(identifier: string): string {
  if (!/^[A-Za-z0-9_]+$/.test(identifier)) throw new Error("Unsafe backup table or column identifier");
  return `\`${identifier}\``;
}

export type RestoreDrillResult = { status: "passed" | "not_configured"; tableCount: number; totalRows: number; summary: string };

/**
 * Populates a separately configured EMPTY non-production schema.
 * The target URL must point to a different database than DATABASE_URL; this is
 * enforced before any destructive statement can run.
 */
export async function runFullRestoreDrill(encryptedPayload: string, options: { emptyOnly?: boolean; attachments?: import("./recoveryAttachments").RecoveryBundle } = {}): Promise<RestoreDrillResult> {
  const snapshot = validateBackupForRestore(encryptedPayload);
  if (options.attachments && (!options.emptyOnly || process.env.NODE_ENV !== 'test')) throw new Error('Attachment drills require a new isolated test destination');
  const restoreFiles = options.attachments
    ? (await import('./recoveryAttachments')).prepareRecoveryFiles(encryptedPayload, snapshot.data, options.attachments)
    : null;
  if (!restoreFiles) assertNoUnverifiedRestoreAttachments(snapshot.data);
  const drillUrl = process.env.BACKUP_RESTORE_DRILL_DATABASE_URL;
  if (!drillUrl) {
    return { status: "not_configured", tableCount: snapshot.metadata.tables, totalRows: snapshot.metadata.totalRows, summary: "No isolated restore database configured" };
  }
  const productionDatabase = databaseName(process.env.DATABASE_URL);
  const targetDatabase = databaseName(drillUrl);
  if (!targetDatabase || targetDatabase === productionDatabase) throw new Error("Restore drill target must be a separate non-production database");

  const target = mysql.createPool({ uri: drillUrl, connectionLimit: 1, connectTimeout: 10_000, timezone: "Z" });
  let insertedRows = 0;
  let connection: Awaited<ReturnType<typeof target.getConnection>> | null = null;
  let transactionStarted = false;
  try {
    connection = await target.getConnection();
    const [databaseRows] = await connection.query<any[]>("SELECT DATABASE() AS database_name");
    if (databaseRows[0]?.database_name !== targetDatabase) throw new Error("Restore drill connected to an unexpected database");
    await connection.query("SET time_zone = '+00:00'");

    // Validate the complete envelope and target schema BEFORE modifying any table.
    const [actualColumns] = await connection.query<any[]>(
      "SELECT table_name AS tableName, column_name AS columnName, is_nullable AS nullable FROM information_schema.columns WHERE table_schema = DATABASE()",
    );
    // Restoring legacy business rows while leaving unrelated newer request receipts
    // in the drill target would combine two snapshots and still report a success.
    const targetTables = new Set(actualColumns.map(column => String(column.tableName).toLowerCase()));
    if (REQUEST_TABLES.some(name => targetTables.has(name) !== Object.prototype.hasOwnProperty.call(snapshot.data, name))) {
      throw new Error("Restore drill target and snapshot must match the renewal request schema");
    }
    installedRem24BackupTables([...targetTables], actualColumns);
    validatePlatformSnapshot(new Set(Object.keys(snapshot.data)), targetTables);
    validateCustomerDirectoryRestoreTarget(snapshot.data, actualColumns);
    validatePartyRestoreTarget(snapshot.data, actualColumns);
    // No retained runtime table can be silently left beside a restored snapshot.
    for (const name of Object.keys(TABLES_TO_BACKUP)) if (targetTables.has(name) !== Object.hasOwn(snapshot.data, name)) {
      throw new Error(`Restore target and complete snapshot catalog differ: ${name}`);
    }
    const physicalColumns = new Map<string, boolean>();
    for (const column of actualColumns) {
      physicalColumns.set(`${column.tableName}.${column.columnName}`.toLowerCase(), column.nullable === "YES");
    }
    const plans = [] as Array<{ name: string; columns: string[]; quotedColumns: string; rows: Array<Record<string, unknown>>; dateColumns: Set<string>; jsonColumns: Set<string> }>;
    for (const [tableName, content] of Object.entries(snapshot.data)) {
      if (!TABLES_TO_BACKUP[tableName]) throw new Error(`Snapshot contains unsupported table: ${tableName}`);
      const [exists] = await connection.query<any[]>("SHOW TABLES LIKE ?", [tableName]);
      if (exists.length === 0) throw new Error(`Restore drill target schema is missing table: ${tableName}`);
      const rows = content.rows as Array<Record<string, unknown>>;
      const columns = rows.length ? Object.keys(rows[0]) : [];
      const tableRef = TABLES_TO_BACKUP[tableName];
      const tableColumns = (tableRef.customerProfileId ? customerProfileBackupColumns(tableRef) : partyRestoreColumns(tableRef) ?? getTableColumns(tableRef)) as Record<string, { name: string; dataType: string }>;
      const dateColumns = new Set<string>();
      const jsonColumns = new Set<string>();
      const quotedColumns = columns.map((column) => {
        const definition = tableColumns[column];
        if (!definition) throw new Error(`Snapshot column is not present in the current schema: ${tableName}.${column}`);
        if (!physicalColumns.has(`${tableName}.${definition.name}`.toLowerCase())) {
          throw new Error(`Restore target is missing column: ${tableName}.${definition.name}`);
        }
        if (definition.dataType === "date") dateColumns.add(column);
        if (definition.dataType === "json") jsonColumns.add(column);
        return quoteIdentifier(definition.name);
      }).join(", ");
      for (const row of rows) {
        if (!row || typeof row !== "object" || Array.isArray(row) || Object.keys(row).length !== columns.length ||
            columns.some((column) => !Object.prototype.hasOwnProperty.call(row, column))) {
          throw new Error(`Backup table "${tableName}" has inconsistent row columns`);
        }
        for (const column of columns) {
          const physicalName = tableColumns[column].name;
          if (row[column] === null && !physicalColumns.get(`${tableName}.${physicalName}`.toLowerCase())) {
            throw new Error(`Restore target requires a value for ${tableName}.${physicalName}; source snapshot contains a legacy NULL`);
          }
        }
        for (const column of dateColumns) {
          const value = row[column];
          if (value !== null && (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) ||
              !Number.isFinite(Date.parse(value)))) {
            throw new Error(`Backup table "${tableName}" has an invalid UTC date in ${column}`);
          }
        }
      }
      plans.push({ name: tableName, columns, quotedColumns, rows, dateColumns, jsonColumns });
    }

    await connection.query("SET FOREIGN_KEY_CHECKS = 0");
    await connection.beginTransaction();
    transactionStarted = true;
    // emptyOnly is retained for API compatibility, not authority to erase a
    // populated target. A separate database name alone does not prove that its
    // business rows are disposable. Check and lock EVERY table before any write.
    const emptyTargets = [...new Set([...plans.map(plan => plan.name), ...targetTables])].sort();
    for (const name of emptyTargets) {
      const [present] = await connection.query<any[]>(`SELECT 1 FROM ${quoteIdentifier(name)} LIMIT 1 FOR UPDATE`);
      if (present.length) throw new Error("Restore requires an empty isolated target");
    }
    if (!options.emptyOnly) {
      // Historical drill path only deletes already verified empty tables.
      for (const plan of plans) await connection.query(`DELETE FROM ${quoteIdentifier(plan.name)}`);
    }
    for (const plan of plans) {
      for (let offset = 0; offset < plan.rows.length; offset += RESTORE_INSERT_BATCH_SIZE) {
        const rows = plan.rows.slice(offset, offset + RESTORE_INSERT_BATCH_SIZE);
        const placeholders = rows.map(() => `(${plan.columns.map(() => "?").join(", ")})`).join(", ");
        const values = rows.flatMap((row) => plan.columns.map((column) => {
          const value = row[column];
          if (value === null || value === undefined) return null;
          if (plan.dateColumns.has(column)) return new Date(value as string);
          if (plan.jsonColumns.has(column)) return JSON.stringify(value);
          return value;
        }));
        await connection.query(`INSERT INTO ${quoteIdentifier(plan.name)} (${plan.quotedColumns}) VALUES ${placeholders}`, values);
        insertedRows += rows.length;
      }
    }
    if (insertedRows !== snapshot.metadata.totalRows) throw new Error("Restore drill row total does not match the encrypted snapshot");
    // Reconcile actual persisted values BEFORE commit, including empty tables.
    // FK re-enabling does not retroactively validate rows inserted with checks OFF.
    for (const plan of plans) {
      const tableRef = TABLES_TO_BACKUP[plan.name];
      const definitions = (tableRef.customerProfileId ? customerProfileBackupColumns(tableRef) : partyRestoreColumns(tableRef) ?? getTableColumns(tableRef)) as Record<string, any>;
      const projection = plan.columns.length ? plan.columns.map(column => `${quoteIdentifier(definitions[column].name)} AS ${quoteIdentifier(column)}`).join(", ") : "*";
      const [restored] = await connection.query<any[]>(`SELECT ${projection} FROM ${quoteIdentifier(plan.name)}`);
      assertRestoredRows(plan.name, plan.rows, restored, definitions);
    }
    const restoredFileCount = restoreFiles ? await restoreFiles() : 0;
    await connection.commit();
    transactionStarted = false;
    return { status: "passed", tableCount: snapshot.metadata.tables, totalRows: insertedRows, summary: `Complete catalog restored, core relationships and balances reconciled, every table read back before commit; ${restoredFileCount} external files read back` };
  } catch (error) {
    if (transactionStarted) await connection?.rollback();
    throw error;
  } finally {
    if (connection) {
      try { await connection.query("SET FOREIGN_KEY_CHECKS = 1"); } catch { /* preserve the original failure */ }
      connection.release();
    }
    await target.end();
  }
}

/** MySQL errors may contain full SQL rows or unique-field values; never store or log their raw message. */
export function formatRestoreDrillFailure(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^[A-Z][A-Z0-9_]{1,48}$/.test(code)) {
    return `Restore drill failed (${code})`;
  }
  if (error instanceof Error && error.message.startsWith("Restore target requires a value for ")) {
    return "Restore target schema rejects legacy NULL values in the backup";
  }
  return "Restore drill failed (validation or storage error)";
}

export async function runLatestRestoreDrill(): Promise<RestoreDrillResult | null> {
  const [latest] = await db.select().from(schema.backupRuns).where(eq(schema.backupRuns.status, "succeeded")).orderBy(desc(schema.backupRuns.createdAt)).limit(1);
  if (!latest) return null;
  const performedAt = new Date();
  try {
    const result = await runFullRestoreDrill(await downloadFromS3(latest.backupKey));
    await db.update(schema.backupRuns).set({ restoreDrillStatus: result.status, restoreDrillAt: performedAt, restoreDrillSummary: result.summary, updatedAt: performedAt }).where(eq(schema.backupRuns.id, latest.id));
    return result;
  } catch (error) {
    const summary = formatRestoreDrillFailure(error);
    await db.update(schema.backupRuns).set({ restoreDrillStatus: "failed", restoreDrillAt: performedAt, restoreDrillSummary: summary, updatedAt: performedAt }).where(eq(schema.backupRuns.id, latest.id));
    throw error;
  }
}

/**
 * Send notification to project owner via Forge API
 */
async function notifyOwner(title: string, content: string): Promise<boolean> {
  const { forgeBaseUrl, forgeKey } = getForgeConfig();
  if (!forgeBaseUrl || !forgeKey) return false;

  try {
    const resp = await fetch(
      `${forgeBaseUrl}/webdevtoken.v1.WebDevService/SendNotification`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${forgeKey}`,
          "connect-protocol-version": "1",
        },
        body: JSON.stringify({ title, content }),
      }
    );
    return resp.ok;
  } catch {
    return false;
  }
}

/**
 * Main backup handler
 */
/** The local isolated drill uses exactly the scheduled snapshot envelope, without upload. */
export function sealVerifiedSnapshot(backupData: BackupSnapshotData): string {
    const totalRows = Object.values(backupData).reduce((total, table) => total + table.count, 0);
    const jsonPayload = JSON.stringify({
      metadata: {
        timestamp: new Date().toISOString(),
        version: Object.hasOwn(backupData, CUSTOMER_DIRECTORY_BACKUP_TABLE) ? CUSTOMER_DIRECTORY_BACKUP_VERSION : "2.0",
        encryption: "aes-256-gcm",
        tables: Object.keys(backupData).length,
        totalRows,
        manifest: restoreManifest(backupData, Object.keys(TABLES_TO_BACKUP).filter(name => !OPTIONAL_TABLE_NAMES.includes(name))),
      },
      data: backupData,
    });

    const encryptedPayload = encryptBackupPayload(jsonPayload);
    validateBackupForRestore(encryptedPayload);
    return encryptedPayload;
}

export async function backupHandler(req: Request, res: Response): Promise<void> {
  const startTime = Date.now();
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupKey = `backups/${timestamp}-${nanoid(24)}.enc`;

  try {
    console.log(`[Backup] Starting scheduled database backup at ${new Date().toISOString()}`);

    // Export every table from one read-only, consistent database snapshot.
    // Any missing table or read error fails the backup before upload.
    const backupData = await collectConsistentBackupSnapshot();
    const totalRows = Object.values(backupData).reduce((total, table) => total + table.count, 0);

    // Encrypt the serialized snapshot before bytes leave the application.
    const encryptedPayload = sealVerifiedSnapshot(backupData);
    const buffer = Buffer.from(encryptedPayload, "utf-8");
    const sizeMB = (buffer.byteLength / (1024 * 1024)).toFixed(2);

    console.log(`[Backup] Exported ${Object.keys(backupData).length} tables, ${totalRows} rows, ${sizeMB} MB`);

    // Upload to S3
    await uploadToS3(backupKey, buffer, "application/vnd.milon.backup+aes-gcm");
    const completedAt = new Date();
    await recordBackupRun({
      backupKey,
      tableCount: Object.keys(backupData).length,
      totalRows,
      sizeBytes: buffer.byteLength,
      createdAt: completedAt,
    });
    const expiredCount = await applyBackupRetention(completedAt);
    const durationMs = Date.now() - startTime;

    console.log(`[Backup] Uploaded to S3: ${backupKey} (${durationMs}ms)`);

    // Successful backups are recorded in S3 and server logs without sending a daily owner email.

    res.json({
      ok: true,
      backup: {
        key: backupKey,
        encryption: "aes-256-gcm",
        tables: Object.keys(backupData).length,
        totalRows,
        sizeMB: parseFloat(sizeMB),
        durationMs,
        retentionDays: BACKUP_RETENTION_DAYS,
        expiredManifestEntries: expiredCount,
      },
    });
  } catch (error: unknown) {
    const durationMs = Date.now() - startTime;
    const summary = redactedBackupFailure(error);
    console.error(`[Backup] FAILED after ${durationMs}ms: ${summary}`);
    try {
      await db.insert(schema.auditLog).values(backupFailureAudit({
        id: nanoid(), attemptedAt: new Date(startTime), failedAt: new Date(), error,
      }));
    } catch {
      // Database outage may prevent persistence. Still emit a redacted operational failure.
      console.error("[Backup] Failed attempt could not be persisted to the audit log");
    }

    // Notify owner of failure
    await notifyOwner(
      "Database Backup Failed",
      `${summary}. Duration: ${durationMs}ms. Review the redacted backup attempt log.`
    );

    res.status(500).json({
      error: "Backup failed",
      code: "BACKUP_FAILED",
      timestamp: new Date().toISOString(),
    });
  }
}

/**
 * Manual backup trigger (admin only) - same logic but requires auth
 */
export async function manualBackupHandler(req: Request, res: Response): Promise<void> {
  // The auth check is done in the route mounting (server/index.ts)
  return backupHandler(req, res);
}

/** Weekly scheduled restore exercise. It never touches DATABASE_URL. */
export async function restoreDrillHandler(_req: Request, res: Response): Promise<void> {
  try {
    const result = await runLatestRestoreDrill();
    if (!result) {
      return void res.status(503).json({
        ok: false,
        code: "RESTORE_DRILL_PENDING",
        restoreDrill: { status: "pending" },
      });
    }
    if (result.status !== "passed") {
      return void res.status(503).json({
        ok: false,
        code: "RESTORE_DRILL_NOT_CONFIGURED",
        restoreDrill: { status: result.status, tableCount: result.tableCount, totalRows: result.totalRows },
      });
    }
    res.json({ ok: true, restoreDrill: { status: result.status, tableCount: result.tableCount, totalRows: result.totalRows } });
  } catch (error) {
    console.error("[BackupRestoreDrill] FAILED:", formatRestoreDrillFailure(error));
    await notifyOwner("Backup restore drill failed", "The isolated backup restore verification failed. Review the backup monitoring record and scheduled task logs.");
    res.status(500).json({ error: "Restore drill failed", code: "RESTORE_DRILL_FAILED", timestamp: new Date().toISOString() });
  }
}
