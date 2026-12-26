import { randomUUID as key } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { RowDataPacket } from "mysql2";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";
import { businessDate, addBusinessDays } from "../shared/businessDate";
import type { TRPCContext } from "./trpc";
import { createUnifiedDry } from "./unifiedDry";
import { readFileSync } from "node:fs";
import { pair26DisposableMysql } from "./testSupport/pair26DisposableMysql";
const u = new URL(assertDatabaseIntegrationEnvironment());
if (
  u.host !== "127.0.0.1:3306" ||
  !/^\/milon_rc[a-f0-9]{12}_test$/.test(u.pathname) ||
  u.search ||
  u.hash ||
  process.env.NODE_ENV !== "test"
)
  throw Error("local synthetic only");
vi.stubEnv("MILON_UNIFIED_PARTIES", "1");
vi.mock("./notificationRouter", () => ({
  createStoreNotification: async () => undefined,
}));
vi.mock("./auth", async original => ({
  ...(await original<typeof import("./auth")>()),
  logAuditEvent: async () => undefined,
}));
const { pool } = await import("./db");
const { partyDirectoryRouter } = await import("./partyDirectory");
const { unifiedRouter } = await import("./unifiedRouter");
const { partyBrowseRouter } = await import("./partyBrowse");
const { partyVouchersRouter } = await import("./partyVouchers");
const { debtRouter } = await import("./debtRouter");
const { salesRouter } = await import("./salesRouter");
const { deliveryRouter } = await import("./deliveryRouter");
const sql = async (text: string, ...params: (string | number)[]) =>
  (await pool.query<RowDataPacket[]>(text, params))[0];
const one = async (text: string, ...params: (string | number)[]) =>
  (await sql(text, ...params))[0];
const a = key(),
  b = key(),
  day = businessDate(),
  past = addBusinessDays(day, -30);
function actor(s: string, role = "store_admin") {
  const c = {
    req: {},
    res: {},
    user: { role, userId: s, storeId: s, name: "Synthetic" },
  } as unknown as TRPCContext;
  return {
    sales: salesRouter.createCaller(c),
    p: partyDirectoryRouter.createCaller(c),
    u: unifiedRouter.createCaller(c),
    v: partyVouchersRouter.createCaller(c),
    d: debtRouter.createCaller(c),
    l: deliveryRouter.createCaller(c),
    browse: partyBrowseRouter.createCaller(c),
  };
}
const { u: api, p, v, d, l, browse } = actor(a),
  other = actor(b);
const newParty = (name: string, company = false) => ({
  name,
  kind: company ? ("company" as const) : ("person" as const),
  category: "test",
  requestId: key(),
});
const info = {
  ...newParty("أحمد تجريبي"),
  phone: "07700000000",
  email: "a@example.test",
  secondaryPhone: "07800000000",
};
let id: string, cid: string, sid: string, co: string, ship: string;
const debt = key(),
  sale = key(),
  repair = key();
const add = (
  id: string,
  role: "customer" | "supplier" | "delivery",
  version: number
) => ({ id, role, version, confirmed: true as const, requestId: key() });
const cash = async () =>
  Number(
    (
      await one(
        "SELECT COALESCE(SUM(IF(direction='in',amount_iqd,-amount_iqd)),0) n FROM cash_register_transactions WHERE store_id=?",
        a
      )
    ).n
  );
const stats = async () =>
  Promise.all(
    [
      "sales",
      "external_maintenance",
      "debts",
      "suppliers",
      "inventory",
      "installments",
      "cash_register_transactions",
      "journal_entries",
      "xm_party_vouchers",
      "delivery_companies",
      "delivery_transactions",
    ].map(async t => [
      t,
      (await one(`SELECT COUNT(*) n FROM ${t} WHERE store_id=?`, a)).n,
    ])
  );
