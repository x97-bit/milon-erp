import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { buildCustomerStatement } from "../../../server/customerStatement.ts";
import { buildSupplierStatement } from "../../../server/supplierStatement.ts";
import { buildCustomerStatementPageQueries, readCustomerStatementPage, readCustomerStatementPeriod } from "../../../server/customerStatementPerformance.ts";
import { buildSupplierStatementPageQueries, readSupplierStatementPage, readSupplierStatementPeriod } from "../../../server/supplierStatementPerformance.ts";
import { moneyToMinor, minorToMajor } from "../../../shared/financialStatementCalculations.ts";
import { buildReportHtml, buildReportWorkbook, buildReportXlsx } from "../../../client/src/components/statements/reportExports.ts";
import type { ReportData } from "../../../client/src/components/statements/reportModel.ts";

/** XM-15-02: OPTIONAL v2lab module, never auto-run. No connection creation,
 * production DDL/migrations, deletion, filesystem output or external services.
 * Provision a NEW dedicated disposable v2lab database separately, then opt in:
 * V2_MODULE=v5speed XM_V5_STATEMENT_BENCH=isolated-synthetic
 * XM_V5_STATEMENT_CAPACITY=bounded-50mb [XM_V5_STATEMENT_ROWS=601]
 * [XM_V5_STATEMENT_SAMPLES=3] [XM_V5_STATEMENT_DEADLINE_MS=60000].
 * Run only when database/storage capacity is independently confirmed. The
 * module needs the existing harness's CREATE, INSERT, SELECT, UPDATE grants;
 * CREATE TABLE with an inline candidate key avoids INDEX/ALTER privileges.
 * It leaves its synthetic rows/twins intact; discard the entire database
 * outside this module. Never reuse an existing dataset/database for a rerun.
 * Implementation and synthetic tests are NOT measured persisted evidence. */
export const V5_RANGES = [
  { name: "one-month", dateFrom: "2026-12-01", dateTo: "2026-12-31" },
  { name: "one-year", dateFrom: "2026-01-01", dateTo: "2026-12-31" },
  { name: "three-years", dateFrom: "2024-01-01", dateTo: "2026-12-31" },
  { name: "five-years", dateFrom: "2022-01-01", dateTo: "2026-12-31" },
] as const;
const TABLES = ["debts", "debt_transactions", "debt_payments", "installments", "installment_transactions", "installment_payments", "supplier_purchases", "supplier_payments", "financial_reversals", "audit_log", "suppliers", "store_customers"] as const;
const TWINS = { baseline: "xm_v5_audit_baseline", candidate: "xm_v5_audit_candidate" } as const;
const CANDIDATE_KEY = "xm_v5_audit_scope_idx";
const dialect = new MySqlDialect();
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const sum = (values: unknown[]) => minorToMajor(values.reduce<bigint>((total, value) => {
  const minor = moneyToMinor(value as any); assert.notEqual(minor, null); return total + minor!;
}, 0n));

export function v5Config(env: NodeJS.ProcessEnv, storeA: string, storeB: string) {
  assert.equal(env.NODE_ENV, "test", "Test mode required");
  assert.equal(env.V2_MODULE, "v5speed", "Dedicated module required");
  assert.equal(env.XM_V5_STATEMENT_BENCH, "isolated-synthetic", "Explicit benchmark opt-in required");
  assert.equal(env.XM_V5_STATEMENT_CAPACITY, "bounded-50mb", "Independently confirm disposable DB capacity");
  assert.match(env.DB_NAME ?? "", /^milon_ac[a-f0-9]{12}_test$/, "Dedicated lab name required");
  assert.match(env.V2_SEED ?? "", /^[a-f0-9]{8}$/);
  assert.equal(storeA, `a${env.V2_SEED}`); assert.equal(storeB, `b${env.V2_SEED}`);
  const bounded = (name: string, fallback: string, min: number, max: number) => {
    const text = env[name] ?? fallback; assert.match(text, /^[0-9]+$/, `${name}: integer required`);
    const n = Number(text); assert.ok(Number.isSafeInteger(n) && n >= min && n <= max, `${name}: outside hard bound`); return n;
  };
  return { dbName: env.DB_NAME!, principal: env.DB_NAME!.slice(6, -5), count: bounded("XM_V5_STATEMENT_ROWS", "601", 401, 5000), samples: bounded("XM_V5_STATEMENT_SAMPLES", "3", 3, 10), deadlineMs: bounded("XM_V5_STATEMENT_DEADLINE_MS", "60000", 1000, 60000) };
}

/** No secrets are read/printed. Verify the supplied connection, own direct
 * grants, marker, empty source tables and absent experiment names BEFORE DDL
 * or data writes. The v2lab harness additionally verifies connection login,
 * denies non-loopback sockets and guards application-table insert ownership. */
