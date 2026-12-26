import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  eq: vi.fn((...args: unknown[]) => ({ type: "eq", args })),
  and: vi.fn((...args: unknown[]) => ({ type: "and", args })),
  orderBy: vi.fn(),
}));

const schema = {
  subscriptions: { storeId: "subscription.storeId" },
  userPermissions: { userId: "userPermissions.userId" },
  deliveryCompanies: {
    id: "deliveryCompanies.id",
    storeId: "deliveryCompanies.storeId",
    isActive: "deliveryCompanies.isActive",
    createdAt: "deliveryCompanies.createdAt",
    pendingBalanceDinar: "deliveryCompanies.pendingBalanceDinar",
    pendingBalanceUSD: "deliveryCompanies.pendingBalanceUSD",
    updatedAt: "deliveryCompanies.updatedAt",
  },
  deliveryTransactions: {
    id: "deliveryTransactions.id",
    storeId: "deliveryTransactions.storeId",
    deliveryCompanyId: "deliveryTransactions.deliveryCompanyId",
    transactionType: "deliveryTransactions.transactionType",
    cashTransactionId: "deliveryTransactions.cashTransactionId",
    journalEntryId: "deliveryTransactions.journalEntryId",
    createdAt: "deliveryTransactions.createdAt",
  },
  financialReversals: { id: "financialReversals.id", storeId: "financialReversals.storeId", sourceType: "financialReversals.sourceType", sourceId: "financialReversals.sourceId" },
  stores: { id: "stores.id", name: "stores.name" },
  supportTickets: {
    id: "supportTickets.id",
    storeId: "supportTickets.storeId",
    openedBy: "supportTickets.openedBy",
    status: "supportTickets.status",
    subject: "supportTickets.subject",
    category: "supportTickets.category",
    updatedAt: "supportTickets.updatedAt",
    lastReplyBy: "supportTickets.lastReplyBy",
    storeLastReadAt: "supportTickets.storeLastReadAt",
    lastReplyAt: "supportTickets.lastReplyAt",
  },
  supportReplies: { ticketId: "supportReplies.ticketId", createdAt: "supportReplies.createdAt" },
};

const permissionRows: Record<string, Record<string, boolean>> = {
  "employee-none": { salesView: false, salesAdd: false, accountingView: false, accountingManage: false },
  "employee-partial": { salesView: true },
  "employee-sales": { salesView: true, salesAdd: true, accountingView: false, accountingManage: false },
  "employee-accounting-view": { salesView: false, salesAdd: false, accountingView: true, accountingManage: false },
  "employee-accounting-manage": { salesView: false, salesAdd: false, accountingView: true, accountingManage: true },
};

const tickets = [
  { id: "ticket-own", storeId: "store-a", openedBy: "employee-own", status: "open", subject: "تذكرتي", category: "technical", updatedAt: new Date(), lastReplyBy: "admin", lastReplyAt: new Date(), storeLastReadAt: null },
  { id: "ticket-peer", storeId: "store-a", openedBy: "employee-peer", status: "open", subject: "تذكرة زميل", category: "billing", updatedAt: new Date(), lastReplyBy: "admin", lastReplyAt: new Date(), storeLastReadAt: null },
];

function findEqualValue(condition: any, field: string): string | undefined {
  if (!condition) return undefined;
  if (condition.type === "eq" && condition.args[0] === field) return condition.args[1] as string;
  if (condition.type === "and") {
    for (const child of condition.args) {
      const value = findEqualValue(child, field);
      if (value !== undefined) return value;
    }
  }
  return undefined;
}

function rowsFor(table: unknown, condition: unknown) {
  if (table === schema.userPermissions) {
    const userId = findEqualValue(condition, schema.userPermissions.userId);
    return userId && permissionRows[userId] ? [permissionRows[userId]] : [];
  }
  if (table === schema.deliveryCompanies) {
    return [{ id: "delivery-a", storeId: "store-a", isActive: true, name: "شركة توصيل", pendingBalanceDinar: 0, totalDeliveries: 0 }];
  }
  if (table === schema.deliveryTransactions) return [];
  if (table === schema.supportTickets) {
    const id = findEqualValue(condition, schema.supportTickets.id);
    const openedBy = findEqualValue(condition, schema.supportTickets.openedBy);
    return tickets.filter((ticket) => (!id || ticket.id === id) && (!openedBy || ticket.openedBy === openedBy));
  }
  if (table === schema.supportReplies) return [];
  if (table === schema.stores) return [{ name: "متجر ألف" }];
  return [];
}

function selectChain(): any {
  let table: unknown;
  let condition: unknown;
  const chain: any = {};
  chain.from = vi.fn((nextTable: unknown) => { table = nextTable; return chain; });
  chain.where = vi.fn((nextCondition: unknown) => { condition = nextCondition; return chain; });
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => Promise.resolve(rowsFor(table, condition)));
  chain.then = (resolve: any, reject: any) => Promise.resolve(rowsFor(table, condition)).then(resolve, reject);
  return chain;
}

