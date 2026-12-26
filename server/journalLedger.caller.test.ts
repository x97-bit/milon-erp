import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyEmployeePermissionPreset, buildEmployeePermissionsPayload, employeePermissionPresets } from "../client/src/lib/employeePermissionsUi";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";

/*
 * General journal (دفتر اليومية) read contract:
 * - guarded by its own `journalView` permission, so a branch manager preset can
 *   run the store without seeing the journal;
 * - search runs in SQL over the whole period (not over one fetched page);
 * - period totals are returned per currency and never mixed.
 */

const mocks = vi.hoisted(() => ({
  permissionRows: {} as Record<string, Record<string, unknown> | undefined>,
  journalRows: [] as Record<string, unknown>[],
  totalsRow: {} as Record<string, unknown>,
  typeRows: [] as Record<string, unknown>[],
  limitCalls: [] as number[],
  sqlCalls: [] as { text: string; values: unknown[] }[],
  eqCalls: [] as unknown[][],
  select: vi.fn(),
  selectDistinct: vi.fn(),
}));

const schema = {
  userPermissions: { userId: "userPermissions.userId" },
  subscriptions: { storeId: "subscriptions.storeId" },
  journalEntries: {
    id: "je.id",
    storeId: "je.storeId",
    sequenceNumber: "je.sequenceNumber",
    entryDate: "je.entryDate",
    entryType: "je.entryType",
    description: "je.description",
    relatedParty: "je.relatedParty",
    debitAmountIQD: "je.debitAmountIQD",
    creditAmountIQD: "je.creditAmountIQD",
    debitAmountUSD: "je.debitAmountUSD",
    creditAmountUSD: "je.creditAmountUSD",
  },
};

function chainFor(kind: "select" | "distinct", fields?: Record<string, unknown>): any {
  let table: unknown;
  let condition: unknown;
  const resolveRows = () => {
    if (table === schema.userPermissions) {
      const userId = (mocks.eqCalls.find((call) => call[0] === schema.userPermissions.userId)?.[1]) as string;
      const row = mocks.permissionRows[userId];
      return row ? [row] : [];
    }
    if (table === schema.journalEntries) {
      if (kind === "distinct") return mocks.typeRows;
      if (fields && "debitIQD" in fields) return [mocks.totalsRow];
      return mocks.journalRows;
    }
    return [];
  };
  const chain: any = {};
  chain.from = vi.fn((next: unknown) => { table = next; return chain; });
  chain.where = vi.fn((next: unknown) => { condition = next; void condition; return chain; });
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn((value: number) => { mocks.limitCalls.push(value); return Promise.resolve(resolveRows()); });
  chain.then = (resolve: any, reject: any) => Promise.resolve(resolveRows()).then(resolve, reject);
  return chain;
}

vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    selectDistinct: mocks.selectDistinct,
    insert: vi.fn(),
    update: vi.fn(),
    transaction: vi.fn(),
  },
  schema,
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));

vi.mock("drizzle-orm", () => {
  const sql: any = vi.fn((parts: TemplateStringsArray | string, ...values: unknown[]) => {
    const text = typeof parts === "string" ? parts : parts.join("?");
    mocks.sqlCalls.push({ text, values });
    return { type: "sql", text, values };
  });
  sql.join = vi.fn((items: unknown[]) => ({ type: "join", items }));
  return {
    eq: vi.fn((...args: unknown[]) => { mocks.eqCalls.push(args); return { type: "eq", args }; }),
    and: vi.fn((...args: unknown[]) => ({ type: "and", args })),
    desc: vi.fn((column: unknown) => ({ type: "desc", column })),
    sum: vi.fn(),
    count: vi.fn(() => ({ type: "count" })),
    gte: vi.fn((...args: unknown[]) => ({ type: "gte", args })),
    lte: vi.fn((...args: unknown[]) => ({ type: "lte", args })),
    sql,
  };
});

vi.mock("./accountingPeriodGuard", () => ({
  assertAccountingPeriodOpen: vi.fn(async () => undefined),
  parseCanonicalBusinessDate: vi.fn(),
}));

const { cashRegisterRouter } = await import("./cashRegisterRouter");
const { clearPermissionsCache } = await import("./permissionMiddleware");

type Role = "admin" | "root" | "store_admin" | "user";
function caller(userId: string, role: Role = "user") {
  return cashRegisterRouter.createCaller({
    req: {} as any,
    res: {} as any,
    user: { userId, storeId: "store-a", role, name: userId },
  } as any);
}

