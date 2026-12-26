import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { customerDirectoryRouter } from "./customerDirectoryRouter";
import { clearPermissionsCache } from "./permissionMiddleware";
import {
  customerNameKey, customerPhoneKey, escapeCustomerLike,
  customerDirectoryCreateSchema, CUSTOMER_DIRECTORY_PAGE_SIZE,
} from "../shared/customerDirectory";

const holder = vi.hoisted(() => ({ db: null as any, pool: null as any, logs: [] as string[] }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  return {
    db: new Proxy({}, { get: (_target, key) => {
      if (!holder.db) throw new Error("No fixture DB: unexpected database access");
      return holder.db[key];
    } }), schema,
    queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined },
    CACHE_TTL: { SUBSCRIPTION: 60_000 },
  };
});
vi.mock("./auth", () => ({
  isSessionActive: async () => true,
  credentialVersion: () => "fixture", credentialsMatch: () => true,
}));
vi.mock("node:crypto", async importOriginal => {
  const original = await importOriginal<typeof import("node:crypto")>();
  return { ...original, randomBytes: vi.fn(original.randomBytes) };
});

const A = "directory-fixture-a";
const B = "directory-fixture-b";
const DISABLED = "directory-fixture-disabled";
const context = (storeId = A, role: "store_admin" | "user" = "store_admin", userId = `directory-owner-${storeId}`) => ({
  req: {} as any, res: {} as any,
  user: { userId, storeId, role, name: "مالك تجريبي" },
});
const createInput = (requestId: string, overrides: Record<string, unknown> = {}) => ({
  name: "أَحمد علي", phone: "٠٧٧٠ ١٢٣ ٤٥٦٧", requestId, ...overrides,
});
const rawUrl = process.env.CUSTOMER_DIRECTORY_TEST_DATABASE_URL || "";
const localFixture = (() => {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "mysql:" && url.hostname === "127.0.0.1" && url.port === "3349" && url.pathname === "/xm_profile_20261211_test";
  } catch { return false; }
})();
async function query(sql: string, parameters: unknown[] = []) {
  const [rows] = await holder.pool.query(sql, parameters);
  return rows as any[];
}

beforeEach(() => {
  vi.unstubAllEnvs();
  clearPermissionsCache();
  holder.logs.length = 0;
});
afterAll(() => vi.unstubAllEnvs());

