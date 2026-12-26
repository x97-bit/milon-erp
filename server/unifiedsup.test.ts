import { describe, expect, it } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { UnifiedScope } from "../shared/unified";
import { sup } from "./unifiedsup";

const scope: UnifiedScope = {
  storeId: "synthetic-sup-store", partyId: "synthetic-sup-party",
  supplier: "synthetic-supplier", customer: "synthetic-customer",
  delivery: "synthetic-delivery", employee: "synthetic-employee",
  can: { debt: false, sale: false, maintenance: false, installment: false,
    supplier: true, delivery: false, voucher: false },
};
const dialect = new MySqlDialect();
const compile = (value = scope) => sup(value).map(query => dialect.sqlToQuery(query));
const columns = ["eventKey", "section", "sourceId", "ref", "eventDate", "label", "currency",
  "amount", "remaining", "side", "due", "paid", "method", "reversalOf", "incomplete"];

// These tests compile SQL only: no router, connection, server or database import.
describe("supplier unified SQL adapter", () => {
  it("fails closed without the supplier permission, supplier id or store", () => {
    expect(sup({ ...scope, can: { ...scope.can, supplier: false } })).toEqual([]);
    expect(sup({ ...scope, supplier: undefined })).toEqual([]);
    expect(sup({ ...scope, supplier: "" })).toEqual([]);
    expect(sup({ ...scope, storeId: "" })).toEqual([]);
  });

  it("never presents documented opening-inventory sentinel as a supplier payable", () => {
    expect(sup({ ...scope, supplier: "__existing_stock__" })).toEqual([]);
  });

  it("returns standalone SELECTs with the exact ordered public projection", () => {
    const queries = compile();
    expect(queries).toHaveLength(4);
    for (const query of queries) {
      expect(query.sql.trim()).toMatch(/^SELECT\b/);
      expect(query.sql).not.toMatch(/[;`]/);
      const outerSelect = query.sql.slice(0, query.sql.indexOf(" AS incomplete") + " AS incomplete".length);
      const aliases = [...outerSelect.matchAll(/\bAS\s+(eventKey|section|sourceId|ref|eventDate|label|currency|amount|remaining|side|due|paid|method|reversalOf|incomplete)\b/g)].map(match => match[1]);
      expect(aliases).toEqual(columns);
      expect(query.sql).not.toMatch(/\b(?:LIMIT|OFFSET|ORDER BY)\b/i);
    }
  });

  it("binds all identity inputs instead of interpolating SQL text", () => {
    const malicious = "synthetic' OR 1=1 --";
    for (const query of compile({ ...scope, supplier: malicious })) {
      expect(query.sql).not.toContain(malicious);
      expect(query.params).toContain(malicious);
      expect(query.params).toContain(scope.storeId);
      expect(query.params).not.toContain(scope.customer);
      expect(query.params).not.toContain(scope.partyId);
      expect(query.params.every(param => param === scope.storeId || param === malicious)).toBe(true);
      expect(query.sql).not.toMatch(/\b(?:customer_purchases|cash_transactions|journal_entries|debts|installments|delivery_transactions)\b/);
    }
  });

  it("scopes every physical table occurrence, including reconciliation and reversal joins", () => {
    for (const query of compile()) {
      const text = query.sql;
      for (const [table, alias] of [["supplier_purchases", "p"], ["supplier_payments", "pay"], ["financial_reversals", "r"], ["suppliers", "s"]]) {
        const occurrences = [...text.matchAll(new RegExp(`\\b(?:FROM|JOIN) ${table} ${alias}\\b`, "g"))].length;
        const storeGuards = [...text.matchAll(new RegExp(`\\b${alias}\\.store_id = \\?`, "g"))].length;
        expect(storeGuards, table).toBe(occurrences);
        if (occurrences) {
          const identityGuard = alias === "s" ? /s\.id = \?/ : alias === "r" ? /r\.source_type = 'supplier_payment'/ : new RegExp(`${alias}\\.supplier_id = \\?`);
          expect(text).toMatch(identityGuard);
        }
      }
    }
  });

  it("uses original-currency unit price times quantity and documented legacy fallbacks", () => {
    const purchase = compile()[0].sql;
    expect(purchase).toContain("NULLIF(p.price_original, 0), p.price_usd, p.price_original");
    expect(purchase).toContain("NULLIF(p.price_original, 0), p.price_iqd, p.price_original");
    expect(purchase).toContain("COALESCE(NULLIF(p.quantity, 0), 1)");
    expect(purchase).toContain("p.purchase_currency IS NULL THEN 'IQD'");
    expect(purchase).toContain("AS DECIMAL(24, 2)");
    expect(purchase).not.toMatch(/exchange_rate|\/\s*100/);
    expect(purchase).toContain("p.status AS label");
    expect(purchase).toContain("NULL AS paid");
  });

  it("does not allocate unlinked supplier payments to individual purchases", () => {
    const queries = compile();
    expect(queries[0].sql).toContain("NULL AS remaining, NULL AS side");
    expect(queries[1].sql).toContain("NULL AS remaining, NULL AS side");
    expect(queries[1].sql).toContain("pay.amount_original AS DECIMAL(24, 2)");
    expect(queries[1].sql).toContain("AS paid");
    expect(queries[1].sql).not.toContain("financial_reversals");
    expect(queries[1].sql).not.toContain("amount_usd");
  });

  it("retains payments and separately emits signed, dated recorded reversals", () => {
    const reversal = compile()[2].sql;
    expect(reversal).toContain("pay.id = r.source_id");
    expect(reversal).toContain("r.source_type = 'supplier_payment'");
    expect(reversal).toContain("THEN r.amount_usd");
    expect(reversal).toContain("ELSE r.amount_iqd");
    expect(reversal).toContain("-CAST(");
    expect(reversal).toContain("CONCAT('supplier-payment:', pay.id) AS reversalOf");
    expect(reversal).toContain("CONCAT('supplier-payment-reversal:', r.id, ':', cur.code)");
    expect(reversal).toContain("NULL AS remaining, NULL AS side");
    expect(reversal).toContain("r.reversal_date");
    expect(reversal).toContain("r.amount_usd < 0 OR r.amount_iqd < 0");
  });

  it("uses one stored balance per currency and treats reconstruction only as evidence", () => {
    const balance = compile()[3].sql;
    expect(balance.match(/FROM suppliers s/g)).toHaveLength(1);
    expect(balance.match(/FROM \(/g)).toHaveLength(1);
    expect(balance).toContain("SELECT 'IQD' AS code UNION ALL SELECT 'USD' AS code");
    expect(balance).toContain("THEN s.balance_usd");
    expect(balance).toContain("ELSE s.balance_iqd");
    expect(balance).toContain("NULL AS amount, ABS(");
    expect(balance).toContain("THEN 'receivable' ELSE 'payable' END AS side");
    expect(balance).toContain("فرق مطابقة");
    expect(balance).toContain("لا يثبت رصيداً افتتاحياً أو تسوية");
    expect(balance).toContain("hist.bad = 1");
    expect(balance).toContain("p.status = 'voided' THEN CAST(0 AS DECIMAL(24, 2))");
    expect(balance).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b/i);
  });

  it("validates document dates, leaves balances undated, and never exposes private text", () => {
    const queries = compile();
    for (const query of queries.slice(0, 3)) {
      expect(query.sql).toContain("REGEXP");
      expect(query.sql).toContain("DAY(LAST_DAY(CONCAT(");
      expect(query.sql).toContain("THEN");
      expect(query.sql).toContain("ELSE NULL END AS eventDate");
    }
    expect(queries[3].sql).toContain("NULL AS eventDate");
    for (const query of queries) {
      expect(query.sql).not.toMatch(/\.(?:notes|phone|email|address|reason|imei|name|reference|created_at|createdAt|updatedAt)\b/);
      expect(query.sql).toContain("NULL AS due");
    }
  });
});
