import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

/**
 * REAL SQL, synthetic-only. No application DATABASE_URL, dotenv, migration,
 * service startup, deployment, external calls, or database reset.
 * Run from source with a clean environment (never source an existing .env):
 * env -i PATH="$PATH" HOME=/home/ubuntu LANG=C.UTF-8 TZ=Asia/Baghdad CI=1 \
 *   NODE_ENV=test PROFILED_SALE_RUN=1 \
 *   PROFILED_SALE_TEST_DATABASE_URL='mysql://xm_profile_lab:<LAB_REMOVED>@127.0.0.1:3349/xm_profile_20261211_test' \
 *   node node_modules/vitest/vitest.mjs run server/customerJourney.integration.ts \
 *   --config vitest.integration.config.ts --maxWorkers=1 --no-file-parallelism
 *
 * ONLY the DB wiring/cache/metrics and non-financial audit/notification sinks
 * are replaced. Drizzle transactions, MySQL row locks, permissions, store
 * ownership, till, accounting period, journal, inventory and money math are real.
 * Router-generated IDs are intentionally untouched; every generated row belongs
 * to this run's exact pos-v2-* store bucket or its debt/sale children.
 */
function assertSyntheticTarget(environment: NodeJS.ProcessEnv): string {
  if (
    environment.PROFILED_SALE_RUN !== "1" ||
    environment.NODE_ENV !== "test"
  ) {
    throw new Error(
      "Requires PROFILED_SALE_RUN=1 and NODE_ENV=test in a clean environment.",
    );
  }
  const forbidden = Object.keys(environment).filter(
    (key) =>
      key !== "PROFILED_SALE_TEST_DATABASE_URL" &&
      /^(DATABASE_URL|REPORTS_TEST_DATABASE_URL|MYSQL.*|DB_HOST|DB_PORT|DB_NAME|DB_USER|DB_PASSWORD|REDIS.*|BUILT_IN_FORGE.*|AWS_.*|S3_.*|SMTP_.*|PLATFORM_.*|JWT_SECRET)$/.test(
        key,
      ),
  );
  if (forbidden.length)
    throw new Error(
      `Ambient database/service settings forbidden: ${forbidden.join(", ")}`,
    );
  const value = environment.PROFILED_SALE_TEST_DATABASE_URL || "";
  let target: URL;
  try {
    target = new URL(value);
  } catch {
    throw new Error("An explicit synthetic MySQL URL is required.");
  }
  if (
    target.protocol !== "mysql:" ||
    target.hostname !== "127.0.0.1" ||
    target.port !== "3349" ||
    target.pathname !== "/xm_profile_20261211_test" ||
    target.username !== "xm_profile_lab" ||
    target.password !== "<LAB_REMOVED>" ||
    target.search ||
    target.hash
  ) {
    throw new Error(
      "Only the exactly authorized 127.0.0.1:3349/xm_profile_20261211_test lab is allowed.",
    );
  }
  return value;
}
const url = assertSyntheticTarget(process.env);
const holder = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy(
    {},
    {
      get: (_target, key) => {
        const value = holder.db[key];
        return typeof value === "function" ? value.bind(holder.db) : value;
      },
    },
  ),
  schema: await import("../drizzle/schema"),
  pool: null,
  queryCache: {
    get: async () => null,
    set: async () => undefined,
    invalidate: async () => undefined,
  },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  metricsCollector: {
    recordRequest: () => undefined,
    recordError: () => undefined,
  },
}));
vi.mock("./auth", async (original) => ({
  ...(await original<typeof import("./auth")>()),
  logAuditEvent: async () => undefined,
}));
vi.mock("./notificationRouter", async (original) => ({
  ...(await original<typeof import("./notificationRouter")>()),
  createStoreNotification: async () => undefined,
}));

const prefix = `pos-v2-${randomUUID().slice(0, 8)}-`;
const id = (suffix: string) => `${prefix}${suffix}`;
const A = id("store-a"),
  B = id("store-b");
const name = id("same-name"),
  phone = "07700000000";
