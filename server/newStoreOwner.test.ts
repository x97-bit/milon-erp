import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import { getTableConfig, MySqlDialect } from "drizzle-orm/mysql-core";
import { auditLog, storeMembers, stores, users } from "../drizzle/schema";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../shared/passwordPolicy";

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(), insert: vi.fn(), select: vi.fn(), update: vi.fn(), execute: vi.fn(),
  invalidate: vi.fn(), cacheGet: vi.fn(), cacheSet: vi.fn(), fetch: vi.fn(),
}));
// No real DB/cache module is loaded, including its connection pool and Redis probes.
vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: { transaction: mocks.transaction, insert: mocks.insert, select: mocks.select, update: mocks.update, execute: mocks.execute },
  queryCache: { invalidate: mocks.invalidate, get: mocks.cacheGet, set: mocks.cacheSet },
}));
vi.mock("./scheduledBackup", () => ({ assessRestoreDrillHealth: vi.fn() }));

const { superAdminRouter } = await import("./superAdminRouter");
const dialect = new MySqlDialect();
const tables = [stores, users, storeMembers, auditLog];
type Row = Record<string, any>;
type Attempt = { staged: Map<unknown, Row[]>; writes: unknown[]; committed: boolean; rolledBack: boolean };
let committed: Map<unknown, Row[]>;
let attempts: Attempt[];
let reads: { sql: string; params: unknown[] }[];
let failWrite: number;
let failCommit: boolean;
let failure: unknown;
let transactionInFlight: boolean;
let returnedError: unknown;
const password = "SyntheticSecret_871!";
const input = {
  name: "Synthetic future store", slug: "synthetic-future-store", ownerUsername: "  New_Owner_871  ", ownerPassword: password,
};
const actor = { userId: "synthetic-admin", role: "admin", storeId: "system", name: "Synthetic Admin" };
const context = { req: {} as any, res: {} as any, user: actor };
const caller = () => superAdminRouter.createCaller(context as any);
const rows = (table: unknown) => committed.get(table)!;
const snapshot = () => [...committed].map(([table, records]) => [getTableConfig(table as any).name, structuredClone(records)]);
const seed = (table: unknown, row: Row) => rows(table).push(row);
const leakingFailure = () => new Error(`insert failed; params: ${input.ownerUsername}, ${password}, $2b$12$syntheticSensitiveHash`);

async function rejectCreate(overrides: Row, code: string) {
  returnedError = await caller().createStore({ ...input, ...overrides } as any).catch(error => error);
  expect(returnedError).toMatchObject({ code });
  return returnedError as Error & { cause?: unknown };
}

