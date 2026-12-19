import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Request, Response } from "express";

const { snapshotConnection } = vi.hoisted(() => ({
  snapshotConnection: {
    query: vi.fn().mockResolvedValue([[], []]),
    commit: vi.fn().mockResolvedValue(undefined),
    rollback: vi.fn().mockResolvedValue(undefined),
    release: vi.fn(),
  },
}));

vi.mock("drizzle-orm/mysql2", () => ({
  drizzle: vi.fn(() => ({
    select: vi.fn(() => ({ from: vi.fn().mockResolvedValue([{ id: 1, name: "Synthetic row" }]) })),
  })),
}));

// Mock the db module
vi.mock("./db", () => ({
  db: {
    select: vi.fn().mockReturnValue({
      from: vi.fn(() => {
        const rows = [{ id: 1, name: "Test Item" }, { id: 2, name: "Test Item 2" }];
        const chain: any = { where: vi.fn().mockResolvedValue([]), orderBy: vi.fn().mockResolvedValue([]) };
        chain.then = (resolve: any, reject: any) => Promise.resolve(rows).then(resolve, reject);
        return chain;
      }),
    }),
    insert: vi.fn(() => ({ values: vi.fn().mockResolvedValue({}) })),
    update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn().mockResolvedValue({}) })) })),
  },
  pool: { getConnection: vi.fn().mockResolvedValue(snapshotConnection) },
}));

// Mock the schema module
vi.mock("../drizzle/schema", async (importOriginal) => ({
  ...(await importOriginal()),
  suppliers: { name: "suppliers" },
  supplierPurchases: { name: "supplier_purchases" },
  supplierPayments: { name: "supplier_payments" },
  maintenance: { name: "maintenance" },
  maintenanceParts: { name: "maintenance_parts" },
  maintenanceEvents: { name: "maintenance_events" },
  inventory: { name: "inventory" },
  saleItems: { name: "sale_items" },
  returns: { name: "returns" },
  exchanges: { name: "exchanges" },
  externalMaintenanceParts: { name: "external_maintenance_parts" },
  externalMaintenancePhotos: { name: "external_maintenance_photos" },
  exchangeRateHistory: { name: "exchange_rate_history" },
  users: { name: "users" },
  settings: { name: "settings" },
  trash: { name: "trash" },
  userPermissions: { name: "user_permissions" },
  productCategories: { name: "product_categories" },
  expenses: { name: "expenses" },
  dailyFinancialSummary: { name: "daily_financial_summary" },
  debtPayments: { name: "debt_payments" },
  installments: { name: "installments" },
  installmentPayments: { name: "installment_payments" },
  accessoriesCategories: { name: "accessories_categories" },
  accessoriesInventory: { name: "accessories_inventory" },
  accessoriesSales: { name: "accessories_sales" },
  storeMembers: { name: "store_members" },
  subscriptions: { name: "subscriptions" },
  stores: { name: "stores" },
  auditLog: { name: "audit_log" },
  inventoryMovements: { name: "inventory_movements" },
  loyaltySettings: { name: "loyalty_settings" },
  spinLog: { name: "spin_log" },
  wheelPrizes: { name: "wheel_prizes" },
  raffles: { name: "raffles" },
  predictionContests: { name: "prediction_contests" },
  predictionEntries: { name: "prediction_entries" },
}));

// Mock global fetch
const mockFetch = vi.fn();
global.fetch = mockFetch;

