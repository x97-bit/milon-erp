import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

const databaseUrl = assertDatabaseIntegrationEnvironment();
const target = new URL(databaseUrl);
if (target.hostname !== "127.0.0.1" || target.port !== "3349" || target.pathname !== "/xm_profile_20261211_test" || target.username !== "xm_profile_lab") {
  throw new Error("Statement identity tests require the specifically authorized isolated customer-profile lab.");
}

// Real local MySQL storage, mounted app router and real permission middleware.
// Replace only unrelated distributed cache/metrics infrastructure: no Redis or external network.
vi.mock("./db", async () => {
  const mysql = await import("mysql2/promise");
  const { drizzle } = await import("drizzle-orm/mysql2");
  const schema = await import("../drizzle/schema");
  const pool = mysql.createPool({ uri: process.env.DATABASE_URL, connectionLimit: 4 });
  return {
    db: drizzle(pool, { schema, mode: "default" }), schema, pool,
    queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined), invalidate: vi.fn() },
    CACHE_TTL: { SUBSCRIPTION: 60_000 }, metricsCollector: { recordRequest: vi.fn(), recordError: vi.fn() },
  };
});

const run = nanoid(6);
const prefix = `stmt-lab-${run}-`;
const storeA = `${prefix}store-a`, storeB = `${prefix}store-b`;
const name = `${prefix}same-name`, phone = "07700000000";
const id = (suffix: string) => `${prefix}${suffix}`;
let appRouter: typeof import("./routers")["appRouter"];
let db: typeof import("./db")["db"];
let schema: typeof import("./db")["schema"];
let pool: typeof import("./db")["pool"];
let profiles: typeof import("../drizzle/customerDirectorySchema")["storeCustomers"];
const context = (storeId = storeA, role: "store_admin" | "user" = "store_admin") => ({
  req: {} as any, res: {} as any,
  user: { userId: id(role === "user" ? "denied-user" : "owner"), storeId, role, name: "Synthetic lab owner" },
});
const caller = () => appRouter.createCaller(context()).accounting.statements;

