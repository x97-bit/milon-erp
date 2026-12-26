// Batch 8 TEN-01: HR department relationships are validated inside the caller's store, and the
// department names shown beside employee accounts are never resolved from another store.
// The real hrRouter / usersRouter run against an in-memory tenant-aware mock; no SQL.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Predicate = { type: string; field?: string; value?: unknown; values?: unknown[]; conditions?: Predicate[] };
const mocks = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, unknown>[]>,
  inserted: [] as { table: string; values: any }[],
  updated: [] as { table: string; values: any }[],
}));
const columnName = (field: string) => field.split(".").at(-1)!;
function matches(row: Record<string, unknown>, predicate?: Predicate): boolean {
  if (!predicate) return true;
  if (predicate.type === "and") return (predicate.conditions || []).every((c) => matches(row, c));
  const value = row[columnName(predicate.field || "")];
  if (predicate.type === "eq") return value === predicate.value;
  if (predicate.type === "ne") return value !== predicate.value;
  if (predicate.type === "in") return (predicate.values || []).includes(value);
  return true;
}
const rowsFor = (table: string, predicate?: Predicate) => (mocks.data[table] || []).filter((r) => matches(r, predicate));
function chain(selection?: Record<string, unknown>): any {
  const result: any = {};
  let table = "";
  let predicate: Predicate | undefined;
  result.from = (t: any) => { table = t.__tableName; return result; };
  result.where = (p: Predicate) => { predicate = p; return result; };
  for (const n of ["orderBy", "groupBy", "limit", "for"]) result[n] = () => result;
  result.then = (resolve: any, reject?: any) => {
    const rows = rowsFor(table, predicate);
    const value = selection && Object.values(selection).some((e: any) => e?.type === "count") ? [{ count: rows.length }] : rows;
    return Promise.resolve(value).then(resolve, reject);
  };
  return result;
}
const table = (name: string, fields: string[]) =>
  Object.assign(Object.fromEntries(fields.map((f) => [f, `${name}.${f}`])), { __tableName: name });

vi.mock("./db", () => {
  const schema = {
    hrEmployees: table("employees", ["id", "storeId", "name", "jobTitle", "departmentId", "status", "isArchived"]),
    hrDepartments: table("departments", ["id", "storeId", "name", "isArchived", "headEmployeeId"]),
    hrAttendance: table("attendance", ["id", "storeId", "employeeId", "date", "status", "checkInTime", "checkOutTime"]),
    users: table("users", ["openId", "username", "displayName", "role", "isActive", "lastLogin", "createdAt", "storeName", "storeId", "employeeId"]),
    stores: table("stores", ["id"]),
    subscriptions: table("subscriptions", ["storeId"]),
    settings: table("settings", ["id", "storeId", "key", "value"]),
  };
  const sel = vi.fn((selection?: Record<string, unknown>) => chain(selection));
  const ins = vi.fn((t: any) => ({ values: vi.fn(async (values: any) => { mocks.inserted.push({ table: t.__tableName, values }); return {}; }) }));
  const upd = vi.fn((t: any) => ({
    set: vi.fn((values: any) => ({
      where: vi.fn(async (p: Predicate) => {
        for (const row of rowsFor(t.__tableName, p)) Object.assign(row, values);
        mocks.updated.push({ table: t.__tableName, values });
        return {};
      }),
    })),
  }));
  const db: any = { select: sel, insert: ins, update: upd, transaction: async (cb: any) => cb({ select: sel, insert: ins, update: upd }) };
  return { db, schema, queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined), invalidate: vi.fn(async () => undefined) }, CACHE_TTL: { SUBSCRIPTION: 60_000 } };
});
vi.mock("drizzle-orm", () => ({
  eq: (field: string, value: unknown): Predicate => ({ type: "eq", field, value }),
  ne: (field: string, value: unknown): Predicate => ({ type: "ne", field, value }),
  and: (...conditions: Predicate[]): Predicate => ({ type: "and", conditions }),
  inArray: (field: string, values: unknown[]): Predicate => ({ type: "in", field, values }),
  gte: vi.fn(), lte: vi.fn(), lt: vi.fn(), or: vi.fn(), desc: vi.fn(), like: vi.fn(),
  count: () => ({ type: "count" }),
  sql: Object.assign(vi.fn(), { raw: vi.fn() }),
}));
vi.mock("./permissionMiddleware", () => ({
  requirePermission: () => async ({ next }: any) => next(),
  requireStoreAdmin: () => async ({ next }: any) => next(),
  clearPermissionsCache: vi.fn(async () => undefined),
}));
vi.mock("./auth", () => ({
  hashPassword: vi.fn(), verifyPassword: vi.fn(), generateToken: vi.fn(), setSessionCookie: vi.fn(), clearSessionCookie: vi.fn(),
  checkLoginRateLimit: vi.fn(), resetLoginRateLimit: vi.fn(), logAuditEvent: vi.fn(), getRealClientIp: vi.fn(() => "127.0.0.1"),
  credentialVersion: vi.fn(), revokePrincipalSessions: vi.fn(), revokeSession: vi.fn(),
}));
vi.mock("bcryptjs", () => ({ default: { hash: vi.fn(), compare: vi.fn() } }));
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), requireCashTransaction: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(async () => undefined), parseCanonicalBusinessDate: vi.fn() }));
vi.mock("./attendance/service", () => ({
  syncPayrollAttendance: vi.fn(), syncStoreAttendance: vi.fn(), getAttendanceSettings: vi.fn(), computeEmployeeRange: vi.fn(),
  isValidAttendanceDate: () => true,
}));

