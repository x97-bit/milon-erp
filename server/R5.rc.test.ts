import { beforeEach, describe, expect, it, vi } from "vitest";

// Exercise the real procedures against a store-scoped transactional memory executor.
// No db module, credentials, network, or external services are used by this suite.
const state = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>,
  writes: [] as { table: string; values: any; where?: any }[],
  locks: [] as { table: string; where: any }[],
  transactions: 0,
  failJournal: false,
}));

vi.mock("drizzle-orm", async (importOriginal) => ({
  ...await importOriginal<typeof import("drizzle-orm")>(),
  eq: (column: string, value: unknown) => ({ op: "eq", column, value }),
  ne: (column: string, value: unknown) => ({ op: "ne", column, value }),
  and: (...args: unknown[]) => ({ op: "and", args }),
  inArray: (column: string, value: unknown[]) => ({ op: "in", column, value }),
}));

vi.mock("./db", () => {
  const tables = ["sales", "saleItems", "returns", "exchanges", "inventory", "supplierPurchases", "inventoryMovements", "deliveryCompanies", "deliveryTransactions", "warranties", "cashRegisterTransactions", "subscriptions"];
  const schema = Object.fromEntries(tables.map((table) => [table, new Proxy({ table }, {
    get: (target, property) => property === "table" ? target.table : `${table}.${String(property)}`,
  })]));
  function tableName(source: any): string {
    const name = typeof source.table === "string" ? source.table : source[Symbol.for("drizzle:Name")];
    if (typeof name !== "string") throw new Error("Unknown Drizzle table in fixture");
    return name;
  }
  function columnKey(column: any): string {
    if (typeof column === "string") return column.split(".").at(-1)!;
    const columns = column?.table?.[Symbol.for("drizzle:Columns")];
    const key = columns && Object.keys(columns).find(key => columns[key] === column);
    if (!key) throw new Error("Unknown Drizzle column in fixture");
    return key;
  }
  function matches(row: any, condition: any): boolean {
    if (!condition) return true;
    if (condition.op === "and") return condition.args.every((part: any) => matches(row, part));
    const value = row[columnKey(condition.column)];
    if (condition.op === "eq") return value === condition.value;
    if (condition.op === "ne") return value !== condition.value;
    if (condition.op === "in") return condition.value.includes(value);
    throw new Error(`Unimplemented predicate: ${condition.op}`);
  }
  const db: any = {
    select(projection?: Record<string, any>) {
      let table = "", condition: any, limit: number | undefined;
      const result = () => (state.rows[table] || []).filter((row) => matches(row, condition)).slice(0, limit).map((row) => projection
        ? Object.fromEntries(Object.entries(projection).map(([key, column]) => [key, row[columnKey(column)]]))
        : { ...row });
      const chain: any = {
        from: (source: any) => { table = tableName(source); return chain; },
        where: (where: any) => { condition = where; return chain; },
        limit: (value: number) => { limit = value; return chain; },
        for: (mode: string) => {
          expect(mode).toBe("update");
          state.locks.push({ table, where: condition });
          return Promise.resolve(result());
        },
        then: (resolve: any, reject: any) => Promise.resolve(result()).then(resolve, reject),
      };
      return chain;
    },
    insert(source: any) {
      return { values: async (value: any) => {
        const rows = Array.isArray(value) ? value : [value];
        const table = tableName(source);
        state.writes.push({ table, values: structuredClone(value) });
        (state.rows[table] ||= []).push(...structuredClone(rows));
        return [{ affectedRows: rows.length }, []];
      } };
    },
    update(source: any) {
      return { set: (values: any) => ({ where: async (where: any) => {
        const table = tableName(source);
        state.writes.push({ table, values: structuredClone(values), where });
        let affectedRows = 0;
        for (const row of state.rows[table] || []) {
          if (matches(row, where)) { Object.assign(row, structuredClone(values)); affectedRows++; }
        }
        return [{ affectedRows }, []];
      } }) };
    },
    async transaction(callback: any) {
      state.transactions++;
      const snapshot = structuredClone(state.rows);
      try { return await callback(db); } catch (error) { state.rows = snapshot; throw error; }
    },
  };
  return {
    db, schema,
    queryCache: { get: async () => undefined, set: async () => undefined },
    CACHE_TTL: { SUBSCRIPTION: 60_000 },
  };
});

