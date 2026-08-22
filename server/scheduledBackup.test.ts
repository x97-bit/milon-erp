import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Request, Response } from "express";

// Mock the db module
vi.mock("./db", () => ({
  db: {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockResolvedValue([
        { id: 1, name: "Test Item" },
        { id: 2, name: "Test Item 2" },
      ]),
    }),
  },
  pool: {},
}));

// Mock the schema module
vi.mock("../drizzle/schema", () => ({
  suppliers: { name: "suppliers" },
  supplierPurchases: { name: "supplier_purchases" },
  supplierPayments: { name: "supplier_payments" },
  maintenance: { name: "maintenance" },
  maintenanceParts: { name: "maintenance_parts" },
  inventory: { name: "inventory" },
  sales: { name: "sales" },
  saleItems: { name: "sale_items" },
  returns: { name: "returns" },
  exchanges: { name: "exchanges" },
  externalMaintenance: { name: "external_maintenance" },
  externalMaintenanceParts: { name: "external_maintenance_parts" },
  exchangeRateHistory: { name: "exchange_rate_history" },
  users: { name: "users" },
  settings: { name: "settings" },
  trash: { name: "trash" },
  userPermissions: { name: "user_permissions" },
  productCategories: { name: "product_categories" },
  expenses: { name: "expenses" },
  dailyFinancialSummary: { name: "daily_financial_summary" },
  debts: { name: "debts" },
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
  loyaltyCustomers: { name: "loyalty_customers" },
  pointsTransactions: { name: "points_transactions" },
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
      })
      // Mock notification response
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({}),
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
    expect(responseData.backup.tables).toBe(40);
    expect(responseData.backup.totalRows).toBeGreaterThanOrEqual(0);
    expect(responseData.backup.key).toMatch(/^backups\/db-backup-/);
    expect(responseData.backup.sizeMB).toBeGreaterThanOrEqual(0);
    expect(responseData.backup.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("should call S3 presign PUT with correct parameters", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ url: "https://s3.example.com/presigned-put-url" }),
      })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) });

    const { backupHandler } = await import("./scheduledBackup");

    const req = { url: "/api/scheduled/backup", headers: {} } as Request;
    const res = { json: vi.fn(), status: vi.fn().mockReturnThis() } as unknown as Response;

    await backupHandler(req, res);

    // First call should be presign PUT
    const presignCall = mockFetch.mock.calls[0];
    expect(presignCall[0]).toContain("v1/storage/presign/put");
    expect(presignCall[0]).toContain("path=backups%2Fdb-backup-");
    expect(presignCall[0]).toContain("contentType=application%2Fjson");
    expect(presignCall[1].headers.Authorization).toBe("Bearer test-api-key");
  });

  it("should send notification on success", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ url: "https://s3.example.com/presigned-put-url" }),
      })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) });

    const { backupHandler } = await import("./scheduledBackup");

    const req = { url: "/api/scheduled/backup", headers: {} } as Request;
    const res = { json: vi.fn(), status: vi.fn().mockReturnThis() } as unknown as Response;

    await backupHandler(req, res);

    // Third call should be notification
    const notifCall = mockFetch.mock.calls[2];
    expect(notifCall[0]).toContain("WebDevService/SendNotification");
    const notifBody = JSON.parse(notifCall[1].body);
    expect(notifBody.title).toContain("Database Backup Completed");
    expect(notifBody.content).toContain("Tables: 40");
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
      expect.objectContaining({
        error: expect.stringContaining("Presign PUT failed"),
        context: expect.objectContaining({ taskUid: "test-uid" }),
      })
    );
  });

  it("should return 500 when storage is not configured", async () => {
    process.env.BUILT_IN_FORGE_API_URL = "";
    process.env.BUILT_IN_FORGE_API_KEY = "";

    // Need to re-import to pick up new env
    vi.resetModules();
    vi.mock("./db", () => ({
      db: {
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockResolvedValue([{ id: 1 }]),
        }),
      },
      pool: {},
    }));
    vi.mock("../drizzle/schema", () => ({
      suppliers: { name: "suppliers" },
      supplierPurchases: { name: "supplier_purchases" },
      supplierPayments: { name: "supplier_payments" },
      maintenance: { name: "maintenance" },
      maintenanceParts: { name: "maintenance_parts" },
      inventory: { name: "inventory" },
      sales: { name: "sales" },
      saleItems: { name: "sale_items" },
      returns: { name: "returns" },
      exchanges: { name: "exchanges" },
      externalMaintenance: { name: "external_maintenance" },
      externalMaintenanceParts: { name: "external_maintenance_parts" },
      exchangeRateHistory: { name: "exchange_rate_history" },
      users: { name: "users" },
      settings: { name: "settings" },
      trash: { name: "trash" },
      userPermissions: { name: "user_permissions" },
      productCategories: { name: "product_categories" },
      expenses: { name: "expenses" },
      dailyFinancialSummary: { name: "daily_financial_summary" },
      debts: { name: "debts" },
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
      loyaltyCustomers: { name: "loyalty_customers" },
      pointsTransactions: { name: "points_transactions" },
      spinLog: { name: "spin_log" },
      wheelPrizes: { name: "wheel_prizes" },
      raffles: { name: "raffles" },
      predictionContests: { name: "prediction_contests" },
      predictionEntries: { name: "prediction_entries" },
    }));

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
      expect.objectContaining({
        error: expect.stringContaining("Storage not configured"),
      })
    );
  });
});
