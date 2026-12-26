import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const state = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(), insert: vi.fn(), update: vi.fn(), values: vi.fn(), set: vi.fn(),
  transaction: vi.fn(), cash: vi.fn(), journal: vi.fn(), notify: vi.fn(),
  enabled: vi.fn(), workflow: vi.fn(),
  notificationRows: null as null | Record<string, Record<string, unknown>[]>,
  predicates: [] as { table: string; condition: any }[],
  tx: {} as any,
  schema: {} as Record<string, any>,
  stockRows: {} as Record<string, any[]>,
}));

vi.mock("./db", async () => {
  state.schema = { ...await import("../drizzle/schema"), ...await import("../drizzle/rem24inventory") };
  return {
    db: { select: state.select, insert: state.insert, update: state.update, transaction: state.transaction },
    queryCache: { get: vi.fn(async () => undefined), set: vi.fn() },
    CACHE_TTL: { SUBSCRIPTION: 60_000 },
    schema: state.schema,
  };
});
vi.mock("drizzle-orm", async importOriginal => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  const operation = (op: string) => (...args: unknown[]) => ({ op, args });
  return { ...actual, eq: operation("eq"), and: operation("and"), gt: operation("gt"),
    lt: operation("lt"), gte: operation("gte"), lte: operation("lte") };
});
vi.mock("./auth", () => ({ logAuditEvent: vi.fn(async () => undefined) }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: state.workflow }));
vi.mock("./customerProfileGate", async importOriginal => ({
  ...await importOriginal<typeof import("./customerProfileGate")>(),
  customerDirectoryEnabled: state.workflow,
  customerDirectoryWritesEnabled: state.workflow,
}));
vi.mock("./financePostingService", () => ({
  addCashTransaction: state.cash, addJournalEntry: state.journal,
  assertSalesTillOpen: vi.fn(), requireCashTransaction: state.cash,
}));
vi.mock("./accountingPeriodGuard", () => ({
  assertAccountingPeriodOpen: vi.fn(), parseCanonicalBusinessDate: (date: string) => date,
}));
vi.mock("./salesInvoiceSequence", () => ({
  lockSalesInvoiceSequence: vi.fn(async () => "0"), nextSalesInvoiceNumber: vi.fn(async () => "SN0001"),
}));
vi.mock("./notificationRouter", () => ({
  createStoreNotification: state.notify,
  isNotificationEnabled: state.enabled,
  getNotificationPreferences: vi.fn(async () => ({})),
}));

const { salesRouter } = await import("./salesRouter");
const { installmentsInlineRouter } = await import("./installmentsInlineRouter");
const { notificationCheckHandler } = await import("./scheduledNotificationCheck");

const context = { req: {} as any, res: {} as any, user: {
  userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك",
} };
const cashGuidance = "الدفعة الأولى يجب أن تكون أقل من المبلغ الإجمالي؛ استخدم البيع النقدي للدفع الكامل";
const sale = {
  sellerName: "بائع", customerName: "عميل", saleDate: "2026-12-01",
  saleType: "installment" as const, installmentMonths: 1, installmentDownPayment: 100_000,
  items: [{ inventoryId: "phone-a", name: "هاتف", quantity: 1, priceDinar: 100_000, priceUSD: 0 }],
};
const contract = {
  customerName: "عميل", itemDescription: "هاتف", startDate: "2026-12-01",
  currency: "IQD" as "IQD" | "USD", numberOfMonths: 1, totalPrice: 100_000, downPayment: 100_000,
};
const inventory = { id: "phone-a", storeId: "store-a", productType: "phone", name: "هاتف",
  status: "in_stock", quantity: 1, reservedQuantity: 0, totalCostDinar: 50_000 };

function matches(condition: any, row: Record<string, unknown>): boolean {
  if (!condition) return true;
  if (condition.op === "and") return condition.args.every((part: any) => matches(part, row));
  const [column, value] = condition.args;
  const key = Object.entries(column.table).find(([, field]) => field === column)?.[0];
  if (!key) throw new Error("Predicate requires real Drizzle column metadata");
  const current = row[key] as any;
  if (condition.op === "eq") return current === value;
  if (current == null) return false;
  if (condition.op === "gt") return Number(current) > Number(value);
  if (condition.op === "lt") return current < value;
  if (condition.op === "gte") return current >= value;
  if (condition.op === "lte") return current <= value;
  throw new Error(`Unsupported predicate ${condition.op}`);
}