export async function v5Isolation(conn: any, config: ReturnType<typeof v5Config>, storeA: string, storeB: string, rows: (sql: string, params?: any[]) => Promise<any[]>) {
  const raw = conn?.connection?.config ?? conn?.config;
  assert.equal(raw?.host, "127.0.0.1", "Loopback connection required");
  assert.equal(Number(raw?.port), 3306); assert.equal(raw?.database, config.dbName);
  assert.equal(raw?.user, config.principal); assert.notEqual(raw?.multipleStatements, true);
  const identity = await rows("SELECT DATABASE() db,CURRENT_USER() principal,USER() login,VERSION() version");
  assert.equal(identity.length, 1); assert.equal(identity[0].db, config.dbName);
  const account = String(identity[0].principal).split("@"); assert.equal(account.length, 2);
  assert.equal(account[0], config.principal); assert.equal(String(identity[0].login).split("@")[0], config.principal);
  assert.match(String(identity[0].version), /^8\.0\./, "Measured protocol requires MySQL 8.0 (not TiDB/MariaDB)");
  assert.doesNotMatch(String(identity[0].version), /tidb|mariadb/i);
  const grantee = `'${account[0]}'@'${account[1]}'`;
  const global = await rows("SELECT PRIVILEGE_TYPE,IS_GRANTABLE FROM information_schema.USER_PRIVILEGES WHERE GRANTEE=?", [grantee]);
  assert.ok(global.every(r => r.PRIVILEGE_TYPE === "USAGE" && r.IS_GRANTABLE === "NO"), "Global grants forbidden");
  const grants = await rows("SELECT TABLE_SCHEMA,PRIVILEGE_TYPE,IS_GRANTABLE FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE=?", [grantee]);
  assert.equal(grants.length, 4); assert.deepEqual(grants.map(r => r.PRIVILEGE_TYPE).sort(), ["CREATE", "INSERT", "SELECT", "UPDATE"]);
  assert.ok(grants.every(r => String(r.TABLE_SCHEMA).replace(/\\_/g, "_") === config.dbName && r.IS_GRANTABLE === "NO"));
  for (const table of ["TABLE_PRIVILEGES", "COLUMN_PRIVILEGES"]) assert.equal((await rows(`SELECT TABLE_SCHEMA FROM information_schema.${table} WHERE GRANTEE=?`, [grantee])).length, 0);
  const actualGrants = await rows("SHOW GRANTS");
  assert.ok(actualGrants.length > 0 && actualGrants.every(r => {
    const line = String(Object.values(r)[0]);
    const match = /^GRANT ([A-Z, ]+) ON (\*\.\*|`([^`]+)`\.\*) TO (?:`[^`]+`@`[^`]+`|'[^']+'@'[^']+')$/.exec(line);
    if (!match) return false; // Reject roles, proxy, wildcard schema and grant option.
    return match[2] === "*.*" ? match[1] === "USAGE" : match[3] === config.dbName.replace(/_/g, "\\_") && match[1].split(/,\s*/).sort().join(",") === "CREATE,INSERT,SELECT,UPDATE";
  }), "Only direct grants on the dedicated schema allowed");
  assert.deepEqual(await rows("SELECT id,name FROM stores WHERE id=?", ["v2-lab-marker"]), [{ id: "v2-lab-marker", name: "Synthetic V2 only" }]);
  assert.deepEqual((await rows("SELECT id FROM stores ORDER BY id")).map(r => r.id).sort(), [storeA, storeB, "v2-lab-marker"].sort(), "No other stores allowed");
  assert.equal(Number((await rows("SELECT COUNT(*) n FROM subscriptions WHERE store_id NOT IN (?,?)", [storeA, storeB]))[0].n), 0);
  for (const table of [...TABLES, "cash_register_transactions", "journal_entries"]) assert.equal(Number((await rows(`SELECT COUNT(*) n FROM ${table}`))[0].n), 0, `Fresh empty ${table} required`);
  assert.equal((await rows("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME IN (?,?)", [config.dbName, TWINS.baseline, TWINS.candidate])).length, 0, "Experiment already exists; allocate a fresh DB");
  const bytes = Number((await rows("SELECT COALESCE(SUM(DATA_LENGTH+INDEX_LENGTH),0) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=?", [config.dbName]))[0].n);
  assert.ok(Number.isSafeInteger(bytes) && bytes >= 0 && bytes < 50 * 1024 * 1024, "Disposable schema exceeds budget");
  return { engine: identity[0].version, initialAllocatedBytes: bytes };
}

/** Identical audit schemas except one candidate inline key. These are NEW
 * lab-only twins, not alterations to audit_log or a production migration. */
export function v5AuditTableSql(variant: keyof typeof TWINS) {
  assert.ok(Object.hasOwn(TWINS, variant));
  return `CREATE TABLE \`${TWINS[variant]}\` (id varchar(64) NOT NULL PRIMARY KEY,store_id varchar(64),user_id varchar(64),action varchar(100) NOT NULL,resource varchar(100),resource_id varchar(64),details text,ip_address varchar(45),user_agent text,created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP${variant === "candidate" ? `,INDEX \`${CANDIDATE_KEY}\` (store_id,resource,action,resource_id)` : ""}) ENGINE=InnoDB`;
}
export function v5Compile(query: any, variant?: keyof typeof TWINS) {
  const compiled = dialect.sqlToQuery(query);
  assert.match(compiled.sql, /^(SELECT|WITH)\b/); assert.doesNotMatch(compiled.sql, /;|\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|CALL)\b/i);
  if (variant !== undefined) {
    assert.ok(Object.hasOwn(TWINS, variant));
    compiled.sql = compiled.sql.replace(/\bFROM audit_log a\b/g, `FROM \`${TWINS[variant]}\` a`);
  }
  return compiled;
}

