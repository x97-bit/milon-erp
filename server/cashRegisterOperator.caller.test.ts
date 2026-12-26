import { beforeEach, describe, expect, it, vi } from "vitest";
import { employeePermissionGroups, employeeEditableKeys } from "../client/src/config/employeePermissionCatalog";
import { employeePermissionPresets } from "../client/src/lib/employeePermissionsUi";
import { DELEGABLE_EMPLOYEE_PERMISSION_KEYS, RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";

/*
 * Till operator permission (cashRegisterOperate, «فتح وإغلاق القاصة"):
 * the owner may let an employee open today's till and close it by counting
 * cash WITHOUT accounting access. The operator never receives expected
 * balances, movements, history or the close difference, and cannot deposit or
 * withdraw. Accounting roles keep their previous behaviour.
 */

const mocks = vi.hoisted(() => ({
  permissionRows: {} as Record<string, Record<string, unknown> | undefined>,
  eqCalls: [] as unknown[][],
  sessions: { open: null as Record<string, unknown> | null, lastClosed: null as Record<string, unknown> | null },
  txTotals: { totalInIQD: 25_000, totalOutIQD: 5_000, totalInUSD: 0, totalOutUSD: 0 },
  inserts: [] as Record<string, unknown>[],
  updates: [] as Record<string, unknown>[],
  execute: vi.fn(async () => [{ affectedRows: 1 }]),
}));

const schema = {
  userPermissions: { userId: "userPermissions.userId" },
  subscriptions: { storeId: "subscriptions.storeId" },
  cashRegisterSessions: {
    id: "s.id", storeId: "s.storeId", status: "s.status", openedAt: "s.openedAt", closedAt: "s.closedAt", sessionDate: "s.sessionDate",
    closingBalanceIQD: "s.closingBalanceIQD", closingBalanceUSD: "s.closingBalanceUSD", closedBy: "s.closedBy",
  },
  cashRegisterTransactions: { id: "t.id", storeId: "t.storeId", sessionId: "t.sessionId", createdAt: "t.createdAt" },
  journalEntries: { id: "j.id", storeId: "j.storeId", sequenceNumber: "j.sequenceNumber" },
  journalSequences: { storeId: "js.storeId", lastSequence: "js.lastSequence", updatedAt: "js.updatedAt" },
  stores: { id: "stores.id", ownerOpenId: "stores.ownerOpenId" },
};

function chain(fields?: Record<string, unknown>): any {
  let table: unknown;
  const statusFilter = () => mocks.eqCalls.slice().reverse().find((call) => call[0] === schema.cashRegisterSessions.status)?.[1];
  const rows = () => {
    if (table === schema.userPermissions) {
      const userId = mocks.eqCalls.slice().reverse().find((call) => call[0] === schema.userPermissions.userId)?.[1] as string;
      const row = mocks.permissionRows[userId];
      return row ? [row] : [];
    }
    if (table === schema.cashRegisterSessions) {
      const wanted = statusFilter();
      if (wanted === "closed") return mocks.sessions.lastClosed ? [mocks.sessions.lastClosed] : [];
      return mocks.sessions.open ? [mocks.sessions.open] : [];
    }
    if (table === schema.cashRegisterTransactions) {
      if (fields && "totalInIQD" in fields) return [mocks.txTotals];
      return [{ id: "t1", amountIQD: 25_000 }];
    }
    if (table === schema.journalEntries) return [{ seq: 7 }];
    if (table === schema.journalSequences) return [{ lastSequence: 8 }];
    if (table === schema.stores) return [{ ownerOpenId: "owner-a" }];
    return [];
  };
  const c: any = {};
  c.from = vi.fn((next: unknown) => { table = next; return c; });
  c.where = vi.fn(() => c);
  c.orderBy = vi.fn(() => c);
  c.offset = vi.fn(() => c);
  c.for = vi.fn(() => c);
  c.limit = vi.fn(() => c);
  c.then = (resolve: any, reject: any) => Promise.resolve(rows()).then(resolve, reject);
  return c;
}

const executor = {
  select: vi.fn((fields?: Record<string, unknown>) => chain(fields)),
  insert: vi.fn(() => ({ values: vi.fn(async (row: Record<string, unknown>) => { mocks.inserts.push(row); return {}; }) })),
  update: vi.fn(() => ({ set: vi.fn((row: Record<string, unknown>) => { mocks.updates.push(row); return { where: vi.fn(async () => ({ affectedRows: 1 })) }; }) })),
  execute: mocks.execute,
};

vi.mock("./db", () => ({
  db: { ...executor, transaction: vi.fn(async (callback: any) => {
    const i = mocks.inserts.length, u = mocks.updates.length;
    const tx = { ...executor, rollback: (): never => { throw new Error("synthetic transaction rolled back"); } };
    try { return await callback(tx); }
    catch (error) { mocks.inserts.length = i; mocks.updates.length = u; throw error; }
  }) },
  schema,
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));

vi.mock("drizzle-orm", () => {
  const sql: any = vi.fn((parts: TemplateStringsArray | string) => (typeof parts === "string" ? parts : parts.join("?")));
  return {
    eq: vi.fn((...args: unknown[]) => { mocks.eqCalls.push(args); return { type: "eq", args }; }),
    and: vi.fn((...args: unknown[]) => ({ type: "and", args })),
    desc: vi.fn(), sum: vi.fn(), count: vi.fn(), gte: vi.fn(), lte: vi.fn(), sql,
  };
});

vi.mock("./accountingPeriodGuard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./accountingPeriodGuard")>();
  return { ...actual, assertAccountingPeriodOpen: vi.fn(async () => undefined) };
});