beforeEach(() => {
  vi.clearAllMocks();
  committed = new Map(tables.map(table => [table, []]));
  attempts = []; reads = []; failWrite = 0; failCommit = false; failure = leakingFailure(); transactionInFlight = false;
  returnedError = undefined;
  vi.stubEnv("BUILT_IN_FORGE_API_URL", "https://synthetic-notification.invalid");
  vi.stubEnv("BUILT_IN_FORGE_API_KEY", "synthetic-key-not-a-secret");
  vi.stubEnv("PLATFORM_OWNER_ACCESS_ENABLED", "0");
  vi.stubEnv("PLATFORM_ACCOUNT_GUARDS_ENABLED", "0");
  vi.stubGlobal("fetch", mocks.fetch);
  for (const name of ["error", "warn", "log", "info", "debug"] as const) vi.spyOn(console, name).mockImplementation(() => undefined);
  for (const mock of [mocks.insert, mocks.select, mocks.update, mocks.execute, mocks.invalidate, mocks.cacheGet, mocks.cacheSet]) {
    mock.mockImplementation(() => { throw new Error("Unexpected nontransactional DB/cache access"); });
  }
  mocks.fetch.mockImplementation(async () => {
    expect(transactionInFlight).toBe(false);
    expect(attempts.at(-1)?.committed).toBe(true);
    return { ok: true };
  });
  mocks.transaction.mockImplementation(async (callback: (tx: any) => Promise<unknown>) => {
    const staged = new Map([...committed].map(([table, records]) => [table, structuredClone(records)]));
    const attempt: Attempt = { staged, writes: [], committed: false, rolledBack: false };
    attempts.push(attempt); transactionInFlight = true;
    const tx = {
      select: () => ({ from: (table: unknown) => ({ where: (condition: any) => ({ limit: async (limit: number) => {
        expect(limit).toBe(1);
        const query = dialect.sqlToQuery(condition);
        reads.push(query);
        const source = staged.get(table);
        if (!source) throw new Error("Unexpected table read");
        // Evaluate ONLY the supported, parameterized Drizzle preflight predicates.
        if (table === users && query.sql === '(lower(trim(`users`.`username`)) = ? or `users`.`openId` = ?)') {
          return source.filter(row => row.username?.trim().toLowerCase() === query.params[0] || row.openId === query.params[1]).slice(0, limit);
        }
        if (table === stores && query.sql === '(`stores`.`slug` = ? or `stores`.`owner_open_id` = ?)') {
          return source.filter(row => row.slug === query.params[0] || row.ownerOpenId === query.params[1]).slice(0, limit);
        }
        if (table === storeMembers && query.sql === '`store_members`.`user_open_id` = ?') {
          return source.filter(row => row.userOpenId === query.params[0]).slice(0, limit);
        }
        throw new Error("Unexpected preflight predicate");
      } }) }) }),
      insert: (table: unknown) => ({ values: async (row: Row) => {
        if (!tables.includes(table as any)) throw new Error("Unexpected write outside store/owner/member/audit");
        attempt.writes.push(table);
        if (failWrite === attempt.writes.length) throw failure;
        const source = staged.get(table)!;
        const collision = table === users
          ? source.some(existing => existing.openId === row.openId || existing.username?.trim().toLowerCase() === row.username)
          : table === stores
            ? source.some(existing => existing.id === row.id || existing.slug === row.slug)
            : source.some(existing => existing.id === row.id);
        if (collision) throw Object.assign(leakingFailure(), { code: "ER_DUP_ENTRY", errno: 1062 });
        source.push(structuredClone(row));
      } }),
    };
    try {
      const result = await callback(tx);
      if (failCommit) throw failure;
      committed = staged; attempt.committed = true;
      return result;
    } catch (error) {
      attempt.rolledBack = true;
      throw error;
    } finally {
      transactionInFlight = false;
    }
  });
});

