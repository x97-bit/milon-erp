import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

const databaseUrl = assertDatabaseIntegrationEnvironment();
const target = new URL(databaseUrl);
if (
  target.hostname !== "127.0.0.1" ||
  target.port !== "3306" ||
  target.pathname !== "/xm_party17_test" ||
  target.username !== "xm_party17_lab"
) {
  throw new Error(
    "Statement identity tests require the specifically authorized isolated customer-profile lab.",
  );
}

// Real local MySQL storage, mounted app router and real permission middleware.
// Replace only unrelated distributed cache/metrics infrastructure: no Redis or external network.
vi.mock("./db", async () => {
  const mysql = await import("mysql2/promise");
  const { drizzle } = await import("drizzle-orm/mysql2");
  const schema = await import("../drizzle/schema");
  const pool = mysql.createPool({
    uri: process.env.DATABASE_URL,
    connectionLimit: 4,
  });
  return {
    db: drizzle(pool, { schema, mode: "default" }),
    schema,
    pool,
    queryCache: {
      get: vi.fn(async () => undefined),
      set: vi.fn(async () => undefined),
      invalidate: vi.fn(),
    },
    CACHE_TTL: { SUBSCRIPTION: 60_000 },
    metricsCollector: { recordRequest: vi.fn(), recordError: vi.fn() },
  };
});

const run = nanoid(6);
const prefix = `stmt-lab-${run}-`;
const storeA = `${prefix}store-a`,
  storeB = `${prefix}store-b`;
const name = `${prefix}same-name`,
  phone = "07700000000";
const id = (suffix: string) => `${prefix}${suffix}`;
let appRouter: (typeof import("./routers"))["appRouter"];
let db: (typeof import("./db"))["db"];
let schema: (typeof import("./db"))["schema"];
let pool: (typeof import("./db"))["pool"];
let profiles: (typeof import("../drizzle/customerDirectorySchema"))["storeCustomers"];
const context = (
  storeId = storeA,
  role: "store_admin" | "user" = "store_admin",
) => ({
  req: {} as any,
  res: {} as any,
  user: {
    userId: id(role === "user" ? "denied-user" : "owner"),
    storeId,
    role,
    name: "Synthetic lab owner",
  },
});
const caller = () => appRouter.createCaller(context()).accounting.statements;

beforeAll(async () => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  // Repair references and party writes share the explicit workflow contract.
  // Enable it only in this authorized synthetic lab, never in the application.
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0");
  ({ db, schema, pool } = await import("./db"));
  ({ storeCustomers: profiles } =
    await import("../drizzle/customerDirectorySchema"));
  ({ appRouter } = await import("./routers"));
  await db.insert(profiles).values(
    ["a", "b", "foreign", "empty"].map((key) => ({
      id: id(`profile-${key}`),
      storeId: key === "foreign" ? storeB : storeA,
      name,
      nameKey: name,
      phone,
      phoneKey: phone,
      publicCode: id(`code-${key}`),
      requestKeyHash: id(`request-${key}`),
      payloadHash: id(`payload-${key}`),
    })),
  );
  const saleRows = [
    ["a1", storeA, id("profile-a"), name, 100, "posted"],
    ["a2", storeA, id("profile-a"), `${prefix}old-snapshot-name`, 20, "posted"],
    ["b", storeA, id("profile-b"), name, 500, "posted"],
    ["legacy", storeA, null, name, 30, "posted"],
    ["void", storeA, id("profile-a"), name, 8000, "voided"],
    ["foreign", storeB, id("profile-foreign"), name, 999, "posted"],
    ["bad-pointer", storeA, id("profile-foreign"), name, 999, "posted"],
  ] as const;
  await db.insert(schema.sales).values(
    saleRows.map(
      (
        [
          key,
          storeId,
          customerProfileId,
          customerName,
          totalPriceDinar,
          status,
        ],
        index,
      ) => ({
        id: id(`sale-${key}`),
        storeId,
        customerProfileId,
        customerName,
        customerPhone: phone,
        sellerName: "Synthetic",
        saleDate: "2026-12-01",
        invoiceNumber: `ST-${run}-${index}`,
        totalPriceDinar,
        status,
        linkedInstallmentId:
          key === "a1"
            ? id("installment")
            : key === "b"
              ? id("installment-b")
              : key === "void"
                ? id("installment-cancelled")
                : key === "legacy"
                  ? id("installment-legacy")
                  : key === "foreign"
                    ? id("installment-foreign")
                    : null,
      }),
    ),
  );
  await db.insert(schema.saleItems).values(
    saleRows.map(([key, storeId]) => ({
      id: id(`item-${key}`),
      storeId,
      saleId: id(`sale-${key}`),
      inventoryId: id("inventory"),
      name: "Synthetic item",
      quantity: key === "a1" ? 3 : key === "legacy" ? 4 : 1,
      returnedQuantity: key === "a1" ? 1 : 0,
    })),
  );
  const debtRows = [
    ["a", storeA, id("profile-a"), name, "IQD", 150, 50, 100, "receivable"],
    ["b", storeA, id("profile-b"), name, "IQD", 200, 0, 200, "receivable"],
    [
      "b-usd",
      storeA,
      id("profile-b"),
      name,
      "USD",
      19.99,
      0,
      19.99,
      "receivable",
    ],
    ["legacy", storeA, null, name, "IQD", 50, 10, 40, "receivable"],
    [
      "foreign",
      storeB,
      id("profile-foreign"),
      name,
      "IQD",
      999,
      0,
      999,
      "receivable",
    ],
    ["foreign-legacy", storeB, null, name, "IQD", 999, 0, 999, "receivable"],
    [
      "bad-pointer",
      storeA,
      id("profile-foreign"),
      name,
      "IQD",
      999,
      0,
      999,
      "receivable",
    ],
    ["payable", storeA, id("profile-a"), name, "IQD", 999, 0, 999, "payable"],
    [
      "other",
      storeA,
      null,
      `${prefix}unrelated-person`,
      "IQD",
      777,
      0,
      777,
      "receivable",
    ],
  ] as const;
  await db.insert(schema.debts).values(
    debtRows.map(
      ([
        key,
        storeId,
        customerProfileId,
        customerName,
        currency,
        total,
        paid,
        remaining,
        direction,
      ]) => ({
        id: id(`debt-${key}`),
        storeId,
        customerProfileId,
        customerName,
        customerPhone: phone,
        currency,
        totalAmount: String(total),
        paidAmount: String(paid),
        remainingAmount: String(remaining),
        direction,
      }),
    ),
  );
  await db.insert(schema.debtTransactions).values(
    debtRows.map(([key, , , , , total]) => ({
      id: id(`movement-${key}`),
      debtId: id(`debt-${key}`),
      amount: String(total),
      transactionDate: "2026-12-01",
      type: "purchase",
      description: id(`evidence-${key}`),
    })),
  );
  await db.insert(schema.debtPayments).values([
    {
      id: id("payment-a"),
      debtId: id("debt-a"),
      amount: "50",
      paymentDate: "2026-12-02",
    },
    {
      id: id("payment-legacy"),
      debtId: id("debt-legacy"),
      amount: "10",
      paymentDate: "2026-12-02",
    },
  ]);
  await db.insert(schema.installments).values([
    {
      id: id("installment"),
      storeId: storeA,
      customerName: `${prefix}old-contract-name`,
      customerPhone: phone,
      itemDescription: "Synthetic explicitly profiled contract A",
      totalPrice: "70",
      paidAmount: "20",
      remainingAmount: "50",
      startDate: "2026-12-01",
      status: "active",
    },
    {
      id: id("installment-b"),
      storeId: storeA,
      customerName: name,
      customerPhone: phone,
      itemDescription: "Synthetic explicitly profiled contract B",
      totalPrice: "80",
      paidAmount: "20",
      remainingAmount: "60",
      startDate: "2026-12-01",
      status: "overdue",
    },
    {
      id: id("installment-legacy"),
      storeId: storeA,
      customerName: name,
      customerPhone: phone,
      itemDescription: "Synthetic unlinked historical contract",
      totalPrice: "50",
      paidAmount: "20",
      remainingAmount: "30",
      startDate: "2026-12-01",
      status: "active",
    },
    {
      id: id("installment-cancelled"),
      storeId: storeA,
      customerName: name,
      customerPhone: phone,
      itemDescription:
        "Synthetic cancelled contract retains explicit ownership",
      totalPrice: "35",
      paidAmount: "35",
      remainingAmount: "0",
      startDate: "2026-12-01",
      status: "cancelled",
    },
    {
      id: id("installment-foreign"),
      storeId: storeB,
      customerName: name,
      customerPhone: phone,
      itemDescription: "Synthetic foreign-store contract",
      totalPrice: "1000",
      paidAmount: "1",
      remainingAmount: "999",
      startDate: "2026-12-01",
      status: "active",
    },
  ]);
  await db.insert(schema.installmentPayments).values([
    {
      id: id("installment-payment"),
      installmentId: id("installment"),
      amount: "20",
      paymentDate: "2026-12-02",
    },
    {
      id: id("installment-payment-b"),
      installmentId: id("installment-b"),
      amount: "20",
      paymentDate: "2026-12-02",
    },
    {
      id: id("installment-payment-legacy"),
      installmentId: id("installment-legacy"),
      amount: "20",
      paymentDate: "2026-12-02",
    },
    {
      id: id("installment-payment-cancelled"),
      installmentId: id("installment-cancelled"),
      amount: "35",
      paymentDate: "2026-12-01",
    },
    {
      id: id("installment-payment-foreign"),
      installmentId: id("installment-foreign"),
      amount: "1",
      paymentDate: "2026-12-02",
    },
  ]);
  await db.insert(schema.userPermissions).values({
    id: id("permission"),
    userId: id("denied-user"),
    accountingView: false,
  });
}, 30_000);

