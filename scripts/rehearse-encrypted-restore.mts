import { randomBytes } from "node:crypto";
import { createPool } from "mysql2/promise";

// This local-only exercise never downloads a customer backup or touches WebDev.
// The official restore function deletes target rows; refuse even one existing row.
const sourceUrl = new URL(process.env.DATABASE_URL || "mysql://invalid/invalid");
const targetName = process.env.RESTORE_LAB_TARGET_DATABASE || "";
if (process.env.RUN_DB_INTEGRATION !== "1" || process.env.NODE_ENV === "production" ||
    sourceUrl.hostname !== "127.0.0.1" || sourceUrl.port !== "3307" ||
    sourceUrl.pathname !== "/milon_current_test" ||
    !/^milon_restore_app_[a-z0-9_]+_test$/.test(targetName)) {
  throw new Error("Encrypted restore rehearsal is restricted to the local synthetic MySQL source.");
}
const targetUrl = new URL(sourceUrl);
targetUrl.pathname = `/${targetName}`;
const targetPool = createPool({ uri: targetUrl.toString(), connectionLimit: 1 });
let restoreStarted = false;
try {
  const [tableRows] = await targetPool.query<Array<{ TABLE_NAME: string } & import("mysql2").RowDataPacket>>(
    "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'",
  );
  if (tableRows.length !== 95) throw new Error(`Unexpected target schema table count: ${tableRows.length}`);
  for (const { TABLE_NAME: table } of tableRows) {
    if (!/^[a-z0-9_]+$/.test(table)) throw new Error("Unexpected table identifier in local restore schema");
    const [[row]] = await targetPool.query<Array<{ count: number } & import("mysql2").RowDataPacket>>(
      `SELECT COUNT(*) AS count FROM \`${table}\``,
    );
    if (Number(row.count) !== 0) throw new Error(`Refusing to overwrite a nonempty table: ${table}`);
  }
  // A disposable secret, never the actual application's signing/encryption key.
  process.env.JWT_SECRET = randomBytes(40).toString("hex");
  process.env.BACKUP_RESTORE_DRILL_DATABASE_URL = targetUrl.toString();
  const { collectConsistentBackupSnapshot, runFullRestoreDrill, TABLES_TO_BACKUP } =
    await import("../server/scheduledBackup");
  const { encryptBackupPayload: encrypt } = await import("../server/backupEncryption");
  const snapshot = await collectConsistentBackupSnapshot();
  const tableNames = Object.keys(TABLES_TO_BACKUP);
  const totalRows = Object.values(snapshot).reduce((count, value) => count + value.count, 0);
  if (tableNames.length !== tableRows.length || tableNames.some((name) => !snapshot[name])) {
    throw new Error("Snapshot and target table inventories do not match");
  }
  const payload = encrypt(JSON.stringify({
    metadata: { encryption: "aes-256-gcm", tables: tableNames.length, totalRows }, data: snapshot,
  }));
  restoreStarted = true;
  const result = await runFullRestoreDrill(payload);
  if (result.status !== "passed" || result.tableCount !== tableNames.length || result.totalRows !== totalRows) {
    throw new Error("Application restore did not report matching table and row totals");
  }
  for (const [name, table] of Object.entries(snapshot)) {
    const [[row]] = await targetPool.query<Array<{ count: number } & import("mysql2").RowDataPacket>>(
      `SELECT COUNT(*) AS count FROM \`${name}\``,
    );
    if (Number(row.count) !== table.count) throw new Error(`Post-restore count mismatch: ${name}`);
  }
  console.log(`Synthetic AES-256-GCM restore verified: ${tableNames.length} tables, ${totalRows} rows; original database untouched.`);
} catch (error) {
  // If it failed after entering the restore function, target may be partially populated.
  // Keep it for diagnosis; NEVER automatically clear/retry that target.
  if (restoreStarted) console.error("Restore target must be inspected; automatic retry is forbidden.");
  throw error;
} finally {
  await targetPool.end();
  delete process.env.BACKUP_RESTORE_DRILL_DATABASE_URL;
}
// Importing the production DB layer starts its cache timer/Redis client; this
// one-off process has no server to keep alive once the lab checks have passed.
process.exit(0);
