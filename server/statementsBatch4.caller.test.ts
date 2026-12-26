import { beforeEach, describe, expect, it, vi } from "vitest";
import { queuedStatementTransport } from "./statementSqlTransport.mock";
/**
 * Phase E Batch 4 (statements and currency). Actual routers and Drizzle
 * schema with synthetic mocked storage; every amount and name is synthetic.
 */
const state = vi.hoisted(() => ({
  queue: [] as any[][],
  writes: [] as Array<{ table: string; kind: string; data: any }>,
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
  period: vi.fn(),
}));
vi.mock("./db", async () => ({
  db: {
    select: state.select,
    insert: state.insert,
    update: state.update,
    transaction: state.transaction,
    execute: (query: any) => transport.execute(query),
  },
  schema: await import("../drizzle/schema"),
  queryCache: {
    get: vi.fn(async () => undefined),
    set: vi.fn(async () => undefined),
    invalidate: vi.fn(),
  },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./financePostingService", () => ({
  addCashTransaction: state.cash,
  addJournalEntry: state.journal,
  requireCashTransaction: state.cash,
  assertSalesTillOpen: vi.fn(),
}));
vi.mock("./accountingPeriodGuard", () => ({
  assertAccountingPeriodOpen: state.period,
  parseCanonicalBusinessDate: (value: string) => value,
}));
vi.mock("./storeFinanceLock", () => ({
  lockStoreFinance: async () => undefined,
}));
const { getTableName } = await import("drizzle-orm");
const { accountingRouter } = await import("./accountingRouter");
const { debtRouter } = await import("./debtRouter");
const { supplierPaymentsRouter } = await import("./supplierRouter");
const { installmentsInlineRouter } = await import("./installmentsInlineRouter");
const context = {
  req: {} as any,
  res: {} as any,
  user: {
    userId: "synthetic-owner",
    storeId: "synthetic-store",
    role: "store_admin" as const,
    name: "Synthetic",
  },
};
let transport: ReturnType<typeof queuedStatementTransport>;
const tx = {
  select: state.select,
  insert: state.insert,
  update: state.update,
  execute: (query: any) => transport.execute(query),
};
function selectChain(): any {
  const chain: any = {};
  let table = "";
  for (const key of [
    "from",
    "where",
    "innerJoin",
    "leftJoin",
    "groupBy",
    "orderBy",
    "limit",
    "for",
  ])
    chain[key] = () => chain;
  chain.from = (value: any) => { table = getTableName(value); return chain; };
  chain.then = (resolve: any, reject: any) => Promise.resolve().then(() => {
    const rows = transport.select(table) ?? state.queue.shift() ?? [];
    transport.selected(table, rows);
    return rows;
  }).then(resolve, reject);
  return chain;
}
beforeEach(() => {
  vi.clearAllMocks();
  state.queue.length = 0;
  state.writes.length = 0;
  transport = queuedStatementTransport(state.queue);
  state.select.mockImplementation(selectChain);
  state.insert.mockImplementation((table: any) => ({
    values: async (data: any) => {
      state.writes.push({ table: getTableName(table), kind: "insert", data });
    },
  }));
  state.update.mockImplementation((table: any) => ({
    set: (data: any) => ({
      where: async () => {
        state.writes.push({ table: getTableName(table), kind: "update", data });
      },
    }),
  }));
  state.transaction.mockImplementation((callback: any) => callback(tx));
  state.cash.mockResolvedValue({ id: "synthetic-cash" });
  state.journal.mockResolvedValue({ id: "synthetic-journal" });
  state.period.mockResolvedValue(undefined);
});
export function queueCustomer(
  debts: any[],
  installments: any[],
  debtHistory: any[] = [],
  debtCollections: any[] = [],
  installmentHistory: any[] = [],
  installmentCollections: any[] = []
) {
  state.queue.push(debts, installments);
  if (debts.length) state.queue.push(debtHistory, debtCollections);
  if (installments.length)
    state.queue.push(installmentHistory, installmentCollections);
}
const manualDebt = (patch: Record<string, unknown> = {}) => ({
  id: "synthetic-debt",
  storeId: context.user.storeId,
  customerName: "Synthetic customer",
  currency: "IQD",
  direction: "receivable",
  totalAmount: "100000.00",
  paidAmount: "0.00",
  remainingAmount: "100000.00",
  status: "active",
  legacyOpeningTotalAmount: null,
  ...patch,
});
const contract = (patch: Record<string, unknown> = {}) => ({
  id: "synthetic-contract",
  storeId: context.user.storeId,
  customerName: "Synthetic customer",
  currency: "IQD",
  totalPrice: "100000.00",
  downPayment: "20000.00",
  paidAmount: "20000.00",
  remainingAmount: "80000.00",
  startDate: "2026-11-01",
  itemDescription: "Synthetic phone",
  status: "active",
  monthlyPayment: "20000.00",
  paidMonths: 0,
  numberOfMonths: 4,
  ...patch,
});
void accountingRouter;

