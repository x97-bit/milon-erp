import { randomUUID } from "node:crypto";
import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  afterAll,
  beforeEach,
} from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";
import { businessDate } from "../shared/businessDate";
import { pair26DisposableMysql } from "./testSupport/pair26DisposableMysql";

const url = localTestDatabase(process.env.REPORTS_TEST_DATABASE_URL);
const target =
  url?.name === "milon_account_review_1216_test" &&
  new URL(url.url).hostname === "127.0.0.1" &&
  new URL(url.url).port === "3356"
    ? url
    : null;
const box = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_, k) => box.db[k] }),
  schema: await import("../drizzle/schema"),
  queryCache: {
    get: async () => undefined,
    set: async () => undefined,
    invalidate: async () => undefined,
  },
  CACHE_TTL: { SUBSCRIPTION: 60000 },
}));
vi.mock("./auth", () => ({
  isSessionActive: async () => true,
  credentialVersion: () => "fixture",
  credentialsMatch: (a: string, b: string) => a === b,
  logAuditEvent: async () => undefined,
}));
vi.mock("./_core/notification", () => ({ notifyOwner: async () => false }));
vi.mock("./notificationRouter", () => ({
  createStoreNotification: async () => undefined,
}));
const q = async (s: string, params: unknown[] = []) =>
  (await box.pool.query(s, params))[0] as any[];
