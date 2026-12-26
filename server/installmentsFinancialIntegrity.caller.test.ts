import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  transaction: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
  periodGuard: vi.fn(),
  tx: {} as any,
}));

function chain(): any {
  const result: any = {};
  let storeLock = false;
  result.from = vi.fn((table: any) => {
    storeLock = table?.id === "stores.id";
    return result;
  });
  result.where = vi.fn(() => result);
  result.orderBy = vi.fn(() => result);
  result.limit = vi.fn(() => result);
  result.for = vi.fn(() => result);
  result.then = (resolve: any, reject: any) =>
    Promise.resolve(storeLock ? [{ id: "store-a" }] : mocks.queue.shift() || []).then(resolve, reject);
  return result;
}

vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    transaction: mocks.transaction,
  },
  schema: {
    installments: {
      id: "id",
      storeId: "storeId",
      status: "status",
      createdAt: "createdAt",
      customerName: "customerName",
      remainingAmount: "remainingAmount",
      paidAmount: "paidAmount",
      paidMonths: "paidMonths",
    },
    installmentPayments: {
      id: "id",
      installmentId: "installmentId",
      createdAt: "createdAt",
    },
    subscriptions: { storeId: "storeId" },
    stores: { id: "stores.id" },
  },
  queryCache: {
    get: vi.fn(async () => undefined),
    set: vi.fn(async () => undefined),
  },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("drizzle-orm", () => ({
  eq: vi.fn(),
  and: vi.fn(),
  desc: vi.fn(),
  like: vi.fn(),
  or: vi.fn(),
  count: vi.fn(),
}));
vi.mock("./financePostingService", () => ({
  addCashTransaction: mocks.cash,
  addJournalEntry: mocks.journal,
  requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; },
}));
vi.mock("./accountingPeriodGuard", () => ({
  assertAccountingPeriodOpen: mocks.periodGuard,
}));

const { installmentsInlineRouter } = await import("./installmentsInlineRouter");
const context = {
  req: {} as any,
  res: {} as any,
  user: {
    userId: "owner-a",
    storeId: "store-a",
    role: "store_admin" as const,
    name: "مالك",
  },
};

const createInput = {
  customerName: "عميل",
  itemDescription: "هاتف",
  currency: "IQD" as const,
  totalPrice: 100_000,
  downPayment: 10_000,
  numberOfMonths: 3,
  startDate: "2026-09-18",
};

function queue(...items: unknown[][]) {
  mocks.queue.push(...items);
}