vi.mock("./auth", () => ({ logAuditEvent: async () => undefined }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined }));
vi.mock("./accountingHistoryGuard", () => ({ assertSaleHistoryWritable: async () => undefined }));
vi.mock("./accountingPeriodGuard", () => ({
  assertAccountingPeriodOpen: async () => undefined,
  parseCanonicalBusinessDate: (date: string) => date,
}));
vi.mock("./financePostingService", () => ({
  addCashTransaction: async () => ({ id: "cash" }),
  requireCashTransaction: async () => ({ id: "cash" }),
  assertSalesTillOpen: async () => ({ sessionId: "session" }),
  addJournalEntry: async () => {
    if (state.failJournal) throw new Error("synthetic journal failure");
    return { id: "journal" };
  },
}));
vi.mock("./customerLoyalty", () => ({
  reverseSaleLoyalty: async () => undefined,
  earnSaleLoyalty: async () => undefined,
  legacyLoyaltyOnly: () => undefined,
}));
vi.mock("./installmentsInlineRouter", () => ({ postInstallmentReceipt: async () => undefined }));

const { returnsRouter } = await import("./returnsRouter");
const { salesRouter } = await import("./salesRouter");
const context = {
  req: {} as any, res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" },
};
const returns = returnsRouter.createCaller(context);
const sales = salesRouter.createCaller(context);

function company() { return state.rows.deliveryCompanies.find((row) => row.storeId === "store-a")!; }
function addLine(id: string, quantity = 1) {
  state.rows.saleItems.push({
    id, storeId: "store-a", saleId: "sale-a", inventoryId: `inventory-${id}`,
    name: "منتج", productType: "accessory", quantity, returnedQuantity: 0,
    priceDinar: 50_000, priceUSD: 0, status: "sold",
  });
  state.rows.inventory.push({ id: `inventory-${id}`, storeId: "store-a", productType: "accessory", quantity: 0, status: "sold" });
}
async function returnLine(id: string, quantity = 1, refundAmountDinar = quantity * 50_000) {
  // Synthetic checkout's original charge is required by the R1 ledger validator.
  if (!state.rows.deliveryTransactions.some((row) => row.saleId === "sale-a" && row.transactionType === "sale")) {
    state.rows.deliveryTransactions.push({ id: "original-charge", storeId: "store-a", deliveryCompanyId: "carrier", saleId: "sale-a", transactionType: "sale", amountDinar: state.rows.sales[0].totalPriceDinar, amountUSD: 0 });
  }
  return returns.create({ saleId: "sale-a", saleItemId: id, returnDate: "2026-12-18", quantity, refundAmountDinar });
}
async function voidSale() { return sales.delete({ id: "sale-a", reason: "إلغاء للاختبار" }); }

beforeEach(() => {
  state.rows = Object.fromEntries(["sales", "saleItems", "returns", "exchanges", "inventory", "inventoryMovements", "deliveryCompanies", "deliveryTransactions", "warranties", "cashRegisterTransactions"].map((table) => [table, []]));
  state.transactions = 0;
  state.writes = [];
  state.locks = [];
  state.failJournal = false;
  state.rows.sales.push({ id: "sale-a", storeId: "store-a", invoiceNumber: "SN-R5", customerName: "عميل", saleType: "delivery", deliveryCompanyId: "carrier", totalPriceDinar: 100_000, status: "posted" });
  // Another live invoice at the same company makes a double decrement visible.
  state.rows.sales.push({ id: "sale-other", storeId: "store-a", saleType: "delivery", deliveryCompanyId: "carrier", totalPriceDinar: 40_000, status: "posted" });
  state.rows.deliveryCompanies.push({ id: "carrier", storeId: "store-a", pendingBalanceDinar: 140_000, totalDeliveries: 2 });
  state.rows.deliveryCompanies.push({ id: "carrier", storeId: "store-b", pendingBalanceDinar: 900_000, totalDeliveries: 9 });
  addLine("line-a"); addLine("line-b");
});