afterAll(async () => {
  // Delete only this run's explicit synthetic IDs/store buckets, never reset the DB.
  if (db && schema) {
    const d = await import("../drizzle/partyDirectory");
    const { customerGuestSales } = await import("../drizzle/customerGuests");
    for (const t of [
      d.xmPartyDocs,
      d.xmPartyEvents,
      d.xmPartyLinks,
      d.xmPartyPrefs,
      d.xmParties,
      customerGuestSales,
      schema.returns,
      schema.externalMaintenance,
      schema.expenses,
      schema.suppliers,
    ])
      await db.delete(t).where(inArray(t.storeId, [storeA, storeB]));
    await db.delete(schema.stores).where(eq(schema.stores.id, storeA));
    const debtIds = [
      "a",
      "b",
      "b-usd",
      "legacy",
      "foreign",
      "foreign-legacy",
      "bad-pointer",
      "payable",
      "other",
    ].map((key) => id(`debt-${key}`));
    await db
      .delete(schema.debtPayments)
      .where(inArray(schema.debtPayments.debtId, debtIds));
    await db
      .delete(schema.debtTransactions)
      .where(inArray(schema.debtTransactions.debtId, debtIds));
    const installmentIds = [
      "installment",
      "installment-b",
      "installment-legacy",
      "installment-cancelled",
      "installment-foreign",
    ].map(id);
    await db
      .delete(schema.installmentPayments)
      .where(inArray(schema.installmentPayments.installmentId, installmentIds));
    await db
      .delete(schema.installmentTransactions)
      .where(
        inArray(schema.installmentTransactions.installmentId, installmentIds),
      );
    await db
      .delete(schema.installments)
      .where(inArray(schema.installments.id, installmentIds));
    await db.delete(schema.debts).where(inArray(schema.debts.id, debtIds));
    await db
      .delete(schema.saleItems)
      .where(inArray(schema.saleItems.storeId, [storeA, storeB]));
    await db
      .delete(schema.sales)
      .where(inArray(schema.sales.storeId, [storeA, storeB]));
    await db
      .delete(schema.userPermissions)
      .where(eq(schema.userPermissions.id, id("permission")));
    if (profiles)
      await db
        .delete(profiles)
        .where(inArray(profiles.storeId, [storeA, storeB]));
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
    const a = result.find((row) => row.customerProfileId === id("profile-a"))!;
    const b = result.find((row) => row.customerProfileId === id("profile-b"))!;
    expect(a).toMatchObject({
      name,
      publicCode: id("code-a"),
      invoices: 2,
      units: 3,
      salesTotal: { IQD: 120, USD: 0 },
      openDebt: { IQD: 100, USD: 0 },
      openInstallments: { IQD: 50, USD: 0 },
    });
    expect(b).toMatchObject({
      name,
      publicCode: id("code-b"),
      invoices: 1,
      salesTotal: { IQD: 500, USD: 0 },
      openDebt: { IQD: 200, USD: 19.99 },
      openInstallments: { IQD: 60, USD: 0 },
    });
    expect(a.statementKey).not.toBe(b.statementKey);
    expect(
      result.find((row) => row.customerProfileId === id("profile-empty")),
    ).toMatchObject({ invoices: 0, openRecords: 0 });
    expect(
      result.some((row) => row.customerProfileId === id("profile-foreign")),
    ).toBe(false);
    const legacy = result.find(
      (row) => row.identityKind === "legacy_name" && row.customerName === name,
    )!;
    expect(legacy).toMatchObject({
      invoices: 1,
      units: 4,
      salesTotal: { IQD: 30, USD: 0 },
      openDebt: { IQD: 40, USD: 0 },
      openInstallments: { IQD: 30, USD: 0 },
    });
    expect(legacy.identityLabel).toContain("ليس شخصاً محدداً");
  });

  it("profile detail loads its explicit receivables and invoice-linked installments with authoritative name/code", async () => {
    const a = await caller().customer({
      customerProfileId: id("profile-a"),
      customerName: `${prefix}wrong-input-name`,
    });
    expect(a).toMatchObject({
      customerName: name,
      customerProfileId: id("profile-a"),
      publicCode: id("code-a"),
      statementKey: `profile:${id("profile-a")}`,
      closingBalance: 150,
    });
    expect(new Set(a.entries.map((row) => row.referenceId))).toEqual(
      new Set([id("debt-a"), id("installment"), id("installment-cancelled")]),
    );
    expect(
      a.entries.filter((row) => row.referenceId === id("installment")),
    ).toHaveLength(2);
    expect(
      a.entries.find(
        (row) => row.id === `installment-payment-${id("installment-payment")}`,
      ),
    ).toMatchObject({ credit: 20 });
    expect(
      a.entries.filter(
        (row) => row.referenceId === id("installment-cancelled"),
      ),
    ).toHaveLength(2);
    expect(a.warnings).toEqual([]);
    const b = await caller().customer({ customerProfileId: id("profile-b") });
    expect(b.totalsByCurrency.IQD.closing).toBe(260);
    expect(b.totalsByCurrency.USD.closing).toBe(19.99);
    expect(new Set(b.entries.map((row) => row.referenceId))).toEqual(
      new Set([id("debt-b"), id("debt-b-usd"), id("installment-b")]),
    );
    expect(
      b.entries.find(
        (row) =>
          row.id === `installment-payment-${id("installment-payment-b")}`,
      ),
    ).toMatchObject({ credit: 20 });
  });

  it("legacy detail excludes profiled rows and the explicitly invoice-linked installment", async () => {
    const statement = await caller().customer({ customerName: name });
    expect(statement).toMatchObject({
      identityKind: "legacy_name",
      customerProfileId: null,
      publicCode: null,
      closingBalance: 70,
    });
    expect(statement.identityLabel).toContain("ليس شخصاً محدداً");
    expect(new Set(statement.entries.map((row) => row.referenceId))).toEqual(
      new Set([id("debt-legacy"), id("installment-legacy")]),
    );
    const [contract] = await db
      .select()
      .from(schema.installments)
      .where(eq(schema.installments.id, id("installment-legacy")));
    expect(contract.customerName).toBe(name);
    const [unlinked] = await db
      .select()
      .from(schema.debts)
      .where(eq(schema.debts.id, id("debt-legacy")));
    expect(unlinked.customerProfileId).toBeNull();
  });

  it("profile cutoffs keep the existing opening/closing/current balance semantics", async () => {
    const statement = await caller().customer({
      customerProfileId: id("profile-a"),
      dateFrom: "2026-12-02",
      dateTo: "2026-12-02",
    });
    expect(statement).toMatchObject({
      openingBalance: 220,
      closingBalance: 150,
      currentBalance: 150,
    });
    expect(statement.entries).toHaveLength(2);
    expect(
      statement.entries.map((row) => row.credit).sort((a, b) => a - b),
    ).toEqual([20, 50]);
  });

  it("completed contracts leave open summaries but retain explicit profile history", async () => {
    await db
      .update(schema.installments)
      .set({ status: "completed" })
      .where(
        and(
          eq(schema.installments.storeId, storeA),
          eq(schema.installments.id, id("installment")),
        ),
      );
    try {
      const rows = await caller().customers();
      expect(
        rows.find((row) => row.customerProfileId === id("profile-a"))!
          .openInstallments.IQD,
      ).toBe(0);
      const statement = await caller().customer({
        customerProfileId: id("profile-a"),
      });
      expect(statement.closingBalance).toBe(150);
      expect(
        statement.entries.filter(
          (row) => row.referenceId === id("installment"),
        ),
      ).toHaveLength(2);
    } finally {
      await db
        .update(schema.installments)
        .set({ status: "active" })
        .where(
          and(
            eq(schema.installments.storeId, storeA),
            eq(schema.installments.id, id("installment")),
          ),
        );
    }
  });

  it.each(["profile-a", "profile-b", null])(
    "rejects a duplicate persisted contract reference (%s) instead of multiplying or relabelling it",
    async (owner) => {
      await db
        .update(schema.sales)
        .set({
          linkedInstallmentId: id("installment"),
          customerProfileId: owner ? id(owner) : null,
        })
        .where(
          and(
            eq(schema.sales.storeId, storeA),
            eq(schema.sales.id, id("sale-a2")),
          ),
        );
      try {
        await expect(caller().customers()).rejects.toMatchObject({
          code: "CONFLICT",
        });
        await expect(
          caller().customer({ customerProfileId: id("profile-a") }),
        ).rejects.toMatchObject({ code: "CONFLICT" });
        if (owner === "profile-b")
          await expect(
            caller().customer({ customerProfileId: id("profile-b") }),
          ).rejects.toMatchObject({ code: "CONFLICT" });
        await expect(
          caller().customer({ customerName: `${prefix}old-contract-name` }),
        ).rejects.toMatchObject({ code: "CONFLICT" });
      } finally {
        await db
          .update(schema.sales)
          .set({
            linkedInstallmentId: null,
            customerProfileId: id("profile-a"),
          })
          .where(
            and(
              eq(schema.sales.storeId, storeA),
              eq(schema.sales.id, id("sale-a2")),
            ),
          );
      }
    },
  );

  it.each(["profile-foreign", "profile-missing"])(
    "rejects an invalid contract owner (%s) without historical fallback",
    async (owner) => {
      await db
        .update(schema.sales)
        .set({ customerProfileId: id(owner) })
        .where(
          and(
            eq(schema.sales.storeId, storeA),
            eq(schema.sales.id, id("sale-a1")),
          ),
        );
      try {
        await expect(caller().customers()).rejects.toMatchObject({
          code: "CONFLICT",
        });
        await expect(
          caller().customer({ customerName: `${prefix}old-contract-name` }),
        ).rejects.toMatchObject({ code: "CONFLICT" });
      } finally {
        await db
          .update(schema.sales)
          .set({ customerProfileId: id("profile-a") })
          .where(
            and(
              eq(schema.sales.storeId, storeA),
              eq(schema.sales.id, id("sale-a1")),
            ),
          );
      }
    },
  );

  it("ignores cross-store sale pointers and never reads a foreign contract through a local sale", async () => {
    await db
      .update(schema.sales)
      .set({ linkedInstallmentId: id("installment") })
      .where(
        and(
          eq(schema.sales.storeId, storeB),
          eq(schema.sales.id, id("sale-foreign")),
        ),
      );
    await db
      .update(schema.sales)
      .set({ linkedInstallmentId: id("installment-foreign") })
      .where(
        and(
          eq(schema.sales.storeId, storeA),
          eq(schema.sales.id, id("sale-a2")),
        ),
      );
    try {
      const a = await caller().customer({ customerProfileId: id("profile-a") });
      expect(a.closingBalance).toBe(150);
      expect(
        a.entries.some((row) => row.referenceId === id("installment-foreign")),
      ).toBe(false);
      const rows = await caller().customers();
      expect(
        rows.find((row) => row.customerProfileId === id("profile-a"))!
          .openInstallments.IQD,
      ).toBe(50);
    } finally {
      await db
        .update(schema.sales)
        .set({ linkedInstallmentId: null })
        .where(eq(schema.sales.id, id("sale-a2")));
      await db
        .update(schema.sales)
        .set({ linkedInstallmentId: id("installment-foreign") })
        .where(eq(schema.sales.id, id("sale-foreign")));
    }
  });

  it("rejects foreign and unknown profile IDs before reading financial children; input store cannot override auth scope", async () => {
    const select = vi.fn();
    const transaction = db.transaction.bind(db);
    const observed = vi
      .spyOn(db, "transaction")
      .mockImplementation((fn, options) =>
        transaction(async (tx) => {
          const original = tx.select.bind(tx);
          vi.spyOn(tx, "select").mockImplementation(((...args: any[]) => {
            select();
            return (original as any)(...args);
          }) as typeof tx.select);
          return fn(tx);
        }, options),
      );
    await expect(
      caller().customer({ customerProfileId: id("profile-foreign") }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(select).toHaveBeenCalledTimes(1);
    select.mockClear();
    await expect(
      caller().customer({ customerProfileId: id("unknown") }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(select).toHaveBeenCalledTimes(1);
    observed.mockRestore();
    await expect(
      caller().customer({
        customerProfileId: id("profile-foreign"),
        storeId: storeB,
      } as any),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const foreign = await appRouter
      .createCaller(context(storeB))
      .accounting.statements.customer({
        customerProfileId: id("profile-foreign"),
      });
    expect(foreign.closingBalance).toBe(1998);
  });

  it("retains accountingView gates for both list and detail and denies unauthenticated access", async () => {
    const denied = appRouter.createCaller(context(storeA, "user")).accounting
      .statements;
    await expect(denied.customers()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      denied.customer({ customerProfileId: id("profile-a") }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const anonymous = appRouter.createCaller({
      req: {} as any,
      res: {} as any,
      user: null,
    }).accounting.statements;
    await expect(anonymous.customers()).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      anonymous.customer({ customerProfileId: id("profile-a") }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("OFF preserves historical name grouping and rejects profile requests without a directory query", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    try {
      const select = vi.spyOn(db, "select");
      await expect(
        caller().customer({ customerProfileId: id("profile-a") }),
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(select).not.toHaveBeenCalled();
      select.mockRestore();
      const list = await caller().customers();
      expect(list.filter((row) => row.name === name)).toHaveLength(1);
      expect(list.find((row) => row.name === name)).toMatchObject({
        invoices: 4,
        salesTotal: { IQD: 1629, USD: 0 },
      });
      const statement = await caller().customer({ customerName: name });
      expect(statement.customerProfileId).toBeUndefined();
      expect(statement.closingBalance).toBe(1429);
    } finally {
      vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
    }
  });
});
it("isolates the seven source directory and customer documents without duplicating balances", async () => {
  const api = appRouter.createCaller(context());
  const customerProfileId = id("profile-a");
  await db.insert(schema.stores).values({
    id: storeA,
    slug: storeA,
    name: storeA,
    ownerOpenId: id("owner"),
    isActive: true,
  });
  await db.insert(schema.returns).values({
    id: id("return"),
    saleId: id("sale-a1"),
    saleItemId: id("item-a1"),
    storeId: storeA,
    returnDate: "2026-12-05",
    refundAmountDinar: 12,
  });
  await db.insert(schema.externalMaintenance).values({
    id: id("rep"),
    customerProfileId,
    customerName: name,
    storeId: storeA,
    receivedDate: "2026-12-02",
    completedDate: "2026-12-04",
    status: "delivered",
    deviceModel: "synthetic",
    chargeAmount: 16,
  });
  const d = await api.statementDirectory.list();
  expect(d.incomplete).toEqual([]);
  expect(d.allowed.length).toBe(7);
  expect(d.items.find((x) => x.id === customerProfileId)).toMatchObject({
    iqd: 100,
    kind: "customer",
  });
  expect(d.items.some((x) => x.id === id("profile-foreign"))).toBe(false);
  const docs = await api.statementActivity.documents({ customerProfileId });
  expect(docs.documents.map((x) => x.kind)).toEqual([
    "return",
    "maintenance",
    "sale",
    "sale",
  ]);
  expect(docs.documents[0].iqd).toBe(12);
  expect(docs.documents[1].iqd).toBe(16);
  expect(
    (
      await api.statementActivity.documents({
        customerProfileId,
        dateFrom: "2026-12-05",
      })
    ).documents,
  ).toHaveLength(1);
  expect(
    (await caller().customer({ customerProfileId })).totalsByCurrency.IQD
      .current,
  ).toBe(150);
  await expect(
    api.statementActivity.documents({
      customerProfileId: id("profile-foreign"),
    }),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(
    appRouter.createCaller(context(storeA, "user")).statementDirectory.list(),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});
it("paginates the unified directory with real direct and linked roles", async () => {
  const api = appRouter.createCaller(context());
  const get = (
    filter:
      | "all"
      | "customer"
      | "party"
      | "supplier"
      | "employee"
      | "delivery"
      | "debt"
      | "installment"
      | "maintenance"
      | "review"
      | "favorites"
      | "recent"
      | "archived",
    q = "",
  ) =>
    api.partyBrowse.list({
      filter,
      q,
      offset: 0,
      keys: ["customer:" + id("profile-a")],
    });
  const a = await get("all");
  expect(
    a.items.filter((x) => x.key === "customer:" + id("profile-a")),
  ).toHaveLength(1);
  expect(
    a.items.find((x) => x.key === "customer:" + id("profile-a"))?.iqd,
  ).toBe(150);
  for (const filter of [
    "customer",
    "debt",
    "installment",
    "maintenance",
    "favorites",
    "recent",
  ] as const)
    expect(
      (await get(filter)).items.some(
        (x) => x.key === "customer:" + id("profile-a"),
      ),
    ).toBe(true);
  for (const filter of [
    "supplier",
    "delivery",
    "employee",
    "party",
    "archived",
  ] as const)
    await get(filter);
  const r = await get("review");
  expect(r.items.some((x) => x.kind === "debt")).toBe(true);
  expect(r.items.every((x) => x.review)).toBe(true);
  expect(
    (await get("all", id("code-a"))).items.some((x) => x.name === name),
  ).toBe(true);
  const rel = await api.partyBrowse.related({
    key: "customer:" + id("profile-a"),
  });
  expect(rel.items.some((x) => x.kind === "maintenance")).toBe(true);
  expect(rel.items.some((x) => x.kind === "installment")).toBe(true);
});
it("deduplicates concurrent custom account requests and version-checks edits, links and archive", async () => {
  const api = appRouter.createCaller(context());
  const { randomUUID } = await import("node:crypto");
  const args = {
    kind: "person" as const,
    requestId: randomUUID(),
    name: "مثال " + run,
    category: "نقل",
  };
  const [x, y] = await Promise.all([
    api.partyDirectory.create(args),
    api.partyDirectory.create(args),
  ]);
  expect(x).toEqual(y);
  const key = "party:" + x.id;
  await expect(
    api.partyDirectory.create({ ...args, name: "Different" }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    api.partyDirectory.create({ ...args, requestId: randomUUID() }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  expect(
    (await api.partyDirectory.check({ name: args.name })).items[0].id,
  ).toBe(x.id);
  await api.partyDirectory.edit({
    kind: "company",
    name: args.name,
    id: x.id,
    version: 1,
    category: "شركة",
  });
  await expect(
    api.partyDirectory.archive({ id: x.id, code: x.code, reason: "Synthetic archive guard", confirmed: true, version: 1, archived: true }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    api.partyDirectory.link({
      id: x.id,
      version: 2,
      sourceKey: "customer:" + id("profile-foreign"),
      expectedName: name,
      confirmed: true,
    }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await api.partyDirectory.link({
    id: x.id,
    version: 2,
    sourceKey: "customer:" + id("profile-a"),
    expectedName: name,
    confirmed: true,
  });
  const dir = await api.partyBrowse.list({ filter: "all", q: "", offset: 0 });
  expect(dir.items.some((r) => r.key === "customer:" + id("profile-a"))).toBe(
    false,
  );
  expect(dir.items.find((r) => r.key === key)?.iqd).toBe(150);
  const debtRole = await api.partyBrowse.list({
    filter: "debt",
    q: id("debt-a"),
    offset: 0,
  });
  expect(debtRole.items).toHaveLength(1);
  expect(debtRole.items[0]).toMatchObject({
    key,
    kind: "party",
    iqd: 100,
    payableIqd: 999,
    debtCount: 2,
  });
  expect(
    (await api.partyBrowse.related({ key })).items.some(
      (r) => r.kind === "customer" && r.id === id("profile-a"),
    ),
  ).toBe(true);
  await expect(
    api.partyDirectory.archive({ id: x.id, code: x.code, reason: "Synthetic archive guard", confirmed: true, version: 3, archived: true }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await api.partyDirectory.unlink({
    id: x.id,
    sourceKey: "customer:" + id("profile-a"),
    version: 3,
    confirmed: true,
  });
  const note = {
    key,
    note: "reference only",
    kind: "note" as const,
    requestId: randomUUID(),
  };
  expect(await api.partyDirectory.attach(note)).toEqual(
    await api.partyDirectory.attach(note),
  );
  await db.insert(schema.expenses).values({
    id: id("expense"),
    storeId: storeA,
    category: "other",
    amountDinar: 3100,
    expenseDate: "2026-12-01",
  });
  const exp = {
    key,
    note: "ref",
    kind: "expense" as const,
    sourceId: id("expense"),
    requestId: randomUUID(),
  };
  const doc = await api.partyDirectory.attach(exp);
  expect((await api.partyDirectory.detail({ key })).rows).toHaveLength(2);
  await expect(
    api.partyDirectory.attach({ ...exp, key: "customer:" + id("profile-a") }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await api.partyDirectory.detachExpense({ id: doc.id, key, confirmed: true });
  expect(
    (await api.partyDirectory.expenseOptions({ q: "", offset: 0 })).length,
  ).toBe(1);
  await api.partyDirectory.archive({ id: x.id, code: x.code, reason: "Synthetic archive guard", confirmed: true, version: 4, archived: true });
  await expect(api.partyDirectory.attach(note)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  expect((await api.partyDirectory.detail({ key })).profile?.archived).toBe(
    true,
  );
  await api.partyDirectory.archive({ id: x.id, code: x.code, reason: "Synthetic archive guard", confirmed: true, version: 5, archived: false });
  const prefs = { list: false, stars: [key], recent: [key] };
  await api.partyDirectory.savePreferences({ version: 0, settings: prefs });
  expect((await api.partyDirectory.preferences()).settings).toEqual(prefs);
  await expect(
    api.partyDirectory.savePreferences({ version: 0, settings: prefs }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    appRouter
      .createCaller(context(storeA, "user"))
      .partyDirectory.detail({ key }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});
it("proves walk-in classification in the real router with guest marker and no store leakage", async () => {
  const { customerGuestSales } = await import("../drizzle/customerGuests");
  const saleId = id("cash-guest");
  await db.insert(schema.sales).values({
    id: saleId,
    storeId: storeA,
    customerName: "Guest",
    sellerName: "Synthetic",
    saleDate: "2026-12-01",
    invoiceNumber: "SN47184252",
    saleType: "cash",
    paymentMethod: "cash",
    totalPriceDinar: 3200,
    status: "posted",
  });
  await db.insert(schema.saleItems).values({
    id: id("guest-item"),
    storeId: storeA,
    saleId,
    inventoryId: id("inventory"),
    quantity: 1,
    priceDinar: 3200,
    name: "Test",
  });
  await db.insert(customerGuestSales).values([
    { storeId: storeA, saleId },
    { storeId: storeA, saleId: id("sale-legacy") },
  ]);
  const api = appRouter.createCaller(context());
  const r = await api.directStatements.report({
    dateFrom: "2026-12-01",
    dateTo: "2026-12-09",
  });
  expect(JSON.stringify(r)).not.toContain(id("sale-foreign"));
  expect(r.rows.find((x) => x.id === saleId)).toMatchObject({
    kind: "sale",
    audience: "guest",
    amount: 3200,
  });
  expect(JSON.stringify(r)).not.toContain(id("sale-legacy"));
});
it("detects a missing proof in the customer statement", async () => {
  await db
    .delete(schema.debtPayments)
    .where(eq(schema.debtPayments.id, id("payment-a")));
  const s = await caller().customer({ customerProfileId: id("profile-a") });
  expect(s.auditStatus).not.toBe("matched");
  expect(s.warnings.length).toBeGreaterThan(0);
});
it("pages 49 additional custom parties once per identity, scoped by store", async () => {
  const api = appRouter.createCaller(context());
  const { xmParties } = await import("../drizzle/partyDirectory");
  await db
    .insert(xmParties)
    .values(
      Array.from({ length: 49 }, (_, i) => ({
        storeId: storeA,
        id: id("page" + i),
        kind: "person",
        name: `Pages${run} ${i}`,
        nameKey: `pages${run} ${i}`,
        code: `K-${run}-${i}`,
        category: "Page",
        requestHash: id("hash" + i),
        payloadHash: id("data" + i),
        userId: id("owner"),
      })),
    );
  const get = (offset: number) =>
    api.partyBrowse.list({ filter: "party", q: `Pages${run}`, offset });
  const [a, b] = await Promise.all([get(0), get(48)]);
  expect(a.total).toBe(49);
  expect(a.more).toBe(true);
  expect(a.items.length).toBe(48);
  expect(b.more).toBe(false);
  expect(new Set([...a.items, ...b.items].map((x) => x.key)).size).toBe(49);
});
it("keeps both native roles under one card, blocks deletion of a linked supplier and does not move documents", async () => {
  const api = appRouter.createCaller(context());
  const { randomUUID } = await import("node:crypto");
  const supplierName = "Supplier " + run;
  const supplier = await api.suppliers.create({
    name: supplierName,
    phone: "07701234569",
    preferredCurrency: "IQD",
  });
  const x = await api.partyDirectory.create({
    name: "Main " + run,
    kind: "company",
    category: "Fixture",
    requestId: randomUUID(),
  });
  const key = "party:" + x.id;
  const sourceKey = "supplier:" + supplier.id;
  await api.partyDirectory.attach({
    key: sourceKey,
    note: "original",
    kind: "note",
    requestId: randomUUID(),
  });
  await api.partyDirectory.link({
    id: x.id,
    version: 1,
    sourceKey,
    expectedName: supplierName,
    confirmed: true,
  });
  await api.partyDirectory.link({
    id: x.id,
    version: 2,
    sourceKey: "customer:" + id("profile-a"),
    expectedName: name,
    confirmed: true,
  });
  const r = await api.partyBrowse.list({
    filter: "supplier",
    q: supplierName,
    offset: 0,
  });
  expect(r.items.map((x) => x.key)).toEqual([key]);
  expect(r.items[0].iqd).toBe(150);
  const phoneResults = await api.partyBrowse.list({
    filter: "supplier",
    q: "٠٧٧٠١٢٣٤٥٦٩",
    offset: 0,
  });
  expect(phoneResults.items.some((x) => x.key === key)).toBe(true);
  expect(
    (await api.partyBrowse.related({ key })).items.filter((x) =>
      ["customer", "supplier"].includes(x.kind),
    ),
  ).toHaveLength(2);
  await expect(api.suppliers.delete(supplier.id)).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
  expect((await api.partyDirectory.detail({ key })).rows).toHaveLength(0);
  expect(
    (await api.partyDirectory.detail({ key: sourceKey })).rows[0].note,
  ).toBe("original");
});
it("fails closed in production mode without operator marker", async () => {
  const { assertPartyActivated } = await import("./partyAccess");
  const prev = process.env.NODE_ENV;
  try {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => assertPartyActivated()).toThrow(/read-only/);
  } finally {
    vi.stubEnv("NODE_ENV", prev);
  }
});
it("requires explicit workflow activation for repair references and party writes", async () => {
  const api = appRouter.createCaller(context());
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "0");
  try {
    const result = await api.statementActivity.documents({
      customerProfileId: id("profile-a"),
    });
    expect(result.sections.maintenance).toBe(false);
    expect(result.incomplete).toBe(true);
    expect(result.documents.some((row) => row.kind === "maintenance")).toBe(false);
    await expect(api.partyDirectory.create({
      name: "Disabled workflow " + run,
      kind: "person",
      category: "Fixture",
      requestId: (await import("node:crypto")).randomUUID(),
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
  } finally {
    vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
  }
});
it("retains repair references but rejects party writes in directory degraded mode", async () => {
  const api = appRouter.createCaller(context());
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
  try {
    const result = await api.statementActivity.documents({
      customerProfileId: id("profile-a"),
    });
    expect(result.sections.maintenance).toBe(true);
    expect(result.documents.find((row) => row.id === id("rep"))).toMatchObject({
      kind: "maintenance",
      iqd: 16,
    });
    await expect(api.partyDirectory.create({
      name: "Degraded directory " + run,
      kind: "person",
      category: "Fixture",
      requestId: (await import("node:crypto")).randomUUID(),
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
  } finally {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0");
  }
});
it("includes standalone review debts and each linked customer once with debt-only receivables, payables and paid records", async () => {
  const api = appRouter.createCaller(context());
  const rows = [
    {
      id: id("browse-paid-b"),
      storeId: storeA,
      customerProfileId: id("profile-b"),
      customerName: name,
      currency: "IQD",
      direction: "receivable",
      totalAmount: "35",
      paidAmount: "35",
      remainingAmount: "0",
      status: "paid",
    },
    {
      id: id("browse-payable-b-iqd"),
      storeId: storeA,
      customerProfileId: id("profile-b"),
      customerName: name,
      currency: "IQD",
      direction: "payable",
      totalAmount: "91",
      paidAmount: "0",
      remainingAmount: "91",
      status: "active",
    },
    {
      id: id("browse-payable-b-usd"),
      storeId: storeA,
      customerProfileId: id("profile-b"),
      customerName: name,
      currency: "USD",
      direction: "payable",
      totalAmount: "7.25",
      paidAmount: "0",
      remainingAmount: "7.25",
      status: "overdue",
    },
    {
      id: id("browse-paid-empty"),
      storeId: storeA,
      customerProfileId: id("profile-empty"),
      customerName: name,
      currency: "USD",
      direction: "receivable",
      totalAmount: "4.50",
      paidAmount: "4.50",
      remainingAmount: "0",
      status: "paid",
    },
  ];
  const debtIds = rows.map((row) => row.id);
  try {
    await db.insert(schema.debts).values(rows);
    const debts = await db
      .select()
      .from(schema.debts)
      .where(eq(schema.debts.storeId, storeA));
    const customers = await db
      .select()
      .from(profiles)
      .where(eq(profiles.storeId, storeA));
    const customerIds = new Set(customers.map((row) => row.id));
    const standalone = debts.filter(
      (row) =>
        !row.customerProfileId || !customerIds.has(row.customerProfileId),
    );
    const linkedIds = new Set(
      debts
        .filter(
          (row) =>
            row.customerProfileId && customerIds.has(row.customerProfileId),
        )
        .map((row) => row.customerProfileId),
    );
    const result = await api.partyBrowse.list({
      filter: "debt",
      offset: 0,
      q: "",
    });
    expect(result.total).toBe(standalone.length + linkedIds.size);
    expect(result.items).toHaveLength(result.total);
    expect(result.more).toBe(false);
    expect(new Set(result.items.map((row) => row.key)).size).toBe(result.total);
    expect(result.items.filter((row) => row.kind === "debt")).toHaveLength(
      standalone.length,
    );
    for (const debt of standalone) {
      expect(
        result.items.find((row) => row.key === "debt:" + debt.id),
      ).toMatchObject({
        kind: "debt",
        review: true,
        debtCount: 1,
        metric: debt.direction,
        iqd: debt.currency === "IQD" ? Number(debt.remainingAmount) : 0,
        usd: debt.currency === "USD" ? Number(debt.remainingAmount) : 0,
      });
    }
    for (const debt of debts.filter(
      (row) => row.customerProfileId && customerIds.has(row.customerProfileId),
    ))
      expect(result.items.some((row) => row.key === "debt:" + debt.id)).toBe(
        false,
      );
    expect(result.items.some((row) => row.kind === "installment")).toBe(false);
    for (const key of ["foreign", "foreign-legacy"])
      expect(
        result.items.some((row) => row.key === "debt:" + id("debt-" + key)),
      ).toBe(false);
    expect(
      result.items.some(
        (row) => row.key === "customer:" + id("profile-foreign"),
      ),
    ).toBe(false);

    const linked = result.items.filter(
      (row) => row.key === "customer:" + id("profile-b"),
    );
    expect(linked).toHaveLength(1);
    const linkedDebts = debts.filter(
      (row) => row.customerProfileId === id("profile-b"),
    );
    const amount = (direction: string, currency: string) =>
      linkedDebts
        .filter(
          (row) => row.direction === direction && row.currency === currency,
        )
        .reduce((sum, row) => sum + Number(row.remainingAmount), 0);
    expect(linked[0]).toMatchObject({
      kind: "customer",
      review: false,
      iqd: amount("receivable", "IQD"),
      usd: amount("receivable", "USD"),
      payableIqd: amount("payable", "IQD"),
      payableUsd: amount("payable", "USD"),
      debtCount: linkedDebts.length,
    });
    expect(linkedDebts.some((row) => row.status === "paid")).toBe(true);
    expect(linked[0].debtCount).toBe(5);
    expect(linked[0].iqd).toBe(200);
    expect(linked[0].usd).toBe(19.99);
    // Contracts still belong on the general card, not in a ledger-only aggregate.
    const general = await api.partyBrowse.list({
      filter: "all",
      q: id("code-b"),
      offset: 0,
    });
    expect(
      general.items.find((x) => x.key === linked[0].key)?.contractCount,
    ).toBe(1);
    expect(linked[0].contractCount).toBeUndefined();
    const stats = await api.debts.stats();
    expect(result.debtSummary).toEqual({
      records: stats.allRecords,
      receivableIqd: stats.receivable.remainingIQD,
      receivableUsd: stats.receivable.remainingUSD,
      payableIqd: stats.payable.remainingIQD,
      payableUsd: stats.payable.remainingUSD,
    });
    const byDebtId = await api.partyBrowse.list({
      filter: "debt",
      q: id("browse-payable-b-usd"),
      offset: 0,
    });
    expect(byDebtId.items).toEqual(linked);
    expect(byDebtId.debtSummary).toMatchObject({
      records: 5,
      receivableIqd: 200,
      receivableUsd: 19.99,
      payableIqd: 91,
      payableUsd: 7.25,
    });
    expect(
      result.items.filter(
        (row) => row.key === "customer:" + id("profile-empty"),
      ),
    ).toHaveLength(1);
    expect(
      result.items.find((row) => row.key === "customer:" + id("profile-empty")),
    ).toMatchObject({
      review: false,
      iqd: 0,
      usd: 0,
      payableIqd: 0,
      payableUsd: 0,
      debtCount: 1,
    });

    const review = await api.partyBrowse.list({
      filter: "review",
      offset: 0,
      q: "",
    });
    expect(review.items.every((row) => row.review)).toBe(true);
    for (const debt of standalone)
      expect(review.items.some((row) => row.key === "debt:" + debt.id)).toBe(
        true,
      );
    expect(
      review.items.some((row) => row.key === "customer:" + id("profile-b")),
    ).toBe(false);
    const legacy = debts.find((row) => row.id === id("debt-legacy"))!;
    expect(await api.debts.statement({ id: legacy.id })).toMatchObject({
      id: legacy.id,
      kind: "debt",
      direction: legacy.direction,
      currency: legacy.currency,
      registeredTotal: Number(legacy.totalAmount),
      registeredPaid: Number(legacy.paidAmount),
      currentBalance: Number(legacy.remainingAmount),
    });
    await expect(
      api.debts.statement({ id: id("debt-foreign-legacy") }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  } finally {
    await db
      .delete(schema.debts)
      .where(
        and(
          eq(schema.debts.storeId, storeA),
          inArray(schema.debts.id, debtIds),
        ),
      );
  }
});
it("lists 21 searchable null-profile debts per ID, including paid receivables and payables, without leaking stores or losing review", async () => {
  const api = appRouter.createCaller(context());
  const q = `DebtRows${run}`;
  const rows = Array.from({ length: 21 }, (_, index) => {
    const currency = index % 2 === 0 ? "IQD" : "USD";
    const total = currency === "IQD" ? 1000 + index * 10 : 10 + index / 4;
    const paid = index % 7 === 0 ? total : index % 3 === 0 ? total / 2 : 0;
    return {
      id: id("browse-null-" + index),
      storeId: storeA,
      customerProfileId: null,
      // Repeated names deliberately cannot merge these debt identities.
      customerName: `${q} ${Math.floor(index / 2)}`,
      customerPhone: phone,
      currency,
      direction: index % 4 < 2 ? "receivable" : "payable",
      totalAmount: total.toFixed(2),
      paidAmount: paid.toFixed(2),
      remainingAmount: (total - paid).toFixed(2),
      status: paid === total ? "paid" : index % 3 === 0 ? "overdue" : "active",
    };
  });
  const foreign = {
    ...rows[1],
    id: id("browse-null-foreign"),
    storeId: storeB,
  };
  const debtIds = rows.map((row) => row.id);
  const before = await api.partyBrowse.list({
    filter: "debt",
    offset: 0,
    q: "",
  });
  try {
    await db.insert(schema.debts).values([...rows, foreign]);
    const saved = await db
      .select()
      .from(schema.debts)
      .where(
        and(
          eq(schema.debts.storeId, storeA),
          inArray(schema.debts.id, debtIds),
        ),
      );
    expect(saved).toHaveLength(21);
    expect(saved.every((row) => row.customerProfileId === null)).toBe(true);
    const all = await api.partyBrowse.list({
      filter: "debt",
      offset: 0,
      q: "",
    });
    expect(all.total).toBe(before.total + saved.length);
    const result = await api.partyBrowse.list({ filter: "debt", offset: 0, q });
    expect(result.total).toBe(saved.length);
    expect(result.items).toHaveLength(21);
    expect(result.more).toBe(false);
    const expectedKeys = new Set(saved.map((row) => "debt:" + row.id));
    expect(new Set(result.items.map((row) => row.key))).toEqual(expectedKeys);
    expect(
      new Set(
        all.items
          .filter((row) => expectedKeys.has(row.key))
          .map((row) => row.key),
      ),
    ).toEqual(expectedKeys);
    expect(all.items.some((row) => row.key === "debt:" + foreign.id)).toBe(
      false,
    );
    for (const debt of saved) {
      expect(
        result.items.find((row) => row.key === "debt:" + debt.id),
      ).toMatchObject({
        kind: "debt",
        name: debt.customerName,
        review: true,
        debtCount: 1,
        metric: debt.direction,
        iqd: debt.currency === "IQD" ? Number(debt.remainingAmount) : 0,
        usd: debt.currency === "USD" ? Number(debt.remainingAmount) : 0,
      });
    }
    const amount = (direction: string, currency: string) =>
      saved
        .filter(
          (row) => row.direction === direction && row.currency === currency,
        )
        .reduce((sum, row) => sum + Number(row.remainingAmount), 0);
    for (const direction of ["receivable", "payable"])
      for (const currency of ["IQD", "USD"])
        expect(
          result.items
            .filter((row) => row.metric === direction)
            .reduce(
              (sum, row) => sum + (currency === "IQD" ? row.iqd! : row.usd!),
              0,
            ),
        ).toBeCloseTo(amount(direction, currency), 2);
    const paid = saved.filter((row) => row.status === "paid");
    expect(paid).toHaveLength(3);
    for (const debt of paid)
      expect(
        result.items.find((row) => row.key === "debt:" + debt.id),
      ).toMatchObject({
        review: true,
        debtCount: 1,
        iqd: 0,
        usd: 0,
      });
    const review = await api.partyBrowse.list({
      filter: "review",
      offset: 0,
      q,
    });
    expect(review.total).toBe(saved.length);
    expect(review.more).toBe(false);
    expect(review.items.every((row) => row.review)).toBe(true);
    expect(new Set(review.items.map((row) => row.key))).toEqual(expectedKeys);
    for (const debt of [rows[1], rows[2]])
      expect(await api.debts.statement({ id: debt.id })).toMatchObject({
        id: debt.id,
        kind: "debt",
        direction: debt.direction,
        currency: debt.currency,
        registeredTotal: Number(debt.totalAmount),
        registeredPaid: Number(debt.paidAmount),
        currentBalance: Number(debt.remainingAmount),
      });
    await expect(api.debts.statement({ id: foreign.id })).rejects.toMatchObject(
      {
        code: "NOT_FOUND",
      },
    );
  } finally {
    await db
      .delete(schema.debts)
      .where(
        and(
          eq(schema.debts.storeId, storeA),
          inArray(schema.debts.id, debtIds),
        ),
      );
    await db
      .delete(schema.debts)
      .where(
        and(eq(schema.debts.storeId, storeB), eq(schema.debts.id, foreign.id)),
      );
  }
});

it("reconciles the same 21 open records plus settled history on both pages without double counting", async () => {
  const api = appRouter.createCaller(context());
  const q = `PagedLedger${run}`;
  const fixtures = Array.from({ length: 51 }, (_, n) => ({
    id: id(`page-debt-${n}`),
    storeId: storeA,
    customerName: q,
    customerProfileId: null,
    direction: n < 3 ? "payable" : "receivable",
    currency: "IQD",
    totalAmount: "100",
    paidAmount: n < 21 ? "0" : "100",
    remainingAmount: n < 21 ? "100" : "0",
    status: n < 21 ? "active" : "paid",
  }));
  try {
    await db.insert(schema.debts).values(fixtures);
    const first = await api.partyBrowse.list({ filter: "debt", q, offset: 0 });
    const last = await api.partyBrowse.list({ filter: "debt", q, offset: 48 });
    expect(first.items).toHaveLength(48);
    expect(first.more).toBe(true);
    expect(last.items).toHaveLength(3);
    expect(last.more).toBe(false);
    expect(first.debtSummary).toEqual({
      records: 51,
      receivableIqd: 1800,
      receivableUsd: 0,
      payableIqd: 300,
      payableUsd: 0,
    });
    expect(last.debtSummary).toEqual(first.debtSummary);
    const cards = [...first.items, ...last.items];
    expect(new Set(cards.map((x) => x.key))).toEqual(
      new Set(fixtures.map((x) => `debt:${x.id}`)),
    );
    expect(cards.filter((x) => x.review && x.iqd === 100)).toHaveLength(21);
  } finally {
    await db.delete(schema.debts).where(
      and(
        eq(schema.debts.storeId, storeA),
        inArray(
          schema.debts.id,
          fixtures.map((x) => x.id),
        ),
      ),
    );
  }
});