describe("installment financial integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.tx = {
      select: mocks.select,
      insert: mocks.insert,
      update: mocks.update,
    };
    mocks.transaction.mockImplementation(async (callback: any) =>
      callback(mocks.tx)
    );
    mocks.select.mockImplementation(chain);
    mocks.values.mockResolvedValue({ affectedRows: 1 });
    mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.where.mockResolvedValue({ affectedRows: 1 });
    mocks.set.mockReturnValue({ where: mocks.where });
    mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.cash.mockResolvedValue({ id: "cash-installment" });
    mocks.journal.mockResolvedValue({ id: "journal-installment" });
    mocks.periodGuard.mockResolvedValue(undefined);
  });

  it("attaches installmentsView to reads and installmentsManage to every write endpoint", () => {
    const source = readFileSync(
      fileURLToPath(new URL("./installmentsInlineRouter.ts", import.meta.url)),
      "utf8"
    );
    expect(source).toMatch(
      /list:\s*protectedProcedure\s*\.use\(requirePermission\("installmentsView"\)\)/
    );
    expect(source).toMatch(
      /getById:\s*protectedProcedure\s*\.use\(requirePermission\("installmentsView"\)\)/
    );
    expect(source).toMatch(
      /stats:\s*protectedProcedure\s*\.use\(requirePermission\("installmentsView"\)\)/
    );
    for (const procedure of [
      "create",
      "addPayment",
      "updateStatus",
      "delete",
    ]) {
      expect(source).toMatch(
        new RegExp(
          `${procedure}:\\s*protectedProcedure\\s*\\.use\\(requirePermission\\("installmentsManage"\\)\\)`
        )
      );
    }
  });

  it("rejects an invalid down payment before starting a transaction or writing a contract", async () => {
    const caller = installmentsInlineRouter.createCaller(context);
    await expect(
      caller.create({ ...createInput, downPayment: createInput.totalPrice })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("locks the same-store contract and rejects an overpayment before payment, balance, or ledger writes", async () => {
    queue([
      {
        id: "installment-a",
        storeId: "store-a",
        customerName: "عميل",
        currency: "IQD",
        status: "active",
        totalPrice: "100000",
        downPayment: "10000",
        paidAmount: "90000",
        remainingAmount: "10000",
        paidMonths: 2,
      },
    ]);
    const caller = installmentsInlineRouter.createCaller(context);
    await expect(
      caller.addPayment({
        installmentId: "installment-a",
        amount: 10_001,
        paymentDate: "2026-09-19",
        paymentMethod: "cash",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("uses the transaction executor for a cash collection and rejects the collection without an open cash movement", async () => {
    queue([
      {
        id: "installment-a",
        storeId: "store-a",
        customerName: "عميل",
        currency: "IQD",
        status: "active",
        totalPrice: "100000",
        downPayment: "10000",
        paidAmount: "10000",
        remainingAmount: "90000",
        paidMonths: 0,
      },
    ]);
    const caller = installmentsInlineRouter.createCaller(context);
    await expect(
      caller.addPayment({
        installmentId: "installment-a",
        amount: 10_000,
        paymentDate: "2026-09-19",
        paymentMethod: "cash",
      })
    ).resolves.toMatchObject({ success: true, newStatus: "active" });
    expect(mocks.cash).toHaveBeenCalledWith(
      expect.objectContaining({
        transactionType: "installment_collection",
        direction: "in",
        amountIQD: 10_000,
        amountUSD: 0,
        executor: mocks.tx,
      })
    );
    expect(mocks.journal).toHaveBeenCalledWith(
      expect.objectContaining({
        entryType: "installment_collection",
        debitAmountIQD: 10_000,
        debitAmountUSD: 0,
        executor: mocks.tx,
      })
    );

    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.transaction.mockImplementation(async (callback: any) =>
      callback(mocks.tx)
    );
    mocks.select.mockImplementation(chain);
    mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.set.mockReturnValue({ where: mocks.where });
    mocks.cash.mockResolvedValue(null);
    queue([
      {
        id: "installment-b",
        storeId: "store-a",
        customerName: "عميل",
        currency: "IQD",
        status: "active",
        totalPrice: "100000",
        downPayment: "0",
        paidAmount: "0",
        remainingAmount: "100000",
        paidMonths: 0,
      },
    ]);
    await expect(
      caller.addPayment({
        installmentId: "installment-b",
        amount: 10_000,
        paymentDate: "2026-09-19",
        paymentMethod: "cash",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("posts electronic USD payments only to the USD journal fields and skips cash", async () => {
    queue([
      {
        id: "installment-usd",
        storeId: "store-a",
        customerName: "عميل",
        currency: "USD",
        status: "active",
        totalPrice: "100",
        downPayment: "0",
        paidAmount: "0",
        remainingAmount: "100",
        paidMonths: 0,
      },
    ]);
    const caller = installmentsInlineRouter.createCaller(context);
    await expect(
      caller.addPayment({
        installmentId: "installment-usd",
        amount: 25.5,
        paymentDate: "2026-09-19",
        paymentMethod: "card",
      })
    ).resolves.toMatchObject({ success: true, newStatus: "active" });
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).toHaveBeenCalledWith(
      expect.objectContaining({
        debitAmountIQD: 0,
        debitAmountUSD: 25.5,
        executor: mocks.tx,
      })
    );
  });

  it("rejects destructive deletion so the contract and payment audit trail remain intact", async () => {
    const caller = installmentsInlineRouter.createCaller(context);
    await expect(caller.delete({ id: "installment-a" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
  });
});