describe("Scheduled Backup Handler", () => {
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    process.env.BUILT_IN_FORGE_API_URL = "https://forge.example.com";
    process.env.BUILT_IN_FORGE_API_KEY = "test-api-key";
    process.env.JWT_SECRET = "scheduled-backup-test-secret";
    vi.clearAllMocks();
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("should export all tables and upload to S3", async () => {
    // Mock presign PUT response
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ url: "https://s3.example.com/presigned-put-url" }),
      })
      // Mock S3 PUT response
      .mockResolvedValueOnce({
        ok: true,
      });

    const { backupHandler } = await import("./scheduledBackup");

    const req = {
      url: "/api/scheduled/backup",
      headers: {},
    } as Request;

    let responseData: any = null;
    const res = {
      json: vi.fn((data) => {
        responseData = data;
      }),
      status: vi.fn().mockReturnThis(),
    } as unknown as Response;

    await backupHandler(req, res);

    expect(res.json).toHaveBeenCalledTimes(1);
    expect(responseData).toBeDefined();
    expect(responseData.ok).toBe(true);
    expect(responseData.backup).toBeDefined();
    expect(responseData.backup.tables).toBeGreaterThanOrEqual(60);
    expect(responseData.backup.totalRows).toBeGreaterThanOrEqual(0);
    expect(responseData.backup.key).toMatch(/^backups\/.*-[A-Za-z0-9_-]{24}\.enc$/);
    expect(responseData.backup.encryption).toBe("aes-256-gcm");
    expect(responseData.backup.sizeMB).toBeGreaterThanOrEqual(0);
    expect(responseData.backup.durationMs).toBeGreaterThanOrEqual(0);
    expect(responseData.backup.retentionDays).toBe(30);
    const { db } = await import("./db");
    expect(db.insert).toHaveBeenCalledTimes(1);
    expect(snapshotConnection.query).toHaveBeenCalledWith("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    expect(snapshotConnection.commit).toHaveBeenCalledOnce();
    expect(snapshotConnection.release).toHaveBeenCalledOnce();
  });

  it("validates that an encrypted snapshot can be read for restoration before it is uploaded", async () => {
    const { validateBackupForRestore } = await import("./scheduledBackup");
    const { encrypt } = await import("./utils/encryption");
    const encrypted = encrypt(JSON.stringify({
      metadata: { encryption: "aes-256-gcm", tables: 1, totalRows: 2 },
      data: { sales: { count: 2, rows: [{ id: "sale-1" }, { id: "sale-2" }] } },
    }));

    const restored = validateBackupForRestore(encrypted);
    expect(restored.metadata).toMatchObject({ encryption: "aes-256-gcm", tables: 1, totalRows: 2 });
    expect(restored.data.sales.rows).toEqual([{ id: "sale-1" }, { id: "sale-2" }]);
  });

  it("rejects a snapshot whose metadata row count does not match its tables", async () => {
    const { validateBackupForRestore } = await import("./scheduledBackup");
    const { encrypt } = await import("./utils/encryption");
    const encrypted = encrypt(JSON.stringify({
      metadata: { encryption: "aes-256-gcm", tables: 1, totalRows: 99 },
      data: { sales: { count: 1, rows: [{ id: "sale-1" }] } },
    }));

    expect(() => validateBackupForRestore(encrypted)).toThrow("metadata row count");
  });

  it("marks a restore drill as not configured instead of touching production when no isolated database is supplied", async () => {
    delete process.env.BACKUP_RESTORE_DRILL_DATABASE_URL;
    const { runFullRestoreDrill } = await import("./scheduledBackup");
    const { encrypt } = await import("./utils/encryption");
    const result = await runFullRestoreDrill(encrypt(JSON.stringify({
      metadata: { encryption: "aes-256-gcm", tables: 1, totalRows: 1 },
      data: { sales: { count: 1, rows: [{ id: "sale-1" }] } },
    })));

    expect(result).toMatchObject({ status: "not_configured", tableCount: 1, totalRows: 1 });
  });

  it("refuses a restore drill target that points at the production database", async () => {
    process.env.DATABASE_URL = "mysql://user:pass@db.example.com/milon_production";
    process.env.BACKUP_RESTORE_DRILL_DATABASE_URL = "mysql://user:pass@db.example.com/milon_production";
    const { runFullRestoreDrill } = await import("./scheduledBackup");
    const { encrypt } = await import("./utils/encryption");

    await expect(runFullRestoreDrill(encrypt(JSON.stringify({
      metadata: { encryption: "aes-256-gcm", tables: 1, totalRows: 0 },
      data: { sales: { count: 0, rows: [] } },
    })))).rejects.toThrow("separate non-production database");
  });

  it("expires application access to manifests whose 30-day retention window has ended", async () => {
    const { db } = await import("./db");
    const expired = { id: "backup-old", backupKey: "backups/private-old.enc" };
    const where = vi.fn().mockResolvedValue([expired]);
    vi.mocked(db.select).mockReturnValueOnce({ from: vi.fn(() => ({ where })) } as any);

    const { applyBackupRetention } = await import("./scheduledBackup");
    const count = await applyBackupRetention(new Date("2026-09-05T00:00:00Z"));

    expect(count).toBe(1);
    expect(db.update).toHaveBeenCalledTimes(1);
    const updateChain = vi.mocked(db.update).mock.results[0]?.value as any;
    expect(updateChain.set).toHaveBeenCalledWith(expect.objectContaining({
      status: "expired",
      backupKey: "expired/backup-old",
    }));
  });

  it("should call S3 presign PUT with correct parameters", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ url: "https://s3.example.com/presigned-put-url" }),
      })
      .mockResolvedValueOnce({ ok: true });

    const { backupHandler } = await import("./scheduledBackup");

    const req = { url: "/api/scheduled/backup", headers: {} } as Request;
    const res = { json: vi.fn(), status: vi.fn().mockReturnThis() } as unknown as Response;

    await backupHandler(req, res);

    // First call should be presign PUT
    const presignCall = mockFetch.mock.calls[0];
    expect(presignCall[0]).toContain("v1/storage/presign/put");
    expect(presignCall[0]).toContain("path=backups%2F");
    expect(presignCall[0]).toContain("contentType=application%2Fvnd.milon.backup%2Baes-gcm");
    expect(presignCall[1].headers.Authorization).toBe("Bearer test-api-key");
  });

  it("should not send a notification on success", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ url: "https://s3.example.com/presigned-put-url" }),
      })
      .mockResolvedValueOnce({ ok: true });

    const { backupHandler } = await import("./scheduledBackup");

    const req = { url: "/api/scheduled/backup", headers: {} } as Request;
    const res = { json: vi.fn(), status: vi.fn().mockReturnThis() } as unknown as Response;

    await backupHandler(req, res);

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls.some(([url]) => String(url).includes("WebDevService/SendNotification"))).toBe(false);
  });

  it("should return 500 and notify on S3 upload failure", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        text: async () => "Internal Server Error",
      })
      // Notification for failure
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) });

    const { backupHandler } = await import("./scheduledBackup");

    const req = {
      url: "/api/scheduled/backup",
      headers: { "x-manus-cron-task-uid": "test-uid" },
    } as unknown as Request;

    let statusCode = 200;
    const res = {
      json: vi.fn(),
      status: vi.fn((code: number) => {
        statusCode = code;
        return res;
      }),
    } as unknown as Response;

    await backupHandler(req, res);

    expect(statusCode).toBe(500);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: "Backup failed", code: "BACKUP_FAILED" })
    );
  });

  it("should return 500 when storage is not configured", async () => {
    process.env.BUILT_IN_FORGE_API_URL = "";
    process.env.BUILT_IN_FORGE_API_KEY = "";

    // Mock notification (will fail since no URL)
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({}) });

    const { backupHandler } = await import("./scheduledBackup");

    const req = { url: "/api/scheduled/backup", headers: {} } as Request;
    let statusCode = 200;
    const res = {
      json: vi.fn(),
      status: vi.fn((code: number) => {
        statusCode = code;
        return res;
      }),
    } as unknown as Response;

    await backupHandler(req, res);

    expect(statusCode).toBe(500);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: "Backup failed", code: "BACKUP_FAILED" })
    );
  });
});
