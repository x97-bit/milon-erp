import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";

type Condition = { kind: string; column?: any; value?: any; values?: any[]; clauses?: any[] };
const h = vi.hoisted(() => ({
  tables: new Map<any, any[]>(),
  columns: new Map<any, string>(),
  locks: [] as Array<{ table: any; condition: Condition }>,
  writes: [] as Array<{ table: any; values: any }>,
  resolve: vi.fn(), create: vi.fn(), increase: vi.fn(), cash: vi.fn(), journal: vi.fn(),
  legacyGuard: vi.fn(),
  finance: vi.fn(), permissions: new Set<string>(),
}));
vi.mock("drizzle-orm", async importOriginal => ({
  ...await importOriginal<any>(),
  eq: (column: any, value: any) => ({ kind: "eq", column, value }),
  inArray: (column: any, values: any[]) => ({ kind: "in", column, values }),
  and: (...clauses: any[]) => ({ kind: "and", clauses }),
  or: (...clauses: any[]) => ({ kind: "or", clauses }),
  desc: (column: any) => column,
}));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return {
    router: t.router,
    protectedProcedure: t.procedure.use(async ({ ctx, next }) => {
      if (!ctx.user?.storeId) throw new TRPCError({ code: "UNAUTHORIZED" });
      return next({ ctx });
    }),
  };
});
vi.mock("./permissionMiddleware", () => ({
  userHasPermission: async (_user: any, permission: string) => h.permissions.has(permission),
  requirePermission: (...permissions: string[]) => async ({ next }: any) => {
    if (permissions.some(permission => !h.permissions.has(permission))) {
      const { TRPCError } = await import("@trpc/server");
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    return next();
  },
}));
vi.mock("./maintenanceProfile", () => ({ resolveRepairProfileDebt: h.resolve, assertNewUnassignedRepairDebt: h.legacyGuard }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => true }));
vi.mock("./customerSaleIdentity", () => ({ assertCustomerProfileWritable: vi.fn() }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: h.finance }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn() }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: async () => ({ userId: "owner", employeeId: null }) }));
vi.mock("./financePostingService", () => ({ requireCashTransaction: h.cash, addJournalEntry: h.journal }));
vi.mock("./maintenanceWorkflow", () => ({ appendMaintenanceEvent: vi.fn(), assertMaintenanceTransition: vi.fn() }));
vi.mock("./debtAccountLedger", () => ({
  createReceivableDebtAccountWithIncrease: h.create, appendDebtIncrease: h.increase,
  decimalNumberToMinor: (value: number) => BigInt(value) * 100n,
}));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  function matches(row: any, condition: any): boolean {
    if (!condition?.kind) return true;
    if (condition.kind === "and") return condition.clauses.every((part: any) => matches(row, part));
    if (condition.kind === "or") return condition.clauses.some((part: any) => matches(row, part));
    const key = h.columns.get(condition.column)!;
    if (condition.kind === "eq") return row[key] === condition.value;
    if (condition.kind === "in") return condition.values.includes(row[key]);
    return true;
  }
  const database: any = {
    select: () => {
      let table: any, condition: any;
      const chain: any = {
        from: (value: any) => { table = value; return chain; },
        where: (value: any) => { condition = value; return chain; },
        orderBy: () => chain, limit: () => chain,
        for: () => { h.locks.push({ table, condition }); return chain; },
        then: (resolve: any, reject: any) => Promise.resolve((h.tables.get(table) || [])
          .filter(row => matches(row, condition)).map(row => ({ ...row }))).then(resolve, reject),
      };
      return chain;
    },
    insert: (table: any) => {
      const chain: any = {
        values: (values: any) => {
          h.writes.push({ table, values });
          const rows = h.tables.get(table) || [];
          if (!rows.some(row => row.id === values.id)) rows.push({ createdAt: new Date(), ...values });
          h.tables.set(table, rows);
          return chain;
        },
        onDuplicateKeyUpdate: () => chain,
        then: (resolve: any, reject: any) => Promise.resolve([{ affectedRows: 1 }]).then(resolve, reject),
      };
      return chain;
    },
    update: (table: any) => ({ set: (values: any) => ({ where: async (condition: any) => {
      h.writes.push({ table, values });
      let affectedRows = 0;
      for (const row of h.tables.get(table) || []) if (matches(row, condition)) { Object.assign(row, values); affectedRows++; }
      return [{ affectedRows }];
    } }) }),
    transaction: async (callback: any) => callback(database),
  };
  return { db: database, schema };
});