export function v5Fixture(storeId: string, count: number) {
  assert.match(storeId, /^a[a-f0-9]{8}$/); assert.ok(Number.isSafeInteger(count) && count >= 401 && count <= 5000);
  const id = (part: string) => `${storeId}-v5-${part}`;
  const stamp = (day: string) => new Date(`${day}T09:00:00Z`);
  // 250 equal-timestamp December rows force pagination even in the shortest
  // range. Remaining rows span every month of 2021-2026, plus future evidence.
  const day = (i: number) => i >= count - 250 ? "2026-12-15" : `${2021 + (i % 6)}-${String(1 + (Math.floor(i / 6) % 12)).padStart(2, "0")}-15`;
  const supplierId = id("supplier"), customerId = id("customer");
  const history = Array.from({ length: count }, (_, i) => ({ id: id(`h${String(i).padStart(6, "0")}`), debtId: id(i % 2 ? "usd" : "iqd"), type: "purchase", amount: i % 2 ? "0.25" : "1000", description: "Synthetic persisted movement", transactionDate: day(i), createdAt: stamp(day(i)) }));
  history.push({ id: id("prior"), debtId: id("iqd"), type: "adjustment", amount: "25", description: "Previous correction", transactionDate: "2020-12-31", createdAt: stamp("2020-12-31") });
  history.push({ id: id("future"), debtId: id("usd"), type: "purchase", amount: "0.10", description: "Future evidence", transactionDate: "2027-01-01", createdAt: stamp("2027-01-01") });
  const customerPayments = [
    { id: id("old-payment"), debtId: id("iqd"), amount: "100", paymentDate: "2021-12-01", createdAt: stamp("2021-12-01") },
    { id: `dpay-reversal-${"a".repeat(40)}`, debtId: id("iqd"), amount: "-100", paymentDate: "2024-02-29", createdAt: stamp("2024-02-29") },
    { id: id("pay"), debtId: id("iqd"), amount: "100", paymentDate: "2026-12-20", createdAt: stamp("2026-12-20") },
    { id: `dpay-reversal-${"b".repeat(40)}`, debtId: id("iqd"), amount: "-100", paymentDate: "2027-01-01", createdAt: stamp("2027-01-01") },
  ];
  const debts = ["IQD", "USD"].map(currency => {
    const debtId = id(currency === "IQD" ? "iqd" : "usd");
    const total = sum(history.filter(r => r.debtId === debtId).map(r => r.amount));
    const paid = sum(customerPayments.filter(r => r.debtId === debtId).map(r => r.amount));
    return { id: debtId, storeId, customerProfileId: customerId, customerName: "Synthetic customer", direction: "receivable", currency, totalAmount: String(total), paidAmount: String(paid), remainingAmount: String(sum([total, -paid])), createdAt: stamp("2020-12-31") };
  });
  const installment = { id: id("contract"), storeId, customerName: "Synthetic customer", currency: "USD", itemDescription: "Synthetic contract", startDate: "2022-01-01", totalPrice: "10.10", paidAmount: "0.20", remainingAmount: "9.90", createdAt: stamp("2022-01-01") };
  const installmentHistory = [{ id: id("contract-adjust"), installmentId: installment.id, amount: "0.10", type: "adjustment", notes: "Contract correction", transactionDate: "2024-02-29", createdAt: stamp("2024-02-29") }];
  const installmentPayments = [{ id: id("contract-pay"), installmentId: installment.id, amount: "0.20", paymentDate: "2026-12-15", createdAt: stamp("2026-12-15") }];
  const purchases = Array.from({ length: count }, (_, i) => ({ id: id(`p${String(i).padStart(6, "0")}`), storeId, supplierId, name: "Synthetic purchase", productType: "accessory", quantity: i % 3 ? 1 : 2, purchaseDate: day(i), purchaseCurrency: i % 2 ? "USD" : "IQD", priceOriginal: i % 2 ? "0.25" : "1000", priceUSD: i % 2 ? "0.25" : "0", priceIQD: 1000, createdAt: stamp(day(i)) }));
  purchases.push({ ...purchases[0], id: id("opening-purchase"), purchaseDate: "2020-12-31", createdAt: stamp("2020-12-31") });
  purchases.push({ ...purchases[1], id: id("future-purchase"), purchaseDate: "2027-01-01", createdAt: stamp("2027-01-01") });
  const payments = [
    { id: id("old-spay"), storeId, supplierId, paymentCurrency: "IQD", amountOriginal: "100", paymentDate: "2021-12-01", createdAt: stamp("2021-12-01") },
    { id: id("spay"), storeId, supplierId, paymentCurrency: "USD", amountOriginal: "0.20", paymentDate: "2026-12-20", createdAt: stamp("2026-12-20") },
  ];
  const reversals = payments.map((payment, i) => ({ id: id(`sreverse${i}`), storeId, sourceType: "supplier_payment", sourceId: payment.id, reversalDate: i ? "2027-01-01" : "2024-02-29", reason: "Synthetic historical reversal", reversedBy: `lab-${storeId}`, createdAt: stamp(i ? "2027-01-01" : "2024-02-29") }));
  const corrections = ["2021-12-31", "2024-02-29", "2026-12-21", "2027-01-01"].map((effectiveDate, i) => ({ version: 2, id: id(`correction${i}`), storeId, supplierId, purchaseId: purchases[i % 2].id, effectiveDate, currency: i % 2 ? "USD" : "IQD", delta: i % 2 ? -0.10 : 10, reason: "Synthetic dated correction", sequence: Math.floor(i / 2) + 1, before: { priceOriginal: 1000 }, after: { priceOriginal: 1010 }, inventoryPolicy: "remaining_stock_only", historicalSaleCostRecalculated: false, createdAt: stamp(effectiveDate) }));
  const audit = [...Array.from({ length: Math.min(count * 2, 6000) }, (_, i) => ({ id: id(`audit${i}`), storeId, action: "synthetic_unrelated_audit", resource: "inventory", resourceId: id(`unrelated${i}`), details: JSON.stringify({ version: 1, synthetic: true }), createdAt: stamp("2023-01-01") })), ...corrections.map(c => ({ id: c.id, storeId, action: "supplier_purchase_financial_correction", resource: "supplier_purchases", resourceId: c.purchaseId, details: JSON.stringify(c), createdAt: c.createdAt }))];
  return { supplierId, customerId, debts, history, customerPayments, installment, installmentHistory, installmentPayments, purchases, payments, reversals, corrections, audit, opening: { IQD: 25, USD: 0.10, proofId: id("synthetic-approved-opening") },
    sources: { debts, installments: [installment] },
    customerInput: { debts, installments: [installment], debtHistory: history, debtCollections: customerPayments.map(payment => ({ payment })), installmentHistory, installmentCollections: installmentPayments.map(payment => ({ payment })) },
    supplierInput: { purchases, payments, reversals: reversals.map((reversal, i) => ({ reversal, payment: payments[i] })), corrections: corrections as any[] } };
}