vi.mock("./db", () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update, transaction: vi.fn(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update })) },
  schema,
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("drizzle-orm", () => ({
  eq: mocks.eq,
  and: mocks.and,
  desc: mocks.orderBy,
  count: vi.fn(),
  sql: vi.fn(),
  or: vi.fn((...args: unknown[]) => ({ type: "or", args })),
  like: vi.fn(),
  gte: vi.fn(),
}));
const __cashMock = vi.hoisted(() => ({ cash: vi.fn() }));
vi.mock("./financePostingService", () => ({ addCashTransaction: __cashMock.cash, addJournalEntry: vi.fn(), requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (__cashMock.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(async () => undefined) }));

const { deliveryRouter } = await import("./deliveryRouter");
const { supportRouter } = await import("./supportRouter");

type Role = "admin" | "root" | "store_admin" | "user";
function context(userId: string, role: Role = "user") {
  return { req: {} as any, res: {} as any, user: { userId, storeId: "store-a", role, name: userId } };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.select.mockImplementation(selectChain);
  mocks.values.mockResolvedValue({});
  mocks.insert.mockImplementation(() => ({ values: mocks.values }));
  mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue({ affectedRows: 1 }) });
  mocks.update.mockImplementation(() => ({ set: mocks.set }));
});

describe("store functional permission gates", () => {
  it("fails closed for omitted finance columns on a legacy employee row", async () => {
    const caller = deliveryRouter.createCaller(context("employee-partial"));
    await expect(caller.stats()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.listTransactions({ companyId: "delivery-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("denies delivery reads and writes to an employee without catalog permissions", async () => {
    const caller = deliveryRouter.createCaller(context("employee-none"));

    await expect(caller.listCompanies()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.createCompany({ name: "شركة" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.listTransactions({ companyId: "delivery-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.stats()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.updateCompany({ id: "delivery-a", name: "شركة معدلة" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("maps delivery selection, financial reads, and management to their existing catalog permissions", async () => {
    await expect(deliveryRouter.createCaller(context("employee-sales")).listCompanies()).resolves.toHaveLength(1);
    await expect(deliveryRouter.createCaller(context("employee-sales")).createCompany({ name: "شركة" })).resolves.toMatchObject({ id: expect.any(String) });
    await expect(deliveryRouter.createCaller(context("employee-sales")).listTransactions({ companyId: "delivery-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });

    const accountingViewer = deliveryRouter.createCaller(context("employee-accounting-view"));
    await expect(accountingViewer.listTransactions({ companyId: "delivery-a" })).resolves.toEqual([]);
    await expect(accountingViewer.stats()).resolves.toMatchObject({ companiesCount: 1 });
    await expect(accountingViewer.updateCompany({ id: "delivery-a", name: "شركة معدلة" })).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(deliveryRouter.createCaller(context("employee-accounting-manage")).updateCompany({ id: "delivery-a", name: "شركة معدلة" })).resolves.toEqual({ success: true });
  });

  it("retains store-admin delivery access through the established role bypass", async () => {
    const owner = deliveryRouter.createCaller(context("owner-a", "store_admin"));
    await expect(owner.listCompanies()).resolves.toHaveLength(1);
    await expect(owner.updateCompany({ id: "delivery-a", isActive: false })).resolves.toEqual({ success: true });
  });

  it("limits an employee's support list to their own tickets and blocks peer-ticket mutations", async () => {
    const employee = supportRouter.createCaller(context("employee-own"));

    await expect(employee.list()).resolves.toEqual([tickets[0]]);
    expect(mocks.and.mock.calls.some((args) => args.some((condition: any) =>
      condition?.type === "eq" && condition.args[0] === schema.supportTickets.openedBy && condition.args[1] === "employee-own"
    ))).toBe(true);
    await expect(employee.getById({ id: "ticket-own" })).resolves.toMatchObject({ id: "ticket-own" });
    await expect(employee.getById({ id: "ticket-peer" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(employee.reply({ ticketId: "ticket-peer", message: "لا أملك هذه التذكرة" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(employee.close({ ticketId: "ticket-peer" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(employee.reopen({ ticketId: "ticket-peer" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("retains store-admin support access to all tickets in the store", async () => {
    const owner = supportRouter.createCaller(context("owner-a", "store_admin"));

    await expect(owner.list()).resolves.toEqual(tickets);
    await expect(owner.getById({ id: "ticket-peer" })).resolves.toMatchObject({ id: "ticket-peer" });
    await expect(owner.close({ ticketId: "ticket-peer" })).resolves.toEqual({ success: true });
    await expect(owner.reopen({ ticketId: "ticket-peer" })).resolves.toEqual({ success: true });
  });
});