function selectChain(): any {
  let table = "";
  let condition: any;
  const chain: any = {};
  chain.from = (source: any) => {
    const key = Object.entries(state.schema).find(([, candidate]) => candidate === source)?.[0];
    if (!key) throw new Error("Unknown Drizzle table in fixture");
    table = key; return chain;
  };
  chain.where = (predicate: any) => { condition = predicate; state.predicates.push({ table, condition }); return chain; };
  for (const method of ["limit", "for", "orderBy", "offset"]) chain[method] = () => chain;
  chain.then = (resolve: any, reject: any) => Promise.resolve(state.notificationRows
    ? (state.notificationRows[table] || []).filter(row => matches(condition, row))
    : table in state.stockRows ? state.stockRows[table].filter(row => matches(condition, row))
    : state.queue.shift() || []).then(resolve, reject);
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.queue.length = 0;
  state.predicates.length = 0;
  state.notificationRows = null;
  state.stockRows = { inventoryMovements: [], rem24InventoryLedger: [] };
  state.workflow.mockReturnValue(false);
  state.enabled.mockImplementation(async (_store, type) => type === "installment_overdue");
  state.tx = { select: state.select, insert: state.insert, update: state.update };
  state.transaction.mockImplementation(async callback => callback(state.tx));
  state.select.mockImplementation(selectChain);
  state.values.mockImplementation(async (value: any) => [{ affectedRows: Array.isArray(value) ? value.length : 1 }, []]);
  state.insert.mockImplementation((table: any) => ({ values: async (value: any) => {
    const key = Object.entries(state.schema).find(([, candidate]) => candidate === table)?.[0];
    const result = await state.values(value);
    if (key && key in state.stockRows) state.stockRows[key].push(...structuredClone(Array.isArray(value) ? value : [value]));
    return result;
  } }));
  state.set.mockReturnValue({ where: vi.fn(async () => [{ affectedRows: 1 }, []]) });
  state.update.mockReturnValue({ set: state.set });
  state.cash.mockResolvedValue({ id: "cash-a" });
  state.journal.mockResolvedValue({ id: "journal-a" });
});

function expectNoFinancialWrites() {
  expect(state.transaction).not.toHaveBeenCalled();
  expect(state.insert).not.toHaveBeenCalled();
  expect(state.update).not.toHaveBeenCalled();
  expect(state.cash).not.toHaveBeenCalled();
  expect(state.journal).not.toHaveBeenCalled();
}

