import { db } from "./db";
import { superAdminProcedure } from "./trpc";
import { readBackupMonitoring } from "./backupMonitoring";

/** Monitoring-only procedures. Uses the existing live-identity and admin gate unchanged. */
export const backupMonitoringProcedures = {
  backupMonitoring: superAdminProcedure.query(() => readBackupMonitoring(db)),
};
