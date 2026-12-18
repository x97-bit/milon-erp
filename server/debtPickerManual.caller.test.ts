import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";

const fixture = vi.hoisted(() => ({
  select: vi.fn(), transaction: vi.fn(), insert: vi.fn(), update: vi.fn(),
  queries: [] as Array<{ sql: string; params: unknown[] }>,
  debts: [] as any[], profiles: [] as any[],
  permissions: { debtsView: true, debtsManage: true },
}));
vi.mock("./db", async () => ({
  db: { select: fixture.select, transaction: fixture.transaction, insert: fixture.insert, update: fixture.update },
  schema: await import("../drizzle/schema"),
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn() },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./auth", () => ({ credentialVersion: vi.fn(), credentialsMatch: vi.fn(), isSessionActive: vi.fn() }));
vi.mock("./cashRegisterRouter", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn() }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: vi.fn() }));

const { debtRouter } = await import("./debtRouter");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const name = "SYNTHETIC HOMONYM", phone = "00000000000";
const owner = { req: {} as any, res: {} as any, user: { userId: "synthetic-owner", storeId: "store-a", role: "store_admin" as const, name: "Synthetic" } };
const employee = { ...owner, user: { ...owner.user, userId: "synthetic-employee", role: "user" as const } };
const input = { search: name, direction: "receivable" as const, currency: "IQD" as const };
const scoped = { ...input, scope: "manual-adjustment" as const };
const debt = (id: string, customerProfileId: string | null, extra: any = {}) => ({
  id, storeId: "store-a", customerProfileId, customerName: name, customerPhone: phone,
  direction: "receivable", currency: "IQD", status: "active", remainingAmount: "50.00",
  totalAmount: "50.00", paidAmount: "0.00", ...extra,
});
const profile = (id: string, publicCode: string, storeId = "store-a") => ({ id, publicCode, storeId, name, phone, note: "PRIVATE-NOTE", requestKeyHash: "PRIVATE-HASH" });

/** Compile real MySQL SQL, then answer from synthetic fixtures; no connection exists. */
function answer(selection: any, query: { sql: string; params: unknown[] }) {
  if (query.sql.includes(" from `user_permissions`")) return [fixture.permissions];
  if (!query.sql.includes(" from `debts`")) throw new Error(`Unexpected mock table: ${query.sql}`);
  if (query.sql.includes("for update")) {
    return fixture.debts.filter(row => row.id === query.params[0] && row.storeId === query.params[1]);
  }
  const joined = query.sql.includes("left join `store_customers`");
  const legacyOnly = !joined && query.sql.includes("`customer_profile_id` is null");
  const direction = query.params.includes("payable") ? "payable" : "receivable";
  const currency = query.params.includes("USD") ? "USD" : "IQD";
  const search = String(query.params.find(value => typeof value === "string" && value.startsWith("%")) || "").slice(1, -1).toLowerCase();
  return fixture.debts.filter(row => {
    const p = fixture.profiles.find(p => p.id === row.customerProfileId && p.storeId === "store-a");
    return row.storeId === "store-a" && row.direction === direction && row.currency === currency &&
      ["active", "paid", "overdue"].includes(row.status) && (!legacyOnly || row.customerProfileId === null) &&
      (!joined || row.customerProfileId === null || Boolean(p)) &&
      (!search || [row.id, row.customerName, row.customerPhone, joined ? p?.publicCode : null].some(value => String(value || "").toLowerCase().includes(search)));
  }).slice(0, 50).map(row => Object.fromEntries(Object.keys(selection).map(key => [key,
    key === "publicCode" ? fixture.profiles.find(p => p.id === row.customerProfileId && p.storeId === "store-a")?.publicCode ?? null : row[key],
  ])));
}

