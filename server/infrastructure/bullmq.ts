/**
 * Unsupported legacy BullMQ proposal — NOT a deployed background execution path.
 *
 * Supported scheduled work runs through authenticated HTTP endpoints invoked by
 * Manus Heartbeat. See server/index.ts and ecosystem.config.cjs. The build emits
 * index.js and face-worker.js, not a standalone BullMQ worker. Importing this
 * module must never connect to Redis, enqueue work, or claim an unperformed effect.
 *
 * Public names remain as explicit fail-closed compatibility guards. A real queue
 * requires an approved durable executor and effect/retry tests before activation;
 * it must not replace the existing HTTP handlers merely by starting these guards.
 */
export const SUPPORTED_BACKGROUND_EXECUTION = Object.freeze({
  scheduler: "Manus Heartbeat",
  transport: "authenticated HTTP",
  routes: Object.freeze([
    "/api/scheduled/backup",
    "/api/scheduled/backup-restore-drill",
    "/api/scheduled/warranty-check",
    "/api/scheduled/subscription-check",
    "/api/scheduled/notification-check",
    "/api/scheduled/maintenance-sla-check",
  ]),
});

export class UnsupportedBackgroundTaskError extends Error {
  readonly code = "BACKGROUND_TASK_UNSUPPORTED";
  constructor(readonly task: string) {
    super(`BullMQ task '${task}' is not implemented. Use the supported Manus Heartbeat authenticated HTTP handlers; no work was performed.`);
    this.name = "UnsupportedBackgroundTaskError";
  }
}

function unsupported(task: string): never {
  throw new UnsupportedBackgroundTaskError(task);
}

/** Compatibility handles, not live queues. No constructor or import opens Redis. */
function disabledQueue(name: string) {
  return Object.freeze({
    name,
    async add(_jobName: string, _data: unknown, _options?: unknown): Promise<never> {
      return unsupported(name);
    },
  });
}
export const backupQueue = disabledQueue("backup");
export const reportQueue = disabledQueue("report");
export const notificationQueue = disabledQueue("notification");
export const cleanupQueue = disabledQueue("cleanup");
export const subscriptionQueue = disabledQueue("subscription");

export interface BackupJobData {
  storeId: string;
  type: "full" | "incremental";
  triggeredBy: string;
}
export interface ReportJobData {
  storeId: string;
  reportType: "daily" | "weekly" | "monthly" | "custom";
  dateFrom: string;
  dateTo: string;
  requestedBy: string;
}
export interface NotificationJobData {
  storeId: string;
  type: "warranty_expiring" | "installment_due" | "low_stock" | "subscription_expiring";
  recipients: string[];
  data: Record<string, unknown>;
}
export interface CleanupJobData {
  type: "trash" | "sessions" | "audit_log" | "temp_files";
  olderThanDays: number;
}
export interface SubscriptionJobData {
  action: "check_expiry" | "send_reminders" | "deactivate_expired";
}

export async function scheduleRecurringJobs(): Promise<void> {
  unsupported("scheduleRecurringJobs");
}
export function startWorkers(): void {
  unsupported("startWorkers");
}
export async function queueBackup(_storeId: string, _triggeredBy: string): Promise<string> {
  return unsupported("backup");
}
export async function queueReport(_data: ReportJobData): Promise<string> {
  return unsupported("report");
}
export async function queueNotification(_data: NotificationJobData): Promise<string> {
  return unsupported("notification");
}
