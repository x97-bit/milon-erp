/**
 * Scheduled Database Backup Handler
 * 
 * Triggered daily at 3:00 AM UTC via Heartbeat cron.
 * Exports all database tables to JSON and uploads to S3 storage.
 * Sends a notification to the project owner with backup summary.
 * 
 * Route: POST /api/scheduled/backup
 */

import type { Request, Response } from "express";
import { db, pool } from "./db";
import * as schema from "../drizzle/schema";

// All tables to backup (table name -> drizzle table reference)
const TABLES_TO_BACKUP: Record<string, any> = {
  suppliers: schema.suppliers,
  supplier_purchases: schema.supplierPurchases,
  supplier_payments: schema.supplierPayments,
  maintenance: schema.maintenance,
  maintenance_parts: schema.maintenanceParts,
  inventory: schema.inventory,
  sales: schema.sales,
  sale_items: schema.saleItems,
  returns: schema.returns,
  exchanges: schema.exchanges,
  external_maintenance: schema.externalMaintenance,
  external_maintenance_parts: schema.externalMaintenanceParts,
  exchange_rate_history: schema.exchangeRateHistory,
  users: schema.users,
  settings: schema.settings,
  trash: schema.trash,
  user_permissions: schema.userPermissions,
  product_categories: schema.productCategories,
  expenses: schema.expenses,
  daily_financial_summary: schema.dailyFinancialSummary,
  debts: schema.debts,
  debt_payments: schema.debtPayments,
  installments: schema.installments,
  installment_payments: schema.installmentPayments,
  accessories_categories: schema.accessoriesCategories,
  accessories_inventory: schema.accessoriesInventory,
  accessories_sales: schema.accessoriesSales,
  store_members: schema.storeMembers,
  subscriptions: schema.subscriptions,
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
};

// Forge API helpers
const getForgeConfig = () => {
  const forgeBaseUrl = (process.env.BUILT_IN_FORGE_API_URL || "").replace(/\/+$/, "");
  const forgeKey = process.env.BUILT_IN_FORGE_API_KEY || "";
  return { forgeBaseUrl, forgeKey };
};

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
    body: data,
  });

  if (!uploadResp.ok) {
    throw new Error(`S3 PUT failed (${uploadResp.status})`);
  }

  // Return the storage path for later retrieval
  return { url: `/manus-storage/${key}` };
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
export async function backupHandler(req: Request, res: Response): Promise<void> {
  const startTime = Date.now();
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupKey = `backups/db-backup-${timestamp}.json`;

  try {
    console.log(`[Backup] Starting scheduled database backup at ${new Date().toISOString()}`);

    // Export all tables
    const backupData: Record<string, { count: number; rows: any[] }> = {};
    let totalRows = 0;
    const errors: string[] = [];

    for (const [tableName, tableRef] of Object.entries(TABLES_TO_BACKUP)) {
      try {
        const rows = await db.select().from(tableRef);
        backupData[tableName] = { count: rows.length, rows };
        totalRows += rows.length;
      } catch (err: any) {
        // Some tables might not exist yet in the DB
        console.warn(`[Backup] Warning: Could not export table "${tableName}": ${err.message}`);
        errors.push(`${tableName}: ${err.message}`);
      }
    }

    // Serialize to JSON
    const jsonPayload = JSON.stringify({
      metadata: {
        timestamp: new Date().toISOString(),
        version: "1.0",
        tables: Object.keys(backupData).length,
        totalRows,
        errors: errors.length > 0 ? errors : undefined,
      },
      data: backupData,
    });

    const buffer = Buffer.from(jsonPayload, "utf-8");
    const sizeMB = (buffer.byteLength / (1024 * 1024)).toFixed(2);

    console.log(`[Backup] Exported ${Object.keys(backupData).length} tables, ${totalRows} rows, ${sizeMB} MB`);

    // Upload to S3
    const { url } = await uploadToS3(backupKey, buffer, "application/json");
    const durationMs = Date.now() - startTime;

    console.log(`[Backup] Uploaded to S3: ${backupKey} (${durationMs}ms)`);

    // Send notification to owner
    const tablesSummary = Object.entries(backupData)
      .map(([name, { count }]) => `${name}: ${count}`)
      .join("\n");

    await notifyOwner(
      "✅ Database Backup Completed",
      `Backup completed successfully.\n\n` +
        `📅 Time: ${new Date().toISOString()}\n` +
        `📊 Tables: ${Object.keys(backupData).length}\n` +
        `📝 Total Rows: ${totalRows.toLocaleString()}\n` +
        `💾 Size: ${sizeMB} MB\n` +
        `⏱️ Duration: ${durationMs}ms\n` +
        `📁 File: ${backupKey}\n` +
        (errors.length > 0 ? `\n⚠️ Warnings (${errors.length}):\n${errors.join("\n")}` : "") +
        `\n\n--- Table Details ---\n${tablesSummary}`
    );

    res.json({
      ok: true,
      backup: {
        key: backupKey,
        url,
        tables: Object.keys(backupData).length,
        totalRows,
        sizeMB: parseFloat(sizeMB),
        durationMs,
        errors: errors.length > 0 ? errors : undefined,
      },
    });
  } catch (error: any) {
    const durationMs = Date.now() - startTime;
    console.error(`[Backup] FAILED after ${durationMs}ms:`, error.message);

    // Notify owner of failure
    await notifyOwner(
      "❌ Database Backup Failed",
      `Backup failed after ${durationMs}ms.\n\nError: ${error.message}\n\nStack: ${error.stack?.slice(0, 500) || "N/A"}`
    );

    res.status(500).json({
      error: error.message,
      stack: error.stack?.slice(0, 500),
      context: { url: req.url, taskUid: req.headers["x-manus-cron-task-uid"] },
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