const tables = [
  "maintenance_events",
  "maintenance_receivable_locks",
  "debt_payments",
  "debt_transactions",
  "cash_register_transactions",
  "journal_entries",
  "journal_sequences",
  "cash_register_sessions",
  "warranty_claims",
  "warranties",
  "external_maintenance",
  "sales",
  "debts",
  "audit_log",
  "store_members",
  "store_customers",
  "users",
  "stores",
];
let owned = false;
async function reset() {
  if (!owned) throw Error("Not a verified empty fixture");
  for (const t of tables) await q(`DELETE FROM ${t}`);
}
const context = (storeId = "lab-a") => ({
  req: { headers: {}, socket: { remoteAddress: "127.0.0.1" } } as any,
  res: {} as any,
  user: {
    userId: storeId + "-owner",
    storeId,
    role: "store_admin",
    credentialVersion: "fixture",
  } as any,
});
let repairs: (typeof import("./maintenanceRouter"))["externalMaintenanceRouter"];
let views: (typeof import("./customerViewRouter"))["customerViewRouter"];
let directory: (typeof import("./customerDirectoryRouter"))["customerDirectoryRouter"];
const api = () => repairs.createCaller(context());
const view = () => views.createCaller(context());
const person = { name: "زبون صناعي", phone: "07701234567" };
const pricing = {
  partSource: "manual" as const,
  partDescription: "قطعة",
  quantity: 1,
  partCharge: 30000,
  laborCharge: 20000,
  actualPartCost: null,
  actualLaborCost: 0,
};
let a: string, b: string, c: string;
const fields = (id: string | undefined) => ({
  customerName: person.name,
  customerPhone: person.phone,
  customerProfileId: id,
  deviceModel: "Device",
  issueDescription: "Sample",
});
const intake = (id: string | undefined) => ({
  ...fields(id),
  privacyAcknowledged: true as const,
  clientRequestId: randomUUID(),
  pricing,
});
async function complete(profile?: string) {
  const { record } = await api().simpleReceive(intake(profile));
  const id = record.id as string;
  await api().simpleStart({ id });
  await api().simpleComplete({ id });
  return id;
}
async function seed(
  id: string,
  profile: string | null,
  currency = "IQD",
  direction = "receivable",
  store = "lab-a",
) {
  await q(
    `INSERT INTO debts(id,store_id,user_id,customer_name,customer_phone,customer_profile_id,direction,currency,total_amount,paid_amount,remaining_amount,status) VALUES (?,?,?,?,?,?,?,?,20000,20000,0,'paid')`,
    [
      id,
      store,
      store + "-owner",
      person.name,
      person.phone,
      profile,
      direction,
      currency,
    ],
  );
}
describe.skipIf(!target)("Repair continuity / isolated MySQL", () => {
  beforeAll(async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
    vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
    const verifyScope = pair26DisposableMysql(target!);
    const mysql = await import("mysql2/promise");
    box.pool = mysql.createPool({ uri: target!.url, connectionLimit: 12 });
    const [scope] = await q("SELECT DATABASE() db,@@port port,@@datadir path,@@server_uuid uuid,@@innodb_flush_log_at_trx_commit durable");
    verifyScope(scope);
    for (const t of [...tables, "store_notifications"])
      expect(await q(`SELECT 1 FROM ${t} LIMIT 1`)).toEqual([]);
    owned = true;
    const { drizzle } = await import("drizzle-orm/mysql2");
    box.db = drizzle(box.pool, {
      schema: await import("../drizzle/schema"),
      mode: "default",
    });
    repairs = (await import("./maintenanceRouter")).externalMaintenanceRouter;
    views = (await import("./customerViewRouter")).customerViewRouter;
    directory = (await import("./customerDirectoryRouter"))
      .customerDirectoryRouter;
  }, 30000);
  beforeEach(async () => {
    await reset();
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0");
    await q(
      "INSERT INTO stores(id,name,owner_open_id,slug) VALUES ('lab-a','Fixture A','lab-a-owner','lab-a'),('lab-b','Fixture B','lab-b-owner','lab-b')",
    );
    await q(
      "INSERT INTO users(openId,store_id,role) VALUES ('lab-a-owner','lab-a','store_admin'),('lab-b-owner','lab-b','store_admin')",
    );
    await q(
      "INSERT INTO cash_register_sessions(id,store_id,opened_by,session_date,status) VALUES ('lab-till','lab-a','lab-a-owner',?,'open')",
      [businessDate()],
    );
    const dir = directory.createCaller(context());
    const body = { ...person, scope: "maintenance" as const };
    expect(
      (await dir.workflowAvailability({ scope: body.scope })).enabled,
    ).toBe(true);
    a = (await dir.create({ ...body, requestId: randomUUID() })).id;
    const review = await dir.identityReview(body);
    b = (
      await dir.create({
        ...body,
        requestId: randomUUID(),
        identityReviewVersion: review.version,
      })
    ).id;
    c = (
      await directory
        .createCaller(context("lab-b"))
        .create({ ...body, requestId: randomUUID() })
    ).id;
  });
  afterAll(async () => {
    try {
      if (owned) {
        await reset();
        for (const t of [...tables, "store_notifications"])
          expect(await q(`SELECT 1 FROM ${t} LIMIT 1`)).toEqual([]);
      }
    } finally {
      await box.pool?.end();
      vi.unstubAllEnvs();
    }
  });
  it("verifies store, snapshot and immutable retry even with identical names and phones", async () => {
    const input = { ...intake(a), customerPhone: undefined };
    const first = await api().simpleReceive(input);
    const id = first.record.id;
    expect(first.record.customerProfileId).toBe(a);
    expect(first.record.customerPhone).toBe(person.phone);
    await q("UPDATE store_customers SET name='Updated' WHERE id=?", [a]);
    expect((await api().simpleReceive(input)).alreadyReceived).toBe(true);
    await expect(
      api().simpleReceive({ ...input, customerProfileId: b }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(api().simpleReceive(intake(c))).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      api().simpleReceive({ ...intake(b), customerName: "Wrong" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      api().simpleUpdate({ ...fields(b), id }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      api().simpleUpdate({ ...fields(undefined), id, customerName: "Wrong" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await view().repairs({ id: b })).repairs).toHaveLength(0);
    expect((await view().repairs({ id: a })).repairs).toHaveLength(1);
    await expect(view().repairs({ id: c })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
  it("rejects an unrelated explicit account, reopens the paid IQD ledger once, and shows the same source in the statement", async () => {
    await seed("paid", a);
    await seed("usd", a, "USD");
    await seed("payable", a, "IQD", "payable");
    await seed("other", b);
    await seed("foreign", c, "IQD", "receivable", "lab-b");
    await seed("guest", null);
    const id = await complete(a);
    const input = {
      id,
      paymentMethod: "credit" as const,
      existingDebtId: "paid",
    };
    for (const existingDebtId of [
      "usd",
      "payable",
      "other",
      "foreign",
      "guest",
    ])
      await expect(
        api().deliver({ ...input, existingDebtId }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await q("SELECT id FROM debt_transactions")).toHaveLength(0);
    await Promise.all([api().deliver(input), api().deliver(input)]);
    await expect(
      api().deliver({ ...input, existingDebtId: "other" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(
      await q(
        "SELECT id,total_amount,paid_amount,remaining_amount FROM debts WHERE remaining_amount<>0",
      ),
    ).toEqual([
      {
        id: "paid",
        total_amount: "70000.00",
        paid_amount: "20000.00",
        remaining_amount: "50000.00",
      },
    ]);
    expect(
      await q(
        "SELECT debt_id,external_maintenance_id,amount FROM debt_transactions",
      ),
    ).toEqual([
      { debt_id: "paid", external_maintenance_id: id, amount: "50000.00" },
    ]);
    expect(await q("SELECT id FROM cash_register_transactions")).toHaveLength(
      0,
    );
    expect(
      (await view().repairs({ id: a, debtId: "paid" })).repairs,
    ).toMatchObject([{ id, debt: { id: "paid" } }]);
    const { loadProfileStatementDirectory } =
      await import("./customerStatementDirectory");
    expect(await loadProfileStatementDirectory("lab-a", a)).toMatchObject([
      { customerProfileId: a, openDebt: { IQD: 50000, USD: 0 } },
    ]);
  });
  it("separates two profiles and reuses one account across individual and grouped deliveries", async () => {
    const one = await complete(a),
      two = await complete(a),
      three = await complete(a),
      other = await complete(b);
    await api().deliver({ id: one, paymentMethod: "credit" });
    const groups = await api().customerAccounts.list({ limit: 25 });
    expect(groups.items).toHaveLength(2);
    const profileRows = await q(
      "SELECT id,public_code FROM store_customers WHERE store_id='lab-a'",
    );
    for (const { id, public_code } of profileRows) {
      expect(groups.items).toContainEqual(
        expect.objectContaining({
          customerKey: { kind: "profile", customerProfileId: id },
          profileCode: public_code,
        }),
      );
    }
    const selection = {
      customerKey: { kind: "profile" as const, customerProfileId: a },
      selectionMode: "selected" as const,
      maintenanceIds: [two, three],
      paymentMethod: "credit" as const,
      confirmSelectedRepairWithoutPhone: false,
    };
    await expect(
      api().customerAccounts.previewSettlement({
        ...selection,
        maintenanceIds: [two, other],
      }),
    ).rejects.toThrow();
    const preview = await api().customerAccounts.previewSettlement(selection);
    const input = {
      requestId: randomUUID(),
      previewRevision: preview.previewRevision,
      plan: preview.plan,
      confirmSelectedRepairWithoutPhone: false,
    };
    await api().customerAccounts.executeSettlement(input);
    await api().customerAccounts.executeSettlement(input);
    expect(
      await q("SELECT customer_profile_id,remaining_amount FROM debts"),
    ).toEqual([{ customer_profile_id: a, remaining_amount: "150000.00" }]);
    expect(
      await q("SELECT DISTINCT external_maintenance_id FROM debt_transactions"),
    ).toHaveLength(3);
    expect(await q("SELECT id FROM debt_transactions")).toHaveLength(3);
    expect((await view().repairs({ id: b })).repairs).toMatchObject([
      { id: other, status: "completed", debt: null },
    ]);
  });
  it("posts cash once without debt for a guest and blocks a parallel unassigned credit", async () => {
    const id = await complete();
    await expect(
      api().deliver({ id, paymentMethod: "credit" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await api().deliver({ id, paymentMethod: "cash" });
    await api().deliver({ id, paymentMethod: "cash" });
    for (const t of ["cash_register_transactions", "journal_entries"])
      expect(await q(`SELECT id FROM ${t}`)).toHaveLength(1);
    expect(await q("SELECT id FROM debts")).toHaveLength(0);
    expect((await view().repairs({ id: a })).repairs).toHaveLength(0);
  });
  it("allows explicit pre-completion assignment only and fails closed during degradation", async () => {
    const { record } = await api().simpleReceive(intake(undefined));
    const id = record.id;
    expect(
      (await api().simpleUpdate({ id, ...fields(a) })).record.customerProfileId,
    ).toBe(a);
    await api().simpleStart({ id });
    await api().simpleComplete({ id });
    await expect(
      api().simpleUpdate({ ...fields(b), id }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    await expect(
      api().deliver({ id, paymentMethod: "credit" }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(api().simpleReceive(intake(a))).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(await q("SELECT id FROM debts")).toHaveLength(0);
  });
  it("confirms ownership at credit delivery of a completed unassigned device without moving earlier debts", async () => {
    const id = await complete();
    const input = {
      id,
      paymentMethod: "credit" as const,
      customerProfileId: a,
    };
    await expect(
      api().deliver({ ...input, customerProfileId: c }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      api().deliver({ ...input, existingDebtId: "other" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await api().deliver(input);
    await api().deliver(input);
    await expect(
      api().deliver({ ...input, customerProfileId: b }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(
      await q("SELECT customer_profile_id FROM external_maintenance"),
    ).toEqual([{ customer_profile_id: a }]);
    expect(
      await q("SELECT customer_profile_id,remaining_amount FROM debts"),
    ).toEqual([{ customer_profile_id: a, remaining_amount: "50000.00" }]);
  });
  it("warns about a similar open historical record but never assigns or counts it", async () => {
    await seed("old-unassigned", null);
    expect((await view().summary({ id: a })).possibleUnlinkedDebt).toBe(false);
    await q(
      "UPDATE debts SET paid_amount=0,remaining_amount=20000,status='active' WHERE id='old-unassigned'",
    );
    const summary = await view().summary({ id: a });
    expect(summary.possibleUnlinkedDebt).toBe(true);
    expect(summary.debts).toEqual([]);
    expect(summary.debtAccounts).toEqual([]);
    expect((await view().balance({ id: a })).remaining).toBe(0);
    expect(await q("SELECT customer_profile_id FROM debts")).toEqual([
      { customer_profile_id: null },
    ]);
  });
  it("inherits an approved warranty repair from the verified posted sale only and does not publish its profile", async () => {
    const date = businessDate();
    await q(
      "INSERT INTO sales(id,store_id,invoiceNumber,saleDate,sellerName,customerName,customerPhone,customer_profile_id,status) VALUES ('lab-sale','lab-a','LAB-1',?,'Staff',?,?,?,'posted')",
      [date, person.name, person.phone, a],
    );
    await q(
      "INSERT INTO warranties(id,store_id,sale_id,warranty_number,start_date,end_date,device_name,customer_name,customer_phone) VALUES ('lab-w','lab-a','lab-sale','LAB-W',?,?,'Device','Wrong',?)",
      [date, date, person.phone],
    );
    await q(
      "INSERT INTO warranty_claims(id,store_id,claim_date,claim_number,warranty_id,problem_category,problem_description) VALUES ('lab-claim','lab-a',?,'LAB-C','lab-w','screen','Sample')",
      [date],
    );
    const warranty = (
      await import("./warrantyRouter")
    ).warrantyRouter.createCaller(context());
    const approve = () =>
      warranty.updateClaim({ id: "lab-claim", decision: "approved" });
    await expect(approve()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await q("SELECT id FROM external_maintenance")).toHaveLength(0);
    await q("UPDATE warranties SET customer_name=? WHERE id=?", [
      person.name,
      "lab-w",
    ]);
    const approval = await approve();
    expect(
      await q("SELECT customer_profile_id FROM external_maintenance"),
    ).toEqual([{ customer_profile_id: a }]);
    expect((await view().repairs({ id: a })).repairs).toMatchObject([
      { id: approval.maintenanceId },
    ]);
    expect((await view().repairs({ id: b })).repairs).toHaveLength(0);
    const { buildPublicMaintenanceView } =
      await import("./maintenanceTracking");
    const [repair] = await box.db
      .select()
      .from((await import("../drizzle/schema")).externalMaintenance);
    expect(
      JSON.stringify(
        buildPublicMaintenanceView({ repair, estimate: null, events: [] }),
      ),
    ).not.toContain(a);
  });
  it("keeps concurrent repair charges and a single full collection on the manual receivable", async () => {
    const ledger = (await import("./debtRouter")).debtRouter.createCaller(
      context(),
    );
    const initial = {
      customerProfileId: a,
      customerName: person.name,
      customerPhone: person.phone,
      totalAmount: 20000,
      currency: "IQD" as const,
      direction: "receivable" as const,
    };
    const { id } = await ledger.create(initial);
    const one = await complete(a),
      two = await complete(a);
    await Promise.all(
      [one, two].map((repairId) =>
        api().deliver({ id: repairId, paymentMethod: "credit" }),
      ),
    );
    expect(await q("SELECT id,remaining_amount FROM debts")).toEqual([
      { id, remaining_amount: "120000.00" },
    ]);
    expect((await view().balance({ id: a })).remaining).toBe(120000);
    const pay = {
      debtId: id,
      customerProfileId: a,
      amount: 120000,
      paymentDate: businessDate(),
      paymentMethod: "cash",
    };
    await expect(
      ledger.recordPayment({ ...pay, customerProfileId: b }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const attempts = await Promise.allSettled([
      ledger.recordPayment(pay),
      ledger.recordPayment(pay),
    ]);
    expect(
      attempts.filter((attempt) => attempt.status === "fulfilled"),
    ).toHaveLength(1);
    expect(await q("SELECT id,status,remaining_amount FROM debts")).toEqual([
      { id, status: "paid", remaining_amount: "0.00" },
    ]);
    const payments = await q("SELECT id, debt_id, amount FROM debt_payments");
    expect(payments).toHaveLength(1);
    expect(payments[0].debt_id).toBe(id);
    expect(Number(payments[0].amount)).toBe(120000);
    expect(
      await q(
        "SELECT reference_type, reference_id, direction, amount_iqd FROM cash_register_transactions",
      ),
    ).toEqual([
      {
        reference_type: "debt_payment",
        reference_id: payments[0].id,
        direction: "in",
        amount_iqd: 120000,
      },
    ]);
    // A credit handover records a zero-value trace. Only collection moves cash.
    const entries = await q(
      "SELECT reference_type,reference_id,debit_amount_iqd,credit_amount_iqd FROM journal_entries",
    );
    expect(entries).toHaveLength(3);
    expect(entries).toEqual(
      expect.arrayContaining([
        ...[one, two].map((reference_id) => ({
          reference_type: "external_maintenance",
          reference_id,
          debit_amount_iqd: 0,
          credit_amount_iqd: 0,
        })),
        {
          reference_type: "debt_payment",
          reference_id: payments[0].id,
          debit_amount_iqd: 120000,
          credit_amount_iqd: 0,
        },
      ]),
    );
    expect((await view().balance({ id: a })).remaining).toBe(0);
    await expect(ledger.create(initial)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });
});
