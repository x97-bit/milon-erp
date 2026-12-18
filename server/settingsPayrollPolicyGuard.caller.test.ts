import { beforeEach, describe, expect, it, vi } from "vitest";
import { STORE_ATTENDANCE_PAYROLL_POLICY_KEY } from "../shared/attendance/storePayrollPolicy";

type Setting = { storeId: string; key: string; value: string | null };
const mocks = vi.hoisted(() => ({
  rows: [] as Setting[],
  queuedRows: [] as Setting[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  whereWrite: vi.fn(),
  eq: vi.fn((column: unknown, value: unknown) => ({ column, value })),
}));
vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure, middleware: t.middleware };
});
vi.mock("./db", () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update },
  schema: { settings: { storeId: "settings.storeId", key: "settings.key", value: "settings.value" }, userPermissions: { userId: "permissions.userId" } },
}));
vi.mock("drizzle-orm", () => ({
  eq: mocks.eq,
  and: (...args: unknown[]) => args,
  desc: vi.fn(),
  inArray: vi.fn((column: unknown, values: unknown[]) => ({ column, values })),
  sql: vi.fn(),
  gte: vi.fn(),
  lte: vi.fn(),
  count: vi.fn(),
}));
const { settingsListRouter } = await import("./settingsRouter");
const { clearPermissionsCache } = await import("./permissionMiddleware");

function caller(role = "store_admin", storeId = "store-test-1") {
  return settingsListRouter.createCaller({ req: {} as any, res: {} as any, user: { role, storeId, userId: `user-test-${role}` } } as any);
}
const privateRow = (): Setting => ({ storeId: "store-test-1", key: STORE_ATTENDANCE_PAYROLL_POLICY_KEY, value: JSON.stringify({ employeeId: "employee-test-secret", approvedByUserId: "approver-test-secret" }) });
const ordinaryRow = (key = "storeNameEnglish", value = "Synthetic Brand"): Setting => ({ storeId: "store-test-1", key, value });

beforeEach(() => {
  vi.clearAllMocks();
  clearPermissionsCache();
  mocks.rows = [];
  mocks.queuedRows = [];
  mocks.select.mockImplementation(() => ({
    from: vi.fn(() => ({ where: vi.fn(async () => mocks.queuedRows.shift() ?? mocks.rows) })),
  }));
  mocks.values.mockResolvedValue(undefined);
  mocks.whereWrite.mockResolvedValue(undefined);
  mocks.set.mockImplementation(() => ({ where: mocks.whereWrite }));
  mocks.insert.mockImplementation(() => ({ values: mocks.values }));
  mocks.update.mockImplementation(() => ({ set: mocks.set }));
});

