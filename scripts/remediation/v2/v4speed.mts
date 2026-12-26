import assert from "node:assert/strict";

/** OPTIONAL ONLY. Parent may select V2_MODULE=v4speed in the existing v2lab.mts
 * harness after provisioning a brand-new disposable synthetic target. The
 * harness enforces loopback identity, direct schema grants and ownership.
 * Explicit XM_V4_STATEMENT_BENCH=isolated-synthetic is required too. This module
 * never provisions, truncates, drops, deletes, opens a connection or activates
 * a commercial policy. No benchmark was executed during implementation. */
export default async function run({ s, ctx, storeA, storeB, pool, add, rows }: any) {
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(process.env.V2_MODULE, "v4speed");
  assert.equal(process.env.XM_V4_STATEMENT_BENCH, "isolated-synthetic");
  const count = Number(process.env.XM_V4_STATEMENT_ROWS ?? "601");
  const samples = Number(process.env.XM_V4_STATEMENT_SAMPLES ?? "5");
  assert.ok(Number.isSafeInteger(count) && count >= 201 && count <= 10000);
  assert.ok(Number.isSafeInteger(samples) && samples >= 3 && samples <= 30);
  assert.match(storeA, /^a[a-f0-9]{8}$/); assert.match(storeB, /^b[a-f0-9]{8}$/);
  const { MySqlDialect } = await import("drizzle-orm/mysql-core");
  const { accountingRouter } = await import("../../../server/accountingRouter.ts");
  const { supplierPaymentsRouter } = await import("../../../server/supplierRouter.ts");
  const { buildCustomerStatement } = await import("../../../server/customerStatement.ts");
  const { buildSupplierStatement } = await import("../../../server/supplierStatement.ts");
  const { buildCustomerStatementPageQueries } = await import("../../../server/customerStatementPerformance.ts");
  const { buildSupplierStatementPageQueries } = await import("../../../server/supplierStatementPerformance.ts");
  const { storeCustomers } = await import("../../../drizzle/customerDirectorySchema.ts");
  assert.deepEqual(await rows("SELECT id,name FROM stores WHERE id=?", ["v2-lab-marker"]), [{ id: "v2-lab-marker", name: "Synthetic V2 only" }]);
  for (const table of ["debts", "supplier_purchases", "supplier_payments", "audit_log"]) {
    assert.equal(Number((await rows(`SELECT COUNT(*) n FROM ${table} WHERE store_id IN (?,?)`, [storeA, storeB]))[0].n), 0, "Use new synthetic stores only");
  }
  const id = (part: string) => `${storeA}-v4-${part}`;
  const stamp = (day: string) => new Date(`${day}T09:00:00Z`);
  const range = { dateFrom: "2026-12-01", dateTo: "2026-12-31" };
  const day = (i: number) => i < Math.floor(count / 2) ? `202${i % 6}-01-15` : "2026-12-15";
  const supplierId = id("supplier"), customerId = id("customer");
  await add(s.suppliers, [{ id: supplierId, storeId: storeA, name: id("Synthetic supplier"), preferredCurrency: "IQD" }]);
  await add(storeCustomers, [{ id: customerId, storeId: storeA, name: id("Synthetic customer"), nameKey: id("synthetic customer"), publicCode: id("C"), requestKeyHash: "3".repeat(64), payloadHash: "4".repeat(64) }]);
  const history = Array.from({ length: count }, (_, i) => ({ id: id(`h${String(i).padStart(6, "0")}`), debtId: id(i % 2 ? "usd" : "iqd"), type: "purchase", amount: i % 2 ? "0.25" : "1000", description: "حركة اختبار مخزنة", transactionDate: day(i), createdAt: stamp(day(i)) }));
  const customerPayments = [{ id: id("pay"), debtId: id("iqd"), amount: "100", paymentDate: "2026-12-20", createdAt: stamp("2026-12-20") }, { id: id("refund"), debtId: id("iqd"), amount: "-100", paymentDate: "2027-01-01", createdAt: stamp("2027-01-01") }];
  const debts = [{ id: id("iqd"), storeId: storeA, customerProfileId: customerId, customerName: id("Synthetic customer"), currency: "IQD", totalAmount: String(Math.ceil(count / 2) * 1000), paidAmount: "0", remainingAmount: String(Math.ceil(count / 2) * 1000) }, { id: id("usd"), storeId: storeA, customerProfileId: customerId, customerName: id("Synthetic customer"), currency: "USD", totalAmount: String(Math.floor(count / 2) * 0.25), paidAmount: "0", remainingAmount: String(Math.floor(count / 2) * 0.25) }];
  const purchases = Array.from({ length: count }, (_, i) => ({ id: id(`p${String(i).padStart(6, "0")}`), storeId: storeA, supplierId, name: "شراء اختبار مخزن", productType: "accessory", quantity: 1, purchaseDate: day(i), purchaseCurrency: i % 2 ? "USD" : "IQD", priceOriginal: i % 2 ? "0.25" : "1000", priceUSD: i % 2 ? "0.25" : "0", priceIQD: 1000, createdAt: stamp(day(i)) }));
  const payments = [{ id: id("spay"), storeId: storeA, supplierId, paymentCurrency: "IQD", amountOriginal: "100", paymentDate: "2026-12-20", createdAt: stamp("2026-12-20") }];
  const reversal = { id: id("sreverse"), storeId: storeA, sourceType: "supplier_payment", sourceId: payments[0].id, reversalDate: "2027-01-01", reason: "عكس لاحق", reversedBy: `lab-${storeA}`, amountIQD: 100, createdAt: stamp("2027-01-01") };
  const correction = { version: 2, id: id("correction"), storeId: storeA, supplierId, purchaseId: purchases[0].id, effectiveDate: "2026-12-21", currency: "IQD", delta: 10, reason: "تصحيح مؤرخ", sequence: 1, before: { priceOriginal: 1000, priceIQD: 1000, priceUSD: 0 }, after: { priceOriginal: 1010, priceIQD: 1010, priceUSD: 0 }, inventoryPolicy: "remaining_stock_only", historicalSaleCostRecalculated: false, createdAt: stamp("2026-12-21") };
  await add(s.debts, debts); await add(s.debtTransactions, history); await add(s.debtPayments, customerPayments);
  await add(s.supplierPurchases, purchases); await add(s.supplierPayments, payments); await add(s.financialReversals, [reversal]);
  const unrelatedAudit = Array.from({ length: Math.min(count, 2000) }, (_, i) => ({ id: id(`audit${i}`), storeId: storeA, action: "synthetic_unrelated_audit", resource: "inventory", resourceId: id(`unrelated${i}`), details: JSON.stringify({ version: 1, synthetic: true }), createdAt: stamp("2023-01-01") }));
  await add(s.auditLog, [...unrelatedAudit, { id: correction.id, storeId: storeA, action: "supplier_purchase_financial_correction", resource: "supplier_purchases", resourceId: purchases[0].id, details: JSON.stringify(correction), createdAt: correction.createdAt }]);
  const acc = accountingRouter.createCaller(ctx(storeA));
  const purchaseCaller = supplierPaymentsRouter.createCaller(ctx(storeA));
  const customerReference = buildCustomerStatement({ debts, installments: [], debtHistory: history, debtCollections: customerPayments.map(payment => ({ payment })), installmentHistory: [], installmentCollections: [], ...range });
  const supplierReference = buildSupplierStatement({ purchases, payments, reversals: [{ payment: payments[0], reversal }], corrections: [correction as any], ...range });
  const evidence: any = { executed: true, method: "Actual persisted application tables and actual permission-protected tRPC callers in isolated v2lab", dataset: { movements: count, purchases: count, unrelatedAudit: unrelatedAudit.length, years: "2020-2027" }, samples, runtime: { node: process.version, platform: process.platform, arch: process.arch }, measurements: [], plans: {}, limitations: [] };
  evidence.engine = (await rows("SELECT VERSION() version"))[0].version;
  let active: any = null;
  const restores: (() => void)[] = [], seen = new WeakSet<object>();
  const observe = (connection: any) => {
    if (seen.has(connection)) return; seen.add(connection);
    for (const method of ["query", "execute"]) {
      const original = connection[method]; if (typeof original !== "function") continue;
      connection[method] = function (...args: any[]) {
        const target = active;
        if (target) { target.queries++; if (/^\s*(SELECT|WITH)\b/i.test(String(args[0]?.sql ?? args[0]))) target.selects++; }
        const promise = original.apply(this, args);
        return promise && typeof promise.then === "function" ? promise.then((value: any) => { if (target && Array.isArray(value?.[0])) { target.loadedRows += value[0].length; target.maxRows = Math.max(target.maxRows, value[0].length); } return value; }) : promise;
      };
      restores.push(() => { connection[method] = original; });
    }
  };
  observe(pool); const getConnection = pool.getConnection;
  pool.getConnection = async function (...args: any[]) { const connection = await getConnection.apply(this, args); observe(connection); return connection; };
  restores.push(() => { pool.getConnection = getConnection; });
  const measure = async (name: string, fn: () => Promise<any>, verify: (result: any) => void) => {
    const times: number[] = []; let peakRss = process.memoryUsage().rss; const queryCounts: any[] = [];
    for (let i = 0; i < samples; i++) {
      const stats = { queries: 0, selects: 0, loadedRows: 0, maxRows: 0 }; active = stats;
      const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 10);
      const start = performance.now();
      try { const result = await fn(); times.push(performance.now() - start); verify(result); }
      finally { clearInterval(sampler); active = null; }
      assert.ok(stats.maxRows <= 201, "Statement history crossed the bounded DB transfer"); queryCounts.push(stats); console.log(`v4statement sample ${name} ${i + 1}/${samples}`);
    }
    times.sort((a, b) => a - b);
    evidence.measurements.push({ name, medianMs: times[Math.floor(times.length / 2)], p95Ms: samples >= 20 ? times[Math.ceil(samples * 0.95) - 1] : null, sampledPeakProcessRss: peakRss, queryCounts });
  };
  try {
    await measure("customerPage0", () => acc.statements.customer({ customerProfileId: customerId, ...range, page: 0 }), result => { assert.deepEqual(result.entries, customerReference.entries.slice(0, 200)); assert.deepEqual(result.totalsByCurrency, customerReference.totalsByCurrency); assert.deepEqual(result.warnings, customerReference.warnings); });
    await measure("supplierPage0", () => acc.statements.supplier({ supplierId, ...range, page: 0 }), result => { assert.deepEqual(result.entries, supplierReference.entries.slice(0, 200)); assert.deepEqual(result.totalsByCurrency, supplierReference.totalsByCurrency); });
    for (const [kind, reference] of [["customer", customerReference], ["supplier", supplierReference]] as const) {
      const collected: any[] = []; let page: number | null = 0;
      while (page !== null) {
        const value: any = kind === "customer" ? await acc.statements.customer({ customerProfileId: customerId, ...range, page }) : await acc.statements.supplier({ supplierId, ...range, page });
        assert.deepEqual(value.totalsByCurrency, reference.totalsByCurrency); assert.equal(value.paging.incomplete, false); assert.ok(value.entries.length <= 200);
        collected.push(...value.entries); page = value.paging.nextPage;
      }
      assert.deepEqual(collected, reference.entries); assert.equal(new Set(collected.map(row => row.id)).size, collected.length);
    }
    await measure("customerCompleteSelectedPeriod", () => acc.statements.customer({ customerProfileId: customerId, ...range }), result => { assert.deepEqual(result.entries, customerReference.entries); });
    await measure("supplierCompleteSelectedPeriod", () => purchaseCaller.accountStatement({ supplierId, ...range }), result => { assert.deepEqual(result.entries, supplierReference.entries); assert.equal(result.summary.purchaseCount, supplierReference.entries.filter(row => row.type === "purchase").length); });
    await assert.rejects(accountingRouter.createCaller(ctx(storeB)).statements.customer({ customerProfileId: customerId, ...range, page: 0 }), (error: any) => error.code === "NOT_FOUND");
    await assert.rejects(accountingRouter.createCaller(ctx(storeB)).statements.supplier({ supplierId, ...range, page: 0 }), (error: any) => error.code === "NOT_FOUND");
    const customerQueries = buildCustomerStatementPageQueries(storeA, { debts, installments: [] }, { ...range, page: 0 });
    const supplierQueries = buildSupplierStatementPageQueries(storeA, { supplierId, ...range, page: 0 });
    const dialect = new MySqlDialect();
    for (const [name, queries] of [["customer", customerQueries], ["supplier", supplierQueries]] as const) for (const [part, query] of Object.entries(queries)) {
      const compiled = dialect.sqlToQuery(query);
      const result = await rows("EXPLAIN FORMAT=JSON " + compiled.sql, compiled.params);
      const plan = JSON.parse(String(Object.values(result[0])[0])); const tables: any[] = [];
      const walk = (value: any) => { if (!value || typeof value !== "object") return; if (value.table_name) tables.push({ table: value.table_name, access: value.access_type, key: value.key ?? null, possibleKeys: value.possible_keys ?? [], rowsExaminedPerScan: value.rows_examined_per_scan ?? null, rowsProducedPerJoin: value.rows_produced_per_join ?? null, attachedCondition: value.attached_condition ?? null, cost: value.cost_info ?? null }); Object.values(value).forEach(walk); };
      walk(plan); evidence.plans[`${name}.${part}`] = { tables, rootCost: plan.query_block?.cost_info ?? null };
    }
    evidence.indexes = await rows("SELECT TABLE_NAME tableName,INDEX_NAME indexName,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnsUsed FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('audit_log','supplier_purchases','supplier_payments','debt_transactions','debt_payments') GROUP BY TABLE_NAME,INDEX_NAME");
    evidence.reconciliation = { customer: customerReference.totalsByCurrency, supplier: supplierReference.totalsByCurrency, exactEntriesBothRoles: true, allPages: true, otherStoreRejected: true };
    for (const table of ["cash_register_transactions", "journal_entries"]) assert.equal(Number((await rows(`SELECT COUNT(*) n FROM ${table} WHERE store_id IN (?,?)`, [storeA, storeB]))[0].n), 0);
    evidence.limitations = ["Execution evidence applies only to this opt-in run in the disposable synthetic lab; script preparation itself is not performance verification.", "At most 10000 stored movements and purchases; not proof of 100000 or million-row scalability.", "EXPLAIN estimated scans/cost are captured, not optimizer execution counters. Audit_log is measured with unrelated rows, without creating indexes or changing schema.", "Sampled RSS includes the Node process, fixtures, GC and imports; not per-request allocation. P95 is null below 20 samples.", "Explicit pages are independent snapshots; compatibility complete-period reads share one transaction. No physical browser/device or TiDB acceptance implied."];
    return evidence;
  } finally { restores.reverse().forEach(restore => restore()); }
}
