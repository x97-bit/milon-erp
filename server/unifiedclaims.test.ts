import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { UnifiedScope } from "../shared/unified";
import { claims } from "./unifiedclaims";

const dialect = new MySqlDialect();
const scope: UnifiedScope = {
  storeId: "SYNTHETIC-STORE-A", partyId: "SYNTHETIC-PARTY", customer: "SYNTHETIC-CUSTOMER-A",
  can: { debt: true, installment: true, sale: false, maintenance: false, supplier: false, delivery: false, voucher: false },
};
const compile = (query: SQL) => dialect.sqlToQuery(query);
const all = () => claims(scope).map(compile);
const expectedColumns = ["eventKey", "section", "sourceId", "ref", "eventDate", "label", "currency", "amount", "remaining", "side", "due", "paid", "method", "reversalOf", "incomplete"];

// Locate only the outer SELECT projection; nested CASE/functions/subqueries can
// themselves contain AS aliases and FROM keywords.
function projection(query: string): string {
  let depth = 0, quoted = false;
  for (let i = 6; i < query.length; i++) {
    if (query[i] === "'") {
      if (quoted && query[i + 1] === "'") { i++; continue; }
      quoted = !quoted;
    }
    if (quoted) continue;
    if (query[i] === "(") depth++;
    if (query[i] === ")") depth--;
    if (depth === 0 && /^\sFROM\s/i.test(query.slice(i))) return query.slice(6, i);
  }
  throw new Error("No outer FROM");
}

beforeEach(() => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "0");
});
afterEach(() => vi.unstubAllEnvs());