const context = (
  storeId = A,
  role: "store_admin" | "user" = "store_admin",
) => ({
  req: {} as any,
  res: {} as any,
  user: {
    userId: id(
      role === "user" ? "denied-user" : `owner-${storeId === A ? "a" : "b"}`,
    ),
    storeId,
    role,
    name: id("owner"),
  },
});
let queryCount = 0;
let day = "";
let salesRouter: (typeof import("./salesRouter"))["salesRouter"];
let debtRouter: (typeof import("./debtRouter"))["debtRouter"];
let directoryRouter: (typeof import("./customerDirectoryRouter"))["customerDirectoryRouter"];
let profileA: any, profileB: any, foreign: any, noPhoneA: any, noPhoneB: any;
const sales = (storeId = A) => salesRouter.createCaller(context(storeId));
const debts = (storeId = A) => debtRouter.createCaller(context(storeId));
const directory = (storeId = A) =>
  directoryRouter.createCaller(context(storeId));
const scopedTables = [
  "warranty_claims",
  "external_maintenance",
  "customer_guest_sales",
  "customer_contract_links",
  "installments",
  "audit_log",
  "sale_items",
  "sales",
  "inventory_movements",
  "inventory",
  "debts",
  "cash_register_transactions",
  "journal_entries",
  "journal_sequences",
  "cash_register_sessions",
  "accounting_periods",
  "store_customers",
  "loyalty_settings",
  "loyalty_customers",
  "points_transactions",
  "warranties",
  "returns",
  "exchanges",
  "spin_log",
  "stores",
];
async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await holder.pool.query(text, params))[0] as T[];
}
async function cleanup() {
  // Exact owned stores, never a prefix-wide DELETE or any non-synthetic bucket.
  if (!A.startsWith(prefix) || !B.startsWith(prefix))
    throw new Error("Synthetic scope lost.");
  for (const name of ["installment_transactions", "installment_payments"])
    await q(
      `DELETE FROM ${name} WHERE installment_id IN (SELECT id FROM installments WHERE store_id IN (?,?))`,
      [A, B],
    );
  for (const table of ["debt_payments", "debt_transactions"]) {
    await q(
      `DELETE FROM ${table} WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?,?))`,
      [A, B],
    );
  }
  for (const table of scopedTables.filter((table) => table !== "stores")) {
    await q(`DELETE FROM ${table} WHERE store_id IN (?,?)`, [A, B]);
  }
  await q("DELETE FROM user_permissions WHERE user_id=?", [id("denied-user")]);
  await q("DELETE FROM stores WHERE id IN (?,?)", [A, B]);
}
async function stock(suffix: string, storeId = A) {
  const key = id(suffix);
  await q(
    "INSERT INTO inventory (id,store_id,name,product_type,quantity,status,item_status,purchase_price_dinar,total_cost_dinar) VALUES (?,?,?,'phone',1,'in_stock','new',40000,40000)",
    [key, storeId, id(`synthetic-${suffix}`)],
  );
  return key;
}
function input(
  inventoryId: string,
  customerProfileId: string | null | undefined = profileA.id,
  patch: Record<string, unknown> = {},
) {
  return {
    sellerName: id("seller"),
    customerName: "",
    saleDate: day,
    saleType: "partial" as const,
    paymentMethod: "cash" as const,
    paidNow: 30000,
    customerProfileId,
    warrantyDays: 0,
    items: [
      {
        inventoryId,
        productType: "phone" as const,
        name: id("synthetic-phone"),
        quantity: 1,
        priceDinar: 100000,
        priceUSD: 0,
      },
    ],
    ...patch,
  };
}
beforeAll(async () => {
  // Recheck immediately before opening the one and only connection pool.
  assertSyntheticTarget(process.env);
  const mysql = await import("mysql2/promise");
  const { drizzle } = await import("drizzle-orm/mysql2");
  const schema = await import("../drizzle/schema");
  holder.pool = mysql.createPool({ uri: url, connectionLimit: 12 });
  holder.db = drizzle(holder.pool, {
    schema,
    mode: "default",
    logger: {
      logQuery() {
        queryCount++;
      },
    },
  });
  const [environment] = await q(
    "SELECT DATABASE() AS db,@@port AS serverPort,VERSION() AS version,@@transaction_isolation AS isolation",
  );
  expect(environment.db).toBe("xm_profile_20261211_test");
  expect(environment.serverPort).toBe(3349);
  expect(environment.isolation).toBe("REPEATABLE-READ");
  const [tables] = await q(
    "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=DATABASE()",
  );
  expect(Number(tables.n)).toBeGreaterThanOrEqual(122);
  for (const table of [
    "sales",
    "debts",
    "loyalty_customers",
    "points_transactions",
  ]) {
    const [column] = await q(
      "SELECT IS_NULLABLE AS nullable FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? AND column_name='customer_profile_id'",
      [table],
    );
    expect(column.nullable).toBe("YES");
  }
  console.log(
    "PROFILE_REAL_TARGET",
    JSON.stringify({ ...environment, tables: Number(tables.n), prefix }),
  );
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
  day = (await import("../shared/businessDate")).businessDate();
  ({ salesRouter } = await import("./salesRouter"));
  ({ debtRouter } = await import("./debtRouter"));
  ({ customerDirectoryRouter: directoryRouter } =
    await import("./customerDirectoryRouter"));
}, 30000);

