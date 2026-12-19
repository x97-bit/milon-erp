import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { RowDataPacket } from "mysql2";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";
import { businessDate, addBusinessDays } from "../shared/businessDate";

// Run only on a newly provisioned local synthetic DB. Fresh store per scenario;
// no global reset, no truncation, and no application credentials in source.
const u = new URL(assertDatabaseIntegrationEnvironment());
if (
  u.host !== "127.0.0.1:3306" ||
  !/^\/milon_rc[a-f0-9]{12}_test$/.test(u.pathname) ||
  u.search ||
  u.hash ||
  process.env.NODE_ENV !== "test"
)
  throw Error("RC loopback lab only");
vi.mock("./auth", async original => ({
  ...(await original<typeof import("./auth")>()),
  logAuditEvent: async () => undefined,
}));
vi.mock("./notificationRouter", () => ({
  createStoreNotification: async () => undefined,
}));
const { pool } = await import("./db");
const { inventoryRouter } = await import("./inventoryRouter");
const { salesRouter } = await import("./salesRouter");
const { returnsRouter, exchangesRouter } = await import("./returnsRouter");
const { supplierPurchasesRouter } = await import("./supplierRouter");
const { debtRouter } = await import("./debtRouter");
const { installmentsInlineRouter } = await import("./installmentsInlineRouter");
const { deliveryRouter } = await import("./deliveryRouter");
const { reportsRouter } = await import("./reportsRouter");
const { accountingRouter } = await import("./accountingRouter");
const id = (): string => randomUUID();
const day = businessDate();
const query = async (sql: string, ...params: (number | string)[]) =>
  (await pool.query<RowDataPacket[]>(sql, params))[0];
const first = async (sql: string, ...params: (number | string)[]) =>
  (await query(sql, ...params))[0];