describe("unified claims SQL fragments (synthetic, no database)", () => {
  it("requires an explicit customer ID and a store, never supplier/name/phone fallback", () => {
    expect(claims({ ...scope, customer: undefined, supplier: "SYNTHETIC-SUPPLIER" })).toEqual([]);
    expect(claims({ ...scope, customer: "" })).toEqual([]);
    expect(claims({ ...scope, storeId: "" })).toEqual([]);
    expect(all().map(q => q.sql).join(" ")).not.toMatch(/customer_?name|customer_?phone|notes\s+AS\s+label/i);
  });

  it("guards each domain independently before constructing its queries", () => {
    expect(claims({ ...scope, can: { ...scope.can, debt: false, installment: false } })).toEqual([]);
    const debt = claims({ ...scope, can: { ...scope.can, installment: false } }).map(compile);
    expect(debt).toHaveLength(3);
    expect(debt.every(q => q.sql.includes("FROM debt"))).toBe(true);
    expect(debt.map(q => q.sql).join(" ")).not.toContain("FROM installments");
    const contracts = claims({ ...scope, can: { ...scope.can, debt: false } }).map(compile);
    expect(contracts).toHaveLength(3);
    expect(contracts.every(q => q.sql.includes("FROM installment"))).toBe(true);
    expect(contracts.map(q => q.sql).join(" ")).not.toContain("FROM debt_payments");
  });

  it("projects exactly the 15 CTE columns in order, without semicolons or quoted aliases", () => {
    const queries = all();
    expect(queries).toHaveLength(6);
    for (const query of queries) {
      expect([...projection(query.sql).matchAll(/\bAS\s+([A-Za-z][A-Za-z0-9]*)\s*(?:,|$)/gi)].map(m => m[1])).toEqual(expectedColumns);
      expect(query.sql).not.toContain(";");
      expect(query.sql).not.toContain("`");
      expect(query.sql).toMatch(/^SELECT /);
    }
    const cte = compile(sql`WITH rows_cte (${sql.raw(expectedColumns.join(", "))}) AS (${sql.join(claims(scope), sql` UNION ALL `)}) SELECT * FROM rows_cte`);
    expect(cte.sql.match(/ UNION ALL /g)).toHaveLength(5);
  });

  it("binds tenant/customer values and authorizes every child through its parent", () => {
    const custom = { ...scope, storeId: "SYNTHETIC-' OR 1=1 --", customer: "SYNTHETIC-' UNION SELECT" };
    for (const query of claims(custom).map(compile)) {
      expect(query.sql).not.toContain(custom.storeId);
      expect(query.sql).not.toContain(custom.customer);
      expect(query.params).toContain(custom.storeId);
      expect(query.params).toContain(custom.customer);
      expect(query.params.every(p => p === custom.storeId || p === custom.customer)).toBe(true);
      expect(query.sql).toMatch(/[di]\.store_id = \?/);
    }
    expect(all()[1].sql).toContain("INNER JOIN debts d ON d.id = t.debt_id");
    expect(all()[2].sql).toContain("INNER JOIN debts d ON d.id = dp.debt_id");
    expect(all()[4].sql).toContain("INNER JOIN installments i ON i.id = it.installment_id");
    expect(all()[5].sql).toContain("INNER JOIN installments i ON i.id = ip.installment_id");
  });

  it("uses authoritative DECIMAL remaining once, never recomputes a second movement balance", () => {
    for (const [index, query] of all().entries()) {
      const columns = projection(query.sql);
      expect(columns).toContain("AS DECIMAL(20, 2)");
      if (index !== 0 && index !== 3) {
        expect(columns).toContain("NULL AS remaining, NULL AS side");
      } else {
        expect(columns).toContain("remaining_amount AS DECIMAL(20, 2)");
        expect(columns).toContain("ELSE NULL END AS remaining");
      }
    }
    expect(projection(all()[0].sql)).not.toContain("SUM(t.amount)");
    expect(all()[0].sql).toContain("d.remaining_amount <> GREATEST(d.total_amount - d.paid_amount, 0)");
    expect(all()[0].sql).toContain("d.legacy_opening_total_amount IS NOT NULL");
  });

  it("finds overlap by sale/maintenance IDs and does not deduplicate equal amounts/dates", () => {
    const debt = all()[0].sql;
    expect(debt).toContain("dt2.sale_id = dt1.sale_id");
    expect(debt).toContain("dt2.external_maintenance_id = dt1.external_maintenance_id");
    expect(debt).toContain("dss.linked_installment_id");
    expect(debt).toContain("od.store_id = ?");
    const contract = all()[3].sql;
    expect(contract).toContain("it.sale_id = ins.id");
    expect(contract).toContain("idb.store_id = ?");
    for (const q of all()) expect(q.sql).not.toMatch(/SELECT DISTINCT|ROW_NUMBER|LIMIT|OFFSET/);
  });

  it("requires exactly one explicit persisted contract owner and suppresses ambiguous child history", () => {
    for (const q of all().slice(3)) {
      expect(q.sql).toContain("os.store_id = ?");
      expect(q.sql).toContain("os.customer_profile_id AS profile_id");
      expect(q.sql).toContain("GROUP BY e.installment_id");
      expect(q.sql).toContain("own.evidence_count = 1 AND own.claims = 1");
      expect(q.sql).not.toMatch(/os\.status\s*=/); // voided ownership remains evidence
    }
    for (const q of all().slice(4)) expect(q.sql).toMatch(/WHERE i\.store_id = \? AND own\.claims > 0 AND own\.evidence_count = 1/);
    expect(projection(all()[3].sql)).toContain("THEN CAST(i.total_price AS DECIMAL(20, 2)) ELSE NULL END AS amount");
  });

  it("preserves the optional ownership-table feature gate, including degraded reads", () => {
    expect(all().map(q => q.sql).join(" ")).not.toContain("customer_contract_links");
    vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    for (const q of all().slice(3)) {
      expect(q.sql).toContain("FROM customer_contract_links cl");
      expect(q.sql).toContain("cl.store_id = ?");
    }
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    expect(all().map(q => q.sql).join(" ")).not.toContain("customer_contract_links");
  });

  it("keeps business-day dates, validates calendar days and converts only debt registration to Baghdad", () => {
    const queries = all();
    expect(queries[0].sql).toContain("UNIX_TIMESTAMP(d.created_at)");
    expect(queries[0].sql).toContain("1970-01-01 03:00:00");
    for (const index of [1, 2, 3, 4, 5]) {
      expect(queries[index].sql).toContain("LAST_DAY(CONCAT(LEFT(");
      expect(queries[index].sql).not.toContain("created_at");
    }
    expect(queries[1].sql).toContain("THEN t.transaction_date ELSE NULL END AS eventDate");
    expect(queries[2].sql).toContain("THEN dp.payment_date ELSE NULL END AS eventDate");
  });

  it("keeps signed payments and exposes only a verified same-debt reversal event key", () => {
    const payment = all()[2].sql;
    expect(payment).toContain("CAST(dp.amount AS DECIMAL(20, 2)) AS amount");
    expect(payment).toContain("CAST(dp.amount AS DECIMAL(20, 2)) AS paid");
    expect(payment).toContain("CASE WHEN JSON_VALID(dp.notes) THEN dp.notes ELSE '{}' END");
    expect(payment).toContain("original.debt_id = d.id");
    expect(payment).toContain("dp.amount = -original.amount");
    expect(payment).toContain("CONCAT('debt-payment:', original.id)");
    expect(projection(payment)).not.toMatch(/AS notes|actorUserId|requestHash|\$\.reason/);
    expect(all()[5].sql).toContain("NULL AS reversalOf");
  });

  it("does not assume an unknown currency/status/direction is a valid balance", () => {
    const debt = all()[0].sql;
    expect(debt).toContain("d.currency IN ('IQD', 'USD')");
    expect(debt).toContain("d.direction IN ('receivable', 'payable')");
    expect(debt).toContain("d.status IN ('active', 'paid', 'overdue')");
    expect(debt).toContain("d.status = 'paid' AND d.remaining_amount <> 0");
    expect(all()[3].sql).toContain("i.status IN ('completed', 'cancelled') AND i.remaining_amount <> 0");
    expect(all()[3].sql).toContain("THEN 'receivable' ELSE NULL END AS side");
  });
});