describe("R3 full installment down payments", () => {
  for (const workflow of [false, true]) {
    it.each([
      ["equal gross", {}],
      ["equal discounted net", { discountAmount: 10_000, installmentDownPayment: 90_000 }],
      ["above net", { installmentDownPayment: 100_001 }],
      ["zero net and zero down", { discountAmount: 100_000, installmentDownPayment: 0 }],
      ["quantity-adjusted net", { items: [{ ...sale.items[0], quantity: 2 }], installmentDownPayment: 200_000 }],
    ])(`rejects POS %s before writes with workflow=${workflow}`, async (_name, overrides) => {
      state.workflow.mockReturnValue(workflow);
      const quantity = "items" in overrides ? overrides.items[0].quantity : 1;
      state.queue.push(...(workflow ? [[{ id: "customer-a", storeId: "store-a", name: "عميل" }], []] : []),
        [{ ...inventory, productType: quantity > 1 ? "accessory" : "phone", quantity }], []);
      await expect(salesRouter.createCaller(context).create({ ...sale,
        ...(workflow ? { requestId: "f45ba561-14aa-480a-900e-80751fe38b40", customerProfileId: "customer-a" } : {}),
        ...overrides,
      })).rejects.toMatchObject({ code: "BAD_REQUEST", message: cashGuidance });
      expectNoFinancialWrites();
    });
  }

  for (const workflow of [false, true]) {
    it.each([
      ["IQD", 100_000, 100_000], ["IQD", 100_000, 100_001],
      ["USD", 123.45, 123.45], ["USD", 123.45, 123.46],
    ] as const)(`rejects standalone %s total=%s down=%s with cash guidance, workflow=${workflow}`, async (currency, totalPrice, downPayment) => {
      state.workflow.mockReturnValue(workflow);
      await expect(installmentsInlineRouter.createCaller(context).create({ ...contract, currency, totalPrice, downPayment }))
        .rejects.toMatchObject({ code: "BAD_REQUEST", message: cashGuidance });
      expectNoFinancialWrites();
    });
  }

  it.each([["IQD", 1.5], ["USD", 1.005]] as const)("still rejects invalid %s precision before writes", async (currency, downPayment) => {
    await expect(installmentsInlineRouter.createCaller(context).create({ ...contract, currency, downPayment }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expectNoFinancialWrites();
  });

  it("keeps a full cash sale valid without creating an installment plan", async () => {
    // The complete schema enables the real operational-attribution lookup.
    // This owner is present but is not linked to an HR employee.
    // Inventory validation and issueSaleStock's locking refresh see the same row.
    state.queue.push([{ employeeId: null }], [inventory], [inventory], []);
    await expect(salesRouter.createCaller(context).create({ ...sale, saleType: "cash", installmentMonths: undefined, installmentDownPayment: undefined }))
      .resolves.toMatchObject({ totalPriceDinar: 100_000 });
    expect(state.values.mock.calls.some(([row]) => row.numberOfMonths !== undefined)).toBe(false);
    expect(state.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "sale", amountIQD: 100_000, executor: state.tx }));
  });

  it.each([0, 99_999])("keeps valid POS financing of down=%s store-scoped and transactional", async downPayment => {
    // Inventory validation and issueSaleStock's locking refresh see the same row.
    state.queue.push([{ employeeId: null }], [inventory], [inventory], []);
    await expect(salesRouter.createCaller(context).create({ ...sale, installmentDownPayment: downPayment }))
      .resolves.toMatchObject({ totalPriceDinar: 100_000 });
    expect(state.transaction).toHaveBeenCalledTimes(1);
    expect(state.values).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-a", status: "active", paidAmount: String(downPayment),
      remainingAmount: String(100_000 - downPayment), monthlyPayment: String(100_000 - downPayment),
    }));
    if (downPayment > 0) expect(state.cash).toHaveBeenCalledWith(expect.objectContaining({ executor: state.tx, amountIQD: downPayment }));
    else expect(state.cash).not.toHaveBeenCalled();
  });

  it.each([
    ["IQD", 0, "100000", "0"], ["IQD", 99_999, "1", "99999"],
    ["USD", 0, "100000.00", "0.00"], ["USD", 99_999.99, "0.01", "99999.99"],
  ] as const)("preserves standalone %s down=%s exact financed balance", async (currency, downPayment, remainingAmount, paidAmount) => {
    await expect(installmentsInlineRouter.createCaller(context).create({ ...contract, currency, downPayment }))
      .resolves.toBeDefined();
    expect(state.transaction).toHaveBeenCalledTimes(1);
    expect(state.values).toHaveBeenCalledWith(expect.objectContaining({ storeId: "store-a", status: "active", remainingAmount, paidAmount }));
    if (downPayment > 0) expect(state.journal).toHaveBeenCalledWith(expect.objectContaining({ executor: state.tx, storeId: "store-a" }));
    else expect(state.cash).not.toHaveBeenCalled();
  });
});

async function runNotificationCheck() {
  const res = { json: vi.fn(), status: vi.fn() };
  res.status.mockReturnValue(res);
  await notificationCheckHandler({} as any, res as any);
  expect(res.status).not.toHaveBeenCalled();
  return res;
}

function notificationData(rows: Record<string, unknown>[]) {
  state.notificationRows = {
    stores: [{ id: "store-a", name: "متجر", isActive: true }],
    installments: rows,
    storeNotifications: [],
  };
}
const due = { id: "due-a", storeId: "store-a", status: "active", nextPaymentDate: "2020-01-01", remainingAmount: "1", customerName: "عميل", currency: "IQD" };