beforeEach(() => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0");
  vi.clearAllMocks(); clearPermissionsCache(); fixture.queries.length = 0;
  fixture.permissions = { debtsView: true, debtsManage: true };
  fixture.profiles = [profile("profile-a", "C-00000-0000A"), profile("profile-b", "C-00000-0000B"), profile("foreign", "C-FOREIGN-CODE", "store-b")];
  fixture.debts = [debt("legacy", null), debt("debt-a", "profile-a"), debt("debt-b", "profile-b"), debt("foreign-debt", "foreign", { storeId: "store-b" }), debt("bad-foreign-link", "foreign"), debt("missing-link", "missing")];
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
  fixture.transaction.mockImplementation(async (callback: any) => callback({ select: fixture.select, insert: fixture.insert, update: fixture.update }));
});
afterEach(() => vi.unstubAllEnvs());

const pickerQuery = () => fixture.queries.find(q => q.sql.includes(" from `debts`"))!;
const legacyKeys = ["id", "customerName", "customerPhone", "direction", "currency", "remainingAmount", "status"];

describe("manual debt picker scope (real tRPC and compiled SQL, no SQL execution)", () => {
  it("keeps default legacy projection, null-profile filter, limit and ordering when enabled", async () => {
    const rows = await debtRouter.createCaller(owner).accountOptions(input);
    expect(rows.map(row => row.id)).toEqual(["legacy"]);
    expect(Object.keys(rows[0])).toEqual(legacyKeys);
    const query = pickerQuery();
    expect(query.sql).toContain("`debts`.`customer_profile_id` is null");
    expect(query.sql).not.toContain("store_customers");
    expect(query.sql).not.toContain("public_code");
    expect(query.sql).toContain("order by `debts`.`updated_at` desc, `debts`.`id` asc limit ?");
    expect(query.params).toEqual(["store-a", "receivable", "IQD", "active", "paid", "overdue", `%${name}%`, `%${name}%`, `%${name}%`, 50]);
  });

  it("returns same-store profile ids and full codes alongside legacy without private identity fields", async () => {
    const rows = await debtRouter.createCaller(owner).accountOptions(scoped);
    expect(rows.map(row => row.id)).toEqual(["legacy", "debt-a", "debt-b"]);
    expect(rows[0]).toMatchObject({ customerProfileId: null, publicCode: null });
    expect(rows[2]).toMatchObject({ customerProfileId: "profile-b", publicCode: "C-00000-0000B" });
    expect(Object.keys(rows[2])).toEqual([...legacyKeys, "customerProfileId", "publicCode"]);
    const query = pickerQuery();
    expect(query.sql).toContain("left join `store_customers` on (`store_customers`.`id` = `debts`.`customer_profile_id` and `store_customers`.`store_id` = ?)");
    expect(query.sql).toContain("`debts`.`store_id` = ?");
    expect(query.sql).toContain("(`debts`.`customer_profile_id` is null or `store_customers`.`store_id` = ?)");
    expect(query.sql).not.toMatch(/note|request_key_hash|payload_hash|phone_key|debt_transactions|debt_payments/);
    expect(query.params).toEqual(["store-a", "store-a", "receivable", "IQD", "active", "paid", "overdue", "store-a", `%${name}%`, `%${name}%`, `%${name}%`, `%${name}%`, 50]);
  });

  it("searches the public code to distinguish identical names and phones, never inferring profile ownership", async () => {
    const rows = await debtRouter.createCaller(owner).accountOptions({ ...scoped, search: "C-00000-0000B" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "debt-b", customerProfileId: "profile-b", publicCode: "C-00000-0000B" });
    expect(pickerQuery().sql).toContain("`store_customers`.`public_code` like ?");
    expect(pickerQuery().sql).not.toMatch(/customer_name` =|customer_phone` =/);
  });

  it("preserves direction/currency/status bounds, including paid accounts, without child ledgers", async () => {
    fixture.debts.push(debt("usd-payable-paid", "profile-b", { direction: "payable", currency: "USD", status: "paid" }), debt("cancelled", "profile-a", { status: "cancelled" }));
    const rows = await debtRouter.createCaller(owner).accountOptions({ ...scoped, direction: "payable", currency: "USD" });
    expect(rows.map(row => row.id)).toEqual(["usd-payable-paid"]);
    expect(pickerQuery().params).toContain("payable");
    expect(pickerQuery().params).toContain("USD");
    expect(pickerQuery().sql).toContain("limit ?");
    expect(fixture.select).toHaveBeenCalledTimes(1);
  });

  it("OFF opt-in uses exactly the old SQL projection and never queries missing profile columns/table", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    fixture.debts = [debt("historical-only", null)]; // physical pre-profile schema
    const legacy = await debtRouter.createCaller(owner).accountOptions(input);
    const original = pickerQuery(); fixture.queries.length = 0;
    const manual = await debtRouter.createCaller(owner).accountOptions(scoped);
    expect(manual).toEqual(legacy);
    expect(pickerQuery()).toEqual(original);
    expect(pickerQuery().sql).not.toMatch(/customer_profile_id|store_customers|public_code/);
    expect(Object.keys(manual[0])).toEqual(legacyKeys);
  });

  it("allows an authorized employee opt-in but does not require unrelated customer/sales permissions", async () => {
    const rows = await debtRouter.createCaller(employee).accountOptions(scoped);
    expect(rows.map(row => row.id)).toEqual(["legacy", "debt-a", "debt-b"]);
    expect(fixture.queries.filter(q => q.sql.includes("user_permissions"))).toHaveLength(1);
  });

  it("rejects view-only manual opt-in before account SQL but still allows its original legacy picker", async () => {
    fixture.permissions.debtsManage = false;
    await expect(debtRouter.createCaller(employee).accountOptions(scoped)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fixture.queries.some(q => q.sql.includes(" from `debts`"))).toBe(false);
    const rows = await debtRouter.createCaller(employee).accountOptions(input);
    expect(rows.map(row => row.id)).toEqual(["legacy"]);
  });

  it("also denies view-only opt-in with the schema gate OFF", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0"); fixture.permissions.debtsManage = false;
    await expect(debtRouter.createCaller(employee).accountOptions(scoped)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fixture.queries.some(q => q.sql.includes(" from `debts`"))).toBe(false);
  });

  it("rejects missing view authority and anonymous callers before reading picker data", async () => {
    fixture.permissions.debtsView = false;
    await expect(debtRouter.createCaller(employee).accountOptions(scoped)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(debtRouter.createCaller({ ...owner, user: null }).accountOptions(scoped)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fixture.queries.some(q => q.sql.includes(" from `debts`"))).toBe(false);
  });

  it("rejects client store overrides and unsupported scopes without account SQL", async () => {
    await expect(debtRouter.createCaller(owner).accountOptions({ ...scoped, storeId: "store-b" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(debtRouter.createCaller(owner).accountOptions({ ...scoped, scope: "pos-profile" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fixture.select).not.toHaveBeenCalled();
  });

  it.each([undefined, "profile-a"])("retains final write mismatch rejection for selected profile-b when requested profile is %s", async requested => {
    await expect(debtRouter.createCaller(owner).addTransaction({ debtId: "debt-b", customerProfileId: requested, amount: 10, transactionDate: "2026-12-11" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.insert).not.toHaveBeenCalled(); expect(fixture.update).not.toHaveBeenCalled();
    expect(pickerQuery().sql).toContain("for update");
    expect(pickerQuery().params).toEqual(["debt-b", "store-a", 1]);
  });

  it("never converts a selected legacy account to a same-name profile at write time", async () => {
    await expect(debtRouter.createCaller(owner).addTransaction({ debtId: "legacy", customerProfileId: "profile-b", amount: 10, transactionDate: "2026-12-11" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.insert).not.toHaveBeenCalled(); expect(fixture.update).not.toHaveBeenCalled();
  });

  it("degraded mode retains identity-aware options but the unchanged write gate still rejects profile movements", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    const rows = await debtRouter.createCaller(owner).accountOptions(scoped);
    expect(rows.find(row => row.id === "debt-b")).toMatchObject({ customerProfileId: "profile-b", publicCode: "C-00000-0000B" });
    await expect(debtRouter.createCaller(owner).addTransaction({ debtId: "debt-b", customerProfileId: "profile-b", amount: 10, transactionDate: "2026-12-11" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(fixture.insert).not.toHaveBeenCalled(); expect(fixture.update).not.toHaveBeenCalled();
  });
});