describe("customer directory isolated contract (no database)", () => {
  it("degraded disables new directory activity while the identity-read flag stays enabled", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    const caller = customerDirectoryRouter.createCaller(context());
    await expect(caller.availability()).resolves.toEqual({ enabled: false, workflow: false });
    await expect(caller.search({ query: "same" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(caller.create(createInput("degraded"))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(holder.logs).toEqual([]);
  });
  it("defaults OFF and cannot read customer tables; availability is safe", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "");
    await expect(customerDirectoryRouter.createCaller(context()).availability()).resolves.toEqual({ enabled: false, workflow: false });
    await expect(customerDirectoryRouter.createCaller(context()).search({ query: "أحمد" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(customerDirectoryRouter.createCaller(context()).create(createInput("off"))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(holder.logs).toEqual([]);
  });
  it("OFF availability does not read even employee permissions", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    await expect(customerDirectoryRouter.createCaller(context(A, "user", "directory-denied")).availability()).resolves.toEqual({ enabled: false, workflow: false });
    expect(holder.logs).toEqual([]);
  });
  it("independent financial preflight makes no permission or store query while workflow is OFF", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    const caller = customerDirectoryRouter.createCaller(context(A, "user", "directory-denied"));
    await expect(caller.workflowAvailability({ scope: "debt" })).resolves.toEqual({ enabled: false, required: false });
    await expect(caller.workflowAvailability({ scope: "installment" })).resolves.toEqual({ enabled: false, required: false });
    expect(holder.logs).toEqual([]);
  });
  it("unauthenticated calls cannot probe any directory endpoint", async () => {
    const caller = customerDirectoryRouter.createCaller({ req: {} as any, res: {} as any, user: null });
    await expect(caller.availability()).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller.search({ query: "أحمد" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller.create(createInput("unauth"))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("normalizes lightly only for lookup and escapes literal LIKE wildcards", () => {
    expect(customerNameKey("  أَحـمد   عَلَى  ")).toBe("احمد علي");
    expect(customerPhoneKey("+964 770 123 4567")).toBe("07701234567");
    expect(customerPhoneKey("٠٠٩٦٤٧٧٠١٢٣٤٥٦٧")).toBe("07701234567");
    expect(customerPhoneKey("07701234567")).toBe("07701234567");
    expect(customerPhoneKey("علي0770")).toBeNull();
    expect(escapeCustomerLike("a%_!\\")).toBe("a!%!_!!\\");
  });
  it("keeps name/phone/note optionality and rejects injected store or new identity fields", () => {
    expect(customerDirectoryCreateSchema.parse({ name: "علي", requestId: "nanoid-retry" })).toEqual({ name: "علي", requestId: "nanoid-retry" });
    expect(customerDirectoryCreateSchema.safeParse({ name: "علي", requestId: "r", note: "x".repeat(500) }).success).toBe(true);
    expect(customerDirectoryCreateSchema.safeParse({ name: "علي", requestId: "r", note: "x".repeat(501) }).success).toBe(false);
    expect(customerDirectoryCreateSchema.safeParse({ name: "علي", requestId: "r", storeId: B }).success).toBe(false);
  });
  it("accepts an optional trimmed 20-character phone and rejects 21 before persistence", () => {
    const phone = "1".repeat(20);
    expect(customerDirectoryCreateSchema.parse(createInput("phone-20", { phone: `  ${phone}  ` })).phone).toBe(phone);
    for (const optional of [undefined, "", "   "]) {
      expect(customerDirectoryCreateSchema.safeParse(createInput("optional-phone", { phone: optional })).success).toBe(true);
    }
    const rejected = customerDirectoryCreateSchema.safeParse(createInput("phone-21", { phone: `  ${phone}1  ` }));
    expect(rejected.success).toBe(false);
    if (!rejected.success) {
      expect(rejected.error.issues).toContainEqual(expect.objectContaining({
        path: ["phone"], message: "رقم الهاتف يجب ألا يتجاوز 20 حرفاً؛ يرجى تعديله أو تركه فارغاً",
      }));
    }
    expect(holder.db).toBeNull();
    expect(holder.logs).toEqual([]);
  });
  it("keeps the existing 255-character directory name limit compatible with text checkout snapshots", () => {
    expect(customerDirectoryCreateSchema.parse(createInput("name-255", { name: `  ${"ع".repeat(255)}  ` })).name).toHaveLength(255);
    expect(customerDirectoryCreateSchema.safeParse(createInput("name-256", { name: "ع".repeat(256) })).success).toBe(false);
    expect(customerDirectoryCreateSchema.safeParse(createInput("unclear-name", { name: "ـَ" })).success).toBe(false);
    expect(holder.db).toBeNull();
    expect(holder.logs).toEqual([]);
  });
  it("is registered in the actual root router used by the server", () => {
    const root = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
    const runtime = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(root).toContain('import { customerDirectoryRouter } from "./customerDirectoryRouter"');
    expect(root).toContain("customerDirectory: customerDirectoryRouter");
    expect(runtime).toContain('import { appRouter } from "./routers"');
  });
});

describe.skipIf(!localFixture)("customer directory on explicitly disposable loopback MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise");
    const { drizzle } = await import("drizzle-orm/mysql2");
    const schema = await import("../drizzle/schema");
    holder.pool = mysql.createPool({ uri: rawUrl, connectionLimit: 12 });
    holder.db = drizzle(holder.pool, {
      schema, mode: "default", logger: { logQuery: (sql: string) => holder.logs.push(sql) },
    });
    // The only table this test creates. No migrations, application schema push,
    // production environment URL, non-loopback network or other-table DDL.
    await query(`CREATE TABLE IF NOT EXISTS store_customers (
      id varchar(64) NOT NULL PRIMARY KEY,
      store_id varchar(64) NOT NULL,
      name varchar(255) NOT NULL,
      name_key varchar(255) NOT NULL,
      phone varchar(50) NULL,
      phone_key varchar(50) NULL,
      public_code varchar(64) NOT NULL,
      note varchar(500) NULL,
      request_key_hash varchar(64) NOT NULL,
      payload_hash varchar(64) NOT NULL,
      created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY store_customers_store_id_uq (store_id,id),
      UNIQUE KEY store_customers_store_code_uq (store_id,public_code),
      UNIQUE KEY store_customers_store_request_uq (store_id,request_key_hash),
      KEY store_customers_store_name_idx (store_id,name_key,id),
      KEY store_customers_store_phone_idx (store_id,phone_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);
    await cleanup();
    for (const storeId of [A, B, DISABLED]) {
      await query("INSERT INTO stores (id,name,slug,owner_open_id,is_active) VALUES (?,?,?,?,?)", [storeId, "متجر تجريبي", storeId, `directory-owner-${storeId}`, storeId !== DISABLED]);
    }
    for (const [userId, view, add] of [["directory-denied", true, false], ["directory-granted", false, true]]) {
      await query("INSERT INTO user_permissions (id,user_id,sales_view,sales_add) VALUES (?,?,?,?)", [userId, userId, view, add]);
    }
  });
  async function cleanup() {
    await query("DELETE FROM store_customers WHERE store_id IN (?,?,?)", [A, B, DISABLED]);
    await query("DELETE FROM user_permissions WHERE user_id IN (?,?)", ["directory-denied", "directory-granted"]);
    await query("DELETE FROM stores WHERE id IN (?,?,?)", [A, B, DISABLED]);
  }
  afterAll(async () => {
    if (holder.pool) {
      await cleanup();
      await holder.pool.end();
      holder.db = null;
    }
  });
  beforeEach(() => vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1"));

  it("availability requires checkout grants and an active assigned store", async () => {
    await expect(customerDirectoryRouter.createCaller(context()).availability()).resolves.toEqual({ enabled: true, workflow: false });
    await expect(customerDirectoryRouter.createCaller(context(A, "user", "directory-denied")).availability()).resolves.toEqual({ enabled: false, workflow: false });
    await expect(customerDirectoryRouter.createCaller(context(A, "user", "directory-granted")).availability()).resolves.toEqual({ enabled: true, workflow: false });
    for (const store of ["", "default", DISABLED, "directory-nonexistent"]) {
      await expect(customerDirectoryRouter.createCaller(context(store)).availability()).resolves.toEqual({ enabled: false, workflow: false });
      await expect(customerDirectoryRouter.createCaller(context(store)).create(createInput(`inactive-${store}`))).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(holder.logs.some(sql => /store_customers/.test(sql))).toBe(false);
  });
  it("salesView alone cannot search, read notes or create", async () => {
    const caller = customerDirectoryRouter.createCaller(context(A, "user", "directory-denied"));
    await expect(caller.search({ query: "أحمد" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.create(createInput("denied"))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(holder.logs.some(sql => /store_customers/.test(sql))).toBe(false);
    await expect(customerDirectoryRouter.createCaller(context(A, "user", "directory-granted")).create(createInput("granted", { name: "صلاحية إضافة فقط" }))).resolves.toMatchObject({ name: "صلاحية إضافة فقط" });
  });
  it("retries return the same minimal profile and reject changed display payloads", async () => {
    const caller = customerDirectoryRouter.createCaller(context());
    const first = await caller.create(createInput("retry-1", { note: "أبو حسن - الكرادة" }));
    expect(await caller.create(createInput("retry-1", { note: "أبو حسن - الكرادة" }))).toEqual(first);
    expect(first.id.length).toBeLessThanOrEqual(64);
    expect(first.publicCode).toMatch(/^C-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(Object.keys(first).sort()).toEqual(["id", "name", "note", "phone", "publicCode"]);
    for (const changes of [{ name: "احمد علي" }, { phone: "+9647701234567" }, { note: "مختلف" }]) {
      await expect(caller.create(createInput("retry-1", { note: "أبو حسن - الكرادة", ...changes }))).rejects.toMatchObject({ code: "CONFLICT" });
    }
    expect((await query("SELECT COUNT(*) n FROM store_customers WHERE store_id=? AND request_key_hash=SHA2(?,256)", [A, "retry-1"]))[0].n).toBe(1);
  });
  it("concurrent same-key inserts return exactly one record across independent callers", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => customerDirectoryRouter.createCaller(context()).create(createInput("concurrent"))));
    expect(new Set(results.map(row => row.id)).size).toBe(1);
    const outcomes = await Promise.allSettled([
      customerDirectoryRouter.createCaller(context()).create(createInput("race-mismatch", { name: "واحد" })),
      customerDirectoryRouter.createCaller(context()).create(createInput("race-mismatch", { name: "اثنان" })),
    ]);
    expect(outcomes.filter(row => row.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter(row => row.status === "rejected")).toHaveLength(1);
  });
  it("same names and shared phones remain different identities; no phone is permitted", async () => {
    const caller = customerDirectoryRouter.createCaller(context());
    const first = await caller.create(createInput("shared-a"));
    const second = await caller.create(createInput("shared-b"));
    const noPhone = await caller.create({ name: "أحمد علي", requestId: "no-phone" });
    expect(new Set([first.id, second.id, noPhone.id]).size).toBe(3);
    expect(new Set([first.publicCode, second.publicCode, noPhone.publicCode]).size).toBe(3);
    expect(noPhone.phone).toBeNull();
  });
  it("bounded real short-code collision retry preserves existing profiles", async () => {
    const bytes = vi.mocked(randomBytes);
    bytes.mockReturnValueOnce(Buffer.alloc(10) as any);
    const first = await customerDirectoryRouter.createCaller(context()).create({ name: "رمز أول", requestId: "code-a" });
    expect(first.publicCode).toBe("C-00000-00000");
    bytes.mockReturnValueOnce(Buffer.alloc(10) as any);
    const second = await customerDirectoryRouter.createCaller(context()).create({ name: "رمز ثاني", requestId: "code-b" });
    expect(second.publicCode).not.toBe(first.publicCode);
    for (let attempt = 0; attempt < 5; attempt++) bytes.mockReturnValueOnce(Buffer.alloc(10) as any);
    await expect(customerDirectoryRouter.createCaller(context()).create({ name: "رمز مستنفد", requestId: "code-exhausted" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await query("SELECT COUNT(*) n FROM store_customers WHERE store_id=? AND name=?", [A, "رمز مستنفد"]))[0].n).toBe(0);
  });
  it("counts the actual exact normalized full name beyond a limited page", async () => {
    const caller = customerDirectoryRouter.createCaller(context());
    await Promise.all(Array.from({ length: 25 }, (_, index) => caller.create({ name: index % 2 ? "مُحـمد سالم" : "محمد سالم", requestId: `count-${index}` })));
    await caller.create({ name: "محمد سالم آخر", requestId: "count-partial" });
    const page = await caller.search({ query: "مُحمد سالم" });
    expect(page.items).toHaveLength(CUSTOMER_DIRECTORY_PAGE_SIZE);
    expect(page).toMatchObject({ exactNameCount: 25, hasMore: true });
    const next = await caller.search({ query: "محمد سالم", offset: 20 });
    expect(next.items).toHaveLength(6);
    expect(next).toMatchObject({ exactNameCount: 25, hasMore: false });
    expect(new Set([...page.items, ...next.items].map(row => row.id)).size).toBe(26);
    expect(await caller.search({ query: "محمد سالم", offset: 100 })).toEqual({ items: [], exactNameCount: 25, hasMore: false, unlinkedHasMore: false });
  });
  it("names, Iraqi phone forms and full readable codes can be searched without store leakage", async () => {
    const a = customerDirectoryRouter.createCaller(context(A));
    const b = customerDirectoryRouter.createCaller(context(B));
    const own = await a.create({ name: "زبون خاص ألف", phone: "٠٧٧٢ ٩٩٩ ٨٨٨٨", note: "علامة", requestId: "scope-key" });
    const other = await b.create({ name: "زبون خاص باء", phone: "٠٧٧٢ ٩٩٩ ٨٨٨٨", requestId: "scope-key" });
    expect(own.id).not.toBe(other.id);
    expect(own.note).toBe("علامة");
    // A create result may contain a private note. A search suggestion must never do so.
    const suggestion = { id: own.id, publicCode: own.publicCode, name: own.name, phone: own.phone };
    expect((await a.search({ query: own.publicCode.toLowerCase() })).items).toStrictEqual([suggestion]);
    expect((await b.search({ query: own.publicCode })).items).toEqual([]);
    for (const phone of ["07729998888", "+9647729998888", "٠٠٩٦٤٧٧٢٩٩٩٨٨٨٨"]) {
      expect((await a.search({ query: phone })).items).toStrictEqual([suggestion]);
    }
    expect((await a.search({ query: "زبون خاص" })).items).toStrictEqual([suggestion]);
    expect((await a.search({ query: "زبون خاص باء" })).exactNameCount).toBe(0);
    await expect(a.search({ query: "زبون", storeId: B } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(a.create({ name: "علي", requestId: "inject-store", storeId: B } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("LIKE wildcard and SQL injection input are literal bound values", async () => {
    const caller = customerDirectoryRouter.createCaller(context());
    const special = await caller.create({ name: "اسم%_!\\علامة", requestId: "literal" });
    expect((await caller.search({ query: "اسم%_!\\" })).items).toStrictEqual([
      { id: special.id, publicCode: special.publicCode, name: special.name, phone: special.phone },
    ]);
    expect((await caller.search({ query: "%" })).items).toEqual([]);
    expect((await caller.search({ query: "' OR 1=1 --" })).items).toEqual([]);
    expect(await caller.search({ query: "   " })).toEqual({ items: [], exactNameCount: 0, hasMore: false, unlinkedHasMore: false });
  });
  it("turning OFF after populated fixtures prevents all customer table reads/writes", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    const caller = customerDirectoryRouter.createCaller(context());
    await expect(caller.availability()).resolves.toEqual({ enabled: false, workflow: false });
    await expect(caller.search({ query: "محمد" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(caller.create(createInput("off-after-populated"))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(holder.logs).toEqual([]);
  });
});
