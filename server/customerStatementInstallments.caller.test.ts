import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import { getTableName } from "drizzle-orm";
import { customerStatementSqlResult, statementQuery } from "./statementSqlTransport.mock";

const fixture = vi.hoisted(() => ({
  select: vi.fn(), execute: vi.fn(), rows: {} as Record<string, any[]>, queries: [] as Array<{ sql: string; params: unknown[] }>,
}));
vi.mock("./db", async () => ({
  db: { select: fixture.select, execute: fixture.execute, transaction: (callback: any) => callback({ select: fixture.select, execute: fixture.execute }) }, schema: await import("../drizzle/schema"),
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn() }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./statementEngine", () => ({ statementUsesTiDB: async () => false }));
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), requireCashTransaction: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(), parseCanonicalBusinessDate: (value: string) => value }));
vi.mock("./accountingExport", () => ({ assembleConsolidatedAccountingExport: vi.fn() }));

const { accountingRouter } = await import("./accountingRouter");
const { installmentStatementProfile, loadIdentityStatementInstallments } = await import("./customerStatementDirectory");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const schema = await import("../drizzle/schema");
const { storeCustomers } = await import("../drizzle/customerDirectorySchema");
const name = "SYNTHETIC SAME NAME", storeId = "synthetic-a";
const owner = { req: {} as any, res: {} as any, user: { userId: "synthetic-owner", storeId, role: "store_admin" as const, name: "Synthetic" } };
const caller = () => accountingRouter.createCaller(owner).statements;
const profile = (id: string, store = storeId) => ({ id, storeId: store, name, publicCode: `FULL-${id}` });
const sale = (id: string, customerProfileId: string | null, linkedInstallmentId: string | null, extra: any = {}) => ({
  id, storeId, customerProfileId, linkedInstallmentId, customerName: name, customerPhone: "07700000000", status: "posted", totalPriceDinar: 100, totalPriceUSD: 0, saleDate: "2026-12-01", ...extra,
});
const contract = (id: string, extra: any = {}) => ({
  id, storeId, customerName: name, customerPhone: "07700000000", currency: "IQD", status: "active", totalPrice: "100", paidAmount: "20", remainingAmount: "80", startDate: "2026-12-01", itemDescription: id, ...extra,
});
const receipt = (id: string, installmentId: string, amount = "20") => ({ id, installmentId, amount, paymentDate: "2026-12-02" });

/** In-memory relational fixtures; real Drizzle compiles all SQL but never executes it.
 * SQL shape assertions below pin actual physical names and scoping separately.
 */
