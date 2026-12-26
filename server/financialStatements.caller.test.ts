import { describe, expect, it, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  transaction: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  userHasPermission: vi.fn(),
}));

vi.mock("./db", async () => ({
  db: {
    select: mocks.select,
    transaction: mocks.transaction,
    insert: mocks.insert,
    update: mocks.update,
    delete: mocks.delete,
  },
  schema: await import("../drizzle/schema"),
  // `undefined` is the cached free-tier/no-subscription value, so the
  // protected-procedure subscription gate does not issue an extra query.
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));

vi.mock("./permissionMiddleware", async () => {
  const { middleware } = await import("./trpc");
  return {
    requirePermission: (permission: string) => middleware(({ ctx, next }) => {
      if ((ctx.user as any)?.deniedPermissions?.includes(permission)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "صلاحية مرفوضة" });
      }
      return next();
    }),
    userHasPermission: mocks.userHasPermission,
  };
});

vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn() }));

const { debtRouter } = await import("./debtRouter");
const { installmentsInlineRouter } = await import("./installmentsInlineRouter");

function queuedSelect() {
  const chain: any = {
    from: vi.fn(() => chain),
    where: vi.fn(() => chain),
    limit: vi.fn(() => Promise.resolve(mocks.queue.shift() || [])),
    orderBy: vi.fn(() => chain),
    then: (resolve: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject),
  };
  return chain;
}

const owner = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin", name: "مالك" },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.queue.length = 0;
  mocks.select.mockImplementation(queuedSelect);
  mocks.transaction.mockImplementation((callback: (tx: any) => unknown) => callback({ select: mocks.select }));
  mocks.userHasPermission.mockResolvedValue(false);
});