export function v5Report(statement: any, role: string, range: { dateFrom: string; dateTo: string }): ReportData {
  return { title: `Synthetic ${role} statement`, identity: `Synthetic ${role}`, period: `${range.dateFrom} - ${range.dateTo}`, status: statement.auditStatus ?? "unchecked", warnings: (statement.warnings ?? []).map((w: any) => w.message), balanceScope: "period-and-current",
    summary: (["IQD", "USD"] as const).flatMap(currency => (["opening", "closing", "current"] as const).map(field => ({ label: `${currency} ${field}`, value: String(statement.totalsByCurrency[currency][field]) }))),
    rows: statement.entries.map((row: any) => ({ date: row.date, type: row.type, description: row.description, reference: row.id, currency: row.currency, amount: sum([row.debit, -row.credit]), balance: row.runningBalance })) };
}
export function v5Parity(actual: any, reference: any) {
  assert.deepEqual(actual.entries, reference.entries);
  assert.deepEqual(actual.totalsByCurrency, reference.totalsByCurrency);
  for (const key of ["openingBalance", "closingBalance", "currentBalance", "warnings", "auditStatus", "valuation", "openingProofId"]) if (key in reference) assert.deepEqual(actual[key], reference[key]);
  assert.equal(actual.paging.incomplete, false);
  for (const currency of ["IQD", "USD"] as const) {
    const entries = reference.entries.filter((row: any) => row.currency === currency), totals = actual.periodTotalsByCurrency[currency];
    assert.equal(totals.entryCount, entries.length);
    assert.equal(totals.increases, sum(entries.map((row: any) => row.debit)));
    assert.equal(totals.decreases, sum(entries.map((row: any) => row.credit)));
    assert.equal(sum([actual.totalsByCurrency[currency].opening, totals.increases, -totals.decreases]), actual.totalsByCurrency[currency].closing);
    if ("purchaseCount" in totals) {
      const own = (type: string) => entries.filter((row: any) => row.type === type);
      assert.equal(totals.purchaseCount, own("purchase").length); assert.equal(totals.paymentCount, own("payment").length);
      assert.equal(totals.purchaseQuantity, own("purchase").reduce((n: number, r: any) => n + r.quantity, 0));
      assert.equal(totals.purchases, sum(own("purchase").map((r: any) => r.debit)));
      assert.equal(totals.payments, sum(own("payment").map((r: any) => r.credit)));
      assert.equal(totals.reversals, sum(own("payment_reversal").map((r: any) => r.debit)));
      assert.equal(totals.netCorrections, sum(own("purchase_correction").map((r: any) => sum([r.debit, -r.credit]))));
    }
  }
}
export async function v5ExportParity(actual: any, reference: any, role: string, range: { dateFrom: string; dateTo: string }, serialize = false) {
  const data = v5Report(actual, role, range), expected = v5Report(reference, role, range);
  assert.deepEqual(data, expected);
  const html = buildReportHtml(data, "en"), expectedHtml = buildReportHtml(expected, "en");
  assert.equal(html, expectedHtml); assert.doesNotMatch(html, /<script\b|<img\b|<iframe\b/i);
  const sheets = (workbook: any) => workbook.worksheets.map((sheet: any) => ({ name: sheet.name, rows: sheet.getSheetValues() }));
  const workbook = await buildReportWorkbook(data, "en"), referenceWorkbook = await buildReportWorkbook(expected, "en");
  assert.deepEqual(sheets(workbook), sheets(referenceWorkbook));
  assert.equal(workbook.worksheets[1].rowCount, data.rows.length + 1);
  let xlsxBytes: number | null = null;
  if (serialize) {
    const bytes = await buildReportXlsx(data, "en"); assert.equal(bytes[0], 0x50); assert.equal(bytes[1], 0x4b);
    await referenceWorkbook.xlsx.load(bytes as any); assert.deepEqual(sheets(referenceWorkbook), sheets(workbook)); xlsxBytes = bytes.length;
  }
  return { printHtmlDigest: digest(html), workbookValueDigest: digest(sheets(workbook)), rows: data.rows.length, xlsxBytes, pdf: "Production print HTML/data parity only; no browser rendering or binary PDF verification" };
}
export function v5Plan(plan: unknown) {
  const tables: any[] = [];
  const walk = (value: any) => {
    if (!value || typeof value !== "object") return;
    if (value.table_name) tables.push({ table: value.table_name, access: value.access_type ?? null, key: value.key ?? null, possibleKeys: value.possible_keys ?? [], estimatedRowsExaminedPerScan: value.rows_examined_per_scan ?? null, estimatedRowsProducedPerJoin: value.rows_produced_per_join ?? null });
    Object.values(value).forEach(walk);
  };
  walk(plan); return { tables, estimatedRootCost: (plan as any)?.query_block?.cost_info ?? null };
}
export function v5Statistics(times: number[]) {
  assert.ok(times.length >= 3 && times.every(t => Number.isFinite(t) && t >= 0));
  const sorted = [...times].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
  return { samplesMs: times, medianMs: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2, minMs: sorted[0], maxMs: sorted.at(-1), p95Ms: null, p95Reason: "Fewer than 20 samples; do not present an unstable p95" };
}

