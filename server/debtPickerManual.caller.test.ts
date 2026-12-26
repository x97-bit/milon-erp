import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import { eq } from "drizzle-orm";
import { storeCustomers } from "../drizzle/customerDirectorySchema";

const fixture = vi.hoisted(() => ({
  select: vi.fn(), transaction: vi.fn(), insert: vi.fn(), update: vi.fn(),
  alias: vi.fn(async (_ctx: unknown, _query: string): Promise<any> => undefined),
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
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn() }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: vi.fn() }));
vi.mock("./accountAlias", () => ({ aliasMatch: fixture.alias }));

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

function matchesLike(value: unknown, pattern: string, escaped: boolean): boolean {
  let expression = "";
  const literal = (character: string) => character.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (let index = 0; index < pattern.length; index++) {
    const character = pattern[index];
    if (escaped && character === "!" && index + 1 < pattern.length) expression += literal(pattern[++index]);
    else expression += character === "%" ? ".*" : character === "_" ? "." : literal(character);
  }
  return new RegExp(`^${expression}$`, "iu").test(String(value ?? ""));
}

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
  const parameterAt = (index: number) => query.params[(query.sql.slice(0, index).match(/\?/g) || []).length];
  const likeTerms = [...query.sql.matchAll(/`(debts|store_customers)`\.`([^`]+)` like \?( ESCAPE '!')?/gi)];
  const aliasTerm = /`store_customers`\.`id` = \?/.exec(query.sql);
  const profileTerm = /`debts`\.`customer_profile_id` = \?/.exec(query.sql);
  const offsetTerm = /offset \?/i.exec(query.sql);
  const offset = offsetTerm ? Number(parameterAt(offsetTerm.index)) : 0;
  const fieldNames: Record<string, string> = { customer_name: "customerName", customer_phone: "customerPhone", public_code: "publicCode" };
  return fixture.debts.filter(row => {
    const p = fixture.profiles.find(p => p.id === row.customerProfileId && p.storeId === "store-a");
    return row.storeId === "store-a" && row.direction === direction && row.currency === currency &&
      ["active", "paid", "overdue"].includes(row.status) && (!legacyOnly || row.customerProfileId === null) &&
      (!joined || row.customerProfileId === null || Boolean(p)) &&
      (!profileTerm || row.customerProfileId === parameterAt(profileTerm.index)) &&
      (!likeTerms.length || likeTerms.some(term => matchesLike((term[1] === "debts" ? row : p)?.[fieldNames[term[2]] || term[2]], String(parameterAt(term.index!)), Boolean(term[3]))) ||
        Boolean(aliasTerm && p?.id === parameterAt(aliasTerm.index)));
  }).sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0) || a.id.localeCompare(b.id))
    .slice(offset, offset + 50).map(row => Object.fromEntries(Object.keys(selection).map(key => [key,
    key === "publicCode" ? fixture.profiles.find(p => p.id === row.customerProfileId && p.storeId === "store-a")?.publicCode ?? null : row[key],
  ])));
}

beforeEach(() => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0");
  vi.clearAllMocks(); clearPermissionsCache(); fixture.queries.length = 0;
  fixture.alias.mockResolvedValue(undefined);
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
    expect(rows.map(row => row.id)).toEqual(["debt-a", "debt-b", "legacy"]);
    expect(rows[2]).toMatchObject({ customerProfileId: null, publicCode: null });
    expect(rows[1]).toMatchObject({ customerProfileId: "profile-b", publicCode: "C-00000-0000B" });
    expect(Object.keys(rows[1])).toEqual([...legacyKeys, "customerProfileId", "publicCode"]);
    const query = pickerQuery();
    expect(query.sql).toContain("left join `store_customers` on (`store_customers`.`id` = `debts`.`customer_profile_id` and `store_customers`.`store_id` = ?)");
    expect(query.sql).toContain("`debts`.`store_id` = ?");
    expect(query.sql).toContain("(`debts`.`customer_profile_id` is null or `store_customers`.`store_id` = ?)");
    expect(query.sql).not.toMatch(/note|request_key_hash|payload_hash|phone_key|debt_transactions|debt_payments/);
    expect(query.params).toEqual(["store-a", "store-a", "receivable", "IQD", "active", "paid", "overdue", "store-a", ...Array(6).fill(`%${name}%`), 50]);
    expect(fixture.alias).toHaveBeenCalledOnce();
    expect(fixture.alias).toHaveBeenCalledWith(expect.objectContaining({ user: owner.user }), name);
  });

  it("searches the public code to distinguish identical names and phones, never inferring profile ownership", async () => {
    const rows = await debtRouter.createCaller(owner).accountOptions({ ...scoped, search: "C-00000-0000B" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "debt-b", customerProfileId: "profile-b", publicCode: "C-00000-0000B" });
    expect(pickerQuery().sql).toContain("`store_customers`.`public_code` LIKE ? ESCAPE '!'");
    expect(pickerQuery().sql).not.toMatch(/customer_name` =|customer_phone` =/);
  });

  it.each(["Updated current profile", "07799999999"])("finds historical debt using updated directory identity %s without rewriting snapshots", async search => {
    Object.assign(fixture.profiles[1], { name: "Updated current profile", phone: "07799999999" });
    const rows = await debtRouter.createCaller(owner).accountOptions({ ...scoped, search });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "debt-b", customerName: name, customerPhone: phone, publicCode: "C-00000-0000B" });
    expect(pickerQuery().sql).toContain("`store_customers`.`name` LIKE ? ESCAPE '!'");
    expect(pickerQuery().sql).toContain("`store_customers`.`phone` LIKE ? ESCAPE '!'");
    expect(fixture.insert).not.toHaveBeenCalled(); expect(fixture.update).not.toHaveBeenCalled();
  });

  it.each(["A-VERIFIED-001", "Verified party name"])("nests the authorized alias condition for %s inside every compatibility guard", async search => {
    fixture.alias.mockResolvedValue(eq(storeCustomers.id, "profile-b"));
    fixture.debts.push(debt("other-currency", "profile-b", { currency: "USD" }), debt("other-direction", "profile-b", { direction: "payable" }), debt("other-store", "profile-b", { storeId: "store-b" }), debt("cancelled", "profile-b", { status: "cancelled" }));
    const rows = await debtRouter.createCaller(owner).accountOptions({ ...scoped, search });
    expect(rows.map(row => row.id)).toEqual(["debt-b"]);
    expect(fixture.alias).toHaveBeenCalledOnce();
    expect(fixture.alias).toHaveBeenCalledWith(expect.objectContaining({ user: owner.user }), search);
    expect(pickerQuery().sql).toMatch(/and \([^)]*LIKE[^)]*or `store_customers`\.`id` = \?\)/);
    expect(pickerQuery().params).toContain("profile-b");
  });

  it("does not expand a denied alias, or call the helper for legacy/profile membership/gate OFF", async () => {
    expect(await debtRouter.createCaller(owner).accountOptions({ ...scoped, search: "A-DENIED" })).toEqual([]);
    expect(fixture.alias).toHaveBeenCalledOnce(); fixture.alias.mockClear();
    await debtRouter.createCaller(owner).accountOptions(input);
    await debtRouter.createCaller(owner).accountOptions({ direction: "receivable", currency: "IQD", scope: "manual-adjustment", customerProfileId: "profile-b" });
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    await debtRouter.createCaller(owner).accountOptions(scoped);
    expect(fixture.alias).not.toHaveBeenCalled();
  });

  it.each(["1", "0"])("treats %% _ ! and backslash as literal manual searches with directory gate %s", async gate => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", gate);
    fixture.debts = [debt("literal", null, { customerName: "literal a%_!\\ tail" }), debt("broad", null, { customerName: "literal anything tail" })];
    const rows = await debtRouter.createCaller(owner).accountOptions({ ...scoped, search: "a%_!\\" });
    expect(rows.map(row => row.id)).toEqual(["literal"]);
    expect(pickerQuery().params).toContain("%a!%!_!!\\%");
    expect(pickerQuery().sql).toContain("ESCAPE '!'");
  });

  it.each(["1", "0"])("fetches deterministic server pages past 50 without changing array shape with gate %s", async gate => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", gate);
    fixture.debts = Array.from({ length: 121 }, (_, index) => debt(`debt-${String(index).padStart(3, "0")}`, null, { updatedAt: 121 - index }));
    const caller = debtRouter.createCaller(owner);
    const first = await caller.accountOptions(scoped);
    const second = await caller.accountOptions({ ...scoped, offset: 50 });
    const third = await caller.accountOptions({ ...scoped, offset: 100 });
    expect([first.length, second.length, third.length]).toEqual([50, 50, 21]);
    expect(second[0].id).toBe("debt-050"); expect(third[0].id).toBe("debt-100");
    expect(new Set([...first, ...second, ...third].map(row => row.id)).size).toBe(121);
    expect(fixture.queries.at(-1)?.sql).toContain("order by `debts`.`updated_at` desc, `debts`.`id` asc limit ? offset ?");
    expect(fixture.queries.at(-1)?.params.slice(-2)).toEqual([50, 100]);
    expect(fixture.insert).not.toHaveBeenCalled(); expect(fixture.update).not.toHaveBeenCalled();
  });

  it.each([
    { ...input, offset: 0 }, { ...scoped, search: undefined, offset: 0 }, { ...scoped, search: "  ", offset: 50 },
    { ...scoped, customerProfileId: "profile-a", offset: 50 }, { ...scoped, offset: -1 },
    { ...scoped, offset: 0.5 }, { ...scoped, offset: 100_001 },
  ])("rejects offsets outside the explicit manual search contract: %j", async badInput => {
    await expect(debtRouter.createCaller(owner).accountOptions(badInput)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fixture.select).not.toHaveBeenCalled(); expect(fixture.alias).not.toHaveBeenCalled();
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

  it("OFF opt-in keeps the old projection and never queries missing profile columns/table", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    fixture.debts = [debt("historical-only", null)]; // physical pre-profile schema
    const legacy = await debtRouter.createCaller(owner).accountOptions(input);
    const original = pickerQuery(); fixture.queries.length = 0;
    const manual = await debtRouter.createCaller(owner).accountOptions(scoped);
    expect(manual).toEqual(legacy);
    expect(pickerQuery().params).toEqual(original.params);
    expect(pickerQuery().sql).toContain("ESCAPE '!'");
    expect(original.sql).not.toContain("ESCAPE");
    expect(pickerQuery().sql).not.toMatch(/customer_profile_id|store_customers|public_code/);
    expect(Object.keys(manual[0])).toEqual(legacyKeys);
  });

  it("allows an authorized employee opt-in but does not require unrelated customer/sales permissions", async () => {
    const rows = await debtRouter.createCaller(employee).accountOptions(scoped);
    expect(rows.map(row => row.id)).toEqual(["debt-a", "debt-b", "legacy"]);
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