import { getTableColumns } from "drizzle-orm";
import { schema } from "./db";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { maintenanceCustomerAccountRouter } from "./maintenanceCustomerAccountRouter";

const storeId = "store-a";
const key = { kind: "profile" as const, customerProfileId: "profile-a" };
const requestId = "55555555-5555-4555-8555-555555555555";
const ctx = { req: {}, res: {}, user: { userId: "owner", storeId, role: "store_admin", name: "Owner" } };
const api = () => maintenanceCustomerAccountRouter.createCaller(ctx as any);
const snapshot = JSON.stringify(createSimpleMaintenanceSnapshot({
  partSource: "none", quantity: 1, partCharge: 0, laborCharge: 10000, actualPartCost: null,
  actualLaborCost: 0, chargeAmount: 10000,
}));
function repair(id = "repair-a", overrides: any = {}) {
  return { id, storeId, customerProfileId: "profile-a", customerName: "اسم تاريخي", customerPhone: "07701234567",
    deviceModel: id, receivedDate: "2026-10-01", completedDate: "2026-10-02", deliveredAt: null,
    chargeAmount: 10000, status: "completed", qaStatus: "not_started", workflowTemplateSnapshot: snapshot,
    paymentMethod: null, linkedDebtId: null, cashTransactionId: null, journalEntryId: null,
    createdAt: new Date("2026-10-01T10:00:00Z"), ...overrides };
}
function debt(overrides: any = {}) {
  return { id: "debt-a", storeId, customerProfileId: "profile-a", customerName: "اسم أقدم", customerPhone: "07709999999",
    direction: "receivable", currency: "IQD", status: "paid", totalAmount: "2000.00", paidAmount: "2000.00",
    remainingAmount: "0.00", legacyOpeningTotalAmount: null, ...overrides };
}
function contains(condition: any, column: any, value: any): boolean {
  return condition?.kind === "eq" && condition.column === column && condition.value === value ||
    Boolean(condition?.clauses?.some((part: any) => contains(part, column, value)));
}
async function preview(existingDebtId?: string) {
  return api().previewSettlement({ customerKey: key, selectionMode: "all_remaining", paymentMethod: "credit", existingDebtId });
}
function recordSource(input: any, debtId: string, id: string) {
  const rows = h.tables.get(schema.debtTransactions) || [];
  rows.push({ id, debtId, type: "purchase", amount: `${Number(input.amountMinor / 100n)}.00`,
    saleId: null, externalMaintenanceId: input.source.externalMaintenanceId, notes: input.notes });
  h.tables.set(schema.debtTransactions, rows);
  return { id, debtId };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.resolve.mockReset(); h.create.mockReset(); h.increase.mockReset();
  h.legacyGuard.mockReset();
  h.tables.clear(); h.columns.clear(); h.locks.length = 0; h.writes.length = 0;
  h.permissions = new Set(["maintenanceView", "maintenanceFinancialDelivery", "debtsView", "debtsManage"]);
  for (const table of [storeCustomers, schema.externalMaintenance, schema.maintenancePartRequests,
    schema.maintenanceEvents, schema.debts, schema.debtTransactions, schema.debtPayments,
    schema.cashRegisterTransactions, schema.journalEntries, schema.maintenanceReceivableLocks]) {
    h.tables.set(table, []);
    for (const [key, column] of Object.entries(getTableColumns(table))) h.columns.set(column, key);
  }
  h.tables.set(storeCustomers, [{ id: "profile-a", storeId, name: "اسم جديد", phone: "07708888888" }]);
  h.tables.set(schema.externalMaintenance, [repair(), repair("repair-b", { customerName: "اسم آخر", customerPhone: null })]);
  h.resolve.mockResolvedValue(null);
  h.create.mockImplementation(async (_tx, input) => {
    const row = debt({ id: "created-debt", customerProfileId: input.customerProfileId, customerName: input.customerName,
      customerPhone: input.customerPhone, status: "active", totalAmount: `${Number(input.amountMinor / 100n)}.00`,
      paidAmount: "0.00", remainingAmount: `${Number(input.amountMinor / 100n)}.00` });
    h.tables.set(schema.debts, [row]);
    return recordSource(input, row.id, "created-source");
  });
  h.increase.mockImplementation(async (_tx, input) => {
    const row = h.tables.get(schema.debts)!.find(row => row.id === input.debt.id);
    row.totalAmount = (Number(row.totalAmount) + Number(input.amountMinor / 100n)).toFixed(2);
    row.remainingAmount = (Number(row.remainingAmount) + Number(input.amountMinor / 100n)).toFixed(2);
    row.status = "active";
    return recordSource(input, row.id, `source-${h.increase.mock.calls.length}`);
  });
});