const { hrRouter } = await import("./hrRouter");
const { usersRouter } = await import("./usersRouter");
const ctx = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "Owner A" } };
const hr = () => hrRouter.createCaller(ctx);
const hireBase = { name: "Synthetic Employee", hireDate: "2026-01-01" };

beforeEach(() => {
  mocks.inserted = [];
  mocks.updated = [];
  mocks.data = {
    departments: [
      { id: "dept-a", storeId: "store-a", name: "Sales A", isArchived: false },
      { id: "dept-a-old", storeId: "store-a", name: "Old A", isArchived: true },
      { id: "dept-b", storeId: "store-b", name: "Secret Dept B", isArchived: false },
    ],
    employees: [
      { id: "emp-a", storeId: "store-a", name: "Emp A", jobTitle: "x", departmentId: "dept-a", status: "active", isArchived: false },
      { id: "emp-b", storeId: "store-b", name: "Emp B", jobTitle: "x", departmentId: "dept-b", status: "active", isArchived: false },
    ],
    attendance: [],
    users: [],
  };
});

describe("TEN-01: department references are validated inside the store", () => {
  it("rejects creating an employee in another store's department", async () => {
    await expect(hr().employees.create({ ...hireBase, departmentId: "dept-b" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.inserted.filter((r) => r.table === "employees")).toHaveLength(0);
  });
  it("rejects creating an employee in an unknown or archived department", async () => {
    await expect(hr().employees.create({ ...hireBase, departmentId: "nope" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(hr().employees.create({ ...hireBase, departmentId: "dept-a-old" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.inserted.filter((r) => r.table === "employees")).toHaveLength(0);
  });
  it("still creates an employee in an own active department, or without one", async () => {
    await expect(hr().employees.create({ ...hireBase, departmentId: "dept-a" })).resolves.toHaveProperty("id");
    await expect(hr().employees.create({ ...hireBase })).resolves.toHaveProperty("id");
    expect(mocks.inserted.filter((r) => r.table === "employees")).toHaveLength(2);
  });
  it("rejects moving an employee into another store's department and writes nothing", async () => {
    await expect(hr().employees.update({ id: "emp-a", departmentId: "dept-b" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.updated.filter((r) => r.table === "employees")).toHaveLength(0);
    expect(mocks.data.employees[0].departmentId).toBe("dept-a");
  });
  it("allows clearing the department and moving to an own department", async () => {
    await expect(hr().employees.update({ id: "emp-a", departmentId: null })).resolves.toEqual({ success: true });
    await expect(hr().employees.update({ id: "emp-a", departmentId: "dept-a" })).resolves.toEqual({ success: true });
  });
  it("rejects a department head who is not an employee of the same store", async () => {
    await expect(hr().departments.create({ name: "New", headEmployeeId: "emp-b" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(hr().departments.update({ id: "dept-a", headEmployeeId: "emp-b" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.inserted.filter((r) => r.table === "departments")).toHaveLength(0);
    expect(mocks.updated.filter((r) => r.table === "departments")).toHaveLength(0);
  });
  it("accepts a department head from the same store", async () => {
    await expect(hr().departments.create({ name: "New", headEmployeeId: "emp-a" })).resolves.toHaveProperty("id");
  });
});

describe("TEN-01: department names beside accounts never come from another store", () => {
  it("users.list ignores a foreign department id on the linked HR profile", async () => {
    mocks.data.users = [{ openId: "acc-a", username: "a", role: "user", storeId: "store-a", employeeId: "emp-a", isActive: true }];
    mocks.data.employees[0].departmentId = "dept-b"; // poisoned relationship
    const rows: any[] = await usersRouter.createCaller(ctx).list();
    expect(rows[0].employeeProfile.departmentName).toBeNull();
    expect(JSON.stringify(rows)).not.toContain("Secret Dept B");
  });
  it("users.list still shows the own department name", async () => {
    mocks.data.users = [{ openId: "acc-a", username: "a", role: "user", storeId: "store-a", employeeId: "emp-a", isActive: true }];
    const rows: any[] = await usersRouter.createCaller(ctx).list();
    expect(rows[0].employeeProfile.departmentName).toBe("Sales A");
  });
  it("availableEmployeeProfiles ignores a foreign department id", async () => {
    mocks.data.employees[0].departmentId = "dept-b";
    const rows: any[] = await usersRouter.createCaller(ctx).availableEmployeeProfiles();
    expect(rows.find((r) => r.id === "emp-a").departmentName).toBeNull();
    expect(JSON.stringify(rows)).not.toContain("Secret Dept B");
  });
});