export default async function run({ s, storeA, storeB, conn, add, rows }: any) {
  const config = v5Config(process.env, storeA, storeB);
  const started = performance.now();
  const check = () => assert.ok(performance.now() - started < config.deadlineMs, "V5 deadline exceeded; stop and allocate a fresh lab for rerun");
  const safeRows = async (text: string, params: any[] = []) => { check(); return rows(text, params); };
  const isolation = await v5Isolation(conn, config, storeA, storeB, safeRows);
  const f = v5Fixture(storeA, config.count);
  // Fixed bounded projection; no source-history SELECT is used as a reference.
  const freshAdd = async (table: any, values: any[]) => { check(); assert.ok(values.length <= 6004); await add(table, values); check(); };
  const { storeCustomers } = await import("../../../drizzle/customerDirectorySchema.ts");
  await freshAdd(s.suppliers, [{ id: f.supplierId, storeId: storeA, name: "Synthetic supplier", preferredCurrency: "IQD" }]);
  await freshAdd(storeCustomers, [{ id: f.customerId, storeId: storeA, name: "Synthetic customer", nameKey: "synthetic customer", publicCode: `${storeA}-C`, requestKeyHash: "3".repeat(64), payloadHash: "4".repeat(64) }]);
  await freshAdd(s.debts, f.debts); await freshAdd(s.debtTransactions, f.history); await freshAdd(s.debtPayments, f.customerPayments);
  await freshAdd(s.installments, [f.installment]); await freshAdd(s.installmentTransactions, f.installmentHistory); await freshAdd(s.installmentPayments, f.installmentPayments);
  await freshAdd(s.supplierPurchases, f.purchases); await freshAdd(s.supplierPayments, f.payments); await freshAdd(s.financialReversals, f.reversals); await freshAdd(s.auditLog, f.audit);
  for (const variant of ["baseline", "candidate"] as const) {
    // Recheck absence and identity immediately before each lab-only CREATE.
    assert.equal((await safeRows("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME=?", [config.dbName, TWINS[variant]])).length, 0);
    assert.equal((await safeRows("SELECT DATABASE() db"))[0].db, config.dbName);
    await safeRows(v5AuditTableSql(variant));
    await safeRows(`INSERT INTO \`${TWINS[variant]}\` (id,store_id,user_id,action,resource,resource_id,details,ip_address,user_agent,created_at) SELECT id,store_id,user_id,action,resource,resource_id,details,ip_address,user_agent,created_at FROM audit_log`);
    assert.equal(Number((await safeRows(`SELECT COUNT(*) n FROM \`${TWINS[variant]}\``))[0].n), f.audit.length);
    // Strong clone parity beyond counts: every persisted column matches.
    assert.equal(Number((await safeRows(`SELECT COUNT(*) n FROM audit_log a LEFT JOIN \`${TWINS[variant]}\` b ON a.id=b.id WHERE b.id IS NULL OR BINARY a.id<>BINARY b.id OR NOT (BINARY a.store_id <=> BINARY b.store_id AND BINARY a.user_id <=> BINARY b.user_id AND BINARY a.action <=> BINARY b.action AND BINARY a.resource <=> BINARY b.resource AND BINARY a.resource_id <=> BINARY b.resource_id AND BINARY a.details <=> BINARY b.details AND BINARY a.ip_address <=> BINARY b.ip_address AND BINARY a.user_agent <=> BINARY b.user_agent AND a.created_at <=> b.created_at)`))[0].n), 0);
    await safeRows(`ANALYZE TABLE \`${TWINS[variant]}\``);
  }
  const evidence: any = { executed: true, issue: "XM-15-02", protocol: "Fresh persisted application tables; identical audit twins, candidate key only on disposable twin; production readers on one read-only repeatable snapshot per complete period", runtime: { node: process.version, platform: process.platform, arch: process.arch }, isolation, config: { count: config.count, samples: config.samples, deadlineMs: config.deadlineMs }, dataset: { customerHistory: f.history.length, purchases: f.purchases.length, audit: f.audit.length, years: "2020-2027", hash: digest(f) }, measurements: [], plans: [], exports: [], writeOverhead: {}, limitations: [] };
  let active: any = null;
  const executor = (variant?: keyof typeof TWINS) => ({ execute: async (query: any) => {
    const compiled = v5Compile(query, variant), t = performance.now();
    const result = await safeRows(compiled.sql, compiled.params);
    if (active) { active.queries++; active.loadedRows += result.length; active.maxRows = Math.max(active.maxRows, result.length); active.queryMs.push(performance.now() - t); }
    assert.ok(result.length <= 201, "Historical detail rows crossed the bounded DB boundary"); return [result, []];
  } });
  const inSnapshot = async <T>(fn: () => Promise<T>): Promise<T> => {
    await safeRows("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"); await safeRows("START TRANSACTION READ ONLY");
    try { const result = await fn(); await safeRows("COMMIT"); return result; } catch (error) { await conn.rollback(); throw error; }
  };
  const status = async () => Object.fromEntries((await safeRows("SHOW SESSION STATUS WHERE Variable_name IN ('Handler_read_first','Handler_read_key','Handler_read_next','Handler_read_prev','Handler_read_rnd','Handler_read_rnd_next')")).map((r: any) => [r.Variable_name, Number(r.Value)]));
  const measure = async (name: string, variant: string, fn: () => Promise<any>, verify: (value: any) => void) => {
    const stats: any = { queries: 0, loadedRows: 0, maxRows: 0, queryMs: [] }, before = await status(); active = stats;
    const t = performance.now(), rssBefore = process.memoryUsage().rss;
    try { const value = await inSnapshot(fn); const ms = performance.now() - t; active = null; verify(value);
      const after = await status();
      return { name, variant, durationMs: ms, processRssBefore: rssBefore, processRssAfter: process.memoryUsage().rss, ...stats, handlerReads: Object.fromEntries(Object.keys(before).map(k => [k, after[k] - before[k]])), rowsExamined: null };
    } finally { active = null; }
  };
  const allPages = async (role: "customer" | "supplier", variant: keyof typeof TWINS, range: any, reference: any) => inSnapshot(async () => {
    const entries: any[] = []; let page: number | null = 0, reads = 0;
    while (page !== null) {
      check(); assert.ok(reads++ < Math.ceil(reference.entries.length / 200) + 1);
      const result: any = role === "customer" ? await readCustomerStatementPage(executor(), storeA, f.sources, { ...range, page }) : await readSupplierStatementPage(executor(variant), storeA, { supplierId: f.supplierId, ...range, page }, f.opening);
      assert.deepEqual(result.totalsByCurrency, reference.totalsByCurrency); assert.equal(result.paging.incomplete, false);
      assert.deepEqual(result.entries, reference.entries.slice(page * 200, page * 200 + 200)); entries.push(...result.entries); page = result.paging.nextPage;
    }
    assert.deepEqual(entries, reference.entries); assert.equal(new Set(entries.map(r => r.id)).size, entries.length);
  });
  // Compare both variants for every range; warm up once and alternate order to
  // reduce first-run/cache bias. Query-only durations are separate from parity.
  for (const range of V5_RANGES) {
    const { name, ...period } = range;
    const customerReference = buildCustomerStatement({ ...f.customerInput, ...period });
    const supplierReference = buildSupplierStatement({ ...f.supplierInput, ...period, opening: f.opening });
    const customerRead = () => readCustomerStatementPeriod(executor(), storeA, f.sources, period);
    const supplierRead = (variant: keyof typeof TWINS) => readSupplierStatementPeriod(executor(variant), storeA, { supplierId: f.supplierId, ...period }, f.opening);
    const warmCustomer = await inSnapshot(customerRead); v5Parity(warmCustomer, customerReference);
    const customerRuns = [];
    for (let i = 0; i < config.samples; i++) customerRuns.push(await measure(`${name}.customer`, "application", customerRead, r => v5Parity(r, customerReference)));
    evidence.measurements.push({ name: `${name}.customer`, variant: "application", ...v5Statistics(customerRuns.map(r => r.durationMs)), runs: customerRuns });
    const paired: Record<string, any[]> = { baseline: [], candidate: [] };
    for (const variant of ["baseline", "candidate"] as const) { const warm = await inSnapshot(() => supplierRead(variant)); v5Parity(warm, supplierReference); await allPages("supplier", variant, period, supplierReference); }
    await allPages("customer", "baseline", period, customerReference);
    for (let i = 0; i < config.samples; i++) for (const variant of (i % 2 ? ["candidate", "baseline"] : ["baseline", "candidate"]) as (keyof typeof TWINS)[]) {
      paired[variant].push(await measure(`${name}.supplier`, variant, () => supplierRead(variant), r => v5Parity(r, supplierReference))); console.log(`v5statement ${name} ${variant} ${i + 1}/${config.samples}`);
    }
    for (const variant of ["baseline", "candidate"] as const) evidence.measurements.push({ name: `${name}.supplier`, variant, ...v5Statistics(paired[variant].map(r => r.durationMs)), runs: paired[variant] });
    for (const [role, actual, reference] of [["customer", warmCustomer, customerReference], ["supplier", await inSnapshot(() => supplierRead("candidate")), supplierReference]] as const) evidence.exports.push({ range: name, role, ...await v5ExportParity(actual, reference, role, period, true) });
    const queries = { customer: buildCustomerStatementPageQueries(storeA, f.sources, { ...period, page: 0 }), supplier: buildSupplierStatementPageQueries(storeA, { supplierId: f.supplierId, ...period, page: 0 }) };
    for (const role of ["customer", "supplier"] as const) for (const [part, query] of Object.entries(queries[role])) for (const variant of role === "supplier" ? ["baseline", "candidate"] as const : [undefined]) {
      const compiled = v5Compile(query, variant);
      const json = await safeRows(`EXPLAIN FORMAT=JSON ${compiled.sql}`, compiled.params);
      const plan = v5Plan(JSON.parse(String(Object.values(json[0])[0])));
      // MySQL <8.0.18 can produce estimated JSON but not EXPLAIN ANALYZE.
      let actualTree: string | null = null, actualPlanUnavailable: string | null = null;
      try { const analyzed = await inSnapshot(() => safeRows(`EXPLAIN ANALYZE ${compiled.sql}`, compiled.params)); actualTree = String(Object.values(analyzed[0])[0]); assert.ok(actualTree.length <= 120000); }
      catch (error: any) { if (![1064, 1235].includes(error.errno)) throw error; actualPlanUnavailable = "Engine does not support EXPLAIN ANALYZE"; }
      evidence.plans.push({ range: name, role, part, variant: variant ?? "application", ...plan, actualTree, actualPlanUnavailable, rowsExamined: null });
    }
  }
  // Tenant leakage checks use the actual scoped SQL adapters, not a mock. The
  // customer audit correctly fails when A's private parents are supplied to B.
  await assert.rejects(inSnapshot(() => readCustomerStatementPage(executor(), storeB, f.sources, { ...V5_RANGES[0], page: 0 })), /STATEMENT_RESULT_INVALID/);
  const other = await inSnapshot(() => readSupplierStatementPage(executor("candidate"), storeB, { supplierId: f.supplierId, dateFrom: "2026-12-01", dateTo: "2026-12-31", page: 0 }));
  assert.deepEqual(other.entries, []); assert.deepEqual(other.totalsByCurrency, { IQD: { opening: 0, closing: 0, current: 0 }, USD: { opening: 0, closing: 0, current: 0 } });
  // Paired identical INSERTs in rollback-only transactions: no lasting write
  // probe rows. Never time DDL or clone setup as normal application writes.
  const writes: Record<string, number[]> = { baseline: [], candidate: [] };
  for (let sample = 0; sample < config.samples; sample++) for (const variant of (sample % 2 ? ["candidate", "baseline"] : ["baseline", "candidate"]) as (keyof typeof TWINS)[]) {
    check(); await conn.beginTransaction();
    try {
      const t = performance.now();
      for (let i = 0; i < 25; i++) await safeRows(`INSERT INTO \`${TWINS[variant]}\` (id,store_id,action,resource,resource_id,details,created_at) VALUES (?,?,?,?,?,?,?)`, [`${storeA}-write-${sample}-${i}`, storeA, "supplier_purchase_financial_correction", "supplier_purchases", f.purchases[0].id, JSON.stringify(f.corrections[0]), "2026-12-21 09:00:00"]);
      writes[variant].push(performance.now() - t);
    } finally { await conn.rollback(); }
  }
  for (const variant of ["baseline", "candidate"] as const) {
    assert.equal(Number((await safeRows(`SELECT COUNT(*) n FROM \`${TWINS[variant]}\``))[0].n), f.audit.length);
    evidence.writeOverhead[variant] = { writesPerSample: 25, rollbackOnly: true, ...v5Statistics(writes[variant]) };
  }
  const beforeWrite = evidence.writeOverhead.baseline.medianMs, afterWrite = evidence.writeOverhead.candidate.medianMs;
  evidence.writeOverhead.comparison = { medianDeltaMs: afterWrite - beforeWrite, medianRatio: beforeWrite > 0 ? afterWrite / beforeWrite : null };
  evidence.indexes = await safeRows("SELECT TABLE_NAME tableName,INDEX_NAME indexName,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnsUsed FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=? AND TABLE_NAME IN ('audit_log',?,?) GROUP BY TABLE_NAME,INDEX_NAME", [config.dbName, TWINS.baseline, TWINS.candidate]);
  assert.ok(evidence.indexes.some((r: any) => r.tableName === TWINS.candidate && r.indexName === CANDIDATE_KEY && r.columnsUsed === "store_id,resource,action,resource_id"));
  assert.ok(!evidence.indexes.some((r: any) => r.tableName !== TWINS.candidate && r.indexName === CANDIDATE_KEY));
  evidence.auditComparison = V5_RANGES.map(range => {
    const baseline = evidence.measurements.find((r: any) => r.name === `${range.name}.supplier` && r.variant === "baseline"), candidate = evidence.measurements.find((r: any) => r.name === baseline.name && r.variant === "candidate");
    return { range: range.name, medianDeltaMs: candidate.medianMs - baseline.medianMs, medianRatio: baseline.medianMs > 0 ? candidate.medianMs / baseline.medianMs : null, candidateUsed: evidence.plans.some((p: any) => p.range === range.name && p.variant === "candidate" && p.tables.some((t: any) => t.key === CANDIDATE_KEY)), accuracy: "Exact entries, running balances, all currency/period totals and export data matched reference in every sample" };
  });
  for (const table of ["cash_register_transactions", "journal_entries"]) assert.equal(Number((await safeRows(`SELECT COUNT(*) n FROM ${table}`))[0].n), 0);
  evidence.finalAllocatedBytes = Number((await safeRows("SELECT COALESCE(SUM(DATA_LENGTH+INDEX_LENGTH),0) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=?", [config.dbName]))[0].n);
  assert.ok(evidence.finalAllocatedBytes < 50 * 1024 * 1024); evidence.elapsedMs = performance.now() - started;
  evidence.limitations = ["Execution=true only describes this explicitly authorized persisted run. No DB run was performed during implementation or synthetic tests.", "At most 5000 base movements and purchases, 6004 audit rows per twin, 10 samples and a 60-second cooperative deadline; not million-row scalability proof. MySQL calls cannot be forcibly canceled by this module; the harness has its own deadline.", "JSON EXPLAIN scan counts/costs are estimates. EXPLAIN ANALYZE trees and session handler-read deltas are separate evidence, not exact rows-examined counters; rowsExamined remains null. P95 is withheld below 20 samples.", "Twins differ only by the inline candidate key. Cache, physical placement and process RSS are not controlled; write probes are rollback-only inserts, not durable-write/commit or production workload overhead.", "Production statement readers and production workbook/print-HTML helpers are exercised. Authorization routers, browser UI, physical PDF rendering/downloads, production engines and commercial policies are not certified.", "No production index recommendation or migration is made automatically. Review measured audit access/accuracy/write costs and resource limits before any later index decision.", "Synthetic rows/tables are intentionally left intact for inspection. A rerun requires a separately provisioned fresh dedicated DB; never delete/truncate/drop here."];
  return evidence;
}