describe("maintenance profile account transactional caller", () => {
  it("creates a new exact profile debt only after the same-store profile lock, with no new till/journal effect", async () => {
    const p = await preview();
    expect(p.plan.maintenanceIds).toEqual(["repair-a", "repair-b"]);
    expect(p.plan.totalIqd).toBe(20000);
    const result = await api().executeSettlement({ requestId, ...p });
    expect(h.resolve).toHaveBeenCalledWith(expect.anything(), storeId, "profile-a", null);
    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.create.mock.calls[0][1]).toMatchObject({ storeId, customerProfileId: "profile-a", customerName: "اسم تاريخي" });
    const profileLock = h.locks.findIndex(entry => entry.table === storeCustomers);
    const repairLock = h.locks.findIndex(entry => entry.table === schema.externalMaintenance);
    expect(profileLock).toBeGreaterThanOrEqual(0);
    expect(profileLock).toBeLessThan(repairLock);
    expect(contains(h.locks[profileLock].condition, storeCustomers.storeId, storeId)).toBe(true);
    expect(contains(h.locks[profileLock].condition, storeCustomers.id, "profile-a")).toBe(true);
    expect(h.finance).toHaveBeenCalledWith(storeId, expect.anything());
    expect(result.allocations.every(row => row.debtId === "created-debt")).toBe(true);
    expect(result.cashTransactionId).toBeNull(); expect(result.journalEntryId).toBeNull();
    expect(h.cash).not.toHaveBeenCalled(); expect(h.journal).not.toHaveBeenCalled();
    expect(h.legacyGuard).not.toHaveBeenCalled();
    for (const row of h.tables.get(schema.externalMaintenance)!) expect(row.customerProfileId).toBe("profile-a");
    const writes = h.writes.length;
    const retried = await api().executeSettlement({ requestId, ...p });
    expect(retried.alreadyApplied).toBe(true);
    expect(h.create).toHaveBeenCalledTimes(1); expect(h.increase).toHaveBeenCalledTimes(1);
    expect(h.writes.length).toBe(writes + 1); // Retry request lock only.
  });

  it.each([undefined, "debt-a"])("reuses an exact paid profile IQD debt selected automatically or explicitly (%s), regardless of changed phone", async existingDebtId => {
    const existing = debt();
    h.tables.set(schema.debts, [existing]);
    h.resolve.mockResolvedValue({ ...existing });
    const p = await preview(existingDebtId);
    const result = await api().executeSettlement({ requestId, ...p });
    expect(h.resolve).toHaveBeenCalledWith(expect.anything(), storeId, "profile-a", existingDebtId || null);
    expect(h.create).not.toHaveBeenCalled(); expect(h.increase).toHaveBeenCalledTimes(2);
    expect(result.allocations.every(row => row.debtId === "debt-a")).toBe(true);
    expect(existing.customerProfileId).toBe("profile-a"); expect(existing.customerPhone).toBe("07709999999");
    expect(existing.paidAmount).toBe("2000.00"); expect(existing.status).toBe("active");
    expect(h.cash).not.toHaveBeenCalled(); expect(h.journal).not.toHaveBeenCalled();
  });

  it.each([{ customerProfileId: null }, { customerProfileId: "profile-b" }, { storeId: "foreign" },
    { direction: "payable" }, { currency: "USD" }])("never adopts an invalid helper debt result %j", async overrides => {
    h.resolve.mockResolvedValue(debt(overrides));
    const p = await preview("debt-a");
    await expect(api().executeSettlement({ requestId, ...p })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.create).not.toHaveBeenCalled(); expect(h.increase).not.toHaveBeenCalled();
    expect(h.cash).not.toHaveBeenCalled(); expect(h.journal).not.toHaveBeenCalled();
  });

  it("does not create a debt when an explicit selection is refused or unresolved", async () => {
    const p = await preview("missing-debt");
    await expect(api().executeSettlement({ requestId, ...p })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.create).not.toHaveBeenCalled(); expect(h.increase).not.toHaveBeenCalled();
  });

  it("does not bypass helper ambiguity refusal", async () => {
    const { TRPCError } = await import("@trpc/server");
    h.resolve.mockRejectedValue(new TRPCError({ code: "CONFLICT", message: "ambiguous profile debts" }));
    const p = await preview();
    await expect(api().executeSettlement({ requestId, ...p })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.create).not.toHaveBeenCalled(); expect(h.increase).not.toHaveBeenCalled();
  });

  it("rejects missing/foreign profile locks before resolver or financial decisions", async () => {
    const p = await preview();
    h.tables.set(storeCustomers, [{ id: "profile-a", storeId: "foreign" }]);
    await expect(api().executeSettlement({ requestId, ...p })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.resolve).not.toHaveBeenCalled(); expect(h.create).not.toHaveBeenCalled();
  });

  it("rejects changed profile membership between preview and execution", async () => {
    const p = await preview();
    h.tables.get(schema.externalMaintenance)![1].customerProfileId = "profile-b";
    await expect(api().executeSettlement({ requestId, ...p })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.resolve).not.toHaveBeenCalled(); expect(h.create).not.toHaveBeenCalled();
  });

  it("guards a new legacy debt exactly at creation and propagates a directory collision refusal", async () => {
    const row = repair("legacy", { customerProfileId: null });
    h.tables.set(schema.externalMaintenance, [row]);
    const { TRPCError } = await import("@trpc/server");
    h.legacyGuard.mockRejectedValue(new TRPCError({ code: "CONFLICT", message: "directory collision" }));
    const p = await api().previewSettlement({ customerKey: { kind: "phone", normalizedPhone: "07701234567" },
      selectionMode: "selected", maintenanceIds: ["legacy"], paymentMethod: "credit" });
    await expect(api().executeSettlement({ requestId, ...p })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.legacyGuard).toHaveBeenCalledTimes(1);
    expect(h.legacyGuard).toHaveBeenCalledWith(expect.anything(), storeId, expect.objectContaining({ id: "legacy", customerProfileId: null }));
    expect(h.create).not.toHaveBeenCalled(); expect(h.resolve).not.toHaveBeenCalled();
  });

  it("does not call the new-legacy guard when reusing an exact existing legacy debt", async () => {
    h.tables.set(schema.externalMaintenance, [repair("legacy", { customerProfileId: null })]);
    h.tables.set(schema.debts, [debt({ customerProfileId: null, customerName: "اسم تاريخي", customerPhone: "07701234567" })]);
    const p = await api().previewSettlement({ customerKey: { kind: "phone", normalizedPhone: "07701234567" },
      selectionMode: "selected", maintenanceIds: ["legacy"], paymentMethod: "credit" });
    const result = await api().executeSettlement({ requestId, ...p });
    expect(result.allocations[0].debtId).toBe("debt-a");
    expect(h.legacyGuard).not.toHaveBeenCalled(); expect(h.create).not.toHaveBeenCalled();
    expect(h.increase).toHaveBeenCalledTimes(1); expect(h.resolve).not.toHaveBeenCalled();
  });

  it("uses only authenticated store scope and refuses unrelated profiles sharing the same phone", async () => {
    h.tables.get(schema.externalMaintenance)!.push(repair("other-profile", { customerProfileId: "profile-b" }),
      repair("legacy", { customerProfileId: null }), repair("foreign", { storeId: "foreign" }));
    const p = await preview();
    expect(p.plan.maintenanceIds).toEqual(["repair-a", "repair-b"]);
    await expect(maintenanceCustomerAccountRouter.createCaller({ ...ctx, user: null } as any).get({ customerKey: key }))
      .rejects.toMatchObject({ code: "UNAUTHORIZED" });
    h.permissions.delete("maintenanceFinancialDelivery");
    await expect(preview()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.resolve).not.toHaveBeenCalled();
  });
});
