import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  transaction: vi.fn(),
  periodGuard: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.offset = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.for = vi.fn(() => Promise.resolve(mocks.queue.shift() || []));
  chain.then = (resolve: any, reject: any) =>
    Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return chain;
}

vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined })); // CSH-08: per-store finance lock is covered by the real-SQL suite
vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    transaction: mocks.transaction,
  },
  schema: {
    debts: {
      id: "debt.id",
      storeId: "debt.storeId",
      direction: "debt.direction",
      currency: "debt.currency",
      status: "debt.status",
      customerName: "debt.customerName",
      customerPhone: "debt.customerPhone",
      totalAmount: "debt.totalAmount",
      paidAmount: "debt.paidAmount",
      remainingAmount: "debt.remainingAmount",
      legacyOpeningTotalAmount: "debt.legacyOpeningTotalAmount",
      updatedAt: "debt.updatedAt",
      createdAt: "debt.createdAt",
    },
    debtTransactions: {
      id: "dtx.id",
      debtId: "dtx.debtId",
      type: "dtx.type",
      amount: "dtx.amount",
      description: "dtx.description",
      transactionDate: "dtx.transactionDate",
      saleId: "dtx.saleId",
      externalMaintenanceId: "dtx.externalMaintenanceId",
      notes: "dtx.notes",
      createdAt: "dtx.createdAt",
    },
    debtPayments: {
      id: "payment.id",
      debtId: "payment.debtId",
      createdAt: "payment.createdAt",
    },
    stores: {
      id: "store.id",
      name: "store.name",
      phone: "store.phone",
      address: "store.address",
    },
    subscriptions: { storeId: "subscription.storeId" },
  },
  queryCache: {
    get: vi.fn(async () => undefined),
    set: vi.fn(async () => undefined),
  },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("drizzle-orm", () => ({
  eq: vi.fn((...args) => ({ type: "eq", args })),
  and: vi.fn((...args) => ({ type: "and", args })),
  desc: vi.fn(value => ({ type: "desc", value })),
  asc: vi.fn(value => ({ type: "asc", value })),
  like: vi.fn((...args) => ({ type: "like", args })),
  or: vi.fn((...args) => ({ type: "or", args })),
  inArray: vi.fn((...args) => ({ type: "inArray", args })),
  sql: Object.assign(vi.fn(), { join: vi.fn() }),
}));
vi.mock("./accountingPeriodGuard", () => ({
  assertAccountingPeriodOpen: mocks.periodGuard,
}));
vi.mock("./financePostingService", () => ({
  addCashTransaction: mocks.cash,
  addJournalEntry: mocks.journal,
}));
vi.mock("./permissionMiddleware", async importOriginal => {
  const actual =
    await importOriginal<typeof import("./permissionMiddleware")>();
  return { ...actual, userHasPermission: vi.fn(async () => false) };
});

const { debtRouter } = await import("./debtRouter");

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
const tx = { select: mocks.select, insert: mocks.insert, update: mocks.update };
const queue = (...items: unknown[][]) => mocks.queue.push(...items);
const legacyDebt = {
  id: "debt-a",
  storeId: "store-a",
  direction: "receivable",
  currency: "IQD",
  status: "paid",
  customerName: "عميل",
  customerPhone: "0770",
  totalAmount: "100.00",
  paidAmount: "100.00",
  remainingAmount: "0.00",
  legacyOpeningTotalAmount: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.queue.length = 0;
  mocks.select.mockImplementation(selectChain);
  mocks.values.mockResolvedValue({});
  mocks.insert.mockImplementation(() => ({ values: mocks.values }));
  mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue({}) });
  mocks.update.mockImplementation(() => ({ set: mocks.set }));
  mocks.transaction.mockImplementation(async (callback: any) => callback(tx));
  mocks.periodGuard.mockResolvedValue(undefined);
});

