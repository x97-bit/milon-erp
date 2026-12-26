import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { UnifiedScope } from "../shared/unified";
import { docs } from "./unifieddocs";

const dialect = new MySqlDialect();
const permissions: UnifiedScope["can"] = {
  debt: false, sale: false, maintenance: false, installment: false,
  supplier: false, delivery: false, voucher: false,
};
function scope(overrides: Partial<UnifiedScope> = {}): UnifiedScope {
  return { storeId: "store-a", partyId: "party-a", customer: "profile-a", can: { ...permissions }, ...overrides };
}
const compile = (value: UnifiedScope) => docs(value).map(query => dialect.sqlToQuery(query));
const all = () => scope({ can: { ...permissions, sale: true, maintenance: true } });
const columns = ["eventKey", "section", "sourceId", "ref", "eventDate", "label", "currency", "amount", "remaining", "side", "due", "paid", "method", "reversalOf", "incomplete"];

describe("unified reference documents SQL (no database)", () => {
  it("does not build queries without an allowed domain", () => {
    expect(docs(scope())).toEqual([]);
    expect(docs(scope({ can: { ...permissions, debt: true, installment: true, supplier: true, delivery: true, voucher: true } }))).toEqual([]);
  });

  it.each([undefined, ""])("requires a confirmed customer profile, not another identity (%s)", customer => {
    expect(docs({ ...all(), customer, supplier: "same-name", delivery: "same-phone", employee: "employee-a" })).toEqual([]);
  });

  it("does not build anything without a tenant", () => {
    expect(docs({ ...all(), storeId: "" })).toEqual([]);
  });

  it("guards sale and maintenance independently", () => {
    const sale = compile(scope({ can: { ...permissions, sale: true } }));
    const maintenance = compile(scope({ can: { ...permissions, maintenance: true } }));
    expect(sale).toHaveLength(2);
    expect(maintenance).toHaveLength(1);
    expect(sale.every(query => query.sql.includes("FROM sales s") && !query.sql.includes("external_maintenance"))).toBe(true);
    expect(maintenance[0].sql).not.toContain("FROM sales");
  });

  it("projects the exact ordered UNION contract with no trailing semicolon or quoted aliases", () => {
    for (const query of compile(all())) {
      const aliases = [...query.sql.matchAll(/\bAS\s+(\w+)/gi)]
        .map(match => match[1]).filter(alias => columns.includes(alias));
      expect(aliases).toEqual(columns);
      expect(query.sql.trim()).toMatch(/^SELECT\b/);
      expect(query.sql).not.toMatch(/;|AS\s+`/i);
    }
    const union = dialect.sqlToQuery(sql`WITH events (${sql.raw(columns.join(", "))}) AS (${sql.join(docs(all()), sql` UNION ALL `)}) SELECT * FROM events`);
    expect(union.sql.match(/UNION ALL/g)).toHaveLength(2);
  });

  it("uses only bound tenant/profile predicates on every source table", () => {
    const input = { ...all(), storeId: "tenant' OR 1=1 --", customer: "profile' OR 1=1 --" };
    for (const query of compile(input)) {
      expect(query.sql).toMatch(/WHERE [sm]\.store_id = \? AND [sm]\.customer_profile_id = \?/);
      expect(query.params).toContain(input.storeId);
      expect(query.params).toContain(input.customer);
      expect(query.params).not.toContain(input.partyId);
      expect(query.sql).not.toContain(input.storeId);
      expect(query.sql).not.toContain(input.customer);
      expect(query.sql).not.toMatch(/\bJOIN\b|\bLIKE\b|customer_phone\s*=|customerPhone\s*=|customer_name\s*=|customerName\s*=/i);
    }
  });

  it("keeps documents out of receivable/payable totals and does not manufacture balances or due dates", () => {
    for (const query of compile(all())) {
      for (const field of ["remaining", "side", "due", "reversalOf"]) expect(query.sql).toContain(`NULL AS ${field}`);
      expect(query.sql).not.toMatch(/'receivable'|'payable'|linked_debt_id AS|linked_installment_id AS/);
    }
  });

  it("preserves distinct currency document values as decimal major units", () => {
    const [iqd, usd, maintenance] = compile(all());
    expect(iqd.params).toContain("IQD");
    expect(usd.params).toContain("USD");
    expect(iqd.sql).toContain("CAST(s.totalPriceDinar AS DECIMAL(20, 2)) AS amount");
    expect(usd.sql).toContain("CAST(s.totalPriceUSD AS DECIMAL(20, 2)) AS amount");
    expect(maintenance.sql).toContain("CAST(m.charge_amount AS DECIMAL(20, 2)) AS amount");
    expect(iqd.sql).toContain("s.totalPriceDinar IS NULL OR s.totalPriceDinar <> 0 OR COALESCE(s.totalPriceUSD, 0) = 0");
    expect(usd.sql).toContain("s.totalPriceUSD IS NOT NULL AND s.totalPriceUSD <> 0");
    for (const query of [iqd, usd, maintenance]) expect(query.sql).not.toMatch(/\/\s*100|totalPriceDinar\s*\+\s*s\.totalPriceUSD/);
    expect(iqd.sql).toContain("CONCAT('sale:', s.id, ':', ?)");
    expect(maintenance.sql).toContain("CONCAT('maintenance:', m.id)");
  });

  it("only treats explicitly settled posted cash-type sales as known paid, never payment method alone", () => {
    const [iqd, usd] = compile(all());
    expect(iqd.sql).toContain("s.status = 'posted' AND s.sale_type = 'cash'");
    for (const link of ["linked_debt_id", "linked_installment_id", "linked_delivery_id"]) expect(iqd.sql).toContain(`s.${link} IS NULL`);
    expect(iqd.sql).toContain("s.totalPriceDinar >= 0 THEN CAST(s.totalPriceDinar AS DECIMAL(20, 2)) ELSE NULL END AS paid");
    expect(usd.sql).toContain("NULL AS paid");
    expect(iqd.sql).not.toMatch(/WHEN[^\n]*payment_method/);
    expect(iqd.sql).not.toMatch(/WHERE[^]*status\s*=/);
  });

  it("does not infer repair collections from delivery, charge, method, or ledger pointers", () => {
    const [repair] = compile(scope({ can: { ...permissions, maintenance: true } }));
    expect(repair.sql).toContain("NULL AS paid");
    expect(repair.sql).toContain("1 AS incomplete");
    expect(repair.sql).not.toMatch(/cash_transaction|journal_entr|deposit|delivered_at|SUM\(/i);
  });

  it("uses validated source business dates, not timezone-shifted date-only values or fabricated timestamps", () => {
    for (const query of compile(all())) {
      expect(query.sql).toContain("REGEXP '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'");
      expect(query.sql).toContain("DAY(LAST_DAY(CONCAT(LEFT(");
      expect(query.sql).toContain("ELSE NULL END");
      expect(query.sql).not.toMatch(/created[Aa]t|created_at|CONVERT_TZ|UTC_TIMESTAMP|NOW\(/);
    }
  });

  it("includes historical names and source statuses without private notes or device evidence", () => {
    const [sale, , repair] = compile(all());
    expect(sale.sql).toContain("CONCAT('فاتورة بيع — ', s.status,");
    expect(sale.sql).toContain("CONCAT(' — ', s.customerName)");
    expect(repair.sql).toContain("CONCAT('أمر صيانة — ', m.status,");
    expect(repair.sql).toContain("CONCAT(' — ', m.customer_name)");
    for (const query of [sale, repair]) {
      expect(query.sql).not.toMatch(/phone|imei|device_|issue_|notes|technician|privacy|payment_reference|void_reason|cancellation_reason/i);
      expect(query.sql).not.toMatch(/LIMIT|OFFSET|ORDER BY|GROUP BY/i);
    }
  });
});
