import { MySqlDialect } from "drizzle-orm/mysql-core";
import { isCanonicalFinancialDate, moneyToMinor, minorToMajor } from "../shared/financialStatementCalculations";
import { buildCustomerStatement } from "./customerStatement";
import { buildSupplierStatement } from "./supplierStatement";
import { decodePurchaseCorrections } from "./purchaseCorrection";

const dialect = new MySqlDialect();
/** This is storage transport, not a mock of any production statement reader.
 * Existing fixed-value caller assertions still exercise the real SQL adapters.
 * Reference builders model MySQL's grouped/window results from synthetic rows.
 */
export function statementQuery(query: any): { sql: string; params: any[] } {
  if (query?.strings) {
    const params: any[] = [];
    const render = (value: any): string => {
      if (typeof value === "string" && !value.includes("?")) { params.push(value); return "?"; }
      if (Array.isArray(value)) return value.map(render).join(", ");
      if (value?.strings) return value.strings.map((text: string, i: number) => text + (i < value.values.length ? render(value.values[i]) : "")).join("");
      params.push(value); return "?";
    };
    return { sql: query.strings.map((text: string, i: number) => text + (i < query.values.length ? render(query.values[i]) : "")).join(""), params };
  }
  return dialect.sqlToQuery(query);
}
export function statementPeriod(query: any) {
  const { sql, params } = statementQuery(query);
  const dates = params.filter(value => typeof value === "string" && isCanonicalFinancialDate(value));
  const dateFrom = /e\.date (?:>=|<) \?/.test(sql) ? dates[0] : undefined;
  const dateTo = /e\.date <= \?/.test(sql) ? dates.at(-1) : undefined;
  const offset = Number(/OFFSET (\d+)/.exec(sql)?.[1] ?? 0);
  return { dateFrom, dateTo, offset };
}
const sum = (rows: any[], value: (row: any) => unknown) => minorToMajor(rows.reduce((n, row) => n + (moneyToMinor(value(row) as any) ?? 0n), 0n));
function totals(statement: any, supplier = false) {
  return (["IQD", "USD"] as const).map(currency => {
    const rows = statement.entries.filter((row: any) => row.currency === currency);
    return { currency, ...statement.totalsByCurrency[currency], increases: sum(rows, row => row.debit), decreases: sum(rows, row => row.credit), entryCount: rows.length,
      ...(supplier ? { valuationIQD: currency === "USD" ? statement.valuation.usdPurchasesRecordedIQD : 0,
        purchaseQuantity: rows.filter((row: any) => row.type === "purchase").reduce((n: number, row: any) => n + row.quantity, 0),
        purchases: sum(rows.filter((row: any) => row.type === "purchase"), row => row.debit),
        payments: sum(rows.filter((row: any) => row.type === "payment"), row => row.credit),
        reversals: sum(rows.filter((row: any) => row.type === "payment_reversal"), row => row.debit),
        netCorrections: sum(rows.filter((row: any) => row.type === "purchase_correction"), row => row.debit - row.credit),
        purchaseCount: rows.filter((row: any) => row.type === "purchase").length,
        paymentCount: rows.filter((row: any) => row.type === "payment").length } : {}) };
  });
}
export function customerStatementSqlResult(query: any, input: Parameters<typeof buildCustomerStatement>[0]) {
  const { sql } = statementQuery(query), period = statementPeriod(query);
  if (sql.endsWith("SELECT * FROM statement_aggregates")) {
    return ["debt", "installment"].flatMap(kind => {
      const parents = kind === "debt" ? input.debts : input.installments;
      const history = kind === "debt" ? input.debtHistory : input.installmentHistory;
      const payments = kind === "debt" ? input.debtCollections : input.installmentCollections;
      const field = kind === "debt" ? "debtId" : "installmentId";
      return parents.map(parent => {
        const raw = history.filter(row => row[field] === parent.id), valid = raw.filter(row => isCanonicalFinancialDate(row.transactionDate));
        const receipts = payments.map(row => row.payment).filter(row => row[field] === parent.id), validReceipts = receipts.filter(row => isCanonicalFinancialDate(row.paymentDate));
        return { id: parent.id, kind, currency: parent.currency, rawHistory: raw.length, historyCount: valid.length, invalidHistory: raw.length - valid.length,
          historySum: sum(valid, row => row.amount), paymentCount: validReceipts.length, invalidPayments: receipts.length - validReceipts.length, paymentSum: sum(validReceipts, row => row.amount) };
      });
    });
  }
  const statement = buildCustomerStatement({ ...input, dateFrom: period.dateFrom, dateTo: period.dateTo });
  if (sql.includes("AS entryCount")) return totals(statement);
  if (!sql.includes("AS periodRunning")) throw new Error("Unexpected customer statement SQL");
  return statement.entries.slice(period.offset, period.offset + 201).map(row => {
    const sourceKind = row.type === "installment_opened" ? "registration" : row.id.includes("-payment-") ? "payment" : "history";
    const kind = row.id.startsWith("installment-") ? "installment" : "debt";
    const sourceId = sourceKind === "payment" ? row.id.slice(`${kind}-payment-`.length) : row.id.slice(`${kind}-`.length);
    const receipt = (kind === "debt" ? input.debtCollections : input.installmentCollections).find(value => value.payment.id === sourceId)?.payment;
    return { ...row, sourceKind, kind, sourceId, notes: receipt?.notes, delta: sum([row], entry => entry.debit - entry.credit),
      periodRunning: sum([{ value: row.runningBalance }, { value: -statement.totalsByCurrency[row.currency].opening }], entry => entry.value) };
  });
}
export function supplierStatementSqlResult(query: any, input: Parameters<typeof buildSupplierStatement>[0]) {
  const { sql } = statementQuery(query), period = statementPeriod(query);
  // Approved opening proofs are added by the production reader, not by SQL.
  const statement = buildSupplierStatement({ ...input, opening: undefined, dateFrom: period.dateFrom, dateTo: period.dateTo });
  if (sql.includes("AS entryCount")) return totals(statement, true);
  if (!sql.includes("AS periodRunning")) throw new Error("Unexpected supplier statement SQL");
  return statement.entries.slice(period.offset, period.offset + 201).map(row => ({ ...row, valuationIQD: row.valuationIQD ?? 0,
    periodRunning: sum([{ value: row.runningBalance }, { value: -statement.totalsByCurrency[row.currency].opening }], entry => entry.value) }));
}
/** Queue suites retain their original evidence order; only SQL transport changes. */
export function queuedStatementTransport(queue: any[][]) {
  let debts: any[] = [], installments: any[] = [], customer: Parameters<typeof buildCustomerStatement>[0] | undefined;
  let supplier: Parameters<typeof buildSupplierStatement>[0] | undefined, payments: any[] = [], reversals: any[] = [];
  return {
    selected(table: string, rows: any[]) { if (table === "debts") debts = rows; if (table === "installments") installments = rows; },
    select(table: string): any[] | undefined {
      if (table === "xm_supplier_opening_proofs") {
        const purchases = queue.shift() ?? []; payments = queue.shift() ?? []; reversals = queue.shift() ?? [];
        const corrections = queue.shift() ?? [], opening = queue.shift() ?? [];
        supplier = { purchases, payments, reversals, corrections: decodePurchaseCorrections(corrections) };
        return opening;
      }
      if (supplier && table === "supplier_payments") return payments;
      if (supplier && table === "financial_reversals") return reversals.map(row => row.reversal ?? row);
      return undefined;
    },
    async execute(query: any) {
      const { sql } = statementQuery(query);
      if (sql.includes("SELECT VERSION()")) return [[{ engine_version: "8.0.36" }], []];
      if (sql.includes("statement_parents AS")) {
        customer ??= { debts, installments,
          debtHistory: debts.length ? queue.shift() ?? [] : [], debtCollections: debts.length ? queue.shift() ?? [] : [],
          installmentHistory: installments.length ? queue.shift() ?? [] : [], installmentCollections: installments.length ? queue.shift() ?? [] : [] };
        return [customerStatementSqlResult(query, customer), []];
      }
      if (sql.includes("supplier_purchases p")) {
        if (!supplier) throw new Error("Supplier statement SQL before source scope");
        return [supplierStatementSqlResult(query, supplier), []];
      }
      return [[]];
    },
  };
}