describe("new debt-account caller contracts", () => {
  it("makes a request-id retry idempotent under the locked same-store debt without cash movement", async () => {
    const requestId = "d9e4bc6a-b091-469a-9ac3-8e3832378b68";
    const { manualDebtIncreaseTransactionId } =
      await import("./debtAccountLedger");
    const transactionId = manualDebtIncreaseTransactionId(
      "store-a",
      "debt-a",
      requestId
    );
    queue(
      [
        {
          ...legacyDebt,
          status: "active",
          paidAmount: "0.00",
          remainingAmount: "100.00",
          legacyOpeningTotalAmount: "100.00",
        },
      ],
      [
        {
          id: transactionId,
          debtId: "debt-a",
          type: "purchase",
          amount: "25.00",
          description: "إضافة",
          transactionDate: "2026-10-20",
          notes: null,
          saleId: null,
          externalMaintenanceId: null,
        },
      ]
    );

    await expect(
      debtRouter.createCaller(context).addTransaction({
        debtId: "debt-a",
        amount: 25,
        description: "إضافة",
        transactionDate: "2026-10-20",
        requestId,
      })
    ).resolves.toEqual({ id: transactionId, alreadyAdded: true });
    expect(mocks.periodGuard).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
  });

  it("rejects a request-id replay with different financial content before any new ledger or cash write", async () => {
    const requestId = "e0e4bc6a-b091-469a-9ac3-8e3832378b68";
    const { manualDebtIncreaseTransactionId } =
      await import("./debtAccountLedger");
    queue(
      [
        {
          ...legacyDebt,
          status: "active",
          paidAmount: "0.00",
          remainingAmount: "100.00",
          legacyOpeningTotalAmount: "100.00",
        },
      ],
      [
        {
          id: manualDebtIncreaseTransactionId("store-a", "debt-a", requestId),
          debtId: "debt-a",
          type: "purchase",
          amount: "25.00",
          description: "إضافة",
          transactionDate: "2026-10-20",
          notes: null,
          saleId: null,
          externalMaintenanceId: null,
        },
      ]
    );

    await expect(
      debtRouter.createCaller(context).addTransaction({
        debtId: "debt-a",
        amount: 26,
        description: "إضافة",
        transactionDate: "2026-10-20",
        requestId,
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.periodGuard).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
  });

  it("contains scoped and malformed manual additions before writes", async () => {
    await expect(
      debtRouter.createCaller(context).addTransaction({
        debtId: "foreign",
        amount: 1,
        transactionDate: "2026-10-20",
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.values).not.toHaveBeenCalled();

    await expect(
      debtRouter.createCaller(context).addTransaction({
        debtId: "debt-a",
        amount: 1.001,
        transactionDate: "2026-10-20",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      debtRouter.createCaller(context).addTransaction({
        debtId: "debt-a",
        amount: 1,
        transactionDate: "2026-02-30",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      debtRouter.createCaller(context).addTransaction({
        debtId: "debt-a",
        amount: 1_000_000_000_000,
        transactionDate: "2026-10-20",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("reactivates a paid account while capturing its old total once as an undated opening seed", async () => {
    queue(
      [legacyDebt],
      [], // no request-id row
      []
    );
    await expect(
      debtRouter.createCaller(context).addTransaction({
        debtId: "debt-a",
        amount: 25,
        transactionDate: "2026-10-20",
      })
    ).resolves.toMatchObject({
      newTotal: 125,
      newRemaining: 25,
      alreadyAdded: false,
    });
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        debtId: "debt-a",
        amount: "25.00",
        transactionDate: "2026-10-20",
      })
    );
    expect(mocks.set).toHaveBeenCalledWith(
      expect.objectContaining({
        totalAmount: "125.00",
        remainingAmount: "25.00",
        status: "active",
        legacyOpeningTotalAmount: "100.00",
      })
    );
    expect(mocks.cash).not.toHaveBeenCalled();
  });

  it("shows a captured opening balance despite later evidence and flags its unknown history date", async () => {
    queue(
      [
        {
          ...legacyDebt,
          totalAmount: "125.00",
          paidAmount: "0.00",
          remainingAmount: "125.00",
          status: "active",
          legacyOpeningTotalAmount: "100.00",
        },
      ],
      [{ name: "المتجر", phone: "0771", address: null }],
      [
        {
          id: "dtx-new",
          debtId: "debt-a",
          type: "purchase",
          amount: "25.00",
          description: "زيادة",
          transactionDate: "2026-10-20",
          saleId: null,
          notes: null,
          createdAt: new Date("2026-10-20T10:00:00Z"),
        },
      ],
      []
    );
    const statement = await debtRouter
      .createCaller(context)
      .statement({ id: "debt-a" });
    expect(statement.openingBalance).toBe(100);
    expect(statement.closingBalance).toBe(125);
    expect(statement.warnings).toContain(
      "الرصيد السابق غير مفصل في حركات الدين ومصدر تاريخه غير معروف؛ عُرض كبداية غير مؤرخة دون إنشاء حركة وهمية."
    );
    expect(statement.rows).toHaveLength(1);
  });

  it("keeps missing-evidence mismatch alerts visible for an unmarked account with no movements", async () => {
    queue(
      [
        {
          ...legacyDebt,
          paidAmount: "20.00",
          remainingAmount: "75.00",
          status: "active",
          legacyOpeningTotalAmount: null,
        },
      ],
      [{ name: "المتجر", phone: "0771", address: null }],
      [],
      []
    );
    const statement = await debtRouter
      .createCaller(context)
      .statement({ id: "debt-a" });
    expect(statement.openingBalance).toBe(100);
    expect(statement.rows).toHaveLength(0);
    expect(statement.currentBalance).toBe(75);
    expect(statement.warnings).toContain(
      "سجل قديم بلا حركات زيادة تفصيلية؛ عُرض الإجمالي المعروف كرصد سابق غير مؤرخ. يُحفظ هذا الأساس عند أول إضافة فعلية دون اختراع حركة."
    );
    expect(statement.warnings).toContain(
      "إجمالي سندات الدفعات لا يطابق المدفوع الحالي؛ لم تُضف دفعة أو استرداداً افتراضياً."
    );
    expect(statement.warnings).toContain(
      "رصيد سجل الحركات لا يطابق الرصيد الحالي المسجل؛ عُرض الفرق كما هو دون اختراع حركة مطابقة."
    );
  });

  it("never auto-merges by customer name when the new source has no phone", async () => {
    const { findAndLockAutomaticReceivableDebtAccount } =
      await import("./debtAccountLedger");
    await expect(
      findAndLockAutomaticReceivableDebtAccount(tx, {
        storeId: "store-a",
        source: { customerName: "نفس الاسم", customerPhone: null },
      })
    ).resolves.toBeNull();
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("returns only the lightweight, filtered same-store account picker fields", async () => {
    queue([
      {
        id: "debt-a",
        customerName: "عميل",
        customerPhone: "0770",
        direction: "receivable",
        currency: "IQD",
        remainingAmount: "25.00",
        status: "active",
      },
    ]);
    await expect(
      debtRouter
        .createCaller(context)
        .accountOptions({
          search: "077",
          direction: "receivable",
          currency: "IQD",
        })
    ).resolves.toEqual([
      {
        id: "debt-a",
        customerName: "عميل",
        customerPhone: "0770",
        direction: "receivable",
        currency: "IQD",
        remainingAmount: "25.00",
        status: "active",
      },
    ]);
    expect(mocks.select).toHaveBeenCalledTimes(1);
  });
});