beforeAll(async () => {
  const verifyScope = pair26DisposableMysql({ url: u.href, name: u.pathname.slice(1) });
  verifyScope(await one("SELECT DATABASE() db,@@port port,@@datadir path,@@server_uuid uuid,@@innodb_flush_log_at_trx_commit durable"));
  // The base bootstrap retains V1 columns. This opt-in V2 lab applies the
  // actual nullable migration, only after proving disposable scope.
  const columns = await sql("SELECT column_name name FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='xm_parties' AND column_name IN ('secondary_phone','email') ORDER BY column_name");
  if (columns.length === 0) {
    const migration = readFileSync(new URL("../drizzle/unifiedIdentity.sql", import.meta.url), "utf8").replace(/^\s*--.*$/gm, "").trim();
    expect(migration).toBe("ALTER TABLE xm_parties ADD COLUMN secondary_phone VARCHAR(32) NULL, ADD COLUMN email VARCHAR(254) NULL;");
    await sql(migration);
  }
  expect(await sql("SELECT column_name name,is_nullable nullable FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='xm_parties' AND column_name IN ('secondary_phone','email') ORDER BY column_name")).toEqual([{ name: "email", nullable: "YES" }, { name: "secondary_phone", nullable: "YES" }]);
  for (const s of [a, b])
    await sql(
      "INSERT INTO stores(id,name,slug,owner_open_id) VALUES(?,?,?,?)",
      s,
      s,
      s,
      s
    );
  await sql(
    "INSERT INTO cash_register_sessions(id,store_id,opened_by,session_date,status) VALUES(?,?,?,?,'open')",
    key(),
    a,
    a,
    day
  );
  id = (await p.create(info)).id;
  cid = (await api.addRole(add(id, "customer", 1))).sourceKey.slice(9);
  sid = (await api.addRole(add(id, "supplier", 2))).sourceKey.slice(9);
  co = (await p.create(newParty("شركة اختبار", true))).id;
  ship = (await l.createCompany({ name: "شركة نقل تجريبية" })).id;
  await sql(
    "INSERT INTO sales(id,store_id,sellerName,customerName,saleDate,invoiceNumber,totalPriceDinar,customer_profile_id,sale_type,linked_debt_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
    sale,
    a,
    "Lab",
    "اسم تاريخي",
    past,
    key().slice(0, 12),
    50000,
    cid,
    "credit",
    debt
  );
  await sql(
    "INSERT INTO external_maintenance(id,store_id,customer_name,device_model,received_date,customer_profile_id) VALUES(?,?,?,?,?,?)",
    repair,
    a,
    "اسم تاريخي",
    "synthetic",
    past,
    cid
  );
  await sql(
    "INSERT INTO debts(id,store_id,customer_name,customer_profile_id,total_amount,remaining_amount,due_date) VALUES(?,?,?,?,150000,150000,?)",
    debt,
    a,
    "اسم تاريخي",
    cid,
    past
  );
  await sql(
    "INSERT INTO debt_transactions(id,debt_id,amount,transaction_date,sale_id) VALUES(?,?,50000,?,?)",
    key(),
    debt,
    past,
    sale
  );
  await sql(
    "INSERT INTO debt_transactions(id,debt_id,amount,transaction_date,external_maintenance_id) VALUES(?,?,100000,?,?)",
    key(),
    debt,
    past,
    repair
  );
  await sql(
    "INSERT INTO debts(id,store_id,customer_name,customer_profile_id,total_amount,remaining_amount,currency) VALUES(?,?,?,?,1.25,1.25,'USD')",
    key(),
    a,
    "اسم تاريخي",
    cid
  );
  await sql(
    "UPDATE suppliers SET balance_iqd=25000 WHERE id=? AND store_id=?",
    sid,
    a
  );
  await sql(
    "INSERT INTO supplier_purchases(id,store_id,supplier_id,purchase_date,name,price_original,purchase_currency,quantity) VALUES(?,?,?,?,?,25000,'IQD',1)",
    key(),
    a,
    sid,
    past,
    "Lab"
  );
});
afterAll(async () => {
  await pool.end();
  vi.unstubAllEnvs();
});
it("01,08: store-scoped replay, one multi-role identity and unchanged snapshots", async () => {
  expect((await p.create(info)).id).toBe(id);
  await expect(p.create({ ...info, name: "Other" })).rejects.toThrow();
  const profile = await api.byId({ id });
  expect(profile.links.map(x => x.role).sort()).toEqual([
    "customer",
    "supplier",
  ]);
  expect(
    (await one("SELECT email,secondary_phone FROM xm_parties WHERE id=?", id))
      .email
  ).toBe(info.email);
  expect(
    (await api.search({ q: "احمد", role: "supplier" })).items.map(x => x.id)
  ).toEqual([id]);
  expect((await api.search({ q: "07800000000" })).items[0].id).toBe(id);
  expect((await api.sources({ role: "supplier", q: sid })).items[0].owner).toBe(
    id
  );
  expect(
    (await one("SELECT customerName FROM sales WHERE id=?", sale)).customerName
  ).toBe("اسم تاريخي");
});
it("02,03,04,15,16: sale & maintenance references only, one claim, two directions and separate currency", async () => {
  const r = await api.statement({ id });
  expect(r.lines.some(x => x.sourceId === sale && x.side === null)).toBe(true);
  expect(r.lines.some(x => x.sourceId === repair && x.side === null)).toBe(
    true
  );
  expect(r.totals.find(t => t.currency === "IQD")).toMatchObject({
    receivable: "150000.00",
    payable: "25000.00",
    net: "125000.00",
    late: "150000.00",
  });
  expect(r.totals.find(t => t.currency === "USD")?.receivable).toBe("1.25");
  expect(r.incomplete).toBe(true);
});
it("07: shared name and phone require a second explicit decision, never merge", async () => {
  const copy = { ...info, requestId: key() };
  await expect(p.create(copy)).rejects.toThrow("IDENTITY_REVIEW_REQUIRED");
  await expect(
    p.create({
      ...newParty("اسم مختلف للهاتف البديل"),
      phone: info.secondaryPhone,
    })
  ).rejects.toThrow("IDENTITY_REVIEW_REQUIRED");
  const check = await p.check({
    name: copy.name,
    phone: copy.phone,
    secondaryPhone: copy.secondaryPhone,
  });
  const second = await p.create({ ...copy, review: check.version });
  expect(second.id).not.toBe(id);
  expect((await api.byId({ id: second.id })).links).toEqual([]);
});
it("11,12: cross-store and missing accounting permission fail closed", async () => {
  await expect(other.u.statement({ id })).rejects.toThrow();
  expect((await other.u.search({ q: info.name })).items).toEqual([]);
  const foreign = await other.p.create(newParty("شركة ب", true));
  await expect(
    other.p.link({
      id: foreign.id,
      version: 1,
      sourceKey: "delivery:" + ship,
      expectedName: "شركة نقل تجريبية",
      confirmed: true,
    })
  ).rejects.toThrow();
  await expect(actor(b, "user").u.byId({ id })).rejects.toThrow();
});
it("same-store limited role cannot read accounting or mutate links and vouchers", async () => {
  const limited = actor(a, "user");
  const dry = createUnifiedDry(pool, a),
    before = await dry.financial(),
    links = await dry.linkOwnership();
  await expect(limited.u.byId({ id })).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(limited.u.statement({ id })).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(limited.u.addRole(add(id, "delivery", 3))).rejects.toMatchObject(
    { code: "FORBIDDEN" }
  );
  await expect(
    limited.p.unlink({
      id,
      version: 3,
      sourceKey: "supplier:" + sid,
      confirmed: true,
    })
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    limited.v.create({
      partyKey: "party:" + id,
      idempotencyKey: key(),
      effectiveDate: day,
      description: "denied synthetic receipt",
      amount: "1",
      direction: "in",
      currency: "IQD",
    })
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(await dry.financial()).toEqual(before);
  expect(await dry.linkOwnership()).toBe(links);
});
it("09,19: identical links serialize once; old directory retains only one card", async () => {
  const input = {
    id: co,
    version: 1,
    sourceKey: "delivery:" + ship,
    expectedName: "شركة نقل تجريبية",
    confirmed: true as const,
  };
  const before = await stats();
  const both = await Promise.all([p.link(input), p.link(input)]);
  expect(both[0].id).toBe(both[1].id);
  expect((await api.byId({ id: co })).links).toHaveLength(1);
  expect(await stats()).toEqual(before);
  const found = await browse.list({ filter: "delivery", q: "", offset: 0 });
  expect(found.items.map(x => x.key)).toEqual(["party:" + co]);
  await expect(l.createCompany({ name: "شركة نقل تجريبية" })).rejects.toThrow();
});
it("18: two parties racing for a single source cannot take it twice", async () => {
  const source = await l.createCompany({ name: "نقل للتزامن" });
  const x = await p.create(newParty("ألف", true)),
    y = await p.create(newParty("باء", true));
  const race = await Promise.allSettled(
    [x, y].map(t =>
      p.link({
        id: t.id,
        version: 1,
        expectedName: "نقل للتزامن",
        sourceKey: "delivery:" + source.id,
        confirmed: true,
      })
    )
  );
  expect(race.filter(r => r.status === "fulfilled")).toHaveLength(1);
  expect(
    Number(
      (
        await one(
          "SELECT COUNT(*) n FROM xm_party_links WHERE store_id=? AND source_key=?",
          a,
          "delivery:" + source.id
        )
      ).n
    )
  ).toBe(1);
});
it("same add-role request from two connections replays once, mismatch aborts", async () => {
  const t = await p.create(newParty("حساب تجريبي إضافي", true));
  const request = add(t.id, "delivery", 1);
  const [x, y] = await Promise.all([
    api.addRole(request),
    api.addRole(request),
  ]);
  expect(x).toEqual(y);
  await expect(api.addRole({ ...request, role: "supplier" })).rejects.toThrow();
  expect((await api.byId({ id: t.id })).links).toHaveLength(1);
});
it("05: actual independent voucher with replay, conflict and reversal never changes the debt", async () => {
  const input = {
    partyKey: "party:" + id,
    idempotencyKey: key(),
    effectiveDate: day,
    description: "synthetic receipt",
    amount: "70000",
    direction: "in" as const,
    currency: "IQD" as const,
  };
  const initial = await cash();
  const receipt = await v.create(input);
  await v.create(input);
  await expect(v.create({ ...input, amount: "70001" })).rejects.toThrow();
  expect(await cash()).toBe(initial + 70000);
  const r = await api.statement({ id, section: "voucher" });
  expect(r.total).toBe(1);
  expect(r.totals.find(t => t.currency === "IQD")?.receivable).toBe(
    "150000.00"
  );
  const reversal = {
    partyKey: input.partyKey,
    voucherId: receipt.voucher.id,
    effectiveDate: day,
    reason: "synthetic reversal",
    idempotencyKey: key(),
  };
  await v.reverse(reversal);
  await v.reverse(reversal);
  expect(await cash()).toBe(initial);
  expect(
    (await api.statement({ id, section: "voucher" })).lines.filter(
      x => x.reversalOf
    )
  ).toHaveLength(1);
});
it("06,23: actual collection affects cash once, period excludes later payment and current balance stays explicit", async () => {
  const late = await api.statement({ id, view: "late", currency: "IQD" });
  expect(late.total).toBe(1);
  expect(late.lines[0].lateDays).toBe(30);
  const before = await cash();
  await d.recordPayment({
    debtId: debt,
    customerProfileId: cid,
    amount: 70000,
    paymentDate: day,
  });
  expect(await cash()).toBe(before + 70000);
  const r = await api.statement({ id, from: past, to: past });
  expect(r.lines.every(x => x.date === past)).toBe(true);
  expect(r.totals.find(t => t.currency === "IQD")?.receivable).toBe("80000.00");
  expect(
    (
      await api.statement({
        id,
        view: "payments",
        currency: "IQD",
        section: "debt",
      })
    ).total
  ).toBe(1);
});
it("17,22: old period, return, settlement, reversal, 2001 equal legitimate transactions", async () => {
  await sql(
    "INSERT INTO delivery_transactions(id,store_id,delivery_company_id,transaction_type,transaction_date,amount_dinar,sale_id) VALUES(?,?,?,?,?,?,?)",
    key(),
    a,
    ship,
    "return",
    past,
    -1,
    key()
  );
  for (let i = 0; i < 2001; i += 250) {
    const data = Array.from({ length: Math.min(250, 2001 - i) }, () => [
      key(),
      a,
      ship,
      "sale",
      day,
      1,
      key(),
    ]);
    await pool.query(
      "INSERT INTO delivery_transactions(id,store_id,delivery_company_id,transaction_type,transaction_date,amount_dinar,sale_id) VALUES ?",
      [data]
    );
  }
  await sql(
    "UPDATE delivery_companies SET pending_balance_dinar=2000 WHERE store_id=? AND id=?",
    a,
    ship
  );
  const settlement = await l.recordSettlement({
    companyId: ship,
    amountDinar: 1000,
    direction: "in",
    settlementDate: day,
  });
  await l.voidSettlement({
    id: settlement.id,
    reason: "synthetic test",
    reversalDate: day,
  });
  const start = performance.now();
  const r = await api.statement({ id: co, section: "delivery", limit: 30 });
  console.log(
    "delivery page ms",
    Math.round(performance.now() - start),
    "records",
    r.total
  );
  expect(r.total).toBe(2006);
  const all = await api.statement({ id: co, section: "delivery", fullExport: true });
  expect(all.fullExport).toBe(true);
  expect(all.total).toBe(2006);
  expect(all.lines).toHaveLength(2006);
  expect(all.totals).toEqual(r.totals);
  expect(all.deliveryPeriod).toEqual(r.deliveryPeriod);
  expect(r.lines).toHaveLength(30);
  expect(r.totals[0]).toMatchObject({
    receivable: "2000.00",
    incomplete: false,
  });
  const old = await api.statement({ id: co, from: past, to: past });
  expect(old.total).toBe(1);
  expect(old.lines[0].amount).toBe("-1.00");
  expect(r.deliveryPeriod).toEqual([{ currency: "IQD", net: "2000.00" }]);
  expect(old.deliveryPeriod).toEqual([{ currency: "IQD", net: "-1.00" }]);
  expect(
    (await api.statement({ id: co, q: "delivery_settlement_reversal" })).total
  ).toBe(1);
});
it("13,14: posted guest, registered direct and installment sale have distinct evidence and no duplicate balance", async () => {
  const inventoryId = key();
  await sql(
    "INSERT INTO inventory(id,store_id,name,product_type,sale_price_dinar,quantity) VALUES(?,?,?,'accessory',100000,8)",
    inventoryId,
    a,
    inventoryId
  );
  const item = {
    inventoryId,
    name: inventoryId,
    productType: "accessory" as const,
    quantity: 1,
    priceDinar: 100000,
  };
  const count = async () =>
    Number(
      (await one("SELECT COUNT(*) n FROM store_customers WHERE store_id=?", a))
        .n
    );
  const prior = await count(),
    initial = await cash();
  const base = { sellerName: "Lab", saleDate: day, items: [item] };
  const sales = actor(a).sales;
  const guest = await sales.create({
    ...base,
    customerName: "",
    guest: true,
    requestId: key(),
  });
  expect(await count()).toBe(prior);
  expect(
    (
      await one(
        "SELECT sale_id FROM customer_guest_sales WHERE store_id=? AND sale_id=?",
        a,
        guest.id
      )
    ).sale_id
  ).toBe(guest.id);
  const data = {
    ...base,
    customerName: info.name,
    customerPhone: info.phone,
    customerProfileId: cid,
    requestId: key(),
  };
  const direct = await sales.create(data);
  expect((await sales.create(data)).id).toBe(direct.id);
  expect(await cash()).toBe(initial + 200000);
  const plan = await sales.create({
    ...data,
    requestId: key(),
    saleType: "installment",
    installmentMonths: 2,
    installmentDownPayment: 20000,
  });
  expect(await cash()).toBe(initial + 220000);
  expect(await count()).toBe(prior);
  expect(
    (
      await one(
        "SELECT quantity FROM inventory WHERE store_id=? AND id=?",
        a,
        inventoryId
      )
    ).quantity
  ).toBe(5);
  const report = await api.statement({ id, section: "sale", currency: "IQD" });
  expect(report.lines.filter(row => row.sourceId === direct.id)).toHaveLength(
    1
  );
  expect(report.lines.filter(row => row.sourceId === plan.id)).toHaveLength(1);
  expect(report.lines.some(row => row.sourceId === guest.id)).toBe(false);
  expect(report.totals.find(t => t.currency === "IQD")).toMatchObject({
    contracts: "80000.00",
    receivable: "160000.00",
  });
});
it("08: a real party rename keeps the old sale snapshot and its profile", async () => {
  const name = "الاسم الجديد للاختبار";
  const check = await p.check({ name, phone: info.phone, except: id });
  await p.edit({
    id,
    name,
    phone: info.phone,
    category: "test",
    kind: "person",
    version: (await api.byId({ id })).version,
    review: check.version,
  });
  const r = await api.statement({ id, section: "sale" });
  expect(r.party.name).toBe(name);
  expect(r.lines.find(line => line.sourceId === sale)?.label).toContain(
    "اسم تاريخي"
  );
  expect(
    await one(
      "SELECT customerName,customer_profile_id FROM sales WHERE store_id=? AND id=?",
      a,
      sale
    )
  ).toMatchObject({ customerName: "اسم تاريخي", customer_profile_id: cid });
});
it("dry-run: exact financial rows and original references survive unlink and restoration", async () => {
  const dry = createUnifiedDry(pool, a);
  const before = await dry.financial(),
    inventoryBefore = await dry.linkInventory(),
    ownershipBefore = await dry.linkOwnership();
  expect(inventoryBefore.roleConflicts).toBe(0);
  expect(before.cash_register_transactions.amounts.IQD.signedFlow).toBe(
    String(await cash())
  );
  expect(before.debt_payments.amounts.IQD.amount).toBe("70000.00");
  expect(before.inventory.quantities.quantity).toBe("5");
  expect(before.installments.amounts.IQD.remaining_amount).toBe("80000.00");
  const temporaryRestore = await dry.restoreSnapshotToTemporaryTable();
  expect(temporaryRestore.exact).toBe(true);
  expect(temporaryRestore.restoredCount).toBe(inventoryBefore.linkedRecords);
  expect(temporaryRestore.restoredHash).toBe(temporaryRestore.originalHash);
  const version = async () =>
    Number(
      (
        await one(
          "SELECT version FROM xm_parties WHERE store_id=? AND id=?",
          a,
          co
        )
      ).version
    );
  await p.unlink({
    id: co,
    version: await version(),
    sourceKey: "delivery:" + ship,
    confirmed: true,
  });
  let unlinked: Awaited<ReturnType<typeof dry.financial>>;
  let inventoryUnlinked: Awaited<ReturnType<typeof dry.linkInventory>>;
  try {
    unlinked = await dry.financial();
    inventoryUnlinked = await dry.linkInventory();
  } finally {
    await p.link({
      id: co,
      version: await version(),
      sourceKey: "delivery:" + ship,
      expectedName: "شركة نقل تجريبية",
      confirmed: true,
    });
  }
  const restored = await dry.financial(),
    inventoryRestored = await dry.linkInventory(),
    ownershipRestored = await dry.linkOwnership();
  const checks = {
    financialUnlinked: JSON.stringify(before) === JSON.stringify(unlinked),
    financialRestored: JSON.stringify(before) === JSON.stringify(restored),
    ownershipRestored: ownershipBefore === ownershipRestored,
    roleConflicts: inventoryRestored.roleConflicts,
  };
  await dry.evidence({
    checks,
    before,
    unlinked,
    restored,
    inventoryBefore,
    inventoryUnlinked,
    inventoryRestored,
    temporaryRestore,
    limitations: [
      "Synthetic local store only; not production evidence.",
      "Empty synthetic categories prove no changes but not nonzero accounting behavior.",
      "Currency-less legacy amounts are explicitly UNSPECIFIED; no currency is inferred.",
      "Temporary restoration is verified without applying SQL restoration to live links; actual link restoration uses the authorized API.",
    ],
  });
  expect(unlinked).toEqual(before);
  expect(restored).toEqual(before);
  expect(ownershipRestored).toBe(ownershipBefore);
  expect(inventoryUnlinked.roleConflicts).toBe(0);
  expect(inventoryRestored.roleConflicts).toBe(0);
  expect(inventoryUnlinked.linkedRecords).toBe(
    inventoryBefore.linkedRecords - 1
  );
  expect(inventoryUnlinked.roles.delivery.unlinked).toBe(
    inventoryBefore.roles.delivery.unlinked + 1
  );
  expect(inventoryRestored).toEqual(inventoryBefore);
});
it("10,24: reads and unlink never rewrite working balances or historical records", async () => {
  const before = await stats();
  const balance = await cash();
  await api.search({ q: "test" });
  await api.statement({ id });
  await api.sources({ role: "supplier", q: "" });
  const version = Number(
    (
      await one(
        "SELECT version FROM xm_parties WHERE store_id=? AND id=?",
        a,
        co
      )
    ).version
  );
  await p.unlink({
    id: co,
    version,
    sourceKey: "delivery:" + ship,
    confirmed: true,
  });
  expect((await api.byId({ id: co })).links).toEqual([]);
  expect(await stats()).toEqual(before);
  expect(await cash()).toBe(balance);
  expect(
    (
      await one(
        "SELECT pending_balance_dinar n FROM delivery_companies WHERE id=?",
        ship
      )
    ).n
  ).toBe(2000);
});
it("20: disable without destroying the links or the legacy directory", async () => {
  vi.stubEnv("MILON_UNIFIED_PARTIES", "0");
  try {
    expect((await api.capabilities()).enabled).toBe(false);
    await expect(api.statement({ id })).rejects.toThrow();
    expect((await p.check({ name: info.name })).items.length).toBeGreaterThan(
      0
    );
  } finally {
    vi.stubEnv("MILON_UNIFIED_PARTIES", "1");
  }
  expect((await api.byId({ id })).links).toHaveLength(2);
});

it("V1 compatible read: legacy shapes only, proof, review, no extended writes", async () => {
  vi.stubEnv("MILON_UNIFIED_PARTIES", "read");
  try {
    expect(await api.capabilities()).toMatchObject({ enabled:true, write:false, roles:[] });
    expect((await p.preferences()).unified).toMatchObject({ enabled:true, write:false });
    const result = await api.statement({id});
    expect(result).toMatchObject({email:null,secondaryPhone:null});
    expect((await api.search({q:"07800000000"})).items.some(row => row.id===id)).toBe(false);
    expect((await api.search({q:"07700000000"})).items.some(row => row.id===id)).toBe(true);
    for(const section of ["similar","customer","supplier","debt"] as const) {
      const page = await api.review({section, limit:2});
      expect(page.counts[section]).toBeGreaterThanOrEqual(0);
      expect(page.items.length).toBeLessThanOrEqual(2);
    }
    const ledger = await api.history({id,debtId:debt,from:day,to:day});
    expect(ledger).toMatchObject({complete:true,opening:"150000.00",closing:"80000.00",period:{payments:"70000.00"}});
    await expect(other.u.history({id,debtId:debt})).rejects.toThrow();
    await expect(api.addRole({id,role:"delivery",version:result.party.version,confirmed:true,requestId:key()})).rejects.toThrow();
    await expect(p.check({name:info.name,secondaryPhone:info.secondaryPhone})).rejects.toThrow();
  } finally {vi.stubEnv("MILON_UNIFIED_PARTIES","1");}
});
it("delivery update checks changed identities, scoped and serialized with create", async () => {
  const one = await l.createCompany({name:"نقل سريع خاص",phone:"07701111111"});
  const two = await l.createCompany({name:"شركة مختلفة",phone:"07801111111"});
  await expect(l.updateCompany({id:two.id,phone:"+9647701111111"})).rejects.toMatchObject({code:"CONFLICT"});
  await expect(l.updateCompany({id:two.id,name:"نقل سريع خاص"})).rejects.toMatchObject({code:"CONFLICT"});
  await expect(other.l.updateCompany({id:one.id,name:"cross-store"})).rejects.toThrow();
  expect(await l.updateCompany({id:one.id,name:"نقل سريع خاص",notes:"unrelated"})).toEqual({success:true});
  const results=await Promise.allSettled([l.updateCompany({id:one.id,phone:"07702222222"}),l.createCompany({name:"نقل بالتزامن",phone:"07702222222"})]);
  expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
  expect(results.filter(r=>r.status==="rejected")).toHaveLength(1);
});