function link(row: any) {
  const refs = fixture.rows.sales.filter(s => s.storeId === row.storeId && s.linkedInstallmentId === row.id);
  if (process.env.MILON_CUSTOMER_WORKFLOW_ENABLED === "1") {
    refs.push(...(fixture.rows.customer_contract_links || []).filter(l => l.storeId === row.storeId && l.installmentId === row.id));
  }
  const profiled = refs.filter(s => s.customerProfileId !== null);
  return {
    customerProfileId: profiled.map(s => s.customerProfileId).sort().at(-1) ?? null,
    linkedSaleCount: refs.length, profileLinkCount: profiled.length,
    validProfileLinkCount: profiled.filter(s => fixture.rows.store_customers.some(p => p.id === s.customerProfileId && p.storeId === row.storeId)).length,
  };
}
function answer(selection: any, query: { sql: string; params: any[] }) {
  const table = query.sql.split(" from ")[1]?.split(" ")[0].replaceAll("`", "");
  const rows = fixture.rows[table || ""] || [];
  if (table === "user_permissions") return rows;
  if (table === "store_customers") return rows.filter(p => p.storeId === storeId && (!query.sql.includes(" limit ") || p.id === query.params[1]));
  if (table === "debts" || table === "sale_items" || table === "debt_transactions" || table === "debt_payments") return [];
  if (table === "sales") {
    const groups = new Map<string, any>();
    for (const s of rows.filter(s => s.storeId === storeId && s.status === "posted")) {
      const key = s.customerProfileId ?? "legacy";
      const entry = groups.get(key) ?? { customerProfileId: s.customerProfileId, name: s.customerName, invoices: 0, totalIQD: 0, totalUSD: 0, lastSaleDate: s.saleDate };
      entry.invoices++; entry.totalIQD += s.totalPriceDinar; groups.set(key, entry);
    }
    return [...groups.values()];
  }
  if (table === "installments") {
    const own = rows.filter(c => c.storeId === storeId);
    if (!query.sql.includes("statement_installment_links")) return own.filter(c => c.customerName === query.params.at(-1));
    if (!selection.installment) return own.filter(c => ["active", "overdue"].includes(c.status)).map(c => ({ name: c.customerName, currency: c.currency, remaining: c.remainingAmount, records: 1, ...link(c) }));
    const requested = query.params.at(-1);
    return own.filter(c => query.sql.includes("EXISTS")
      ? fixture.rows.sales.some(s => s.storeId === storeId && s.linkedInstallmentId === c.id && s.customerProfileId === requested)
        || (process.env.MILON_CUSTOMER_WORKFLOW_ENABLED === "1" && (fixture.rows.customer_contract_links || []).some(l => l.storeId === storeId && l.installmentId === c.id && l.customerProfileId === requested))
      : c.customerName === requested).map(c => ({ installment: c, ...link(c) }));
  }
  if (table === "installment_transactions") return rows.filter(t => query.params.includes(t.installmentId));
  if (table === "installment_payments") return rows.filter(p => query.params.includes(p.installmentId)).map(payment => ({ payment, installment: fixture.rows.installments.find(c => c.id === payment.installmentId && c.storeId === storeId) }));
  return [];
}
beforeEach(() => {
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "0");
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1"); clearPermissionsCache(); fixture.queries.length = 0; vi.clearAllMocks();
  fixture.rows = {
    store_customers: [profile("a"), profile("b"), profile("foreign", "synthetic-b")],
    sales: [sale("sale-a", "a", "contract-a"), sale("sale-b", "b", "contract-b"), sale("historical-sale", null, "historical-linked")],
    installments: [contract("contract-a", { customerName: "OLD SNAPSHOT NAME" }), contract("contract-b", { totalPrice: "200", remainingAmount: "180" }), contract("historical"), contract("historical-linked"), contract("foreign-contract", { storeId: "synthetic-b" })],
    installment_payments: [receipt("receipt-a", "contract-a"), receipt("receipt-b", "contract-b"), receipt("receipt-h", "historical"), receipt("receipt-hl", "historical-linked"), receipt("receipt-foreign", "foreign-contract")],
    installment_transactions: [], user_permissions: [{ accountingView: false }],
  };
  fixture.execute.mockImplementation(async (value: any) => {
    const query = statementQuery(value); fixture.queries.push(query);
    const installments = fixture.rows.installments.filter(row => row.storeId === storeId && query.params.includes(row.id));
    const ids = new Set(installments.map(row => row.id));
    return [customerStatementSqlResult(value, { debts: [], installments, debtHistory: [], debtCollections: [],
      installmentHistory: fixture.rows.installment_transactions.filter(row => ids.has(row.installmentId)),
      installmentCollections: fixture.rows.installment_payments.filter(row => ids.has(row.installmentId)).map(payment => ({ payment })) }), []];
  });
  fixture.select.mockImplementation((selection?: any) => {
    const builder = drizzle.mock().select(selection);
    const original = builder.from.bind(builder);
    builder.from = ((table: any) => {
      const chain: any = original(table);
      chain.then = (resolve: any, reject: any) => {
        const query = chain.toSQL(); fixture.queries.push(query);
        return Promise.resolve().then(() => answer(selection, query)).then(resolve, reject);
      };
      return chain;
    }) as any;
    return builder;
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("profiled installment statement identity (no SQL connection)", () => {
  it("keeps same-name/same-phone profile contracts and every receipt separate, without name fallback", async () => {
    const a = await caller().customer({ customerProfileId: "a", customerName: "WRONG INPUT" });
    const b = await caller().customer({ customerProfileId: "b" });
    expect(a).toMatchObject({ customerName: name, publicCode: "FULL-a", closingBalance: 80, warnings: [] });
    expect(b.closingBalance).toBe(180);
    expect(a.entries.map(e => e.id)).toEqual(["installment-contract-a", "installment-payment-receipt-a"]);
    expect(b.entries.map(e => e.referenceId)).toEqual(["contract-b", "contract-b"]);
    const payment = fixture.queries.find(q => q.sql.includes("AS periodRunning"))!;
    expect(payment.sql).toContain("i.store_id = ?");
    expect(payment.sql).not.toContain("customer_name` =");
    expect(payment.sql).not.toContain("join `sales`");
    expect(payment.params).toContain(storeId);
    expect(payment.params).toContain("contract-a");
    expect(payment.params).not.toContain("contract-b");
    expect(payment.sql).toContain("LIMIT 201 OFFSET 0");
  });

  it("uses five fixed SQL aggregates, one grouped link per contract, and no duplicated monetary joins", async () => {
    const rows = await caller().customers();
    expect(fixture.select).toHaveBeenCalledTimes(5);
    expect(rows.find(r => r.customerProfileId === "a")).toMatchObject({ invoices: 1, openInstallments: { IQD: 80, USD: 0 }, openRecords: 1 });
    expect(rows.find(r => r.customerProfileId === "b")).toMatchObject({ openInstallments: { IQD: 180, USD: 0 }, openRecords: 1 });
    expect(rows.find(r => r.identityKind === "legacy_name")).toMatchObject({ openInstallments: { IQD: 160, USD: 0 }, openRecords: 2 });
    const aggregate = fixture.queries.find(q => q.sql.includes(" from `installments`"))!;
    expect(aggregate.sql).toContain("left join (select");
    expect(aggregate.sql).toContain("group by `sales`.`linked_installment_id`");
    expect(aggregate.sql).toContain("left join `store_customers`");
    expect(aggregate.sql).toContain("`sales`.`store_id` = ?");
    expect(aggregate.sql).toContain("`store_customers`.`store_id` = ?");
    expect(aggregate.sql).not.toContain("customer_profiles");
    expect(aggregate.sql).not.toContain("customer_phone");
    expect(aggregate.params).toEqual([storeId, storeId, storeId, "active", "overdue"]);
  });

  it("legacy detail retains only null-profile/unlinked historical contracts, with explicit historical label", async () => {
    const result = await caller().customer({ customerName: name });
    expect(result.identityLabel).toContain("ليس شخصاً محدداً");
    expect(new Set(result.entries.map(e => e.referenceId))).toEqual(new Set(["historical", "historical-linked"]));
    expect(result.closingBalance).toBe(160);
  });

  it("keeps exact-profile USD contract sums/receipts separate from IQD without changing money rules", async () => {
    Object.assign(fixture.rows.installments[1], { currency: "USD", totalPrice: "20.01", paidAmount: "0.02", remainingAmount: "19.99" });
    fixture.rows.installment_payments.find(p => p.installmentId === "contract-b").amount = "0.02";
    const b = await caller().customer({ customerProfileId: "b" });
    expect(b.closingBalance).toBe(0);
    expect(b.totalsByCurrency.USD.closing).toBe(19.99);
    expect(b.entries.every(e => e.currency === "USD" && e.referenceId === "contract-b")).toBe(true);
    const rows = await caller().customers();
    expect(rows.find(r => r.customerProfileId === "b")!.openInstallments).toEqual({ IQD: 0, USD: 19.99 });
    expect(rows.find(r => r.customerProfileId === "a")!.openInstallments).toEqual({ IQD: 80, USD: 0 });
  });

  it("retains completed/cancelled historical contract detail and voided sale ownership, not open directory sums", async () => {
    fixture.rows.sales[0].status = "voided";
    fixture.rows.installments[0].status = "cancelled";
    fixture.rows.installments[1].status = "completed";
    expect((await caller().customer({ customerProfileId: "a" })).closingBalance).toBe(80);
    expect((await caller().customer({ customerProfileId: "b" })).closingBalance).toBe(180);
    const rows = await caller().customers();
    expect(rows.find(r => r.customerProfileId === "a")).toMatchObject({ invoices: 0, openInstallments: { IQD: 0, USD: 0 } });
    expect(rows.find(r => r.customerProfileId === "b")!.openInstallments.IQD).toBe(0);
  });

  it("preserves signed adjustments and cutoff semantics using the existing money builder", async () => {
    fixture.rows.installments[0].totalPrice = "90";
    fixture.rows.installment_transactions.push({ id: "adjust-a", installmentId: "contract-a", amount: "-10", transactionDate: "2026-12-03", notes: "Synthetic return" });
    const result = await caller().customer({ customerProfileId: "a", dateFrom: "2026-12-02", dateTo: "2026-12-02" });
    expect(result).toMatchObject({ openingBalance: 100, closingBalance: 80, currentBalance: 70, auditStatus: "review", warnings: [{code:"remaining_evidence_mismatch",amount:10,currency:"IQD",referenceId:"contract-a"}] });
    expect(result.entries.map(e => e.id)).toEqual(["installment-payment-receipt-a"]);
    const history = fixture.queries.find(q => q.sql.includes("AS periodRunning"))!;
    expect(history.sql).toContain("installment_transactions h JOIN installments i ON i.id = h.installment_id");
    expect(history.sql).toContain("i.store_id = ? AND i.id IN (?)");
    expect(history.params).toContain("contract-a");
    expect(history.params).not.toContain("contract-b");
  });

  it.each(["a", "b", null])("rejects ambiguous sale references even for same owner or historical claimant (%s)", async second => {
    fixture.rows.sales.push(sale("ambiguous", second, "contract-a"));
    await expect(caller().customers()).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().customer({ customerProfileId: "a" })).rejects.toMatchObject({ code: "CONFLICT" });
    if (second === "b") await expect(caller().customer({ customerProfileId: "b" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().customer({ customerName: "OLD SNAPSHOT NAME" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.queries.some(q => q.sql.includes(" from `installment_payments`"))).toBe(false);
  });

  it.each(["foreign", "missing"])("rejects same-store contract with invalid profile link (%s), never demoting it", async bad => {
    fixture.rows.sales[0].customerProfileId = bad;
    await expect(caller().customers()).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().customer({ customerName: "OLD SNAPSHOT NAME" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("ignores foreign-store sale references, never reads a foreign contract or its receipts", async () => {
    fixture.rows.sales.push(sale("foreign-ref", "foreign", "contract-a", { storeId: "synthetic-b" }));
    fixture.rows.sales.push(sale("bad-contract-ref", "a", "foreign-contract"));
    const result = await caller().customer({ customerProfileId: "a" });
    expect(result.closingBalance).toBe(80);
    expect(result.entries.every(e => e.referenceId === "contract-a")).toBe(true);
    const detail = fixture.queries.find(q => q.sql.includes("EXISTS"))!;
    expect(detail.sql).toContain("`sales`.`linked_installment_id` = `installments`.`id`");
    expect(detail.params).toEqual([storeId, storeId, storeId, storeId, "a"]);
  });

  it("rejects foreign/unknown requested profiles before child financial reads", async () => {
    for (const customerProfileId of ["foreign", "missing"]) {
      fixture.queries.length = 0;
      await expect(caller().customer({ customerProfileId, storeId: "synthetic-b" } as any)).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(fixture.queries).toHaveLength(1);
      expect(fixture.queries[0].sql).toContain(" from `store_customers`");
    }
  });

  it("keeps accountingView and unauthenticated denial on both read paths", async () => {
    const denied = accountingRouter.createCaller({ ...owner, user: { ...owner.user, userId: "synthetic-denied", role: "user" } }).statements;
    await expect(denied.customers()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(denied.customer({ customerProfileId: "a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fixture.queries.every(q => q.sql.includes(" from `user_permissions`"))).toBe(true);
    fixture.queries.length = 0;
    const anonymous = accountingRouter.createCaller({ ...owner, user: null }).statements;
    await expect(anonymous.customers()).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(anonymous.customer({ customerProfileId: "a" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fixture.queries).toHaveLength(0);
  });

  it("OFF does not require profile tables or provenance columns", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    await expect(caller().customer({ customerProfileId: "a" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(fixture.queries).toHaveLength(0);
    await caller().customer({ customerName: name });
    expect(fixture.queries.every(q => !q.sql.includes("store_customers") && !q.sql.includes("customer_profile_id") && !q.sql.includes("statement_installment_links"))).toBe(true);
  });

  it("includes a direct same-store standalone contract and each receipt exactly once in both list and detail", async () => {
    vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
    fixture.rows.customer_contract_links = [{ storeId, installmentId: "historical", customerProfileId: "a" }];
    const result = await caller().customer({ customerProfileId: "a" });
    expect(result.closingBalance).toBe(160);
    expect(result.entries.map(e => e.id)).toEqual(["installment-contract-a", "installment-historical", "installment-payment-receipt-a", "installment-payment-receipt-h"]);
    const directory = await caller().customers();
    expect(directory.find(r => r.customerProfileId === "a")).toMatchObject({ invoices: 1, openInstallments: { IQD: 160, USD: 0 }, openRecords: 2 });
    expect((await caller().customer({ customerName: name })).closingBalance).toBe(80);
    const queries = fixture.queries.filter(q => q.sql.includes("customer_contract_links"));
    expect(queries.length).toBeGreaterThan(0);
    expect(queries.every(q => q.sql.includes("`customer_contract_links`.`store_id` = ?"))).toBe(true);
  });

  it.each(["a", "b"])("rejects direct plus sale evidence even if they have the same owner (%s)", async customerProfileId => {
    vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
    fixture.rows.customer_contract_links = [{ storeId, installmentId: "contract-a", customerProfileId }];
    await expect(caller().customers()).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().customer({ customerProfileId })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.queries.some(q => q.sql.includes(" from `installment_payments`"))).toBe(false);
  });

  it("rejects foreign/missing direct profile evidence and ignores foreign-store links", async () => {
    vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
    fixture.rows.customer_contract_links = [{ storeId: "synthetic-b", installmentId: "contract-a", customerProfileId: "foreign" }];
    expect((await caller().customer({ customerProfileId: "a" })).closingBalance).toBe(80);
    fixture.rows.customer_contract_links.push({ storeId, installmentId: "historical", customerProfileId: "foreign" });
    await expect(caller().customers()).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().customer({ customerName: name })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("never references the additive direct-link table with workflow off", async () => {
    await caller().customers();
    await caller().customer({ customerProfileId: "a" });
    expect(fixture.queries.every(q => !q.sql.includes("customer_contract_links"))).toBe(true);
  });

  it("pure ownership validation accepts persisted identities only and explicitly rejects corruption", () => {
    expect(installmentStatementProfile({ customerProfileId: "a", linkedSaleCount: "1", profileLinkCount: "1", validProfileLinkCount: "1" })).toBe("a");
    expect(installmentStatementProfile({ customerProfileId: null, linkedSaleCount: null, profileLinkCount: null, validProfileLinkCount: null })).toBeNull();
    expect(getTableName(storeCustomers)).toBe("store_customers");
    expect(getTableName(schema.installmentTransactions)).toBe("installment_transactions");
    expect(typeof loadIdentityStatementInstallments).toBe("function");
  });
});
