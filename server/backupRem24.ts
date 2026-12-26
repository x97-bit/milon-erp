import { historicalReviewKind, historicalReviewReversalKind, readHistoricalReview, verifyHistoricalPaymentEvidence } from "./v4advancesHistorical";
import * as v2ledger from "../drizzle/v2ledger";
import * as v2bank from "../drizzle/v2bank";
import * as v2party from "../drizzle/v2party";
import * as v2advances from "../drizzle/v2advances";
import * as v2freight from "../drizzle/v2freight";
import * as v2preturn from "../drizzle/v2preturn";
import * as v2stock from "../drizzle/v2stock";
import type { AnyMySqlTable } from "drizzle-orm/mysql-core";
import { getTableColumns, getTableName } from "drizzle-orm";
import * as delivery from "../drizzle/rem24delivery";
import * as hr from "../drizzle/rem24hr";
import * as inventory from "../drizzle/rem24inventory";
import * as party from "../drizzle/rem24party";
import * as returns from "../drizzle/rem24return";
import * as opening from "../drizzle/rem24opening";
import * as warranty from "../drizzle/rem24warranty";

export const REM24_BACKUP_GROUPS: Record<string, AnyMySqlTable>[] = [delivery, hr, inventory, party, returns, warranty, opening, v2ledger, v2bank, v2party, v2advances, v2freight, v2preturn, v2stock].map(module =>
  Object.fromEntries(Object.values(module).map(table => [getTableName(table), table])));
export const REM24_BACKUP_TABLES = Object.assign({}, ...REM24_BACKUP_GROUPS) as Record<string, AnyMySqlTable>;

/** Retained evidence is discovered physically, never hidden by a rollout flag. */
export function installedRem24BackupTables(names: readonly string[], columns: readonly { tableName: string; columnName: string }[]) {
  const present = new Set(names);
  const installed = new Set<string>();
  for (const group of REM24_BACKUP_GROUPS) {
    const tables = Object.keys(group);
    if (!tables.some(name => present.has(name))) continue;
    if (tables.some(name => !present.has(name) || Object.values(getTableColumns(group[name])).some(column =>
      !columns.some(actual => actual.tableName === name && actual.columnName === column.name)))) {
      throw new Error("rem24 schema is incomplete; refusing partial evidence backup");
    }
    tables.forEach(name => installed.add(name));
  }
  return installed;
}