beforeEach(() => {
  vi.clearAllMocks();
  clearPermissionsCache();
  mocks.limitCalls.length = 0;
  mocks.sqlCalls.length = 0;
  mocks.eqCalls.length = 0;
  mocks.select.mockImplementation((fields?: Record<string, unknown>) => chainFor("select", fields));
  mocks.selectDistinct.mockImplementation(() => chainFor("distinct"));
  mocks.journalRows = [
    { id: "j2", sequenceNumber: 2, entryType: "expense", description: "مصروف", creditAmountIQD: 50_000 },
    { id: "j1", sequenceNumber: 1, entryType: "sale", description: "بيع", debitAmountIQD: 200_000 },
  ];
  mocks.totalsRow = { count: 2, debitIQD: "200000", creditIQD: "50000", debitUSD: "12.35", creditUSD: "0" };
  mocks.typeRows = [{ entryType: "sale" }, { entryType: "expense" }, { entryType: null }];
  const catalog = Object.keys(RESTRICTED_EMPLOYEE_PERMISSIONS).map((id) => ({ id, enabled: false }));
  const branchManager = buildEmployeePermissionsPayload(applyEmployeePermissionPreset(catalog, employeePermissionPresets.branchManager));
  const accountant = buildEmployeePermissionsPayload(applyEmployeePermissionPreset(catalog, employeePermissionPresets.accountant));
  mocks.permissionRows = {
    "branch-manager": branchManager as unknown as Record<string, unknown>,
    accountant: accountant as unknown as Record<string, unknown>,
    "accounting-only": { accountingView: true, journalView: false },
    "legacy-row": { accountingView: true },
  };
});

describe("general journal permission and ledger contract", () => {
  it("denies the branch-manager preset, accounting-only and legacy rows without journalView", async () => {
    for (const userId of ["branch-manager", "accounting-only", "legacy-row"]) {
      await expect(caller(userId).journal({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(mocks.limitCalls).toEqual([]);
  });

  it("allows the store owner and the accountant preset", async () => {
    await expect(caller("owner-a", "store_admin").journal({})).resolves.toMatchObject({ entries: expect.any(Array) });
    await expect(caller("accountant").journal({})).resolves.toMatchObject({ entries: expect.any(Array) });
  });

  it("returns per-currency period totals, a bounded page with hasMore and the used entry types", async () => {
    const result = await caller("owner-a", "store_admin").journal({ limit: 1 });
    expect(mocks.limitCalls).toEqual([2]);
    expect(result.entries).toHaveLength(1);
    expect(result.hasMore).toBe(true);
    expect(result.totals).toEqual({ count: 2, debitIQD: 200_000, creditIQD: 50_000, debitUSD: 12.35, creditUSD: 0 });
    expect(result.entryTypes).toEqual(["expense", "sale"]);
  });

  it("refuses non-canonical USD totals rather than silently rounding financial evidence", async () => {
    mocks.totalsRow.debitUSD = "12.345";
    await expect(caller("owner-a", "store_admin").journal({ limit: 1 })).rejects.toThrow("الدولار يقبل منزلتين عشريتين فقط");
    mocks.totalsRow.debitUSD = "12.35";
    const result = await caller("owner-a", "store_admin").journal({ limit: 1 });
    expect(result.entries).toHaveLength(1);
    expect(result.hasMore).toBe(true);
    expect(result.totals).toEqual({ count: 2, debitIQD: 200_000, creditIQD: 50_000, debitUSD: 12.35, creditUSD: 0 });
  });

  it("searches in SQL with escaped wildcards and matches #sequence numbers", async () => {
    await caller("owner-a", "store_admin").journal({ search: "#12" });
    const likeValues = mocks.sqlCalls.filter((call) => call.text.includes("LIKE")).map((call) => call.values[1]);
    expect(likeValues).toEqual(["%#12%", "%#12%"]);
    expect(mocks.eqCalls).toContainEqual([schema.journalEntries.sequenceNumber, 12]);

    mocks.sqlCalls.length = 0;
    await caller("owner-a", "store_admin").journal({ search: "50%_off" });
    const escaped = mocks.sqlCalls.filter((call) => call.text.includes("LIKE")).map((call) => call.values[1]);
    expect(escaped[0]).toBe("%50\\%\\_off%");
  });

  it("rejects unbounded page sizes and malformed dates", async () => {
    await expect(caller("owner-a", "store_admin").journal({ limit: 5000 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller("owner-a", "store_admin").journal({ dateFrom: "04/10/2026" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