beforeAll(async () => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  ({ db, schema, pool } = await import("./db"));
  ({ storeCustomers: profiles } = await import("../drizzle/customerDirectorySchema"));
  ({ appRouter } = await import("./routers"));
  await db.insert(profiles).values(["a", "b", "foreign", "empty"].map(key => ({
    id: id(`profile-${key}`), storeId: key === "foreign" ? storeB : storeA,
    name, nameKey: name, phone, phoneKey: phone, publicCode: id(`code-${key}`),
    requestKeyHash: id(`request-${key}`), payloadHash: id(`payload-${key}`),
  })));
  const saleRows = [
    ["a1", storeA, id("profile-a"), name, 100, "posted"],
    ["a2", storeA, id("profile-a"), `${prefix}old-snapshot-name`, 20, "posted"],
    ["b", storeA, id("profile-b"), name, 500, "posted"],
    ["legacy", storeA, null, name, 30, "posted"],
    ["void", storeA, id("profile-a"), name, 8000, "voided"],
    ["foreign", storeB, id("profile-foreign"), name, 999, "posted"],
    ["bad-pointer", storeA, id("profile-foreign"), name, 999, "posted"],
  ] as const;
  await db.insert(schema.sales).values(saleRows.map(([key, storeId, customerProfileId, customerName, totalPriceDinar, status], index) => ({
    id: id(`sale-${key}`), storeId, customerProfileId, customerName, customerPhone: phone,
    sellerName: "Synthetic", saleDate: "2026-12-01", invoiceNumber: `ST-${run}-${index}`,
    totalPriceDinar, status, linkedInstallmentId: key === "a1" ? id("installment") : key === "b" ? id("installment-b") : key === "void" ? id("installment-cancelled") : key === "legacy" ? id("installment-legacy") : key === "foreign" ? id("installment-foreign") : null,
  })));
  await db.insert(schema.saleItems).values(saleRows.map(([key, storeId]) => ({
    id: id(`item-${key}`), storeId, saleId: id(`sale-${key}`), inventoryId: id("inventory"), name: "Synthetic item",
    quantity: key === "a1" ? 3 : key === "legacy" ? 4 : 1, returnedQuantity: key === "a1" ? 1 : 0,
  })));
  const debtRows = [
    ["a", storeA, id("profile-a"), name, "IQD", 150, 50, 100, "receivable"],
    ["b", storeA, id("profile-b"), name, "IQD", 200, 0, 200, "receivable"],
    ["b-usd", storeA, id("profile-b"), name, "USD", 19.99, 0, 19.99, "receivable"],
    ["legacy", storeA, null, name, "IQD", 50, 10, 40, "receivable"],
    ["foreign", storeB, id("profile-foreign"), name, "IQD", 999, 0, 999, "receivable"],
    ["foreign-legacy", storeB, null, name, "IQD", 999, 0, 999, "receivable"],
    ["bad-pointer", storeA, id("profile-foreign"), name, "IQD", 999, 0, 999, "receivable"],
    ["payable", storeA, id("profile-a"), name, "IQD", 999, 0, 999, "payable"],
    ["other", storeA, null, `${prefix}unrelated-person`, "IQD", 777, 0, 777, "receivable"],
  ] as const;
  await db.insert(schema.debts).values(debtRows.map(([key, storeId, customerProfileId, customerName, currency, total, paid, remaining, direction]) => ({
    id: id(`debt-${key}`), storeId, customerProfileId, customerName, customerPhone: phone, currency,
    totalAmount: String(total), paidAmount: String(paid), remainingAmount: String(remaining), direction,
  })));
  await db.insert(schema.debtTransactions).values(debtRows.map(([key, , , , , total]) => ({
    id: id(`movement-${key}`), debtId: id(`debt-${key}`), amount: String(total),
    transactionDate: "2026-12-01", type: "purchase", description: id(`evidence-${key}`),
  })));
  await db.insert(schema.debtPayments).values([
    { id: id("payment-a"), debtId: id("debt-a"), amount: "50", paymentDate: "2026-12-02" },
    { id: id("payment-legacy"), debtId: id("debt-legacy"), amount: "10", paymentDate: "2026-12-02" },
  ]);
  await db.insert(schema.installments).values([
    { id: id("installment"), storeId: storeA, customerName: `${prefix}old-contract-name`, customerPhone: phone,
      itemDescription: "Synthetic explicitly profiled contract A", totalPrice: "70", paidAmount: "20", remainingAmount: "50", startDate: "2026-12-01", status: "active" },
    { id: id("installment-b"), storeId: storeA, customerName: name, customerPhone: phone,
      itemDescription: "Synthetic explicitly profiled contract B", totalPrice: "80", paidAmount: "20", remainingAmount: "60", startDate: "2026-12-01", status: "overdue" },
    { id: id("installment-legacy"), storeId: storeA, customerName: name, customerPhone: phone,
      itemDescription: "Synthetic unlinked historical contract", totalPrice: "50", paidAmount: "20", remainingAmount: "30", startDate: "2026-12-01", status: "active" },
    { id: id("installment-cancelled"), storeId: storeA, customerName: name, customerPhone: phone,
      itemDescription: "Synthetic cancelled contract retains explicit ownership", totalPrice: "35", paidAmount: "35", remainingAmount: "0", startDate: "2026-12-01", status: "cancelled" },
    { id: id("installment-foreign"), storeId: storeB, customerName: name, customerPhone: phone,
      itemDescription: "Synthetic foreign-store contract", totalPrice: "1000", paidAmount: "1", remainingAmount: "999", startDate: "2026-12-01", status: "active" },
  ]);
  await db.insert(schema.installmentPayments).values([
    { id: id("installment-payment"), installmentId: id("installment"), amount: "20", paymentDate: "2026-12-02" },
    { id: id("installment-payment-b"), installmentId: id("installment-b"), amount: "20", paymentDate: "2026-12-02" },
    { id: id("installment-payment-legacy"), installmentId: id("installment-legacy"), amount: "20", paymentDate: "2026-12-02" },
    { id: id("installment-payment-cancelled"), installmentId: id("installment-cancelled"), amount: "35", paymentDate: "2026-12-01" },
    { id: id("installment-payment-foreign"), installmentId: id("installment-foreign"), amount: "1", paymentDate: "2026-12-02" },
  ]);
  await db.insert(schema.userPermissions).values({ id: id("permission"), userId: id("denied-user"), accountingView: false });
}, 30_000);