type Row = Record<string, any>;
type Data = Record<string, { rows: unknown[] }>;
export function validateRem24Snapshot(data: Data): void {
  const fail = (field: string): never => { throw new Error(`Restore reconciliation failed: rem24 ${field}`); };
  for (const group of REM24_BACKUP_GROUPS) {
    const names = Object.keys(group);
    if (names.some(name => Object.hasOwn(data, name)) && !names.every(name => Object.hasOwn(data, name))) fail("incomplete table group");
  }
  const rows = (name: string) => (data[name]?.rows || []) as Row[];
  const edge = (row: Row, field: string, target: string, optional = false) => {
    if (optional && row[field] === null) return;
    const parent = rows(target).find(parent => parent.id === row[field]);
    const owner = target === "hr_advance_installments" ? rows("hr_advances").find(advance => advance.id === parent?.advanceId)?.storeId : parent?.storeId;
    if (!parent || owner !== row.storeId) fail(`${target}.${field}/store`);
  };
  const relations: [string, string, string, boolean?][] = [
    ["xm_v2_advances_allocations", "fundId", "xm_v2_advances_funds"],
    ["xm_v2_advances_allocations", "eventId", "xm_v2_advances_events"],
    ["xm_v2_advances_allocations", "purchaseId", "supplier_purchases"],
    ["xm_v2_advances_events", "supplierId", "suppliers"],
    ["xm_v2_advances_funds", "supplierId", "suppliers"],
    ["xm_v2_party_legs", "settlementId", "xm_v2_party_settlements"],
    ["xm_v2_preturn_allocations", "creditId", "xm_v2_preturn_credits"],
    ["xm_v2_preturn_allocations", "purchaseId", "supplier_purchases"],
    ["xm_v2_preturn_credits", "documentId", "xm_v2_preturn_documents"],
    ["xm_v2_preturn_lines", "documentId", "xm_v2_preturn_documents"],
    ["xm_v2_preturn_lines", "purchaseId", "supplier_purchases"],
    ["xm_v2_preturn_documents", "supplierId", "suppliers"],
    ["xm_v2_preturn_documents", "purchaseId", "supplier_purchases"],
    ["xm_v2_freight_allocations", "documentId", "xm_v2_freight_documents"],
    ["xm_v2_freight_allocations", "purchaseId", "supplier_purchases"],
    ["xm_v2_freight_liabilities", "documentId", "xm_v2_freight_documents"],
    ["xm_v2_bank_movements", "accountId", "xm_v2_bank_accounts"],
    ["xm_v2_bank_movements", "operationId", "xm_v2_bank_operations"],
    ["xm_v2_bank_reconciliations", "accountId", "xm_v2_bank_accounts"],
    ["xm_v2_ledger_lines", "entryId", "xm_v2_ledger_entries"],
    ["xm_v2_ledger_lines", "accountId", "xm_v2_ledger_accounts"],
    ["xm_v2_ledger_mappings", "debitAccountId", "xm_v2_ledger_accounts"],
    ["xm_v2_ledger_mappings", "creditAccountId", "xm_v2_ledger_accounts"],
    ["xm_supplier_opening_proofs", "supplierId", "suppliers"],
    ["xm_delivery_fees", "settlementId", "delivery_transactions"], ["xm_delivery_fees", "companyId", "delivery_companies"],
    ["xm_delivery_fees", "expenseId", "expenses"], ["xm_delivery_fees", "journalEntryId", "journal_entries"],
    ["xm_delivery_shipments", "saleId", "sales"], ["xm_delivery_shipments", "companyId", "delivery_companies"],
    ["xm_delivery_shipment_events", "shipmentId", "xm_delivery_shipments"],
    ["xm_delivery_allocations", "shipmentId", "xm_delivery_shipments"], ["xm_delivery_allocations", "settlementId", "delivery_transactions"],
    ["xm_hr_advance_funding", "advanceId", "hr_advances"], ["xm_hr_advance_funding", "cashTransactionId", "cash_register_transactions", true],
    ["xm_hr_advance_funding", "journalEntryId", "journal_entries", true],
    ["xm_hr_payroll_recoveries", "payrollId", "hr_payroll"], ["xm_hr_payroll_recoveries", "advanceId", "hr_advances"],
    ["xm_hr_payroll_recoveries", "installmentId", "hr_advance_installments", true],
    ["xm_hr_payroll_cost_events", "payrollId", "hr_payroll"], ["xm_hr_payroll_cost_events", "journalEntryId", "journal_entries"],
    ["xm_party_obligations", "partyId", "xm_parties"], ["xm_party_obligations", "debtId", "debts"],
    ["xm_party_advances", "partyId", "xm_parties"], ["xm_party_advances", "voucherId", "xm_party_vouchers"],
    ["xm_party_settlements", "partyId", "xm_parties"], ["xm_party_settlements", "advanceId", "xm_party_advances", true],
    ["xm_party_settlements", "voucherId", "xm_party_vouchers", true], ["xm_party_settlements", "reversalOf", "xm_party_settlements", true],
    ["xm_party_allocation_legs", "settlementId", "xm_party_settlements"],
    ["xm_return_postings", "returnId", "returns"],
  ];
  for (const [name, field, target, optional] of relations) for (const row of rows(name)) edge(row, field, target, optional);
  // reverseSaleReturn posts its own immutable result, not a financial_reversals row.
  const reversalIds = new Set<string>();
  for (const row of rows("xm_return_postings")) {
    const record = rows("returns").find(r => r.id === row.returnId)!;
    if (row.reversalId === null) {
      if (record.status === "reversed" || [row.resultJson,row.reversalDate,row.reversalReason,row.reversedBy].some(x => x !== null)) fail("partial return reversal");
      continue;
    }
    let result: Row = {}, posting: Row = {};
    try { result=JSON.parse(row.resultJson); posting=JSON.parse(row.postingJson); } catch { fail("return reversal evidence"); }
    const journal = rows("journal_entries").find(j => j.id === result?.journalEntryId);
    if (!row.reversalId || !row.reversalDate || !row.reversedBy || !row.reversalReason || reversalIds.has(row.reversalId) ||
      result?.id !== row.reversalId || result.returnId !== record.id || result.status !== "reversed" || record.status !== "reversed" ||
      posting?.version !== 1 || posting.amount !== record.refundAmountDinar || posting.quantity !== record.quantity ||
      !journal || journal.storeId !== row.storeId || journal.entryType !== "sale_return" || journal.referenceType !== "return_reversal" ||
      journal.referenceId !== row.reversalId || journal.entryDate !== row.reversalDate || journal.debitAmountIQD !== posting.amount) fail("return reversal journal/store");
    reversalIds.add(row.reversalId);
    const recovered = posting.effects?.cashRefund;
    const payment = rows("cash_register_transactions").find(t => t.id === result.cashTransactionId);
    if (!Number.isSafeInteger(recovered) || recovered < 0 || recovered > posting.amount || (recovered === 0 ? result.cashTransactionId !== null :
      !payment || payment.referenceType !== "sale" || payment.referenceId !== record.saleId || payment.amountIQD !== recovered ||
      payment.currency !== "IQD" || payment.storeId !== row.storeId || payment.direction !== "in" || payment.transactionType !== "return_reversal")) fail("return reversal cash/store");
  }
  // V4 review events use fundId as the *original payment id*. Never try a
  // second table on a missing parent, even if the id happens to collide.
  const events = rows("xm_v2_advances_events");
  const reversed = new Set<string>();
  for (const row of events) {
    const review = row.kind === historicalReviewKind || row.kind === historicalReviewReversalKind;
    const parentTable = review ? "supplier_payments" : "xm_v2_advances_funds";
    edge(row, "fundId", parentTable);
    const parent = rows(parentTable).find(p => p.id === row.fundId)!;
    if (parent.supplierId !== row.supplierId || (review ? parent.paymentCurrency : parent.currency) !== row.currency) fail("advance supplier/currency");
    if (!review) continue;
    if (row.kind === historicalReviewReversalKind) {
      const original = events.find(e => e.id === row.reversalOf);
      if (!original || original.kind !== historicalReviewKind || original.fundId !== row.fundId || original.storeId !== row.storeId ||
        original.supplierId !== row.supplierId || original.currency !== row.currency || original.amount !== row.amount ||
        row.effectiveDate < original.effectiveDate || reversed.has(original.id)) fail("payment review reversal");
      reversed.add(row.reversalOf);
      continue;
    }
    const source = verifyHistoricalPaymentEvidence(parent, row.storeId, row.supplierId,
      rows("cash_register_transactions").filter(c => c.id === parent.cashTransactionId),
      rows("journal_entries").filter(j => j.id === parent.journalEntryId));
    const proof = readHistoricalReview(row);
    if (row.reversalOf !== null || JSON.stringify(proof.source) !== JSON.stringify(source)) fail("historical payment mismatch");
    for (const target of proof.targets) {
      const purchase = rows("supplier_purchases").find(p => p.id === target.purchaseId);
      if (!purchase || purchase.storeId !== row.storeId || purchase.supplierId !== row.supplierId) fail("payment review purchase");
    }
  }
  // Inventory ledger references are historical identities, intentionally NOT mutable inventory FKs.
  const balances = new Map<string, bigint>();
  for (const line of rows("xm_v2_ledger_lines")) {
    const key = JSON.stringify([line.storeId, line.entryId, line.currency]);
    if (!/^\d+$/.test(String(line.debitMinor)) || !/^\d+$/.test(String(line.creditMinor))) fail("invalid shadow journal units");
    const debit = BigInt(line.debitMinor), credit = BigInt(line.creditMinor);
    if ((debit > 0n) === (credit > 0n)) fail("invalid shadow journal direction");
    balances.set(key,(balances.get(key) ?? 0n) + debit - credit);
  }
  if ([...balances.values()].some(amount => amount !== 0n)) fail("unbalanced shadow journal");
  // reversalOf is a posting identity; do not reinterpret it as a mutable row FK.
  for (const row of rows("xm_warranty_coverages")) {
    if (row.origin === "maintenance") edge(row, "originMaintenanceId", "external_maintenance");
    else if (row.origin === "sale") edge(row, "id", "warranties");
    else fail("warranty origin");
  }
  for (const [name, table] of Object.entries(REM24_BACKUP_TABLES)) for (const row of rows(name)) {
    for (const [key, column] of Object.entries(getTableColumns(table))) {
      const value = row[key];
      if (value === null && !column.notNull) continue;
      if (value === undefined || value === null || column.dataType === "number" && !Number.isSafeInteger(value) ||
          column.dataType === "string" && typeof value !== "string" ||
          column.dataType === "date" && !(value instanceof Date ? Number.isFinite(value.getTime()) : typeof value === "string" && /^\d{4}-\d\d-\d\dT.*Z$/.test(value) && Number.isFinite(Date.parse(value)))) fail(`${name}.${key}`);
    }
  }
}