describe("DEB-05: exact two-decimal USD installment money", () => {
  it("accepts a USD 19.99 registration and stores the exact decimal", async () => {
    await installmentsInlineRouter.createCaller(context).create({
      customerName: "Synthetic customer",
      itemDescription: "Synthetic phone",
      currency: "USD",
      totalPrice: 19.99,
      downPayment: 0,
      numberOfMonths: 2,
      startDate: "2026-11-01",
    });
    const row = state.writes.find(
      write => write.table === "installments" && write.kind === "insert"
    );
    expect(row?.data).toMatchObject({
      currency: "USD",
      totalPrice: "19.99",
      remainingAmount: "19.99",
    });
  });
  it.each([0.07, 1.1, 4.35, 1234567.89, 999999.99])(
    "accepts USD %s without a float-tolerance false rejection",
    async amount => {
      await expect(
        installmentsInlineRouter.createCaller(context).create({
          customerName: "Synthetic customer",
          itemDescription: "Synthetic phone",
          currency: "USD",
          totalPrice: amount,
          downPayment: 0,
          numberOfMonths: 1,
          startDate: "2026-11-01",
        })
      ).resolves.toBeTruthy();
    }
  );
  it("accepts a USD 19.99 receipt on a whole-dollar contract and records it exactly", async () => {
    state.queue.push([
      contract({
        currency: "USD",
        totalPrice: "100.00",
        downPayment: "0.00",
        paidAmount: "0.00",
        remainingAmount: "100.00",
      }),
    ]);
    await installmentsInlineRouter.createCaller(context).addPayment({
      installmentId: "synthetic-contract",
      amount: 19.99,
      paymentDate: "2026-11-02",
      paymentMethod: "transfer",
    });
    expect(
      state.writes.find(write => write.table === "installment_payments")?.data
        .amount
    ).toBe("19.99");
    expect(
      state.writes.find(
        write => write.table === "installments" && write.kind === "update"
      )?.data
    ).toMatchObject({ paidAmount: "19.99", remainingAmount: "80.01" });
  });
  it("keeps the real precision guard: three USD decimals and fractional IQD stay rejected", async () => {
    await expect(
      installmentsInlineRouter.createCaller(context).create({
        customerName: "Synthetic customer",
        itemDescription: "Synthetic phone",
        currency: "USD",
        totalPrice: 19.999,
        downPayment: 0,
        numberOfMonths: 1,
        startDate: "2026-11-01",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      installmentsInlineRouter.createCaller(context).create({
        customerName: "Synthetic customer",
        itemDescription: "Synthetic phone",
        currency: "IQD",
        totalPrice: 1000.5,
        downPayment: 0,
        numberOfMonths: 1,
        startDate: "2026-11-01",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(
      state.writes.filter(write => write.table === "installments")
    ).toHaveLength(0);
  });
});

describe("DEB-04: IQD debt mutations reject fractional amounts; USD keeps two decimals", () => {
  const caller = () => debtRouter.createCaller(context);
  it("rejects fractional IQD on a new debt and writes nothing", async () => {
    await expect(
      caller().create({
        customerName: "Synthetic customer",
        currency: "IQD",
        totalAmount: 100.25,
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.writes).toHaveLength(0);
  });
  it("still accepts whole IQD and two-decimal USD on a new debt", async () => {
    await caller().create({
      customerName: "Synthetic customer",
      currency: "IQD",
      totalAmount: 100250,
    });
    await caller().create({
      customerName: "Synthetic customer",
      currency: "USD",
      totalAmount: 19.99,
    });
    const rows = state.writes.filter(write => write.table === "debts");
    expect(rows.map(row => row.data.totalAmount)).toEqual(["100250", "19.99"]);
  });
  it("rejects a fractional IQD repayment after reading the authoritative debt currency", async () => {
    state.queue.push([
      manualDebt({ totalAmount: "100250.00", remainingAmount: "100250.00" }),
    ]);
    await expect(
      caller().recordPayment({
        debtId: "synthetic-debt",
        amount: 0.25,
        paymentDate: "2026-11-02",
        paymentMethod: "transfer",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.writes).toHaveLength(0);
    expect(state.journal).not.toHaveBeenCalled();
  });
  it("accepts a two-decimal USD repayment and a whole IQD repayment", async () => {
    state.queue.push([
      manualDebt({
        currency: "USD",
        totalAmount: "100.00",
        remainingAmount: "100.00",
      }),
    ]);
    await caller().recordPayment({
      debtId: "synthetic-debt",
      amount: 19.99,
      paymentDate: "2026-11-02",
      paymentMethod: "transfer",
    });
    expect(
      state.writes.find(write => write.table === "debt_payments")?.data.amount
    ).toBe("19.99");
    state.writes.length = 0;
    state.queue.push([manualDebt()]);
    await caller().recordPayment({
      debtId: "synthetic-debt",
      amount: 25000,
      paymentDate: "2026-11-02",
      paymentMethod: "transfer",
    });
    expect(
      state.writes.find(write => write.table === "debt_payments")?.data.amount
    ).toBe("25000.00");
  });
  it("rejects a fractional IQD increase on an existing debt", async () => {
    state.queue.push([manualDebt()]);
    await expect(
      caller().addTransaction({
        debtId: "synthetic-debt",
        amount: 10.5,
        transactionDate: "2026-11-02",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.writes).toHaveLength(0);
  });
  it("rejects a fractional IQD correction target but never rounds the stored current amounts", async () => {
    state.queue.push([manualDebt()]);
    await expect(
      caller().update({
        id: "synthetic-debt",
        amountCorrection: {
          totalAmount: 90000.5,
          expectedTotalAmount: 100000,
          expectedPaidAmount: 0,
          reason: "synthetic correction",
          requestId: "11111111-1111-4111-8111-111111111111",
        },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.writes).toHaveLength(0);
  });
});

describe("DEB-06: signed overpayment refunds are explicit debit entries", () => {
  it("shows a refund as a refund-typed debit with no negative credit, and keeps the closing balance", async () => {
    const debt = manualDebt({
      totalAmount: "30000.00",
      paidAmount: "30000.00",
      remainingAmount: "0.00",
      status: "paid",
    });
    queueCustomer(
      [debt],
      [],
      [
        {
          id: "open",
          debtId: debt.id,
          transactionDate: "2026-11-01",
          type: "purchase",
          amount: "100000.00",
        },
        {
          id: "return",
          debtId: debt.id,
          transactionDate: "2026-11-03",
          type: "adjustment",
          amount: "-70000.00",
        },
      ],
      [
        {
          debt,
          payment: {
            id: "collection",
            paymentDate: "2026-11-02",
            amount: "100000.00",
            debtId: debt.id,
          },
        },
        {
          debt,
          payment: {
            id: "refund",
            paymentDate: "2026-11-03",
            amount: "-70000.00",
            debtId: debt.id,
          },
        },
      ]
    );
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({ customerName: "Synthetic customer" });
    expect(result.closingBalance).toBe(0);
    const refund = result.entries.find(
      row => row.id === "debt-payment-refund"
    )!;
    expect(refund).toMatchObject({
      type: "debt_refund",
      debit: 70000,
      credit: 0,
      referenceId: debt.id,
    });
    expect(refund.description).toBe("رد دفعة زائدة");
    expect(result.entries.every(row => row.debit >= 0 && row.credit >= 0)).toBe(
      true
    );
    const collection = result.entries.find(
      row => row.id === "debt-payment-collection"
    )!;
    expect(collection).toMatchObject({
      type: "debt_payment",
      debit: 0,
      credit: 100000,
    });
  });
  it("does the same for an installment receipt reversal", async () => {
    const inst = contract({
      totalPrice: "100000.00",
      downPayment: "0.00",
      paidAmount: "30000.00",
      remainingAmount: "70000.00",
    });
    queueCustomer(
      [],
      [inst],
      [],
      [],
      [],
      [
        {
          installment: inst,
          payment: {
            id: "paid",
            paymentDate: "2026-11-02",
            amount: "100000.00",
            installmentId: inst.id,
          },
        },
        {
          installment: inst,
          payment: {
            id: "back",
            paymentDate: "2026-11-03",
            amount: "-70000.00",
            installmentId: inst.id,
          },
        },
      ]
    );
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({ customerName: "Synthetic customer" });
    expect(
      result.entries.find(row => row.id === "installment-payment-back")
    ).toMatchObject({ type: "installment_refund", debit: 70000, credit: 0 });
  });
});

describe("CSH-12: customer closing balance honours dateTo and exposes the current balance separately", () => {
  const seed = () =>
    queueCustomer(
      [manualDebt({ totalAmount: "75000.00", remainingAmount: "75000.00" })],
      [],
      [
        {
          id: "a",
          debtId: "synthetic-debt",
          transactionDate: "2026-10-01",
          type: "purchase",
          amount: "100000.00",
        },
      ],
      [
        {
          debt: manualDebt(),
          payment: {
            id: "p",
            paymentDate: "2026-10-20",
            amount: "25000.00",
            debtId: "synthetic-debt",
          },
        },
      ]
    );
  it("closes at the dateTo cutoff and reports the current balance and the opening balance", async () => {
    seed();
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({
        customerName: "Synthetic customer",
        dateTo: "2026-10-05",
      });
    expect(result.entries.map(row => row.id)).toEqual(["debt-a"]);
    expect(result.closingBalance).toBe(100000);
    expect(result.currentBalance).toBe(75000);
    expect(result.openingBalance).toBe(0);
  });
  it("opening balance is the balance before dateFrom", async () => {
    seed();
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({
        customerName: "Synthetic customer",
        dateFrom: "2026-10-10",
      });
    expect(result.openingBalance).toBe(100000);
    expect(result.closingBalance).toBe(75000);
    expect(result.entries.map(row => row.id)).toEqual(["debt-payment-p"]);
  });
  it("without dates closing equals current", async () => {
    seed();
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({ customerName: "Synthetic customer" });
    expect(result.closingBalance).toBe(75000);
    expect(result.currentBalance).toBe(75000);
  });
});

describe("DEB-01 / CSH-05: customer ledger keeps IQD and USD in independent balances", () => {
  const usdDebt = () =>
    manualDebt({
      id: "usd",
      currency: "USD",
      totalAmount: "100.00",
      remainingAmount: "100.00",
    });
  const seed = () =>
    queueCustomer(
      [manualDebt(), usdDebt()],
      [],
      [
        {
          id: "i",
          debtId: "synthetic-debt",
          transactionDate: "2026-11-01",
          type: "purchase",
          amount: "100000.00",
        },
        {
          id: "u",
          debtId: "usd",
          transactionDate: "2026-11-02",
          type: "purchase",
          amount: "100.00",
        },
        {
          id: "u2",
          debtId: "usd",
          transactionDate: "2026-11-04",
          type: "purchase",
          amount: "20.50",
        },
      ],
      [
        {
          debt: usdDebt(),
          payment: {
            id: "pu",
            paymentDate: "2026-11-03",
            amount: "40.25",
            debtId: "usd",
          },
        },
        {
          debt: manualDebt(),
          payment: {
            id: "pi",
            paymentDate: "2026-11-03",
            amount: "30000.00",
            debtId: "synthetic-debt",
          },
        },
      ]
    );
  it("never adds IQD and USD: every entry carries its currency and a same-currency running balance", async () => {
    seed();
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({ customerName: "Synthetic customer" });
    expect(
      result.entries.every(
        row => row.currency === "IQD" || row.currency === "USD"
      )
    ).toBe(true);
    const byId = Object.fromEntries(result.entries.map(row => [row.id, row]));
    expect(byId["debt-i"]).toMatchObject({
      currency: "IQD",
      runningBalance: 100000,
    });
    expect(byId["debt-u"]).toMatchObject({
      currency: "USD",
      runningBalance: 100,
    });
    expect(byId["debt-payment-pu"]).toMatchObject({
      currency: "USD",
      runningBalance: 59.75,
    });
    expect(byId["debt-payment-pi"]).toMatchObject({
      currency: "IQD",
      runningBalance: 70000,
    });
    expect(byId["debt-u2"]).toMatchObject({
      currency: "USD",
      runningBalance: 80.25,
    });
  });
  it("returns per-currency opening, closing and current totals and no mixed scalar", async () => {
    seed();
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({ customerName: "Synthetic customer" });
    expect(result.totalsByCurrency).toEqual({
      IQD: { opening: 0, closing: 70000, current: 70000 },
      USD: { opening: 0, closing: 80.25, current: 80.25 },
    });
    expect(result.closingBalance).toBe(70000); // legacy field is the IQD closing balance only
    expect(result.closingBalance).not.toBe(70080.25);
  });
  it("applies date cutoffs independently per currency", async () => {
    seed();
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({
        customerName: "Synthetic customer",
        dateFrom: "2026-11-03",
        dateTo: "2026-11-03",
      });
    expect(result.totalsByCurrency).toEqual({
      IQD: { opening: 100000, closing: 70000, current: 70000 },
      USD: { opening: 100, closing: 59.75, current: 80.25 },
    });
  });
  it("a USD-only customer has an empty IQD side, not a converted one", async () => {
    queueCustomer(
      [usdDebt()],
      [],
      [
        {
          id: "u",
          debtId: "usd",
          transactionDate: "2026-11-02",
          type: "purchase",
          amount: "100.00",
        },
      ]
    );
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({ customerName: "Synthetic customer" });
    expect(result.totalsByCurrency.IQD).toEqual({
      opening: 0,
      closing: 0,
      current: 0,
    });
    expect(result.totalsByCurrency.USD.closing).toBe(100);
  });
});

describe("DEB-03: preserved legacy opening amounts are included, undated and labelled", () => {
  it("adds a captured legacy opening to the account/currency balance with a warning, not a fabricated dated entry", async () => {
    const debt = manualDebt({
      totalAmount: "120000.00",
      remainingAmount: "120000.00",
      legacyOpeningTotalAmount: "100000.00",
    });
    queueCustomer(
      [debt],
      [],
      [
        {
          id: "add",
          debtId: debt.id,
          transactionDate: "2026-11-02",
          type: "purchase",
          amount: "20000.00",
        },
      ]
    );
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({ customerName: "Synthetic customer" });
    expect(result.closingBalance).toBe(120000);
    expect(result.totalsByCurrency.IQD).toEqual({
      opening: 100000,
      closing: 120000,
      current: 120000,
    });
    expect(result.entries.map(row => row.id)).toEqual(["debt-add"]);
    expect(result.entries[0].runningBalance).toBe(120000);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: "legacy_opening",
        currency: "IQD",
        amount: 100000,
        referenceId: debt.id,
      }),
    ]);
  });
  it("keeps a legacy opening fixed for a date-filtered statement", async () => {
    const debt = manualDebt({
      totalAmount: "120000.00",
      remainingAmount: "120000.00",
      legacyOpeningTotalAmount: "100000.00",
    });
    queueCustomer(
      [debt],
      [],
      [
        {
          id: "add",
          debtId: debt.id,
          transactionDate: "2026-11-02",
          type: "purchase",
          amount: "20000.00",
        },
      ]
    );
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({
        customerName: "Synthetic customer",
        dateFrom: "2026-11-02",
      });
    expect(result.totalsByCurrency.IQD).toEqual({
      opening: 100000,
      closing: 120000,
      current: 120000,
    });
  });
  it("uses the registered total as an undated opening for a record with no movements and no marker (debts.statement policy)", async () => {
    const debt = manualDebt({
      totalAmount: "50000.00",
      remainingAmount: "50000.00",
    });
    queueCustomer(
      [debt],
      [],
      [],
      [
        {
          debt,
          payment: {
            id: "p",
            paymentDate: "2026-11-02",
            amount: "10000.00",
            debtId: debt.id,
          },
        },
      ]
    );
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({ customerName: "Synthetic customer" });
    expect(result.totalsByCurrency.IQD.closing).toBe(40000);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: "legacy_opening",
        amount: 50000,
        currency: "IQD",
      }),
      expect.objectContaining({code:"debt_paid_evidence_mismatch",amount:-10000,currency:"IQD",referenceId:debt.id}),
      expect.objectContaining({code:"remaining_evidence_mismatch",amount:10000,currency:"IQD",referenceId:debt.id}),
    ]);
  });
  it("keeps the opening in the debt's own currency", async () => {
    const debt = manualDebt({
      id: "usd",
      currency: "USD",
      totalAmount: "80.50",
      remainingAmount: "80.50",
      legacyOpeningTotalAmount: "80.50",
    });
    queueCustomer([debt], [], [], []);
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({ customerName: "Synthetic customer" });
    expect(result.totalsByCurrency.USD).toEqual({
      opening: 80.5,
      closing: 80.5,
      current: 80.5,
    });
    expect(result.totalsByCurrency.IQD).toEqual({
      opening: 0,
      closing: 0,
      current: 0,
    });
  });
});

describe("DEB-02: installment registration counts the down payment and signed adjustments once", () => {
  it("a fresh contract with a persisted down-payment receipt closes at the real remaining amount", async () => {
    const inst = contract();
    queueCustomer(
      [],
      [inst],
      [],
      [],
      [],
      [
        {
          installment: inst,
          payment: {
            id: "down",
            installmentId: inst.id,
            paymentDate: "2026-11-01",
            amount: "20000.00",
            monthNumber: 0,
          },
        },
      ]
    );
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({ customerName: "Synthetic customer" });
    expect(result.closingBalance).toBe(80000);
    // A month-zero payment is linked to its contract. A missing timestamp must
    // not put that receipt before the principal merely because its ID sorts first.
    expect(result.entries.map(row => [row.id, row.debit, row.credit, row.runningBalance])).toEqual([
      ["installment-synthetic-contract", 100000, 0, 100000],
      ["installment-payment-down", 0, 20000, 80000],
    ]);
    expect(result.warnings).toEqual([]);
  });
  it("a persisted return is applied once: original registration = current total minus signed adjustments", async () => {
    const inst = contract({
      totalPrice: "70000.00",
      downPayment: "0.00",
      paidAmount: "0.00",
      remainingAmount: "70000.00",
    });
    queueCustomer(
      [],
      [inst],
      [],
      [],
      [
        {
          id: "r",
          installmentId: inst.id,
          transactionDate: "2026-11-02",
          type: "return",
          amount: "-30000.00",
        },
      ]
    );
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({ customerName: "Synthetic customer" });
    expect(
      result.entries.find(row => row.id === "installment-synthetic-contract")
    ).toMatchObject({ debit: 100000 });
    expect(result.closingBalance).toBe(70000);
  });
  it("reconciles paid evidence and warns instead of inventing a receipt when receipts are missing", async () => {
    const inst = contract({ paidAmount: "20000.00" });
    queueCustomer([], [inst], [], [], [], []);
    const result = await accountingRouter
      .createCaller(context)
      .statements.customer({ customerName: "Synthetic customer" });
    expect(result.closingBalance).toBe(100000);
    expect(result.entries).toHaveLength(1);
    expect(result.warnings).toEqual([
      expect.objectContaining({code:"incomplete_evidence",referenceId:"synthetic-contract",currency:"IQD"}),
      expect.objectContaining({
        code: "installment_paid_evidence_mismatch",
        currency: "IQD",
        referenceId: inst.id,
        amount: 20000,
      }),
    ]);
  });
});

const supplierPurchase = (patch: Record<string, unknown> = {}) => ({
  id: "synthetic-purchase",
  storeId: context.user.storeId,
  supplierId: "synthetic-supplier",
  purchaseDate: "2026-11-01",
  name: "Synthetic stock",
  imei: null,
  quantity: 1,
  purchaseCurrency: "IQD",
  priceOriginal: "100000.00",
  priceUSD: "0",
  priceIQD: 100000,
  exchangeRateAtPurchase: "1500",
  ...patch,
});
const supplierPayment = (patch: Record<string, unknown> = {}) => ({
  id: "synthetic-payment",
  storeId: context.user.storeId,
  supplierId: "synthetic-supplier",
  paymentDate: "2026-11-02",
  paymentCurrency: "IQD",
  amountOriginal: "10000.00",
  exchangeRateAtPayment: "1480",
  reference: null,
  paymentMethod: "cash",
  ...patch,
});
const supplierStatementQueue = (
  purchases: any[],
  payments: any[],
  reversals: any[] = []
) =>
  state.queue.push(
    [{ id: "synthetic-supplier", name: "Synthetic supplier" }],
    purchases,
    payments,
    reversals
  );

describe("CSH-06: supplier accounting statement keeps IQD and USD principal in original currency", () => {
  it("a fully settled USD purchase leaves no residual IQD principal even when the stored rate differs", async () => {
    supplierStatementQueue(
      [
        supplierPurchase(),
        supplierPurchase({
          id: "usd",
          purchaseCurrency: "USD",
          priceOriginal: "100.00",
          priceUSD: "100.00",
          priceIQD: 150000,
        }),
      ],
      [
        supplierPayment({
          id: "usd-pay",
          paymentCurrency: "USD",
          amountOriginal: "100.00",
          exchangeRateAtPayment: "1480",
        }),
      ]
    );
    const result = await accountingRouter
      .createCaller(context)
      .statements.supplier({ supplierId: "synthetic-supplier" });
    expect(result.totalsByCurrency.IQD.current).toBe(100000);
    expect(result.totalsByCurrency.USD.current).toBe(0);
    expect(result.currentBalance).toBe(100000);
    expect(result.entries.find(row => row.id === "purchase-usd")).toMatchObject(
      { currency: "USD", debit: 100, valuationIQD: 150000 }
    );
  });
  it("keeps independent running balances per currency and keeps closing/current compatible", async () => {
    supplierStatementQueue(
      [
        supplierPurchase({ priceIQD: 100000, purchaseDate: "2026-08-31" }),
        supplierPurchase({
          id: "late",
          priceIQD: 200000,
          priceOriginal: "200000.00",
          purchaseDate: "2026-10-01",
        }),
        supplierPurchase({
          id: "usd",
          purchaseCurrency: "USD",
          priceOriginal: "19.99",
          priceUSD: "19.99",
          priceIQD: 30000,
          quantity: 2,
          purchaseDate: "2026-09-02",
        }),
      ],
      [supplierPayment({ amountOriginal: "25000", paymentDate: "2026-09-15" })]
    );
    const result = await accountingRouter
      .createCaller(context)
      .statements.supplier({
        supplierId: "synthetic-supplier",
        dateFrom: "2026-09-01",
        dateTo: "2026-09-30",
      });
    expect(result.totalsByCurrency.IQD).toEqual({
      opening: 100000,
      closing: 75000,
      current: 275000,
    });
    expect(result.totalsByCurrency.USD).toEqual({
      opening: 0,
      closing: 39.98,
      current: 39.98,
    });
    expect(result.closingBalance).toBe(75000);
    expect(result.currentBalance).toBe(275000);
    expect(
      result.entries.map(row => [row.id, row.currency, row.runningBalance])
    ).toEqual([
      ["purchase-usd", "USD", 39.98],
      ["payment-synthetic-payment", "IQD", 75000],
    ]);
  });
});

describe("PUR-02 / CSH-07: supplier statements append payment reversals", () => {
  const reversal = {
    reversal: {
      id: "rev",
      reversalDate: "2026-11-05",
      reason: "Synthetic correction",
    },
    payment: supplierPayment({ amountOriginal: "100000.00" }),
  };
  it("accounting statement keeps the original payment and appends a dated reversal that restores the liability", async () => {
    supplierStatementQueue(
      [supplierPurchase()],
      [supplierPayment({ amountOriginal: "100000.00" })],
      [reversal]
    );
    const result = await accountingRouter
      .createCaller(context)
      .statements.supplier({ supplierId: "synthetic-supplier" });
    expect(
      result.entries.map(row => [
        row.type,
        row.debit,
        row.credit,
        row.runningBalance,
      ])
    ).toEqual([
      ["purchase", 100000, 0, 100000],
      ["payment", 0, 100000, 0],
      ["payment_reversal", 100000, 0, 100000],
    ]);
    expect(result.currentBalance).toBe(100000);
  });
  it("supplier module statement lists the reversal and reports gross payments, reversals and net payments", async () => {
    state.queue.push(
      [
        {
          id: "synthetic-supplier",
          storeId: context.user.storeId,
          balanceIQD: 100000,
          balanceUSD: "0",
        },
      ],
      [supplierPurchase()],
      [supplierPayment({ amountOriginal: "100000.00" })],
      [reversal]
    );
    const result = await supplierPaymentsRouter
      .createCaller(context)
      .accountStatement({ supplierId: "synthetic-supplier" });
    expect(
      result.timeline.map(row => [row.type, row.runningBalanceIQD])
    ).toEqual([
      ["purchase", 100000],
      ["payment", 0],
      ["payment_reversal", 100000],
    ]);
    expect(result.summary).toMatchObject({
      totalPaidIQD: 100000,
      totalReversedIQD: 100000,
      netPaidIQD: 0,
      remainingBalanceIQD: 100000,
    });
  });
  it("a reversal dated after the selected period is not listed or counted in that period", async () => {
    state.queue.push(
      [
        {
          id: "synthetic-supplier",
          storeId: context.user.storeId,
          balanceIQD: 100000,
          balanceUSD: "0",
        },
      ],
      [supplierPurchase()],
      [supplierPayment({ amountOriginal: "100000.00" })],
      [reversal]
    );
    const result = await supplierPaymentsRouter
      .createCaller(context)
      .accountStatement({
        supplierId: "synthetic-supplier",
        dateFrom: "2026-11-01",
        dateTo: "2026-11-03",
      });
    expect(result.timeline.map(row => row.type)).toEqual([
      "purchase",
      "payment",
    ]);
    expect(result.summary.totalReversedIQD).toBe(0);
  });
});

describe("PUR-01 (server side): supplier module books USD purchase in USD only", () => {
  it("a USD purchase never feeds the IQD running balance", async () => {
    state.queue.push(
      [
        {
          id: "synthetic-supplier",
          storeId: context.user.storeId,
          balanceIQD: 0,
          balanceUSD: "100.00",
        },
      ],
      [
        supplierPurchase({
          purchaseCurrency: "USD",
          priceOriginal: "100.00",
          priceUSD: "100.00",
          priceIQD: 150000,
        }),
      ],
      [],
      []
    );
    const result = await supplierPaymentsRouter
      .createCaller(context)
      .accountStatement({ supplierId: "synthetic-supplier" });
    expect(result.timeline[0]).toMatchObject({
      amountUSD: 100,
      amountIQD: 0,
      runningBalanceUSD: 100,
      runningBalanceIQD: 0,
      valuationIQD: 150000,
    });
    expect(result.summary).toMatchObject({
      totalPurchasesUSD: 100,
      totalPurchasesIQD: 0,
    });
  });
});