vi.mock("./notificationRouter", () => ({
  isNotificationEnabled: vi.fn(async () => true),
  createStoreNotification: vi.fn(async () => undefined),
}));

const { cashRegisterRouter } = await import("./cashRegisterRouter");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const notifications = await import("./notificationRouter");

type Role = "store_admin" | "user";
function caller(userId: string, role: Role = "user") {
  return cashRegisterRouter.createCaller({
    req: {} as any,
    res: {} as any,
    user: { userId, storeId: "store-a", role, name: userId },
  } as any);
}

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baghdad", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const openRow = () => ({
  id: "cash-a", storeId: "store-a", status: "open", sessionDate: today, openedBy: "أحمد", openedAt: new Date(),
  openingBalanceIQD: 100_000, openingBalanceUSD: "0", notes: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  clearPermissionsCache();
  mocks.eqCalls.length = 0;
  mocks.inserts.length = 0;
  mocks.updates.length = 0;
  mocks.sessions.open = null;
  mocks.sessions.lastClosed = { sessionDate: "2026-10-19", closingBalanceIQD: 100_000, closingBalanceUSD: "0", closedBy: "مالك", closedAt: new Date() };
  mocks.permissionRows = {
    operator: { salesView: true, salesAdd: true, cashRegisterOperate: true, accountingView: false, accountingManage: false },
    seller: { salesView: true, salesAdd: true, cashRegisterOperate: false, accountingView: false, accountingManage: false },
    accountant: { accountingView: true, accountingManage: true, cashRegisterOperate: false },
    "legacy-row": { salesView: true, salesAdd: true },
  };
});

describe("till operator permission definitions", () => {
  it("is a restricted-by-default, delegable checkbox in the money group", () => {
    expect(RESTRICTED_EMPLOYEE_PERMISSIONS.cashRegisterOperate).toBe(false);
    expect(DELEGABLE_EMPLOYEE_PERMISSION_KEYS).toContain("cashRegisterOperate");
    expect(employeeEditableKeys).toContain("cashRegisterOperate");
    const money = employeePermissionGroups.find((group) => group.permissions.some((permission) => permission.id === "cashRegisterOperate"));
    expect(money?.title).toBe("الأموال والتقارير");
  });

  it("is part of the branch-manager preset only, never the seller preset", () => {
    expect(employeePermissionPresets.branchManager).toContain("cashRegisterOperate");
    expect(employeePermissionPresets.seller).not.toContain("cashRegisterOperate");
    expect(employeePermissionPresets.readOnly).not.toContain("cashRegisterOperate");
  });
});

describe("till operator access", () => {
  it("lets the operator open today's till by count", async () => {
    await expect(caller("operator").openSession({ openingBalanceIQD: 100_000 })).resolves.toMatchObject({ id: expect.any(String) });
    expect(mocks.inserts).toContainEqual(expect.objectContaining({ storeId: "store-a", status: "open", openingBalanceIQD: 100_000 }));
  });

  it("closes blind for the operator: no expected balance or difference is returned", async () => {
    mocks.sessions.open = openRow();
    const result = await caller("operator").closeSession({ closingBalanceIQD: 115_000 });
    expect(result).toMatchObject({ balancesHidden: true, actualIQD: 115_000, expectedIQD: null, differenceIQD: null, expectedUSD: null, differenceUSD: null });
    // The close itself is still computed and stored in full for the owner.
    expect(mocks.updates).toContainEqual(expect.objectContaining({ status: "closed", expectedBalanceIQD: 120_000, differenceIQD: -5_000 }));
    // ...and the owner is notified of the shortage.
    expect(notifications.createStoreNotification).toHaveBeenCalledWith(expect.objectContaining({ type: "cash_register_difference", recipientId: "owner-a" }));
  });

  it("keeps the full close result for the owner and accounting roles", async () => {
    mocks.sessions.open = openRow();
    await expect(caller("owner-a", "store_admin").closeSession({ closingBalanceIQD: 120_000 })).resolves.toMatchObject({ balancesHidden: false, expectedIQD: 120_000, differenceIQD: 0 });
    mocks.sessions.open = openRow();
    await expect(caller("accountant").closeSession({ closingBalanceIQD: 120_000 })).resolves.toMatchObject({ balancesHidden: false, expectedIQD: 120_000 });
  });

  it("gives the operator a till status without any balance", async () => {
    mocks.sessions.open = openRow();
    const status = await caller("operator").tillStatus();
    expect(status.session).toMatchObject({ id: "cash-a", sessionDate: today, openedBy: "أحمد", isStale: false });
    expect(status.lastClose).toMatchObject({ iqd: 100_000, usd: 0 });
    const text = JSON.stringify(status);
    for (const forbidden of ["expected", "totalIn", "totalOut", "difference", "openingBalance"]) {
      expect(text).not.toContain(forbidden);
    }
  });

  it("forbids the operator from balances, movements, history, deposit and withdrawal", async () => {
    mocks.sessions.open = openRow();
    const operator = caller("operator");
    await expect(operator.activeSession()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(operator.transactions()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(operator.history()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(operator.deposit({ amountIQD: 1_000, description: "x" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(operator.withdraw({ amountIQD: 1_000, description: "x" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.inserts).toEqual([]);
  });

  it("still forbids open/close for a seller and a legacy row without the permission", async () => {
    for (const userId of ["seller", "legacy-row"]) {
      await expect(caller(userId).openSession({ openingBalanceIQD: 0 })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller(userId).closeSession({ closingBalanceIQD: 0 })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller(userId).tillStatus()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(mocks.inserts).toEqual([]);
    expect(mocks.updates).toEqual([]);
  });
});
