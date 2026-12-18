import { beforeEach, describe, expect, it, vi } from "vitest";
import { STORE_ATTENDANCE_PAYROLL_POLICY_KEY } from "../../shared/attendance/storePayrollPolicy";

type Row = { storeId: unknown; key: unknown; value: unknown };
const mocks = vi.hoisted(() => ({
  rows: [] as Row[],
  error: null as Error | null,
  select: vi.fn(),
  from: vi.fn(),
  where: vi.fn(),
  limit: vi.fn(),
  eq: vi.fn((column: unknown, value: unknown) => ({ column, value })),
  and: vi.fn((...args: unknown[]) => args),
}));
vi.mock("../db", () => ({
  db: { select: mocks.select }, // Intentionally no insert/update/delete API.
  schema: { settings: { storeId: "settings.storeId", key: "settings.key", value: "settings.value" } },
}));
vi.mock("drizzle-orm", () => ({ eq: mocks.eq, and: mocks.and }));
const { getStoreAttendancePayrollPolicy } = await import("./storePayrollPolicy");

const policy = () => ({
  version: 1,
  storeId: "store-test-1",
  overtimePay: { enabled: false, effectiveFrom: "2026-11-06" },
  initialGracePeriods: [],
});
const row = (): Row => ({ storeId: "store-test-1", key: STORE_ATTENDANCE_PAYROLL_POLICY_KEY, value: JSON.stringify(policy()) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rows = [];
  mocks.error = null;
  mocks.limit.mockImplementation(async () => {
    if (mocks.error) throw mocks.error;
    return mocks.rows;
  });
  mocks.where.mockImplementation(() => ({ limit: mocks.limit }));
  mocks.from.mockImplementation(() => ({ where: mocks.where }));
  mocks.select.mockImplementation(() => ({ from: mocks.from }));
});

describe("private read-only policy loader", () => {
  it("returns null only for an absent row, selects just store/key/value and scopes/limits to 2", async () => {
    await expect(getStoreAttendancePayrollPolicy("store-test-1")).resolves.toBeNull();
    expect(mocks.select).toHaveBeenCalledWith({ storeId: "settings.storeId", key: "settings.key", value: "settings.value" });
    expect(mocks.eq).toHaveBeenCalledWith("settings.storeId", "store-test-1");
    expect(mocks.eq).toHaveBeenCalledWith("settings.key", STORE_ATTENDANCE_PAYROLL_POLICY_KEY);
    expect(mocks.limit).toHaveBeenCalledWith(2);
    expect(mocks.select).toHaveBeenCalledTimes(1);
  });

  it("loads exactly one valid v1 policy", async () => {
    mocks.rows = [row()];
    await expect(getStoreAttendancePayrollPolicy("store-test-1")).resolves.toEqual(policy());
  });

  it("uses an optional transaction reader instead of the global reader", async () => {
    mocks.rows = [row()];
    const select = vi.fn(() => ({ from: mocks.from }));
    const queryDb = { select } as unknown as NonNullable<Parameters<typeof getStoreAttendancePayrollPolicy>[1]>;
    await expect(getStoreAttendancePayrollPolicy("store-test-1", queryDb)).resolves.toEqual(policy());
    expect(select).toHaveBeenCalledTimes(1);
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("fails closed on duplicate rows even when the values are identical", async () => {
    mocks.rows = [row(), row()];
    await expect(getStoreAttendancePayrollPolicy("store-test-1")).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it.each([null, "", "{", "null", "true", '"policy"', JSON.stringify({ ...policy(), version: 2 }), JSON.stringify({ ...policy(), extra: true })])("fails closed on malformed stored value %j", async value => {
    mocks.rows = [{ ...row(), value }];
    await expect(getStoreAttendancePayrollPolicy("store-test-1")).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("rejects foreign returned row store, key, and embedded policy store instead of falling back", async () => {
    for (const foreign of [
      { ...row(), storeId: "store-test-2" },
      { ...row(), key: "ordinary-setting" },
      { ...row(), value: JSON.stringify({ ...policy(), storeId: "store-test-2" }) },
    ]) {
      mocks.rows = [foreign];
      await expect(getStoreAttendancePayrollPolicy("store-test-1")).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    }
  });

  it("keeps a different store on null/default policy and queries only that store", async () => {
    await expect(getStoreAttendancePayrollPolicy("store-test-2")).resolves.toBeNull();
    expect(mocks.eq).toHaveBeenCalledWith("settings.storeId", "store-test-2");
    expect(mocks.eq).not.toHaveBeenCalledWith("settings.storeId", "store-test-1");
  });

  it("propagates DB errors rather than silently ignoring the policy", async () => {
    mocks.error = new Error("synthetic read failure");
    await expect(getStoreAttendancePayrollPolicy("store-test-1")).rejects.toThrow("synthetic read failure");
  });

  it.each(["", " ", " store-test-1", "store-test-1 ", "x".repeat(65)])("rejects invalid store input %j before querying", async storeId => {
    await expect(getStoreAttendancePayrollPolicy(storeId)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.select).not.toHaveBeenCalled();
  });
});