describe("financial statement callers", () => {
  it("returns a payable USD debt statement with inclusive end-date movement and no write operation", async () => {
    mocks.queue.push(
      [{ id: "debt-a", storeId: "store-a", customerName: "دائن", customerPhone: null, description: null, direction: "payable", currency: "USD", totalAmount: "150.50", paidAmount: "20.25", remainingAmount: "130.25", status: "active" }],
      [{ name: "متجر أ", phone: "0770", address: "بغداد" }],
      [
        { id: "open", type: "purchase", amount: "100.50", description: "فتح", transactionDate: "2026-10-01", saleId: null, notes: null, createdAt: new Date("2026-10-01T01:00:00Z") },
        { id: "add", type: "purchase", amount: "50.00", description: "إضافة", transactionDate: "2026-10-03", saleId: null, notes: null, createdAt: new Date("2026-10-03T01:00:00Z") },
      ],
      [{ id: "paid", amount: "20.25", paymentDate: "2026-10-02", paymentMethod: "transfer", notes: null, createdAt: new Date("2026-10-02T01:00:00Z") }],
    );
    const result = await debtRouter.createCaller(owner as any).statement({ id: "debt-a", dateFrom: "2026-10-02", dateTo: "2026-10-02" });
    expect(result).toMatchObject({ direction: "payable", currency: "USD", openingBalance: 100.5, closingBalance: 80.25, currentBalance: 130.25 });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ date: "2026-10-02", decrease: 20.25, balance: 80.25, paymentMethod: "transfer" });
    expect(result.warnings).toEqual([]);
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.delete).not.toHaveBeenCalled();
  });

  it("renders a signed overpayment refund receipt as an increase, never a dropped invalid amount", async () => {
    mocks.queue.push(
      [{ id: "debt-r", storeId: "store-a", customerName: "زبون", customerPhone: null, description: null, direction: "receivable", currency: "IQD", totalAmount: "30000.00", paidAmount: "30000.00", remainingAmount: "0.00", status: "paid" }],
      [{ name: "متجر أ", phone: "0770", address: "بغداد" }],
      [
        { id: "t-open", type: "purchase", amount: "100000.00", description: "دين", transactionDate: "2026-10-01", saleId: null, notes: null, createdAt: new Date("2026-10-01T01:00:00Z") },
        { id: "t-cut", type: "adjustment", amount: "-70000.00", description: "تخفيض", transactionDate: "2026-10-03", saleId: null, notes: null, createdAt: new Date("2026-10-03T01:00:00Z") },
      ],
      [
        { id: "p1", amount: "100000.00", paymentDate: "2026-10-02", paymentMethod: "cash", notes: null, createdAt: new Date("2026-10-02T01:00:00Z") },
        { id: "p-refund", amount: "-70000.00", paymentDate: "2026-10-03", paymentMethod: "cash", notes: "رد فائض", createdAt: new Date("2026-10-03T02:00:00Z") },
      ],
    );
    const result = await debtRouter.createCaller(owner as any).statement({ id: "debt-r" });
    const refund = result.rows.find((row: any) => row.id === "debt-payment-p-refund");
    expect(refund).toMatchObject({ description: "رد دفعة زائدة", increase: 70000, decrease: 0 });
    expect(result.warnings).toEqual([]);
    expect(result.closingBalance).toBe(0);
  });

  it("uses the persisted month-zero receipt once and retains return/void adjustments", async () => {
    mocks.queue.push(
      [{ id: "inst-a", storeId: "store-a", customerName: "زبون", customerPhone: null, itemDescription: "هاتف", currency: "IQD", totalPrice: "450000", downPayment: "100000", monthlyPayment: "100000", numberOfMonths: 4, paidMonths: 1, paidAmount: "200000", remainingAmount: "250000", startDate: "2026-10-01", nextPaymentDate: "2026-11-01", status: "active", createdAt: new Date("2026-10-01T00:00:00Z") }],
      [{ name: "متجر أ", phone: null, address: null }],
      [
        { id: "zero", amount: "100000", paymentDate: "2026-10-01", monthNumber: 0, paymentMethod: "cash", notes: "دفعة أولى", createdAt: new Date("2026-10-01T01:00:00Z") },
        { id: "one", amount: "100000", paymentDate: "2026-10-02", monthNumber: 1, paymentMethod: "transfer", notes: null, createdAt: new Date("2026-10-02T01:00:00Z") },
      ],
      [
        { id: "return", type: "return", amount: "-100000", transactionDate: "2026-10-03", returnId: "return-a", exchangeId: null, notes: "مرتجع", createdAt: new Date("2026-10-03T01:00:00Z") },
        { id: "void", type: "void", amount: "-50000", transactionDate: "2026-10-04", returnId: null, exchangeId: null, notes: "إلغاء", createdAt: new Date("2026-10-04T01:00:00Z") },
      ],
    );
    const result = await installmentsInlineRouter.createCaller(owner as any).statement({ id: "inst-a" });
    expect(result).toMatchObject({ kind: "installment", closingBalance: 250000, currentBalance: 250000 });
    expect(result.rows.filter(row => row.description === "دفعة أولى" || row.description === "تحصيل قسط"))
      .toHaveLength(2);
    expect(result.rows.map(row => row.description)).toEqual(expect.arrayContaining(["تسوية مرتجع", "إلغاء فاتورة"]));
    expect(result.schedule?.downPayment).toBe(100000);
  });

  it("rejects a foreign ID before selecting any child rows", async () => {
    mocks.queue.push([]);
    await expect(debtRouter.createCaller(owner as any).statement({ id: "debt-foreign" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.select).toHaveBeenCalledTimes(1);

    mocks.queue.push([]);
    await expect(installmentsInlineRouter.createCaller(owner as any).statement({ id: "installment-foreign" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.select).toHaveBeenCalledTimes(2);
  });

  it("enforces view permissions and rejects invalid calendar dates before querying", async () => {
    const denied = { ...owner, user: { ...owner.user, role: "user", deniedPermissions: ["debtsView", "installmentsView"] } };
    await expect(debtRouter.createCaller(denied as any).statement({ id: "debt-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(installmentsInlineRouter.createCaller(denied as any).statement({ id: "inst-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(debtRouter.createCaller(owner as any).statement({ id: "debt-a", dateFrom: "2026-02-30" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(installmentsInlineRouter.createCaller(owner as any).statement({ id: "inst-a", dateFrom: "2026-10-03", dateTo: "2026-10-02" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.select).not.toHaveBeenCalled();
  });
});