describe("R3 overdue notifications", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-23T22:00:00Z")); // December 24 in Baghdad, December 23 UTC.
  });
  afterEach(() => vi.useRealTimers());

  it("ignores settled legacy active plans, preserves tenant/date/status filters, and notifies genuine balances in either currency", async () => {
    notificationData([
      { ...due, id: "zero", remainingAmount: "0" }, { ...due, id: "zero-usd", remainingAmount: "0.00", currency: "USD" },
      { ...due, id: "negative", remainingAmount: "-1" }, { ...due, id: "missing", remainingAmount: null },
      { ...due, id: "completed", status: "completed" }, { ...due, id: "cancelled", status: "cancelled" },
      { ...due, id: "other-store", storeId: "store-b" }, { ...due, id: "future", nextPaymentDate: "9999-01-01" },
      { ...due, id: "no-date", nextPaymentDate: null }, due,
      { ...due, id: "due-usd", remainingAmount: "0.01", currency: "USD" },
    ]);
    const res = await runNotificationCheck();
    expect(state.notify.mock.calls.map(([notification]) => notification.relatedEntityId)).toEqual(["due-a", "due-usd"]);
    expect(state.notify).toHaveBeenCalledWith(expect.objectContaining({ storeId: "store-a", relatedEntityId: "due-usd", message: expect.stringContaining("0.01 USD") }), state.tx);
    expect(state.transaction).toHaveBeenCalledTimes(1);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, notificationsGenerated: 2 }));
  });

  it("does not duplicate an already-notified genuine overdue balance", async () => {
    notificationData([due]);
    state.notificationRows!.storeNotifications = [{ id: "notification-a", storeId: "store-a", type: "installment_overdue", relatedEntityId: due.id, createdAt: new Date("2026-12-23T21:00:00Z") }];
    const res = await runNotificationCheck();
    expect(state.notify).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, notificationsGenerated: 0 }));
  });

  it.each([
    ["previous business day", { createdAt: new Date("2026-12-23T20:59:59.999Z") }],
    ["next business day", { createdAt: new Date("2026-12-24T21:00:00Z") }],
    ["far future", { createdAt: new Date("9999-01-01T00:00:00Z") }],
    ["other store", { storeId: "store-b" }],
    ["other installment", { relatedEntityId: "other-plan" }],
    ["other notification type", { type: "debt_overdue" }],
  ])("does not let a %s notification suppress a valid current-day installment alert", async (_label, overrides) => {
    notificationData([due]);
    state.notificationRows!.storeNotifications = [{ id: "unrelated-notification", storeId: "store-a", type: "installment_overdue", relatedEntityId: due.id, createdAt: new Date(), ...overrides }];
    const res = await runNotificationCheck();
    expect(state.notify).toHaveBeenCalledTimes(1);
    expect(state.notify).toHaveBeenCalledWith(expect.objectContaining({ storeId: "store-a", relatedEntityId: due.id, message: expect.stringContaining("1 IQD") }), state.tx);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, notificationsGenerated: 1 }));
  });

  it("respects disabled installment notifications", async () => {
    notificationData([due]);
    state.enabled.mockResolvedValue(false);
    await runNotificationCheck();
    expect(state.notify).not.toHaveBeenCalled();
    expect(state.predicates.some(predicate => predicate.table === "installments")).toBe(false);
  });
});

describe("R3 client validation and translations", () => {
  it("keeps both client full-downpayment guards and the same Arabic/English cash guidance", () => {
    const pos = readFileSync(new URL("../client/src/components/SalesForm.tsx", import.meta.url), "utf8");
    const standalone = readFileSync(new URL("../client/src/pages/Installments.tsx", import.meta.url), "utf8");
    expect(pos).toMatch(/downPaymentNumber\s*>=\s*totals\.net/);
    expect(standalone).toMatch(/downPayment\s*>=\s*totalPrice/);
    for (const source of [pos, standalone]) {
      expect(source).toContain(cashGuidance);
      expect(source).toContain("The down payment must be less than the total amount; use a cash sale for full payment");
    }
  });

  it("provides a Sorani translation for the exact new validation key", () => {
    const dictionary = JSON.parse(readFileSync(new URL("../client/src/lib/sorani.messages.json", import.meta.url), "utf8"));
    expect(dictionary[cashGuidance]).toBe("پارەی پێشەکی دەبێت لە کۆی گشتی کەمتر بێت؛ بۆ پارەدانی تەواو فرۆشتنی نەقد بەکاربهێنە");
  });
});