const enabled = process.env.MILON_CUSTOMER_WORKFLOW_ENABLED === "1";
async function fixture() {
  const s = `rc-${id()}`;
  const context = {
    req: {},
    res: {},
    user: { role: "admin", storeId: s, userId: s, name: "Lab" },
  } as unknown as Parameters<typeof salesRouter.createCaller>[0];
  await query(
    "INSERT INTO stores (id,name,slug,owner_open_id) VALUES (?,?,?,?)",
    s,
    s,
    s,
    s
  );
  await query(
    "INSERT INTO cash_register_sessions(id,store_id,opened_by,session_date,status) VALUES (?,?,?,?,'open')",
    id(),
    s,
    s,
    day
  );
  const sales = salesRouter.createCaller(context);
  async function item(priceDinar = 100000, quantity = 1) {
    const inventoryId = id();
    await query(
      "INSERT INTO inventory (id,store_id,name,product_type,sale_price_dinar,quantity) VALUES (?,?,?,'accessory',?,?)",
      inventoryId,
      s,
      inventoryId,
      priceDinar,
      quantity
    );
    return {
      inventoryId,
      name: inventoryId,
      productType: "accessory" as const,
      quantity,
      priceDinar,
    };
  }
  const count = async (inventoryId: string) =>
    Number(
      (
        await first(
          "SELECT quantity FROM inventory WHERE store_id=? AND id=?",
          s,
          inventoryId
        )
      ).quantity
    );
  const cash = async () =>
    Number(
      (
        await first(
          "SELECT coalesce(sum(if(direction='in',amount_iqd,-amount_iqd)),0) net FROM cash_register_transactions WHERE store_id=?",
          s
        )
      ).net
    );
  const journal = async () =>
    query(
      "SELECT * FROM journal_entries WHERE store_id=? ORDER BY sequence_number",
      s
    );
  const line = async (saleId: string, inventoryId: string) =>
    String(
      (
        await first(
          "SELECT id FROM sale_items WHERE store_id=? AND sale_id=? AND inventory_id=?",
          s,
          saleId,
          inventoryId
        )
      ).id
    );
  const base = {
    sellerName: "Test",
    saleDate: day,
    customerName: "Synthetic",
    ...(enabled ? { guest: true } : {}),
  };
  const post = async (
    items: Awaited<ReturnType<typeof item>>[],
    extra: Partial<Parameters<typeof sales.create>[0]> = {}
  ) => sales.create({ ...base, items, requestId: id(), ...extra });
  const refund = async (
    saleId: string,
    inventoryId: string,
    refundAmountDinar: number
  ) =>
    returnsRouter.createCaller(context).create({
      saleId,
      saleItemId: await line(saleId, inventoryId),
      returnDate: day,
      refundAmountDinar,
      quantity: 1,
    });
  const exchange = async (
    saleId: string,
    originalItemId: string,
    newInventoryId: string,
    priceDifferenceDinar: number
  ) =>
    exchangesRouter.createCaller(context).create({
      saleId,
      originalItemId,
      newInventoryId,
      priceDifferenceDinar,
      exchangeDate: day,
    });
  const voidSale = (saleId: string) =>
    sales.delete({ id: saleId, reason: "Synthetic reconciliation" });
  const report = () =>
    reportsRouter.createCaller(context).sales({ startDate: day, endDate: day });
  return {
    s,
    sales,
    item,
    count,
    cash,
    journal,
    line,
    post,
    refund,
    exchange,
    voidSale,
    report,
    accounting: accountingRouter.createCaller(context),
    inventory: inventoryRouter.createCaller(context),
    delivery: deliveryRouter.createCaller(context),
    debt: debtRouter.createCaller(context),
    plans: installmentsInlineRouter.createCaller(context),
    purchase: supplierPurchasesRouter.createCaller(context),
  };
}
afterAll(async () => pool.end());
describe("isolated RC finance", () => {
  it("rejects net over-refund before effects, including retry, second exchange and foreign stock", async () => {
    const a = await fixture(),
      b = await fixture();
    const p = await a.item(),
      q = await a.item(5000),
      r = await a.item(20000),
      foreign = await b.item();
    const requestId = id(),
      options = {
        requestId,
        discountAmount: 10000,
        discountValue: 10000,
        discountType: "fixed" as const,
      };
    const sale = await a.post([p], options);
    expect((await a.post([p], options)).id).toBe(sale.id);
    expect(await a.cash()).toBe(90000);
    const original = await a.line(sale.id, p.inventoryId),
      journals = await a.journal();
    await expect(
      a.exchange(sale.id, original, q.inventoryId, -95000)
    ).rejects.toThrow();
    await expect(
      a.exchange(sale.id, original, foreign.inventoryId, -1000)
    ).rejects.toThrow();
    expect(await a.cash()).toBe(90000);
    expect(await a.journal()).toEqual(journals);
    expect(await a.count(p.inventoryId)).toBe(0);
    expect(await a.count(q.inventoryId)).toBe(1);
    expect(await b.count(foreign.inventoryId)).toBe(1);
    const firstSwap = await a.exchange(
      sale.id,
      original,
      r.inventoryId,
      -70000
    );
    expect(await a.cash()).toBe(20000);
    await expect(
      a.exchange(sale.id, firstSwap.newItemId, q.inventoryId, -25000)
    ).rejects.toThrow();
    await a.exchange(sale.id, firstSwap.newItemId, q.inventoryId, -15000);
    expect(await a.cash()).toBe(5000);
    expect(await a.count(r.inventoryId)).toBe(1);
    expect(await a.count(q.inventoryId)).toBe(0);
    await a.voidSale(sale.id);
    expect(await a.cash()).toBe(0);
    expect(await a.count(q.inventoryId)).toBe(1);
  });
  it("commits one sale and one receipt for two concurrent calls with one request key", async () => {
    const a = await fixture(),
      p = await a.item(),
      requestId = id();
    const results = await Promise.allSettled([
      a.post([p], { requestId }),
      a.post([p], { requestId }),
    ]);
    const successes = results.flatMap(r =>
      r.status === "fulfilled" ? [r.value.id] : []
    );
    expect(new Set(successes).size).toBe(1);
    expect(
      Number(
        (await first("SELECT COUNT(*) AS n FROM sales WHERE store_id=?", a.s)).n
      )
    ).toBe(1);
    expect(await a.cash()).toBe(100000);
    expect(await a.count(p.inventoryId)).toBe(0);
    expect(await a.journal()).toHaveLength(1);
  });
  it("records an electronic refund without a phantom till withdrawal", async () => {
    const a = await fixture(),
      p = await a.item();
    await expect(a.post([p], { paymentMethod: "electronic" })).rejects.toThrow(/المرجع/);
    expect(await a.count(p.inventoryId)).toBe(1);
    expect(await a.journal()).toHaveLength(0);
    const sale = await a.post([p], {
      paymentMethod: "electronic",
      paymentReference: `LAB-${id()}`,
    });
    expect(await a.sales.paymentSummary()).toMatchObject({
      cash: { total: 0 },
      electronic: { total: 100000 },
    });
    expect(await a.cash()).toBe(0);
    await a.refund(sale.id, p.inventoryId, 100000);
    expect(await a.cash()).toBe(0);
    expect(await a.count(p.inventoryId)).toBe(1);
    // The sales summary keeps the invoice and refund events separately.
    const summary = (await a.report()).summary;
    expect(summary).toMatchObject({
      totalDinar: 100000,
      refundDinar: 100000,
      returnsCount: 1,
      itemsSold: 0,
      profitDinar: 0,
    });
    expect(summary.totalDinar - summary.refundDinar).toBe(0);
    expect(
      (await a.journal()).some(j => Number(j.credit_amount_iqd) === 100000)
    ).toBe(true);
  });
  it("rejects incomplete sale before stock, cash or posting", async () => {
    const a = await fixture(),
      p = await a.item();
    await expect(a.post([p], { saleType: "delivery" })).rejects.toThrow();
    for (const installmentMonths of [undefined, 1.5, 0, 2])
      await expect(
        a.post([p], {
          saleType: "installment",
          installmentMonths,
          installmentDownPayment: installmentMonths === 2 ? 100000 : 1000,
        })
      ).rejects.toThrow();
    expect(await a.count(p.inventoryId)).toBe(1);
    expect(await a.cash()).toBe(0);
    expect(await a.journal()).toHaveLength(0);
    expect(
      await query("SELECT id FROM sales WHERE store_id=?", a.s)
    ).toHaveLength(0);
  });
  it("supplier purchase to inventory, sale, cash and sales margin", async () => {
    const a = await fixture(),
      supplier = id();
    await query(
      "INSERT INTO suppliers(id,store_id,name) VALUES(?,?,?)",
      supplier,
      a.s,
      "RC supplier"
    );
    const buy = await a.purchase.create({
      supplierId: supplier,
      purchaseDate: day,
      productType: "accessory",
      name: "Cable",
      quantity: 2,
      purchaseCurrency: "IQD",
      priceOriginal: 6000,
      salePriceDinar: 10000,
    });
    const inventoryId = buy.inventoryId!;
    expect(await a.count(inventoryId)).toBe(2);
    expect(await a.cash()).toBe(0);
    const balance = async () =>
      Number(
        (
          await first(
            "SELECT balance_iqd FROM suppliers WHERE id=? AND store_id=?",
            supplier,
            a.s
          )
        ).balance_iqd
      );
    expect(await balance()).toBe(12000);
    await a.post([
      {
        inventoryId,
        name: "Cable",
        quantity: 1,
        productType: "accessory",
        priceDinar: 10000,
      },
    ]);
    expect(await a.count(inventoryId)).toBe(1);
    expect(await balance()).toBe(12000);
    expect(await a.cash()).toBe(10000);
    expect((await a.report()).summary).toMatchObject({
      totalDinar: 10000,
      costDinar: 6000,
      profitDinar: 4000,
    });
    expect(
      (await a.journal()).some(
        j => Number(j.debit_amount_iqd) + Number(j.credit_amount_iqd) === 10000
      )
    ).toBe(true);
  });
  it("one partial return, exchange, then exactly one invoice void", async () => {
    const a = await fixture(),
      p = await a.item(10000, 2),
      q = await a.item(30000),
      r = await a.item(20000);
    const sale = await a.post([p, q]);
    expect(await a.cash()).toBe(50000);
    await a.refund(sale.id, p.inventoryId, 10000);
    expect(await a.cash()).toBe(40000);
    expect(await a.count(p.inventoryId)).toBe(1);
    await a.exchange(
      sale.id,
      await a.line(sale.id, q.inventoryId),
      r.inventoryId,
      -10000
    );
    expect(await a.cash()).toBe(30000);
    await a.voidSale(sale.id);
    const journal = await a.journal();
    await expect(a.voidSale(sale.id)).rejects.toThrow();
    expect(await a.journal()).toEqual(journal);
    expect(await a.cash()).toBe(0);
    expect(await a.count(p.inventoryId)).toBe(2);
    expect(await a.count(q.inventoryId)).toBe(1);
    expect(await a.count(r.inventoryId)).toBe(1);
    expect((await a.report()).summary.totalDinar).toBe(0);
  });
  it("delivery settlement, full return, invoice void, settlement reversal", async () => {
    const a = await fixture(),
      p = await a.item(),
      second = await a.item(10000);
    const { id: companyId } = await a.delivery.createCompany({
      name: "Test Courier",
    });
    const company = async () =>
      first(
        "SELECT total_deliveries,pending_balance_dinar FROM delivery_companies WHERE id=? AND store_id=?",
        companyId,
        a.s
      );
    const sale = await a.post([p], {
      saleType: "delivery",
      deliveryCompanyId: companyId,
    });
    expect(await a.cash()).toBe(0);
    const settlement = await a.delivery.recordSettlement({
      companyId,
      amountDinar: 100000,
      settlementDate: day,
    });
    expect(await a.cash()).toBe(100000);
    await a.refund(sale.id, p.inventoryId, 100000);
    expect(await a.count(p.inventoryId)).toBe(1);
    expect(await a.cash()).toBe(100000);
    expect(Number((await company()).pending_balance_dinar)).toBe(-100000);
    await a.post([second], {
      saleType: "delivery",
      deliveryCompanyId: companyId,
    });
    expect(Number((await company()).total_deliveries)).toBe(1);
    await a.voidSale(sale.id);
    expect(Number((await company()).total_deliveries)).toBe(1);
    expect(Number((await company()).pending_balance_dinar)).toBe(-90000);
    const reversal = {
      id: settlement.id,
      reason: "Synthetic reversal",
      reversalDate: day,
    };
    await a.delivery.voidSettlement(reversal);
    await expect(a.delivery.voidSettlement(reversal)).rejects.toThrow();
    expect(Number((await company()).pending_balance_dinar)).toBe(10000);
    expect(await a.cash()).toBe(0);
  });
  it("retains inactive receivables, separates payable balances and pays out in the correct direction", async () => {
    const a = await fixture(),
      p = await a.item();
    const { id: companyId } = await a.delivery.createCompany({
      name: "Archived carrier",
    });
    const sale = await a.post([p], {
      saleType: "delivery",
      deliveryCompanyId: companyId,
    });
    await a.delivery.updateCompany({ id: companyId, isActive: false });
    expect((await a.sales.pendingBalances()).delivery).toMatchObject({
      total: 100000,
      payable: 0,
    });
    expect(await a.sales.paymentSummary()).toMatchObject({
      collections: { total: 0 },
      receivables: { total: 100000 },
    });
    const payment = { companyId, amountDinar: 100000, settlementDate: day };
    await a.delivery.recordSettlement(payment);
    await a.refund(sale.id, p.inventoryId, 100000);
    expect((await a.sales.pendingBalances()).delivery).toMatchObject({
      total: 0,
      payable: 100000,
    });
    expect(await a.delivery.stats()).toMatchObject({
      totalPending: 0,
      totalPayable: 100000,
    });
    await expect(a.delivery.recordSettlement(payment)).rejects.toThrow();
    expect(await a.cash()).toBe(100000);
    await a.delivery.recordSettlement({ ...payment, direction: "out" });
    expect(await a.cash()).toBe(0);
    expect(await a.delivery.stats()).toMatchObject({
      totalPending: 0,
      totalPayable: 0,
    });
  });
  it("finds an eligible second-page replacement by each identifier within the tenant", async () => {
    const a = await fixture(),
      b = await fixture();
    for (let n = 0; n < 52; n++) await a.item();
    const later = await a.inventory.listReplacements({ page: 2, limit: 50 });
    expect(later.pagination).toMatchObject({
      total: 52,
      totalPages: 2,
      hasNext: false,
    });
    expect(later.items).toHaveLength(2);
    const picked = later.items[0];
    const terms = [picked.name, "ModelR13", "866113577809345", "RC-BAR-13"];
    await query(
      "UPDATE inventory SET model=?,imei=?,barcode=? WHERE store_id=? AND id=?",
      terms[1],
      terms[2],
      terms[3],
      a.s,
      picked.id
    );
    for (const search of terms) {
      expect(
        (await a.inventory.listReplacements({ search })).items.map(i => i.id)
      ).toEqual([picked.id]);
      expect(
        (await b.inventory.listReplacements({ search })).items
      ).toHaveLength(0);
    }
  });
  if (!enabled) {
    it("credit collection and refund reconcile to customer statement", async () => {
      const a = await fixture(),
        p = await a.item();
      const sale = await a.post([p], { saleType: "credit" });
      expect(await a.sales.paymentSummary()).toMatchObject({
        collections: { total: 0 },
        revenue: { total: 100000 },
        receivables: { total: 100000 },
      });
      const debtId = String(
        (
          await first(
            "SELECT linked_debt_id FROM sales WHERE id=? AND store_id=?",
            sale.id,
            a.s
          )
        ).linked_debt_id
      );
      expect(await a.cash()).toBe(0);
      await a.debt.recordPayment({ debtId, amount: 25000, paymentDate: day });
      expect(await a.cash()).toBe(25000);
      expect((await a.debt.statement({ id: debtId })).closingBalance).toBe(
        75000
      );
      await a.refund(sale.id, p.inventoryId, 100000);
      expect(await a.cash()).toBe(0);
      expect(await a.debt.statement({ id: debtId })).toMatchObject({
        currentBalance: 0,
        closingBalance: 0,
      });
      expect(await a.count(p.inventoryId)).toBe(1);
    });
    it("clears the installment schedule and refunds exactly the deposit on void", async () => {
      const a = await fixture(),
        p = await a.item();
      const sale = await a.post([p], {
        saleType: "installment",
        installmentMonths: 2,
        installmentDownPayment: 20000,
      });
      expect(await a.cash()).toBe(20000);
      await a.voidSale(sale.id);
      const plan = await first(
        "SELECT * FROM installments WHERE store_id=?",
        a.s
      );
      expect(plan.status).toBe("cancelled");
      expect(plan.next_payment_date).toBeNull();
      expect(Number(plan.remaining_amount)).toBe(0);
      expect(await a.cash()).toBe(0);
      expect(await a.count(p.inventoryId)).toBe(1);
    });
    it("partial upfront is returned once with remaining debt extinguished", async () => {
      const a = await fixture(),
        p = await a.item();
      const sale = await a.post([p], { saleType: "partial", paidNow: 20000 });
      expect(await a.cash()).toBe(20000);
      expect(await a.sales.paymentSummary()).toMatchObject({
        collections: { total: 20000 },
        revenue: { total: 100000 },
        receivables: { total: 80000 },
      });
      await a.refund(sale.id, p.inventoryId, 100000);
      expect(await a.cash()).toBe(0);
      expect(
        (
          await a.debt.statement({
            id: String(
              (
                await first(
                  "SELECT linked_debt_id FROM sales WHERE id=? AND store_id=?",
                  sale.id,
                  a.s
                )
              ).linked_debt_id
            ),
          })
        ).currentBalance
      ).toBe(0);
    });
    it("serializes repeated and simultaneous collections against one plan", async () => {
      const a = await fixture(),
        p = await a.item();
      await a.post([p], {
        saleType: "installment",
        installmentDownPayment: 20000,
        installmentMonths: 2,
      });
      expect(await a.cash()).toBe(20000);
      expect(await a.sales.paymentSummary()).toMatchObject({
        collections: { total: 20000 },
        receivables: { total: 80000 },
      });
      const plan = () =>
        first("SELECT * FROM installments WHERE store_id=?", a.s);
      const installmentId = String((await plan()).id);
      const pay = {
        installmentId,
        paymentDate: day,
        amount: 40000,
        requestId: id(),
      };
      await Promise.allSettled([
        a.plans.addPayment(pay),
        a.plans.addPayment(pay),
      ]);
      expect(await a.cash()).toBe(60000);
      expect(Number((await plan()).remaining_amount)).toBe(40000);
      const finals = await Promise.allSettled([
        a.plans.addPayment({ ...pay, requestId: id() }),
        a.plans.addPayment({ ...pay, requestId: id() }),
      ]);
      expect(finals.filter(x => x.status === "fulfilled")).toHaveLength(1);
      expect(await a.cash()).toBe(100000);
      const result = await plan();
      expect(result.status).toBe("completed");
      expect(await a.sales.paymentSummary()).toMatchObject({
        collections: { total: 20000 },
        receivables: { total: 0 },
      });
      expect(result.next_payment_date).toBeNull();
      expect(Number(result.remaining_amount)).toBe(0);
      expect(
        Number(
          (
            await first(
              "SELECT sum(amount) total FROM installment_payments WHERE installment_id=?",
              installmentId
            )
          ).total
        )
      ).toBe(100000);
      expect((await a.journal()).length).toBeGreaterThanOrEqual(3);
    });
  }
  it("keeps closed-period balances intact and requires a documented reopening", async () => {
    const a = await fixture(),
      p = await a.item();
    const yesterday = addBusinessDays(day, -1);
    const sale = await a.post([p], { saleDate: yesterday });
    const closed = await a.accounting.periods.close({
      periodStart: yesterday,
      periodEnd: yesterday,
    });
    const before = await a.journal();
    const money = await a.cash();
    await expect(a.voidSale(sale.id)).rejects.toThrow();
    await expect(a.refund(sale.id, p.inventoryId, 100000)).rejects.toThrow();
    expect(await a.count(p.inventoryId)).toBe(0);
    expect(await a.cash()).toBe(money);
    expect(await a.journal()).toEqual(before);
    await expect(
      a.accounting.periods.reopen({ id: closed.id, reason: " " })
    ).rejects.toThrow();
    await a.accounting.periods.reopen({
      id: closed.id,
      reason: "Synthetic correction approved",
    });
    const voided = await a.voidSale(sale.id);
    expect(await a.count(p.inventoryId)).toBe(1);
    expect(await a.cash()).toBe(0);
    const events = await a.journal();
    expect(events).toHaveLength(2);
    expect(events[0]).toEqual(before[0]);
    expect(events[1]).toMatchObject({
      entry_date: day,
      entry_type: "sale_void",
      reference_id: voided.voidId,
    });
  });
  it("UTC transport maps midnight Baghdad on concurrent fresh sessions", async () => {
    const sessions = await Promise.all([
      pool.getConnection(),
      pool.getConnection(),
    ]);
    try {
      for (const session of sessions) {
        const [rows] = await session.query<RowDataPacket[]>(
          "SELECT @@session.time_zone AS tz,DATE_FORMAT(CONVERT_TZ('2026-12-31 21:00:00',@@session.time_zone,'+03:00'),'%Y-%m-%d') AS d"
        );
        expect(rows[0]).toMatchObject({ tz: "+00:00", d: "2027-01-01" });
      }
    } finally {
      sessions.forEach(s => s.destroy());
    }
  });
});
