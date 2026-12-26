import { describe, expect, it } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { UnifiedScope } from "../shared/unified";
import { courier } from "./unifiedcourier";

const scope: UnifiedScope = {
  storeId: "store-courier-test", partyId: "party-courier-test", delivery: "carrier-courier-test",
  can: { debt: false, sale: false, maintenance: false, installment: false,
    supplier: false, delivery: true, voucher: false },
};
const dialect = new MySqlDialect();
const queries = (value: UnifiedScope = scope) => courier(value).map(branch => dialect.sqlToQuery(branch));
const columns = ["eventKey", "section", "sourceId", "ref", "eventDate", "label", "currency",
  "amount", "remaining", "side", "due", "paid", "method", "reversalOf", "incomplete"];

describe("unified courier read-only UNION adapter", () => {
  it("fails closed before building SQL without the role, store or permission", () => {
    expect(courier({ ...scope, delivery: undefined })).toEqual([]);
    expect(courier({ ...scope, delivery: "" })).toEqual([]);
    expect(courier({ ...scope, storeId: "" })).toEqual([]);
    expect(courier({ ...scope, can: { ...scope.can, delivery: false } })).toEqual([]);
  });

  it("projects exactly the statement columns in order in each SELECT", () => {
    const result = queries();
    expect(result).toHaveLength(7);
    for (const { sql } of result) {
      expect(sql.trim()).toMatch(/^SELECT\b/i);
      const projection = sql.slice(0, sql.indexOf("FROM"));
      const aliases = [...projection.matchAll(/\bAS\s+(\w+)/gi)]
        .map(match => match[1]).filter(name => columns.includes(name));
      expect(aliases).toEqual(columns);
      expect(sql).not.toContain(";");
      expect(sql).not.toContain("`");
      expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|LIMIT|OFFSET)\b/i);
    }
  });

  it("parameterizes identities and keeps every source scoped to this store and company", () => {
    const hostile = { ...scope, storeId: "store' OR 1=1 --", delivery: "carrier' UNION SELECT --" };
    for (const { sql, params } of queries(hostile)) {
      expect(sql).not.toContain(hostile.storeId);
      expect(sql).not.toContain(hostile.delivery);
      expect(params).toContain(hostile.storeId);
      expect(params).toContain(hostile.delivery);
      expect(sql).not.toMatch(/\b(sales|customers|suppliers|cash_register_transactions|journal_entries)\b/);
      for (const alias of ["d", "mr", "ms", "r", "s", "c"]) {
        if (new RegExp(`\\b(?:FROM|JOIN) \\w+ ${alias}\\b`).test(sql)) {
          expect(sql).toContain(`${alias}.store_id = ?`);
        }
      }
      expect(sql).not.toContain(".notes");
      expect(sql).not.toContain(".reason");
      expect(sql).not.toContain(".phone");
    }
  });

  it("preserves stored sale/return/void/adjustment signs and inverts signed settlements only", () => {
    const movement = queries()[0].sql;
    expect(movement).toMatch(/WHEN d.transaction_type = 'settlement' THEN -CAST\(d.amount_dinar AS DECIMAL\(30,2\)\)/);
    expect(movement).toMatch(/IN \('sale', 'return', 'void', 'adjustment'\)\s+THEN CAST\(d.amount_dinar AS DECIMAL\(30,2\)\)/);
    expect(movement).toContain("ELSE NULL END AS amount");
    expect(movement).not.toContain("ABS(");
    expect(movement).toContain("NULL AS remaining, NULL AS side");
    expect(movement).toContain("d.transaction_type AS label");
  });

  it("includes separate financial settlement reversals and exact signed major-unit amounts", () => {
    for (const index of [1, 4]) {
      const reversal = queries()[index].sql;
      const amount = index === 1 ? "r.amount_iqd" : "r.amount_usd";
      expect(reversal).toContain("FROM financial_reversals r");
      expect(reversal).toContain("s.id = r.source_id");
      expect(reversal).toContain("r.source_type = 'delivery_settlement'");
      expect(reversal).toContain(`CAST(${amount} AS DECIMAL(30,2)) AS amount`);
      expect(reversal).toContain(`-CAST(${amount} AS DECIMAL(30,2)) AS paid`);
      expect(reversal).toContain("CONCAT('delivery:tx:', s.id, ':', ?) AS reversalOf");
      expect(reversal).toMatch(/<> CAST\(s.amount_(dinar|usd) AS DECIMAL\(30,2\)\)/);
      expect(reversal).not.toMatch(/\bABS\(|\*\s*100|\/\s*100/);
    }
  });

  it("deduplicates only explicitly linked mirrors and never removes the original settlement", () => {
    const movement = queries()[0].sql;
    expect(movement).toContain("NOT EXISTS (");
    expect(movement).toContain("AND d.id <> ms.id");
    expect(movement).toContain("mr.id = d.id");
    expect(movement).toContain("mr.reversal_cash_transaction_id = d.cash_transaction_id");
    expect(movement).toContain("mr.reversal_journal_entry_id = d.journal_entry_id");
    expect(movement).not.toMatch(/mr\.(amount_iqd|reversal_date)\s*=\s*d\./);
  });

  it("reconciles authoritative balances against full evidence without synthesizing a transaction", () => {
    for (const index of [2, 5]) {
      const balance = queries()[index].sql;
      expect(balance).toContain("NULL AS eventDate");
      expect(balance).toContain("NULL AS amount");
      expect(balance).toContain("AS remaining");
      expect(balance).toContain("THEN 'receivable'");
      expect(balance).toContain("THEN 'payable'");
      expect(balance).toContain("SUM(ev.effectValue)");
      expect(balance).toContain("UNION ALL");
      expect(balance).toContain("e.unknownCount > 0");
      expect(balance).toContain("e.incompleteCount > 0");
      expect(balance).toContain("COALESCE(e.evidenceTotal, 0)");
      expect(balance).toContain("فرق المطابقة");
      expect(balance).not.toContain("delivery_fee");
      expect(balance).not.toContain("is_active");
      expect(balance).not.toMatch(/transaction_date\s*(?:>=|<=|BETWEEN)/);
    }
  });

  it("separates IQD/USD keys, keeps missing amounts unknown and retains zero IQD events", () => {
    const result = queries();
    expect(result[0].params).toContain("IQD");
    expect(result[3].params).toContain("USD");
    expect(result[0].sql).toContain("d.amount_dinar IS NULL OR d.amount_dinar <> 0 OR COALESCE(d.amount_usd, 0) = 0");
    expect(result[3].sql).toContain("d.amount_usd IS NULL OR d.amount_usd <> 0");
    expect(result[0].sql).not.toContain("COALESCE(d.amount_dinar");
    expect(result[3].sql).not.toContain("COALESCE(d.amount_usd");
  });

  it("validates canonical calendar dates instead of guessing from creation timestamps", () => {
    const movement = queries()[0].sql, reversal = queries()[1].sql;
    expect(movement).toContain("DAY(LAST_DAY(CONCAT(LEFT(d.transaction_date, 7), '-01')))");
    expect(reversal).toContain("DAY(LAST_DAY(CONCAT(LEFT(r.reversal_date, 7), '-01')))");
    expect(movement).toContain("ELSE NULL END AS eventDate");
    expect(movement).not.toContain("created_at");
    expect(reversal).not.toContain("created_at");
    expect(movement).toContain("NULLIF(d.sale_id, '') IS NULL");
  });

  it("shows fees as reference-only evidence, not allocated or subtracted from balances", () => {
    const fee = queries()[6].sql;
    expect(fee).toContain("CONCAT('delivery:fee:'");
    expect(fee).toContain("غير محتسبة في الرصيد");
    expect(fee).toContain("CAST(d.delivery_fee AS DECIMAL(30,2)) AS amount");
    expect(fee).toContain("NULL AS remaining, NULL AS side");
    expect(fee).toContain("d.delivery_fee IS NOT NULL AND d.delivery_fee <> 0");
  });
});