afterAll(async () => {
  // Delete only this run's explicit synthetic IDs/store buckets, never reset the DB.
  if (db && schema) {
    const debtIds = ["a", "b", "b-usd", "legacy", "foreign", "foreign-legacy", "bad-pointer", "payable", "other"].map(key => id(`debt-${key}`));
    await db.delete(schema.debtPayments).where(inArray(schema.debtPayments.debtId, debtIds));
    await db.delete(schema.debtTransactions).where(inArray(schema.debtTransactions.debtId, debtIds));
    const installmentIds = ["installment", "installment-b", "installment-legacy", "installment-cancelled", "installment-foreign"].map(id);
    await db.delete(schema.installmentPayments).where(inArray(schema.installmentPayments.installmentId, installmentIds));
    await db.delete(schema.installmentTransactions).where(inArray(schema.installmentTransactions.installmentId, installmentIds));
    await db.delete(schema.installments).where(inArray(schema.installments.id, installmentIds));
    await db.delete(schema.debts).where(inArray(schema.debts.id, debtIds));
    await db.delete(schema.saleItems).where(inArray(schema.saleItems.storeId, [storeA, storeB]));
    await db.delete(schema.sales).where(inArray(schema.sales.storeId, [storeA, storeB]));
    await db.delete(schema.userPermissions).where(eq(schema.userPermissions.id, id("permission")));
    if (profiles) await db.delete(profiles).where(inArray(profiles.storeId, [storeA, storeB]));
  }
  await pool?.end();
  vi.unstubAllEnvs();
});

