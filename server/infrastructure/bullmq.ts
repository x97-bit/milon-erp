/**
 * Milon ERP: BullMQ Background Job Processing
 * 
 * DEPLOYMENT INSTRUCTIONS:
 * 1. Install: pnpm add bullmq
 * 2. Requires Redis (same REDIS_URL as cache layer)
 * 3. Start worker: node dist/worker.js (or via PM2 ecosystem)
 * 
 * JOB TYPES:
 * - backup: Automated daily database backup
 * - report: Generate and cache complex reports
 * - notification: Send push/email notifications
 * - cleanup: Clean expired trash, sessions, audit logs
 * - subscription: Check and update subscription statuses
 */

import { Queue, Worker, Job, QueueEvents } from "bullmq";

// ============================================================
// CONFIGURATION
// ============================================================

const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";

const connection = {
  host: new URL(REDIS_URL).hostname,
  port: parseInt(new URL(REDIS_URL).port || "6379"),
  password: new URL(REDIS_URL).password || undefined,
};

// ============================================================
// QUEUES
// ============================================================

export const backupQueue = new Queue("backup", { connection });
export const reportQueue = new Queue("report", { connection });
export const notificationQueue = new Queue("notification", { connection });
export const cleanupQueue = new Queue("cleanup", { connection });
export const subscriptionQueue = new Queue("subscription", { connection });

// ============================================================
// JOB DEFINITIONS
// ============================================================

export interface BackupJobData {
  storeId: string;
  type: "full" | "incremental";
  triggeredBy: string; // userId or "system"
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
  recipients: string[]; // userIds
  data: Record<string, unknown>;
}

export interface CleanupJobData {
  type: "trash" | "sessions" | "audit_log" | "temp_files";
  olderThanDays: number;
}

export interface SubscriptionJobData {
  action: "check_expiry" | "send_reminders" | "deactivate_expired";
}

// ============================================================
// SCHEDULE RECURRING JOBS
// ============================================================

export async function scheduleRecurringJobs(): Promise<void> {
  // Daily cleanup at 3:00 AM
  await cleanupQueue.add(
    "daily-cleanup",
    { type: "trash", olderThanDays: 30 } as CleanupJobData,
    {
      repeat: { pattern: "0 3 * * *" }, // Cron: 3 AM daily
      removeOnComplete: 100,
      removeOnFail: 50,
    }
  );

  // Subscription check every 6 hours
  await subscriptionQueue.add(
    "check-subscriptions",
    { action: "check_expiry" } as SubscriptionJobData,
    {
      repeat: { pattern: "0 */6 * * *" }, // Every 6 hours
      removeOnComplete: 50,
      removeOnFail: 20,
    }
  );

  // Warranty expiry notifications daily at 9 AM
  await notificationQueue.add(
    "warranty-reminders",
    {
      storeId: "*", // All stores
      type: "warranty_expiring",
      recipients: [],
      data: { daysBeforeExpiry: 7 },
    } as NotificationJobData,
    {
      repeat: { pattern: "0 9 * * *" }, // 9 AM daily
      removeOnComplete: 100,
      removeOnFail: 50,
    }
  );

  // Installment due reminders daily at 8 AM
  await notificationQueue.add(
    "installment-reminders",
    {
      storeId: "*",
      type: "installment_due",
      recipients: [],
      data: { daysBeforeDue: 3 },
    } as NotificationJobData,
    {
      repeat: { pattern: "0 8 * * *" }, // 8 AM daily
      removeOnComplete: 100,
      removeOnFail: 50,
    }
  );

  console.log("[BullMQ] Recurring jobs scheduled");
}

// ============================================================
// WORKERS (Process Jobs)
// ============================================================

export function startWorkers(): void {
  // Backup Worker
  const backupWorker = new Worker(
    "backup",
    async (job: Job<BackupJobData>) => {
      console.log(`[Backup] Processing: ${job.data.storeId} (${job.data.type})`);
      // TODO: Implement actual backup logic
      // - Export store data to JSON
      // - Upload to S3
      // - Record in backup_history table
      await job.updateProgress(100);
      return { success: true, timestamp: Date.now() };
    },
    { connection, concurrency: 2 }
  );

  // Report Worker
  const reportWorker = new Worker(
    "report",
    async (job: Job<ReportJobData>) => {
      console.log(`[Report] Generating: ${job.data.reportType} for ${job.data.storeId}`);
      // TODO: Implement report generation
      // - Query database for date range
      // - Calculate statistics
      // - Generate PDF/Excel
      // - Cache result in Redis
      await job.updateProgress(100);
      return { success: true, reportUrl: "" };
    },
    { connection, concurrency: 3 }
  );

  // Notification Worker
  const notificationWorker = new Worker(
    "notification",
    async (job: Job<NotificationJobData>) => {
      console.log(`[Notification] Sending: ${job.data.type} to ${job.data.recipients.length} users`);
      // TODO: Implement notification sending
      // - Query relevant data (expiring warranties, due installments)
      // - Send push notifications via Manus notification API
      // - Record in notification_log
      await job.updateProgress(100);
      return { success: true, sent: job.data.recipients.length };
    },
    { connection, concurrency: 5 }
  );

  // Cleanup Worker
  const cleanupWorker = new Worker(
    "cleanup",
    async (job: Job<CleanupJobData>) => {
      console.log(`[Cleanup] Running: ${job.data.type} (older than ${job.data.olderThanDays} days)`);
      // TODO: Implement cleanup logic
      // - Delete expired trash items
      // - Clear old sessions
      // - Archive old audit logs
      await job.updateProgress(100);
      return { success: true, deletedCount: 0 };
    },
    { connection, concurrency: 1 }
  );

  // Subscription Worker
  const subscriptionWorker = new Worker(
    "subscription",
    async (job: Job<SubscriptionJobData>) => {
      console.log(`[Subscription] Action: ${job.data.action}`);
      // TODO: Implement subscription management
      // - Check expiring subscriptions
      // - Send renewal reminders
      // - Deactivate expired stores
      await job.updateProgress(100);
      return { success: true };
    },
    { connection, concurrency: 1 }
  );

  // Error handling for all workers
  [backupWorker, reportWorker, notificationWorker, cleanupWorker, subscriptionWorker].forEach(
    (worker) => {
      worker.on("failed", (job: Job | undefined, err: Error) => {
        console.error(`[Worker ${worker.name}] Job ${job?.id} failed:`, err.message);
      });
      worker.on("completed", (job: Job) => {
        console.log(`[Worker ${worker.name}] Job ${job.id} completed`);
      });
    }
  );

  console.log("[BullMQ] All workers started");
}

// ============================================================
// API: Add Jobs Programmatically
// ============================================================

/**
 * Queue a backup job for a store
 */
export async function queueBackup(storeId: string, triggeredBy: string): Promise<string> {
  const job = await backupQueue.add(
    `backup-${storeId}`,
    { storeId, type: "full", triggeredBy } as BackupJobData,
    {
      attempts: 3,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: 50,
    }
  );
  return job.id || "";
}

/**
 * Queue a report generation job
 */
export async function queueReport(data: ReportJobData): Promise<string> {
  const job = await reportQueue.add(`report-${data.storeId}-${data.reportType}`, data, {
    attempts: 2,
    backoff: { type: "fixed", delay: 10000 },
    removeOnComplete: 20,
  });
  return job.id || "";
}

/**
 * Queue a notification job
 */
export async function queueNotification(data: NotificationJobData): Promise<string> {
  const job = await notificationQueue.add(`notify-${data.type}`, data, {
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: 100,
  });
  return job.id || "";
}