describe("general settings reserved attendance payroll policy guard", () => {
  it.each(["store_admin", "admin", "root"])("returns null for a reserved get without a DB read even for %s", async role => {
    mocks.rows = [privateRow()];
    await expect(caller(role).get(STORE_ATTENDANCE_PAYROLL_POLICY_KEY)).resolves.toBeNull();
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it.each([
    STORE_ATTENDANCE_PAYROLL_POLICY_KEY.toUpperCase(),
    `${STORE_ATTENDANCE_PAYROLL_POLICY_KEY} `,
    ` ${STORE_ATTENDANCE_PAYROLL_POLICY_KEY}`,
    "hr.atténdancePayrollPolicy.v1",
    "ｈｒ.attendancePayrollPolicy.v1",
  ])("rejects reserved collation alias %s before any reads or writes", async key => {
    await expect(caller().get(key)).resolves.toBeNull();
    await expect(caller().set({ key, value: "{}" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().setMultiple({ storeNameEnglish: "Changed", [key]: "{}" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.select).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("does not leak a reserved row unexpectedly returned for an ordinary get", async () => {
    mocks.rows = [privateRow()];
    await expect(caller().get("storeNameEnglish")).resolves.toBeNull();
  });

  it("filters the reserved key/value from getAll and getMultiple, preserving ordinary settings", async () => {
    mocks.rows = [ordinaryRow(), privateRow(), ordinaryRow("emptyKey", "")];
    const all = await caller().getAll();
    const multiple = await caller().getMultiple({ keys: [STORE_ATTENDANCE_PAYROLL_POLICY_KEY, "storeNameEnglish", "emptyKey"] });
    expect(all).toEqual({ storeNameEnglish: "Synthetic Brand", emptyKey: "" });
    expect(multiple).toEqual([{ key: "storeNameEnglish", value: "Synthetic Brand" }, { key: "emptyKey", value: "" }]);
    for (const result of [all, multiple]) {
      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain(STORE_ATTENDANCE_PAYROLL_POLICY_KEY);
      expect(serialized).not.toContain("employee-test-secret");
      expect(serialized).not.toContain("approver-test-secret");
    }
    expect(mocks.eq).toHaveBeenCalledWith("settings.storeId", "store-test-1");
  });

  it("filters reserved stored aliases from multi-setting readers as well", async () => {
    const key = STORE_ATTENDANCE_PAYROLL_POLICY_KEY.toUpperCase();
    mocks.rows = [{ ...privateRow(), key }, ordinaryRow()];
    await expect(caller().getAll()).resolves.toEqual({ storeNameEnglish: "Synthetic Brand" });
    await expect(caller().getMultiple({ keys: [key, "storeNameEnglish"] })).resolves.toEqual([{ key: "storeNameEnglish", value: "Synthetic Brand" }]);
  });

  it("returns an empty result for reserved-only getMultiple requests", async () => {
    mocks.rows = [privateRow()];
    await expect(caller().getMultiple({ keys: [STORE_ATTENDANCE_PAYROLL_POLICY_KEY] })).resolves.toEqual([]);
  });

  it("uses neutral getStoreSettings defaults and does not expose private metadata", async () => {
    mocks.rows = [privateRow(), ordinaryRow(), ordinaryRow("storePhone", "synthetic-phone")];
    await expect(caller().getStoreSettings()).resolves.toEqual({
      storeNameArabic: "",
      storeNameEnglish: "Synthetic Brand",
      storeLogoUrl: "",
      storePhone: "synthetic-phone",
      storeEmail: "",
      storeAddress: "",
      storeTagline: "",
      storeNumber: "",
    });
  });

  it.each(["store_admin", "admin", "root"])("rejects a reserved set before reading or writing even for %s", async role => {
    await expect(caller(role).set({ key: STORE_ATTENDANCE_PAYROLL_POLICY_KEY, value: "{}" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.select).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it.each([false, true])("rejects the whole mixed setMultiple before any other reads/writes (reserved first=%s)", async reservedFirst => {
    const ordinary = ["storeNameEnglish", "Changed Brand"];
    const reserved = [STORE_ATTENDANCE_PAYROLL_POLICY_KEY, "{}"];
    const input = Object.fromEntries(reservedFirst ? [reserved, ordinary] : [ordinary, reserved]);
    await expect(caller().setMultiple(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.select).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("rejects a reserved-only setMultiple with no write API side effects", async () => {
    await expect(caller().setMultiple({ [STORE_ATTENDANCE_PAYROLL_POLICY_KEY]: "{}" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.select).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects an unexpected reserved row selected by DB collation in set before any write", async () => {
    mocks.rows = [privateRow()];
    await expect(caller().set({ key: "unexpected-db-alias", value: "{}" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects an unexpected reserved DB result in whole-batch preflight before any ordinary writes", async () => {
    mocks.queuedRows = [[privateRow()], [ordinaryRow()]];
    await expect(caller().setMultiple({ storeNameEnglish: "Changed", "unexpected-db-alias": "{}" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.select).toHaveBeenCalledTimes(1);
    expect(mocks.select).toHaveBeenCalledWith({ key: "settings.key" });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("preserves ordinary set insertion and update, each scoped to the caller store", async () => {
    await expect(caller().set({ key: "storeNameEnglish", value: "New Brand" })).resolves.toEqual({ success: true });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ storeId: "store-test-1", key: "storeNameEnglish", value: "New Brand" }));
    mocks.rows = [ordinaryRow()];
    await expect(caller().set({ key: "storeNameEnglish", value: "Updated Brand" })).resolves.toEqual({ success: true });
    expect(mocks.set).toHaveBeenCalledWith({ value: "Updated Brand" });
    expect(mocks.eq).toHaveBeenCalledWith("settings.storeId", "store-test-1");
  });

  it("preserves ordinary setMultiple including existing and absent keys", async () => {
    mocks.queuedRows = [[ordinaryRow()], [ordinaryRow()], []];
    await expect(caller().setMultiple({ storeNameEnglish: "Updated", storePhone: "New" })).resolves.toEqual({ success: true });
    expect(mocks.set).toHaveBeenCalledWith({ value: "Updated" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ storeId: "store-test-1", key: "storePhone", value: "New" }));
  });

  it("keeps the existing settingsAccess permission guard for users without permission", async () => {
    await expect(caller("user").getAll()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