describe("mounted customer statement identity on isolated MySQL", () => {
  it("uses five aggregates regardless of customer count; same-name/same-phone profiles stay separate", async () => {
    const select = vi.spyOn(db, "select");
    const result = await caller().customers();
    expect(select).toHaveBeenCalledTimes(5);
    select.mockRestore();
    const a = result.find(row => row.customerProfileId === id("profile-a"))!;
    const b = result.find(row => row.customerProfileId === id("profile-b"))!;
    expect(a).toMatchObject({ name, publicCode: id("code-a"), invoices: 2, units: 3, salesTotal: { IQD: 120, USD: 0 }, openDebt: { IQD: 100, USD: 0 }, openInstallments: { IQD: 50, USD: 0 } });
    expect(b).toMatchObject({ name, publicCode: id("code-b"), invoices: 1, salesTotal: { IQD: 500, USD: 0 }, openDebt: { IQD: 200, USD: 19.99 }, openInstallments: { IQD: 60, USD: 0 } });
    expect(a.statementKey).not.toBe(b.statementKey);
    expect(result.find(row => row.customerProfileId === id("profile-empty"))).toMatchObject({ invoices: 0, openRecords: 0 });
    expect(result.some(row => row.customerProfileId === id("profile-foreign"))).toBe(false);
    const legacy = result.find(row => row.identityKind === "legacy_name" && row.customerName === name)!;
    expect(legacy).toMatchObject({ invoices: 1, units: 4, salesTotal: { IQD: 30, USD: 0 }, openDebt: { IQD: 40, USD: 0 }, openInstallments: { IQD: 30, USD: 0 } });
    expect(legacy.identityLabel).toContain("ليس شخصاً محدداً");
  });

  it("profile detail loads its explicit receivables and invoice-linked installments with authoritative name/code", async () => {
    const a = await caller().customer({ customerProfileId: id("profile-a"), customerName: `${prefix}wrong-input-name` });
    expect(a).toMatchObject({ customerName: name, customerProfileId: id("profile-a"), publicCode: id("code-a"), statementKey: `profile:${id("profile-a")}`, closingBalance: 150 });
    expect(new Set(a.entries.map(row => row.referenceId))).toEqual(new Set([id("debt-a"), id("installment"), id("installment-cancelled")]));
    expect(a.entries.filter(row => row.referenceId === id("installment"))).toHaveLength(2);
    expect(a.entries.find(row => row.id === `installment-payment-${id("installment-payment")}`)).toMatchObject({ credit: 20 });
    expect(a.entries.filter(row => row.referenceId === id("installment-cancelled"))).toHaveLength(2);
    expect(a.warnings).toEqual([]);
    const b = await caller().customer({ customerProfileId: id("profile-b") });
    expect(b.totalsByCurrency.IQD.closing).toBe(260);
    expect(b.totalsByCurrency.USD.closing).toBe(19.99);
    expect(new Set(b.entries.map(row => row.referenceId))).toEqual(new Set([id("debt-b"), id("debt-b-usd"), id("installment-b")]));
    expect(b.entries.find(row => row.id === `installment-payment-${id("installment-payment-b")}`)).toMatchObject({ credit: 20 });
  });

  it("legacy detail excludes profiled rows and the explicitly invoice-linked installment", async () => {
    const statement = await caller().customer({ customerName: name });
    expect(statement).toMatchObject({ identityKind: "legacy_name", customerProfileId: null, publicCode: null, closingBalance: 70 });
    expect(statement.identityLabel).toContain("ليس شخصاً محدداً");
    expect(new Set(statement.entries.map(row => row.referenceId))).toEqual(new Set([id("debt-legacy"), id("installment-legacy")]));
    const [contract] = await db.select().from(schema.installments).where(eq(schema.installments.id, id("installment-legacy")));
    expect(contract.customerName).toBe(name);
    const [unlinked] = await db.select().from(schema.debts).where(eq(schema.debts.id, id("debt-legacy")));
    expect(unlinked.customerProfileId).toBeNull();
  });

  it("profile cutoffs keep the existing opening/closing/current balance semantics", async () => {
    const statement = await caller().customer({ customerProfileId: id("profile-a"), dateFrom: "2026-12-02", dateTo: "2026-12-02" });
    expect(statement).toMatchObject({ openingBalance: 220, closingBalance: 150, currentBalance: 150 });
    expect(statement.entries).toHaveLength(2);
    expect(statement.entries.map(row => row.credit).sort((a,b)=>a-b)).toEqual([20, 50]);
  });

  it("completed contracts leave open summaries but retain explicit profile history", async () => {
    await db.update(schema.installments).set({ status: "completed" }).where(and(eq(schema.installments.storeId, storeA), eq(schema.installments.id, id("installment"))));
    try {
      const rows = await caller().customers();
      expect(rows.find(row => row.customerProfileId === id("profile-a"))!.openInstallments.IQD).toBe(0);
      const statement = await caller().customer({ customerProfileId: id("profile-a") });
      expect(statement.closingBalance).toBe(150);
      expect(statement.entries.filter(row => row.referenceId === id("installment"))).toHaveLength(2);
    } finally {
      await db.update(schema.installments).set({ status: "active" }).where(and(eq(schema.installments.storeId, storeA), eq(schema.installments.id, id("installment"))));
    }
  });

  it.each(["profile-a", "profile-b", null])("rejects a duplicate persisted contract reference (%s) instead of multiplying or relabelling it", async owner => {
    await db.update(schema.sales).set({ linkedInstallmentId: id("installment"), customerProfileId: owner ? id(owner) : null })
      .where(and(eq(schema.sales.storeId, storeA), eq(schema.sales.id, id("sale-a2"))));
    try {
      await expect(caller().customers()).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(caller().customer({ customerProfileId: id("profile-a") })).rejects.toMatchObject({ code: "CONFLICT" });
      if (owner === "profile-b") await expect(caller().customer({ customerProfileId: id("profile-b") })).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(caller().customer({ customerName: `${prefix}old-contract-name` })).rejects.toMatchObject({ code: "CONFLICT" });
    } finally {
      await db.update(schema.sales).set({ linkedInstallmentId: null, customerProfileId: id("profile-a") })
        .where(and(eq(schema.sales.storeId, storeA), eq(schema.sales.id, id("sale-a2"))));
    }
  });

  it.each(["profile-foreign", "profile-missing"])("rejects an invalid contract owner (%s) without historical fallback", async owner => {
    await db.update(schema.sales).set({ customerProfileId: id(owner) })
      .where(and(eq(schema.sales.storeId, storeA), eq(schema.sales.id, id("sale-a1"))));
    try {
      await expect(caller().customers()).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(caller().customer({ customerName: `${prefix}old-contract-name` })).rejects.toMatchObject({ code: "CONFLICT" });
    } finally {
      await db.update(schema.sales).set({ customerProfileId: id("profile-a") })
        .where(and(eq(schema.sales.storeId, storeA), eq(schema.sales.id, id("sale-a1"))));
    }
  });

  it("ignores cross-store sale pointers and never reads a foreign contract through a local sale", async () => {
    await db.update(schema.sales).set({ linkedInstallmentId: id("installment") })
      .where(and(eq(schema.sales.storeId, storeB), eq(schema.sales.id, id("sale-foreign"))));
    await db.update(schema.sales).set({ linkedInstallmentId: id("installment-foreign") })
      .where(and(eq(schema.sales.storeId, storeA), eq(schema.sales.id, id("sale-a2"))));
    try {
      const a = await caller().customer({ customerProfileId: id("profile-a") });
      expect(a.closingBalance).toBe(150);
      expect(a.entries.some(row => row.referenceId === id("installment-foreign"))).toBe(false);
      const rows = await caller().customers();
      expect(rows.find(row => row.customerProfileId === id("profile-a"))!.openInstallments.IQD).toBe(50);
    } finally {
      await db.update(schema.sales).set({ linkedInstallmentId: null }).where(eq(schema.sales.id, id("sale-a2")));
      await db.update(schema.sales).set({ linkedInstallmentId: id("installment-foreign") }).where(eq(schema.sales.id, id("sale-foreign")));
    }
  });

  it("rejects foreign and unknown profile IDs before reading financial children; input store cannot override auth scope", async () => {
    const select = vi.fn();
    const transaction = db.transaction.bind(db);
    const observed = vi.spyOn(db,"transaction").mockImplementation((fn, options) => transaction(async tx => {
      const original = tx.select.bind(tx);
      vi.spyOn(tx,"select").mockImplementation(((...args: any[]) => {select(); return (original as any)(...args)}) as typeof tx.select);
      return fn(tx);
    },options));
    await expect(caller().customer({ customerProfileId: id("profile-foreign") })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(select).toHaveBeenCalledTimes(1);
    select.mockClear();
    await expect(caller().customer({ customerProfileId: id("unknown") })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(select).toHaveBeenCalledTimes(1);
    observed.mockRestore();
    await expect(caller().customer({ customerProfileId: id("profile-foreign"), storeId: storeB } as any)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const foreign = await appRouter.createCaller(context(storeB)).accounting.statements.customer({ customerProfileId: id("profile-foreign") });
    expect(foreign.closingBalance).toBe(1998);
  });

  it("retains accountingView gates for both list and detail and denies unauthenticated access", async () => {
    const denied = appRouter.createCaller(context(storeA, "user")).accounting.statements;
    await expect(denied.customers()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(denied.customer({ customerProfileId: id("profile-a") })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const anonymous = appRouter.createCaller({ req: {} as any, res: {} as any, user: null }).accounting.statements;
    await expect(anonymous.customers()).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(anonymous.customer({ customerProfileId: id("profile-a") })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("OFF preserves historical name grouping and rejects profile requests without a directory query", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    try {
      const select = vi.spyOn(db, "select");
      await expect(caller().customer({ customerProfileId: id("profile-a") })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(select).not.toHaveBeenCalled();
      select.mockRestore();
      const list = await caller().customers();
      expect(list.filter(row => row.name === name)).toHaveLength(1);
      expect(list.find(row => row.name === name)).toMatchObject({ invoices: 4, salesTotal: { IQD: 1629, USD: 0 } });
      const statement = await caller().customer({ customerName: name });
      expect(statement.customerProfileId).toBeUndefined();
      expect(statement.closingBalance).toBe(1429);
    } finally {
      vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
    }
  });
});