beforeEach(async () => {
  await cleanup();
  (await import("./permissionMiddleware")).clearPermissionsCache();
  await q(
    "INSERT INTO stores (id,name,owner_open_id,slug,exchange_rate) VALUES (?,?,?,?,1500),(?,?,?,?,1500)",
    [
      A,
      id("synthetic-store-a"),
      id("owner-a"),
      A,
      B,
      id("synthetic-store-b"),
      id("owner-b"),
      B,
    ],
  );
  await q(
    "INSERT INTO cash_register_sessions (id,store_id,opened_by,session_date,status) VALUES (?,?,?,?,'open'),(?,?,?,?,'open')",
    [id("till-a"), A, id("owner-a"), day, id("till-b"), B, id("owner-b"), day],
  );
  profileA = await directory().create({
    name,
    phone,
    requestId: id("request-a"),
  });
  // These are intentionally distinct customers with matching lookup keys.
  // A real operator must review the candidates before creating the second card.
  const sharedPhoneReview = await directory().identityReview({ name, phone });
  expect(sharedPhoneReview.items.map((row) => row.id)).toEqual([profileA.id]);
  profileB = await directory().create({
    name,
    phone,
    requestId: id("request-b"),
    identityReviewVersion: sharedPhoneReview.version,
  });
  foreign = await directory(B).create({
    name,
    phone,
    requestId: id("request-foreign"),
  });
  noPhoneA = await directory().create({
    name: id("no-phone-name"),
    requestId: id("request-no-phone-a"),
  });
  const noPhoneReview = await directory().identityReview({
    name: id("no-phone-name"),
  });
  expect(noPhoneReview.items.map((row) => row.id)).toEqual([noPhoneA.id]);
  noPhoneB = await directory().create({
    name: id("no-phone-name"),
    requestId: id("request-no-phone-b"),
    identityReviewVersion: noPhoneReview.version,
  });
  await q(
    "INSERT INTO loyalty_settings (id,store_id,user_id,is_active) VALUES (2000000153,?,?,1),(2000000154,?,?,1)",
    [A, context().user.userId, B, context(B).user.userId],
  );
  await q(
    "INSERT INTO loyalty_customers (store_id,user_id,phone,name,total_points,lifetime_points) VALUES (?,?,?,?,777,999)",
    [A, context().user.userId, phone, name],
  );
});
afterAll(async () => {
  if (holder.pool)
    try {
      await cleanup();
    } finally {
      await holder.pool.end();
    }
  vi.unstubAllEnvs();
});
async function api(store = A, role: "user" | "store_admin" = "store_admin") {
  return (await import("./routers")).appRouter.createCaller(
    context(store, role),
  );
}
describe("Customer journey • isolated MySQL with real business procedures", () => {
  it("requires a current same-store identity review and audits a distinct customer exactly once", async () => {
    const duplicate = { name, phone, requestId: id("review-distinct") };
    const rejection = {
      code: "PRECONDITION_FAILED",
      message: "IDENTITY_REVIEW_REQUIRED",
    };
    await expect(directory().create(duplicate)).rejects.toMatchObject(rejection);
    const review = await directory().identityReview({ name, phone });
    expect(new Set(review.items.map((row) => row.id))).toEqual(
      new Set([profileA.id, profileB.id]),
    );
    const foreignReview = await directory(B).identityReview({ name, phone });
    await expect(
      directory().create({
        ...duplicate,
        identityReviewVersion: foreignReview.version,
      }),
    ).rejects.toMatchObject(rejection);
    expect(
      await q("SELECT id FROM store_customers WHERE store_id=? AND name=?", [A, name]),
    ).toHaveLength(2);
    const approved = { ...duplicate, identityReviewVersion: review.version };
    const created = await directory().create(approved);
    expect((await directory().create(approved)).id).toBe(created.id);
    const audits = await q(
      "SELECT details FROM audit_log WHERE store_id=? AND resource_id=? AND action='customer_profile.distinct_confirmed'",
      [A, created.id],
    );
    expect(audits).toHaveLength(1);
    const details = JSON.parse(audits[0].details);
    expect(details.identityReviewVersion).toBe(review.version);
    expect(new Set(details.candidateIds)).toEqual(
      new Set([profileA.id, profileB.id]),
    );
    await expect(
      directory().create({ ...approved, requestId: id("review-stale") }),
    ).rejects.toMatchObject(rejection);
    expect(
      await q("SELECT id FROM store_customers WHERE store_id=? AND name=?", [A, name]),
    ).toHaveLength(3);
    expect(new Set([noPhoneA.id, noPhoneB.id]).size).toBe(2);
  });
  it("shared phone, cross-store denial, idempotent create", async () => {
    const c = await api();
    const r = await directory().exactPhone({ phone: "+964 770 000 0000" });
    expect(r.total).toBe(2);
    expect(new Set(r.items.map((x) => x.id))).toEqual(
      new Set([profileA.id, profileB.id]),
    );
    const search = await directory().search({ query: name });
    expect(search.exactNameCount).toBe(2);
    expect(
      search.items.every((row) => !("note" in row) && !("balance" in row)),
    ).toBe(true);
    const create = {
      name: "فحص مستقل",
      phone: "07700000003",
      requestId: randomUUID(),
    };
    const result = await Promise.all([
      directory().create(create),
      directory().create(create),
    ]);
    expect(result[0].id).toBe(result[1].id);
    await expect(c.customerView.summary({ id: foreign.id })).rejects.toThrow();
    const restricted = await api(A, "user");
    const limited = await restricted.customerView.summary({ id: profileA.id });
    expect(limited).toMatchObject({
      debts: null,
      contracts: null,
      installments: null,
      debtAccounts: null,
      loyalty: null,
    });
    expect(
      (await restricted.customerView.balance({ id: profileA.id })).remaining,
    ).toBeNull();
    await expect(
      restricted.customerDirectory.update({
        id: profileA.id,
        name: "غير مسموح",
        version: (await directory().detail({ id: profileA.id })).version,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await q(
      "INSERT INTO user_permissions (id,user_id,sales_add,debts_manage,installments_manage) VALUES (?,?,0,0,0)",
      [id("no-add"), id("denied-user")],
    );
    (await import("./permissionMiddleware")).clearPermissionsCache(
      id("denied-user"),
    );
    await expect(
      restricted.customerDirectory.detail({ id: profileA.id }),
    ).rejects.toThrow();
    await expect(
      (await api(A, "user")).customerView.summary({ id: profileA.id }),
    ).rejects.toThrow();
    await expect(directory().detail({ id: foreign.id })).rejects.toThrow();
  });
  it("no shared guest directory account, points or guest credit", async () => {
    const c = await api();
    const walk = {
      ...input(await stock("walk"), null),
      customerProfileId: undefined,
      guest: true,
      customerName: "Walk-in guest",
      saleType: "cash" as const,
      paidNow: undefined,
      requestId: randomUUID(),
    };
    const saved = await sales().create(walk);
    expect(
      await q(
        "SELECT * FROM customer_guest_sales WHERE store_id=? AND sale_id=?",
        [A, saved.id],
      ),
    ).toHaveLength(1);
    expect(
      (await c.accounting.statements.customers()).some(
        (r) => r.name === "Walk-in guest",
      ),
    ).toBe(false);
    expect(
      await q("SELECT * FROM points_transactions WHERE store_id=?", [A]),
    ).toHaveLength(0);
    for (const type of ["partial", "credit", "installment"] as const)
      await expect(
        sales().create({ ...walk, requestId: randomUUID(), saleType: type }),
      ).rejects.toThrow();
    expect(await q("SELECT id FROM sales WHERE store_id=?", [A])).toHaveLength(
      1,
    );
  });
  it("concurrent till collection prevents stale checkout; rename preserves posted ownership", async () => {
    const c = await api(),
      who = { id: profileA.id };
    const first = await c.customerView.balance(who);
    const payload = {
      ...input(await stock("financed")),
      customerProfileId: who.id,
      customerBalanceVersion: first.version,
      requestId: randomUUID(),
    };
    const saved = await sales().create(payload);
    expect((await sales().create(payload)).id).toBe(saved.id);
    const current = await c.customerView.balance(who);
    expect(current.remaining).toBe(70000);
    queryCount = 0;
    const started = performance.now();
    const summary = await c.customerView.summary(who);
    console.info(
      "LAB owner profile summary",
      queryCount,
      "Drizzle statements",
      (performance.now() - started).toFixed(2),
      "ms",
    );
    expect(queryCount).toBeGreaterThan(0);
    expect(queryCount).toBeLessThanOrEqual(12);
    expect(summary.invoices).toBe(1);
    expect(
      (await c.customerView.invoices({ ...who, offset: 0 })).items,
    ).toHaveLength(1);
    expect((await c.customerView.balance({ id: profileB.id })).remaining).toBe(
      0,
    );
    const debtId = summary.debtAccounts![0].id;
    await expect(
      debts().recordPayment({
        debtId,
        customerProfileId: profileB.id,
        paymentDate: day,
        amount: 5000,
      }),
    ).rejects.toThrow();
    await debts().recordPayment({
      debtId,
      customerProfileId: who.id,
      paymentDate: day,
      amount: 5000,
    });
    const key = await stock("stale");
    const next = {
      ...input(key),
      customerProfileId: who.id,
      requestId: randomUUID(),
      customerBalanceVersion: current.version,
    };
    await expect(sales().create(next)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(
      (
        await q("SELECT quantity FROM inventory WHERE store_id=? AND id=?", [
          A,
          key,
        ])
      )[0].quantity,
    ).toBe(1);
    const fresh = await c.customerView.balance(who);
    expect(fresh.remaining).toBe(65000);
    const old = await directory().detail(who);
    const changed = await directory().update({
      ...who,
      version: old.version,
      name: "اسم جديد",
      phone: "07700000009",
    });
    expect(changed.publicCode).toBe(old.publicCode);
    await expect(
      directory().update({
        ...who,
        version: old.version,
        name: "تعديل متزامن",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await sales().getById(saved.id))?.customerName).toBe(name);
    await sales().create({
      ...next,
      customerBalanceVersion: fresh.version,
      customerName: changed.name,
      customerPhone: changed.phone || undefined,
    });
    expect((await c.customerView.balance(who)).remaining).toBe(135000);
    expect(await q("SELECT id FROM debts WHERE store_id=?", [A])).toHaveLength(
      1,
    );
  });
  it("manual receivable, payable and standalone installment post once per currency without bogus sales", async () => {
    const c = await api();
    const who = {
      customerProfileId: profileA.id,
      customerName: name,
      customerPhone: phone,
    };
    await c.debts.create({
      ...who,
      direction: "receivable",
      currency: "IQD",
      totalAmount: 43000,
    });
    await c.debts.create({
      ...who,
      direction: "receivable",
      currency: "USD",
      totalAmount: 11.25,
    });
    await c.debts.create({
      customerName: name,
      direction: "payable",
      currency: "IQD",
      totalAmount: 47000,
    });
    const contract = await c.installments.create({
      ...who,
      itemDescription: "synthetic",
      currency: "IQD",
      totalPrice: 90000,
      numberOfMonths: 3,
      startDate: day,
    });
    const listed = await c.accounting.statements.customers({
      customerProfileId: profileA.id,
    });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      openDebt: { IQD: 43000, USD: 11.25 },
      openInstallments: { IQD: 90000, USD: 0 },
      invoices: 0,
    });
    const view = await c.customerView.summary({ id: profileA.id });
    expect(view.contracts).toHaveLength(1);
    expect(view.contracts![0].id).toBe(contract.id);
    expect(
      (await c.customerView.summary({ id: profileB.id })).contracts,
    ).toHaveLength(0);
    const pay = { installmentId: contract.id, amount: 10000, paymentDate: day };
    await expect(
      c.installments.addPayment({ ...pay, customerProfileId: profileB.id }),
    ).rejects.toThrow();
    await c.installments.addPayment({ ...pay, customerProfileId: profileA.id });
    const ledger = await c.accounting.statements.customer({
      customerProfileId: profileA.id,
    });
    expect(ledger.totalsByCurrency.IQD.closing).toBe(123000);
    expect(ledger.totalsByCurrency.USD.closing).toBe(11.25);
    expect(await q("SELECT id FROM sales WHERE store_id=?", [A])).toHaveLength(
      0,
    );
  });
  it("rejects a stale catalogue price without consuming the line or issuing an invoice", async () => {
    const row = await stock("repriced");
    const payload = input(row);
    await expect(
      sales().create({
        ...payload,
        saleType: "cash",
        paidNow: undefined,
        customerProfileId: profileA.id,
        requestId: randomUUID(),
        items: payload.items.map((item) => ({
          ...item,
          expectedCatalogPriceDinar: 173281,
        })),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await q("SELECT id FROM sales WHERE store_id=?", [A])).toHaveLength(
      0,
    );
    expect(
      (
        await q("SELECT quantity FROM inventory WHERE store_id=? AND id=?", [
          A,
          row,
        ])
      )[0].quantity,
    ).toBe(1);
  });
  it("a simultaneous retry debits inventory once; conflicting payload never reuses a receipt", async () => {
    const c = await api();
    const payload = {
      ...input(await stock("parallel")),
      customerProfileId: profileA.id,
      saleType: "cash" as const,
      paidNow: undefined,
      requestId: randomUUID(),
    };
    const [left, right] = await Promise.all([
      c.sales.create(payload),
      c.sales.create(payload),
    ]);
    expect(left.id).toBe(right.id);
    await expect(
      c.sales.create({ ...payload, sellerName: "different seller" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await q("SELECT id FROM sales WHERE store_id=?", [A])).toHaveLength(
      1,
    );
    expect(
      await q("SELECT id FROM sale_items WHERE store_id=?", [A]),
    ).toHaveLength(1);
  });
  it("only follows a service claim, retaining both sides of a returned/exchanged device", async () => {
    const c = await api();
    const saved = await c.sales.create({
      ...input(await stock("device")),
      customerProfileId: profileA.id,
      saleType: "cash",
      paidNow: undefined,
      requestId: randomUUID(),
    });
    const original = (
      await q("SELECT id FROM sale_items WHERE store_id=? AND sale_id=?", [
        A,
        saved.id,
      ])
    )[0].id;
    const replacement = id("replacement");
    await q(
      "UPDATE sale_items SET returned_quantity=1 WHERE store_id=? AND id=?",
      [A, original],
    );
    await q(
      "INSERT INTO sale_items(id,store_id,sale_id,inventory_id,name,imei) VALUES(?,?,?,?,?,?)",
      [
        replacement,
        A,
        saved.id,
        id("inventory-replace"),
        "Replacement",
        "350000000000001",
      ],
    );
    await q(
      "INSERT INTO exchanges(id,store_id,saleId,originalItemId,newItemId,exchangeDate) VALUES(?,?,?,?,?,?)",
      [id("swap"), A, saved.id, original, replacement, day],
    );
    await q(
      "INSERT INTO warranties(id,store_id,sale_id,sale_item_id,warranty_number,customer_name,device_name,start_date,end_date) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        id("w1"),
        A,
        saved.id,
        replacement,
        id("w1"),
        name,
        "Replacement",
        day,
        day,
      ],
    );
    for (const repair of ["linked", "unrelated"])
      await q(
        "INSERT INTO external_maintenance(id,store_id,customer_name,customer_phone,device_model,received_date) VALUES(?,?,?,?,?,?)",
        [id(repair), A, name, phone, "Test phone", day],
      );
    await q(
      "INSERT INTO warranty_claims(id,store_id,warranty_id,claim_number,problem_description,problem_category,claim_date,maintenance_id) VALUES(?,?,?,?,?,?,?,?)",
      [
        id("claim"),
        A,
        id("w1"),
        id("claim"),
        "test",
        "test",
        day,
        id("linked"),
      ],
    );
    const view = await c.customerView.invoices({ id: profileA.id });
    expect(view.repairs.map((row) => row.id)).toEqual([id("linked")]);
    expect(view.warranties).toHaveLength(1);
    expect(view.exchanges).toMatchObject([
      { originalItemId: original, replacementItemId: replacement },
    ]);
    expect(
      view.items.find((row) => row.id === original)?.returnedQuantity,
    ).toBe(1);
    const other = await c.customerView.invoices({ id: profileB.id });
    expect(other.repairs).toEqual([]);
    expect(other.items).toEqual([]);
    const limited = await (
      await api(A, "user")
    ).customerView.invoices({ id: profileA.id });
    expect(limited.warranties).toEqual([]);
    expect(limited.repairs).toEqual([]);
  });
});