afterEach(() => {
  for (const mock of [mocks.insert, mocks.select, mocks.update, mocks.execute, mocks.invalidate, mocks.cacheGet, mocks.cacheSet]) expect(mock).not.toHaveBeenCalled();
  const consoleText = JSON.stringify([console.error, console.warn, console.log, console.info, console.debug].flatMap(fn => (fn as any).mock.calls));
  expect(consoleText).not.toContain(password);
  expect(consoleText).not.toContain(input.ownerUsername.trim().toLowerCase());
  expect(consoleText).not.toContain("syntheticSensitiveHash");
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

describe("superAdmin.createStore: fresh atomic owner identity", () => {
  it("preserves every existing store field and creates a normal bcrypt owner, membership and audit in one commit", async () => {
    const fields = { phone: "07700000000", email: "shop@example.invalid", address: "Synthetic address", city: "Synthetic city", country: "Synthetic country", currency: "EUR", secondaryCurrency: "USD", exchangeRate: "1500", taxNumber: "SYN-TAX" };
    const result = await caller().createStore({ ...input, ...fields });
    expect(result).toEqual({ id: expect.any(String), success: true });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(attempts[0]).toMatchObject({ writes: tables, committed: true, rolledBack: false });
    const [store] = rows(stores); const [owner] = rows(users); const [membership] = rows(storeMembers); const [audit] = rows(auditLog);
    expect(store).toMatchObject({ id: result.id, name: input.name, slug: input.slug, ...fields, isActive: true });
    expect(owner).toMatchObject({ openId: store.ownerOpenId, storeId: store.id, username: "new_owner_871", name: input.name, displayName: input.name, role: "store_admin", isActive: true, employeeId: null, email: null, loginMethod: "credentials", storeName: input.name, lastLogin: null });
    expect(owner.openId).toMatch(/^owner_[A-Za-z0-9_-]+$/);
    expect(owner.openId).not.toBe(owner.username);
    expect(owner.password).toMatch(/^\$2[aby]\$12\$/);
    expect(await bcrypt.compare(password, owner.password)).toBe(true);
    expect(await bcrypt.compare("WrongSyntheticPassword", owner.password)).toBe(false);
    expect(membership).toMatchObject({ storeId: store.id, userOpenId: owner.openId, role: "owner", displayName: input.name, isActive: true });
    expect(audit).toMatchObject({ storeId: store.id, userId: actor.userId, action: "store_created", resource: "stores", resourceId: store.id });
    expect(JSON.parse(audit.details)).toEqual({ name: input.name, createdBy: actor.name });
    expect(membership.joinedAt).toEqual(store.createdAt);
    expect(owner.createdAt).toEqual(store.createdAt);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    const surfaces = JSON.stringify({ result, audit, notification: mocks.fetch.mock.calls });
    for (const secret of [password, owner.username, owner.password]) expect(surfaces).not.toContain(secret);
  });

  it("preserves original optional null/default fields and generates different new identities per store", async () => {
    const first = await caller().createStore(input);
    const second = await caller().createStore({ ...input, slug: "another-synthetic-store", ownerUsername: "another_owner" });
    expect(first.id).not.toBe(second.id);
    const [a, b] = rows(users);
    expect(a.openId).not.toBe(b.openId);
    expect(rows(stores)[0]).toMatchObject({ phone: null, email: null, address: null, city: null, country: null, currency: "IQD", secondaryCurrency: "USD", exchangeRate: "1480", taxNumber: null });
  });

  it.each([1, 2, 3, 4, "commit"])("rolls back every staged record if write %s fails, preserves existing accounts, and never notifies", async step => {
    seed(users, { openId: "untouched-account", username: "untouched", password: "existing-hash", role: "admin" });
    seed(stores, { id: "untouched-store", slug: "untouched", ownerOpenId: "untouched-account" });
    const before = snapshot();
    if (step === "commit") failCommit = true; else failWrite = step;
    const error = await rejectCreate({}, "INTERNAL_SERVER_ERROR");
    expect(snapshot()).toEqual(before);
    expect(attempts[0]).toMatchObject({ rolledBack: true, committed: false });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(error.cause).toBeUndefined();
    for (const secret of [password, input.ownerUsername, "syntheticSensitiveHash", "params:"]) expect(String(error)).not.toContain(secret);
  });

  it("sanitizes hashing failures before a transaction or notification starts", async () => {
    vi.spyOn(bcrypt, "hash").mockRejectedValueOnce(leakingFailure() as never);
    const error = await rejectCreate({}, "INTERNAL_SERVER_ERROR");
    expect(error.cause).toBeUndefined();
    expect(String(error)).not.toContain(password);
    expect(mocks.transaction).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("reports success after commit even if notification transport throws credential-shaped error text", async () => {
    mocks.fetch.mockRejectedValue(leakingFailure());
    await expect(caller().createStore(input)).resolves.toEqual({ id: expect.any(String), success: true });
    expect(attempts[0].committed).toBe(true);
    expect(rows(users)).toHaveLength(1);
    expect(console.error).not.toHaveBeenCalled();
  });
});

describe("collision checks and existing unique-index guards", () => {
  it.each(["new_owner_871", "NEW_OWNER_871", "  New_Owner_871  "])("rejects an existing canonical login %s before any write, without touching the account", async username => {
    seed(users, { openId: "existing-owner", username, isActive: false, role: "store_admin", password: "original-password-hash" });
    const before = snapshot();
    const error = await rejectCreate({}, "CONFLICT");
    expect(snapshot()).toEqual(before); expect(attempts[0].writes).toEqual([]);
    expect(reads[0].params[0]).toBe("new_owner_871");
    expect(mocks.fetch).not.toHaveBeenCalled(); expect(error.cause).toBeUndefined();
  });

  it("rejects existing slug without a user or orphan store being committed", async () => {
    seed(stores, { id: "existing-store", slug: input.slug, ownerOpenId: "existing-owner" });
    const before = snapshot(); await rejectCreate({}, "CONFLICT");
    expect(snapshot()).toEqual(before); expect(attempts[0].writes).toEqual([]); expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([1, 2, 3])("rejects an existing generated openId in user/store/membership preflight %s", async selected => {
    // The generated ID is learned from the actual parameterized predicate, not supplied by the client.
    const original = mocks.transaction.getMockImplementation()!;
    mocks.transaction.mockImplementation(async callback => original(async (tx: any) => {
      let index = 0;
      const select = tx.select;
      tx.select = () => {
        const chain = select();
        const from = chain.from;
        chain.from = (table: any) => {
          const next = from(table); const where = next.where;
          next.where = (condition: any) => {
            const final = where(condition); const limit = final.limit;
            final.limit = async (count: number) => {
              index++;
              const result = await limit(count);
              return index === selected ? [{ openId: "synthetic-collision", id: "synthetic-collision" }] : result;
            };
            return final;
          };
          return next;
        };
        return chain;
      };
      return callback(tx);
    }));
    await rejectCreate({}, "CONFLICT");
    expect(attempts[0].writes).toEqual([]); expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    { step: 1, kind: "slug unique race", wrapped: false },
    { step: 2, kind: "login/openId unique race", wrapped: true },
  ])("maps $kind to a safe conflict and rolls back (including Drizzle driver causes)", async ({ step, wrapped }) => {
    failWrite = step;
    const driver = Object.assign(leakingFailure(), { code: "ER_DUP_ENTRY", errno: 1062 });
    failure = wrapped ? Object.assign(leakingFailure(), { cause: driver }) : driver;
    const before = snapshot(); const error = await rejectCreate({}, "CONFLICT");
    expect(snapshot()).toEqual(before); expect(attempts[0].rolledBack).toBe(true); expect(error.cause).toBeUndefined();
    expect(String(error)).not.toContain(password); expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("relies on the already-declared username/openId/slug unique guards without adding migrations", () => {
    const userConfig = getTableConfig(users); const storeConfig = getTableConfig(stores);
    expect(userConfig.indexes.some(index => index.config.unique && index.config.columns.includes(users.username))).toBe(true);
    expect(users.openId.isUnique).toBe(true); expect(stores.slug.isUnique).toBe(true);
    expect(storeConfig.columns).toContain(stores.slug);
  });
});

describe("strict backend input and authorization boundaries", () => {
  it.each([
    { ownerOpenId: "existing-platform-owner" }, { role: "admin" }, { employeeId: "existing-employee" },
    { storeId: "existing-store" }, { openId: "existing-owner" }, { ownerRole: "admin" },
    { isActive: false }, { password: "injected-alternate-password" }, { permissions: { usersManage: true } },
    { subscription: { plan: "free" } }, { agentId: "existing-agent" },
  ])("rejects legacy/identity/privilege injection %j before DB access", async extra => {
    const error = await rejectCreate(extra, "BAD_REQUEST");
    expect(String(error)).not.toContain(password);
    expect(mocks.transaction).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects the old ownerOpenId-only payload instead of creating or attaching an existing account", async () => {
    await expect(caller().createStore({ name: input.name, slug: input.slug, ownerOpenId: "existing-owner" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "ab", "a".repeat(101), "owner-name", "owner@example.com", "owner name", "مالك", "root' OR 1=1 --", "<script>root</script>"])("uses live-trial username validation and rejects %s", async ownerUsername => {
    await rejectCreate({ ownerUsername }, "BAD_REQUEST"); expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "onlyletters", "12345678", "a".repeat(MIN_PASSWORD_LENGTH - 2)+"1", "a".repeat(MAX_PASSWORD_LENGTH)+"1"])("requires the shared new-password policy for %s", async ownerPassword => {
    await rejectCreate({ ownerPassword }, "BAD_REQUEST"); expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each(["a".repeat(MIN_PASSWORD_LENGTH-1)+"1", "a".repeat(MAX_PASSWORD_LENGTH-1)+"1", "كلمةمرور1"])("accepts registration-compliant owner passwords at both length boundaries and in Arabic", async ownerPassword => {
    await expect(caller().createStore({ ...input, ownerPassword })).resolves.toMatchObject({ success: true });
    expect(await bcrypt.compare(ownerPassword, rows(users)[0].password)).toBe(true);
  });

  it("accepts 100-character canonical usernames as live trial does", async () => {
    const ownerUsername = "A".repeat(100);
    await caller().createStore({ ...input, ownerUsername });
    expect(rows(users)[0].username).toBe(ownerUsername.toLowerCase());
  });

  it.each([null, { ...actor, role: "store_admin" }, { ...actor, role: "user" }])("keeps real super-admin middleware denial for %j before writes", async user => {
    await expect(superAdminRouter.createCaller({ ...context, user } as any).createStore(input)).rejects.toMatchObject({ code: user ? "FORBIDDEN" : "NOT_FOUND" });
    expect(mocks.transaction).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