describe("R5 delivery count lifecycle", () => {
  it("a full return followed by void does not subtract another invoice's delivery", async () => {
    await returnLine("line-a");
    expect(company().totalDeliveries).toBe(2);
    await returnLine("line-b");
    expect(company()).toMatchObject({ totalDeliveries: 1, pendingBalanceDinar: 40_000 });
    await voidSale();
    expect(company()).toMatchObject({ totalDeliveries: 1, pendingBalanceDinar: 40_000 });
    expect(state.rows.deliveryTransactions.filter((row) => row.transactionType === "void")).toMatchObject([{ saleId: "sale-a", amountDinar: -0 }]);
    expect(state.rows.deliveryCompanies.find((row) => row.storeId === "store-b")).toMatchObject({ totalDeliveries: 9, pendingBalanceDinar: 900_000 });
  });

  it("a partially returned invoice is subtracted exactly once when voided", async () => {
    await returnLine("line-a");
    expect(company().totalDeliveries).toBe(2);
    await voidSale();
    expect(company()).toMatchObject({ totalDeliveries: 1, pendingBalanceDinar: 40_000 });
    expect(state.rows.inventory.map((row) => row.quantity)).toEqual([1, 1]);
    await expect(voidSale()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(company().totalDeliveries).toBe(1);
  });

  it("an unreturned invoice is removed once by void, not by its monetary balance", async () => {
    company().pendingBalanceDinar = 0; // settled does not mean returned
    await voidSale();
    expect(company()).toMatchObject({ totalDeliveries: 1, pendingBalanceDinar: -100_000 });
  });

  it("multiple quantity returns leave the delivery until the last unit, including a withheld refund", async () => {
    state.rows.saleItems = []; state.rows.inventory = [];
    addLine("quantity-line", 3);
    state.rows.sales[0].totalPriceDinar = 150_000;
    company().pendingBalanceDinar = 190_000;
    await returnLine("quantity-line", 1);
    expect(company().totalDeliveries).toBe(2);
    await returnLine("quantity-line", 2, 60_000);
    expect(company()).toMatchObject({ totalDeliveries: 1, pendingBalanceDinar: 80_000 });
    await voidSale();
    expect(company()).toMatchObject({ totalDeliveries: 1, pendingBalanceDinar: 40_000 });
  });

  it("reconciles void eligibility against completed return history when item snapshots are stale", async () => {
    await returnLine("line-a"); await returnLine("line-b");
    for (const row of state.rows.saleItems) { row.returnedQuantity = 0; row.status = "sold"; }
    await voidSale();
    expect(company().totalDeliveries).toBe(1);
  });

  it("uses other lines' completed history when the final return removes the delivery", async () => {
    await returnLine("line-a");
    state.rows.saleItems[0].returnedQuantity = 0;
    state.rows.saleItems[0].status = "sold";
    await returnLine("line-b");
    expect(company().totalDeliveries).toBe(1);
  });

  it("ignores exchanged-out lines and pending/cancelled returns when voiding", async () => {
    state.rows.exchanges.push({ id: "exchange", storeId: "store-a", saleId: "sale-a", originalItemId: "line-a", status: "completed" });
    state.rows.saleItems[1].returnedQuantity = 1;
    state.rows.saleItems[1].status = "returned";
    state.rows.returns.push({ id: "completed", storeId: "store-a", saleId: "sale-a", saleItemId: "line-b", quantity: 1, refundAmountDinar: 50_000, status: "completed" });
    company().totalDeliveries = 1;
    await voidSale();
    expect(company().totalDeliveries).toBe(1);
  });

  it.each(["pending", "cancelled"])("a %s return must not make a live delivery disappear early", async (status) => {
    state.rows.returns.push(...state.rows.saleItems.map((item) => ({ id: `return-${item.id}`, storeId: "store-a", saleId: "sale-a", saleItemId: item.id, quantity: 1, status, refundAmountDinar: 50_000 })));
    await voidSale();
    expect(company()).toMatchObject({ totalDeliveries: 1, pendingBalanceDinar: 40_000 });
  });

  it("foreign-store history is not counted even with matching sale and line identifiers", async () => {
    state.rows.returns.push(...state.rows.saleItems.map((item) => ({ id: `foreign-${item.id}`, storeId: "store-b", saleId: "sale-a", saleItemId: item.id, quantity: 1, refundAmountDinar: 50_000, status: "completed" })));
    await voidSale();
    expect(company()).toMatchObject({ totalDeliveries: 1, pendingBalanceDinar: 40_000 });
  });

  it("re-finalizing a completed return does not remove another delivery", async () => {
    await returnLine("line-a"); const result = await returnLine("line-b");
    await returns.updateStatus({ id: result.id, status: "completed" });
    expect(company().totalDeliveries).toBe(1);
  });

  it("a journal failure rolls back the delivery count and all preceding writes", async () => {
    await returnLine("line-a");
    const before = structuredClone(state.rows);
    state.failJournal = true;
    await expect(returnLine("line-b")).rejects.toThrow("synthetic journal failure");
    expect(state.rows).toEqual(before);
    state.failJournal = false;
    await returnLine("line-b");
    expect(company().totalDeliveries).toBe(1);
    expect(state.transactions).toBe(3);
  });

  it("a single-line delivery is removed by its full return, never again by void", async () => {
    state.rows.saleItems = [state.rows.saleItems[0]];
    state.rows.sales[0].totalPriceDinar = 50_000;
    company().pendingBalanceDinar = 90_000;
    await returnLine("line-a");
    expect(company()).toMatchObject({ totalDeliveries: 1, pendingBalanceDinar: 40_000 });
    await voidSale();
    expect(company()).toMatchObject({ totalDeliveries: 1, pendingBalanceDinar: 40_000 });
  });

  it("a zero-value delivery still has a count until its goods are returned or voided", async () => {
    state.rows.sales[0].totalPriceDinar = 0;
    for (const row of state.rows.saleItems) row.priceDinar = 0;
    company().pendingBalanceDinar = 40_000;
    await returnLine("line-a", 1, 0);
    expect(company().totalDeliveries).toBe(2);
    await returnLine("line-b", 1, 0);
    expect(company().totalDeliveries).toBe(1);
    await voidSale();
    expect(company()).toMatchObject({ totalDeliveries: 1, pendingBalanceDinar: 40_000 });
  });

  it("does not add overlapping historical and cached returned quantities", async () => {
    state.rows.saleItems = []; state.rows.inventory = [];
    addLine("quantity-line", 3);
    state.rows.sales[0].totalPriceDinar = 150_000;
    company().pendingBalanceDinar = 190_000;
    await returnLine("quantity-line", 1);
    await returnLine("quantity-line", 1);
    expect(company().totalDeliveries).toBe(2);
    await voidSale();
    expect(company()).toMatchObject({ totalDeliveries: 1, pendingBalanceDinar: 40_000 });
  });

  it("the count never becomes negative even for a legacy zero counter", async () => {
    company().totalDeliveries = 0;
    await voidSale();
    expect(company().totalDeliveries).toBe(0);
  });

  it("void rolls back its count change if journal posting fails", async () => {
    const before = structuredClone(state.rows);
    state.failJournal = true;
    await expect(voidSale()).rejects.toThrow("synthetic journal failure");
    expect(state.rows).toEqual(before);
  });

  it("locks company updates and rejects foreign-store voids before any mutation", async () => {
    await voidSale();
    expect(state.locks).toEqual(expect.arrayContaining([expect.objectContaining({ table: "deliveryCompanies", where: { op: "and", args: [{ op: "eq", column: "deliveryCompanies.id", value: "carrier" }, { op: "eq", column: "deliveryCompanies.storeId", value: "store-a" }] } })]));
    state.rows.sales.push({ id: "sale-foreign", storeId: "store-b", status: "posted" });
    const writesBefore = state.writes.length;
    await expect(sales.delete({ id: "sale-foreign", reason: "إلغاء للاختبار" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.writes.length).toBe(writesBefore);
  });
});
