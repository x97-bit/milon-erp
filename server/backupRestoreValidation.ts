import { provedExchangeUnits } from './restoreExchangeStock';
import { provedVoidUnits } from './v6VoidRestore';
import { openingStockReferences } from './restoreOpeningStock';
import { matchesSellerSource, consistentSellerParty, exclusiveSellerSource, sellerDebtHistory, sellerMinor } from './v6SellerSource';
import { warrantyStoreDigest } from "./warrantySequence";
import { restoreShipmentTransfer } from "./restoreShipmentTransfer";
import { REM24_BACKUP_TABLES, validateRem24Snapshot } from "./backupRem24";
import { getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/mysql-core";
import { BACKUP_RELATIONS } from "./backupRelationships";
import { assertPortableComposites, assertPortableRowValues, backupMinor, type BackupRow } from "./backupValidation";

type Data = Record<string, { count: number; rows: unknown[] }>;
const physical: Record<string, string> = { supplierPurchases: "supplier_purchases", supplierPayments: "supplier_payments", customerPurchases: "customer_purchases", purchasePaymentTerms: "purchase_payment_terms", saleItems: "sale_items", externalMaintenance: "external_maintenance" };
const tableName = (name: string) => physical[name] || name;
const bad = (field: string): never => { throw new Error(`Restore reconciliation failed: ${field}`); };
export const RESTORE_MANIFEST_VERSION = "xm-full-3";

/** Exact catalog, not the caller-supplied table count, defines a complete financial restore.
 * Legacy complete snapshots remain readable, but partial snapshots never become full restores. */
export function assertCompleteRestoreCatalog(data: Data, catalog: Record<string, unknown>, optional: readonly string[]): void {
  const optionalSet = new Set(optional);
  for (const name of Object.keys(catalog)) if (!optionalSet.has(name) && !Object.hasOwn(data, name)) bad(`missing required table ${name}`);
}

export function restoreManifest(data: Data, requiredTables: readonly string[]) {
  return { version: RESTORE_MANIFEST_VERSION, requiredTables: [...new Set([...requiredTables, ...Object.keys(data).filter(name => Object.hasOwn(REM24_BACKUP_TABLES, name))])].sort(), tables: Object.fromEntries(
    Object.entries(data).map(([name, table]) => [name, { count: table.count, columns: table.rows.length ? Object.keys(table.rows[0] as object).sort() : [] }])) };
}
export function validateRestoreManifest(data: Data, manifest: unknown, requiredTables: readonly string[]): void {
  if (manifest === undefined) return; // Explicit legacy compatibility: full catalog + all invariants still required.
  const expected = restoreManifest(data, requiredTables);
  if (JSON.stringify(canonical(manifest)) !== JSON.stringify(canonical(expected))) bad("manifest/version/counts/columns");
}

function rowMap(data: Data, name: string): Map<unknown, BackupRow> {
  const result = new Map<unknown, BackupRow>();
  for (const value of data[name]?.rows || []) {
    if (!value || typeof value !== "object" || Array.isArray(value)) bad(`${name}.row`);
    const row = value as BackupRow;
    if (typeof row.id !== "string" || !row.id || result.has(row.id)) bad(`${name}.id`);
    result.set(row.id, row);
  }
  return result;
}

/** No repair, replay, generated debt or movement: diagnostics only. */
export function validateCoreRestoreSnapshot(data: Data, catalog: Record<string, any>): void {
  validateRem24Snapshot(data);
  const maps = new Map<string, Map<unknown, BackupRow>>();
  const rows = (name: string) => (data[name]?.rows || []) as BackupRow[];
  const lookup = (name: string) => { if (!maps.has(name)) maps.set(name, rowMap(data, name)); return maps.get(name)!; };
  const parent = (child: BackupRow, column: string, name: string, optional = false, owner?: unknown) => {
    const value = child[column];
    if ((value === null || value === undefined || value === "") && optional) return undefined;
    const found = lookup(name).get(value);
    if (!found || (owner ?? child.storeId) !== undefined && found.storeId !== (owner ?? child.storeId)) bad(`${name}.${column}/store`);
    return found!;
  };
  // Every primary key, tenant owner and declared unique constraint is checked before FK checks are disabled.
  const storeIds = new Set(rows("stores").map(row => row.id));
  const warrantyOwners = new Set([...storeIds].filter((id): id is string => typeof id === 'string' && !!id).map(warrantyStoreDigest));
  for (const [name, content] of Object.entries(data)) {
    const table = catalog[name], symbol = Symbol.for("drizzle:Columns");
    const canonicalTable = Object.assign(Object.create(Object.getPrototypeOf(table)), table);
    canonicalTable[symbol] = table.customerProfileId ? { ...table[symbol], customerProfileId: table.customerProfileId } : table[symbol];
    const config = getTableConfig(canonicalTable);
    const primary = [...config.columns.filter(column => column.primary).map(column => column.name), ...config.primaryKeys.flatMap(key => key.columns.map(column => column.name))];
    const properties = Object.entries(getTableColumns(canonicalTable) as Record<string, { name: string }>).map(([key, column]) => [column.name, key] as const);
    const prop = new Map(properties);
    const constraints = [primary, ...config.indexes.filter(index => index.config.unique).map(index => index.config.columns.map(column => (column as { name: string }).name)), ...config.uniqueConstraints.map(key => key.columns.map(column => column.name)), ...config.columns.filter(column => column.isUnique).map(column => [column.name])].filter(columns => columns.length);
    const seen = constraints.map(() => new Set<string>());
    for (const value of content.rows) {
      if (!value || typeof value !== "object" || Array.isArray(value)) bad(`${name}.row`);
      const row = value as BackupRow;
      const profileRequired = Object.hasOwn(data, "store_customers") && (["sales", "debts"].includes(name) || content.rows.some(value => Object.hasOwn(value as object, "customerProfileId")));
      const definitions = { ...getTableColumns(catalog[name]), ...(catalog[name].customerProfileId ? { customerProfileId: catalog[name].customerProfileId } : {}) } as Record<string, any>;
      const required = Object.keys(definitions).filter(key => key !== "customerProfileId" || profileRequired);
      if (required.some(key => !Object.hasOwn(row, key)) || Object.keys(row).some(key => !Object.hasOwn(definitions, key) && !(name === "xm_parties" && ["email", "secondaryPhone"].includes(key)))) bad(`${name}.incomplete columns`);
      const storeColumn = definitions.storeId;
      const unscopedAudit = name === "audit_log" && row.storeId === null && storeColumn?.notNull === false;
      // auth.ts deliberately permits platform admin/root identities without an
      // active store. This exception never applies to financial/business rows.
      const platformIdentity = name === "users" && ["admin", "root"].includes(String(row.role)) && ["default", "platform"].includes(String(row.storeId));
      // This exact singleton belongs to salesInvoiceSequence, not a business tenant.
      const salesSequence = name === "settings" && row.storeId === "system" && row.id === "system:sales:SN:sequence" &&
        row.key === "sales_sn_sequence_lock" && typeof row.value === "string" && /^\d+$/.test(row.value);
      const counter = name === 'settings' && typeof row.key === 'string' && /^warranty_sequence:(\d{4}):([a-f0-9]{64})$/.exec(row.key);
      const warrantySequence = counter && row.storeId === 'system' && warrantyOwners.has(counter[2]) &&
        row.id === `sys:wr:${counter[1]}:${counter[2].slice(0, 48)}` && typeof row.value === 'string' && /^[1-9]\d{0,9}$/.test(row.value);
      if (name === 'settings' && !warrantySequence && (String(row.id).startsWith('sys:wr:') || (row.storeId === 'system' && !salesSequence))) bad('settings.storeId');
      if (storeColumn && !unscopedAudit && !platformIdentity && !salesSequence && !warrantySequence && (typeof row.storeId !== "string" || !storeIds.has(row.storeId))) bad(`${name}.storeId`);
      constraints.forEach((columns, n) => {
        const values = columns.map(column => row[prop.get(column)!]);
        if (values.some(value => value === null || value === undefined)) { if (n === 0) bad(`${name}.primaryKey`); return; }
        const key = JSON.stringify(values);
        if (seen[n].has(key)) bad(`${name}.unique`);
        seen[n].add(key);
      });
    }
    for (const foreign of config.foreignKeys) {
      const reference = foreign.reference(), targetName = getTableConfig(reference.foreignTable).name;
      const targetProperties = new Map(Object.entries(getTableColumns(reference.foreignTable)).map(([key, column]) => [column.name, key] as const));
      for (const row of rows(name)) {
        const values = reference.columns.map(column => row[prop.get(column.name)!]);
        if (values.some(value => value === null)) continue;
        const found = rows(targetName).find(candidate => reference.foreignColumns.every((column, index) => candidate[targetProperties.get(column.name)!] === values[index]));
        if (!found || row.storeId !== undefined && found.storeId !== undefined && row.storeId !== found.storeId) bad(`${name}.${foreign.getName()}`);
      }
    }
  }
  const provedOpening = openingStockReferences(rows);
  for (const relation of BACKUP_RELATIONS) for (const row of rows(tableName(relation.child))) {
    if (relation.customerSentinel && row[relation.column] === "__customer__") continue;
    if (relation.parent === 'suppliers' && relation.column === 'supplierId' && provedOpening(relation.child, row)) continue;
    parent(row, relation.column, tableName(relation.parent), relation.optional);
  }
  for (const sale of rows("sales")) {
    const debt = parent(sale, "linkedDebtId", "debts", true);
    parent(sale, "linkedInstallmentId", "installments", true);
    const delivery = parent(sale, "linkedDeliveryId", "delivery_transactions", true);
    parent(sale, "deliveryCompanyId", "delivery_companies", true);
    if (["credit", "partial"].includes(String(sale.saleType)) && !sale.linkedDebtId || sale.saleType === "installment" && !sale.linkedInstallmentId || sale.saleType === "delivery" && (!sale.linkedDeliveryId || !sale.deliveryCompanyId)) bad("sales.financing evidence");
    if (delivery && !restoreShipmentTransfer(sale, delivery, rows)) bad("sales.delivery source");
    if (debt && !rows("debt_transactions").some(row => row.debtId === debt.id && row.saleId === sale.id)) bad("sales.debt source transactions");
  }
  for (const [child, column, target] of [
    ["debt_payments", "debtId", "debts"], ["debt_transactions", "debtId", "debts"],
    ["installment_payments", "installmentId", "installments"], ["installment_transactions", "installmentId", "installments"],
    ["delivery_transactions", "deliveryCompanyId", "delivery_companies"], ["cash_register_transactions", "sessionId", "cash_register_sessions"],
  ]) for (const row of rows(child)) parent(row, column, target);
  for (const [child, accountColumn, accountTable] of [["debt_transactions", "debtId", "debts"], ["installment_transactions", "installmentId", "installments"]]) for (const row of rows(child)) {
    const account = lookup(accountTable).get(row[accountColumn])!;
    parent(row, "saleId", "sales", true, account.storeId);
    if (child === "debt_transactions") parent(row, "externalMaintenanceId", "external_maintenance", true, account.storeId);
  }
  for (const row of rows("delivery_transactions")) parent(row, "saleId", "sales", true);
  for (const name of ["supplier_payments", "delivery_transactions", "financial_reversals", "customer_purchases", "purchase_payment_terms"]) for (const row of rows(name)) {
    for (const field of ["cashTransactionId", "sourceCashTransactionId", "reversalCashTransactionId"]) parent(row, field, "cash_register_transactions", true);
    for (const field of ["journalEntryId", "sourceJournalEntryId", "reversalJournalEntryId"]) parent(row, field, "journal_entries", true);
    if (name === "customer_purchases") {
      const debt = parent(row, "debtId", "debts", true);
      const transaction = parent({ debtTransactionId: row.debtTransactionId }, "debtTransactionId", "debt_transactions", true);
      if (transaction && (!debt || transaction.debtId !== debt.id)) bad("customer purchase debt transaction");
      if (debt || transaction || ['payable','partial'].includes(String(row.settlement))) {
        const purchase=parent(row,'purchaseId','supplier_purchases');
        if (!transaction || !debt || !purchase || !matchesSellerSource(row,debt,transaction,Number(transaction.amount),purchase) ||
            !exclusiveSellerSource(row,rows('customer_purchases')) ||
            !sellerDebtHistory(debt,transaction,rows('debt_transactions').filter(x=>x.debtId===debt.id),rows('debt_payments').filter(x=>x.debtId===debt.id))) bad('seller source');
        const terms=rows('purchase_payment_terms').find(x=>x.storeId===row.storeId && x.purchaseId===row.purchaseId);
        const total=sellerMinor(row.amount,row.currency), owed=sellerMinor(transaction!.amount,row.currency);
        if (terms && (terms.sourceType!=='customer' || terms.currency!==row.currency ||
            sellerMinor(terms.totalAmount,row.currency)!==total ||
            terms.method!==(row.settlement==='payable'?'credit':'partial') ||
            terms.cashTransactionId!==row.cashTransactionId || terms.journalEntryId!==row.journalEntryId ||
            sellerMinor(terms.paidNow,row.currency)!==total!-owed!)) bad('seller payment terms');
        if (debt!.customerProfileId!=null) {
          parent(debt!,'customerProfileId','store_customers');
          const profile=String(debt!.customerProfileId);
          const links=rows('xm_party_links').filter(x=>x.storeId===row.storeId && x.sourceKey===`customer:${profile}`);
          const obligations=rows('xm_party_obligations').filter(x=>x.storeId===row.storeId && x.debtId===debt!.id);
          if (!consistentSellerParty(profile,links,obligations)) bad('seller party');
        }
        if (row.status==='voided') {
          const reversal=parent(row,'reversalId','financial_reversals');
          if (!reversal || reversal.sourceType!=='customer_purchase' || reversal.sourceId!==row.id || purchase!.status!=='voided' ||
              reversal.sourceCashTransactionId!==row.cashTransactionId || reversal.sourceJournalEntryId!==row.journalEntryId ||
              sellerMinor(reversal.amountIQD,'IQD')!==(row.currency==='IQD'?total:0n) ||
              sellerMinor(reversal.amountUSD,'USD')!==(row.currency==='USD'?total:0n) ||
              sellerMinor(debt!.totalAmount,row.currency)!==0n || sellerMinor(debt!.paidAmount,row.currency)!==0n || sellerMinor(debt!.remainingAmount,row.currency)!==0n) bad('seller reversal');
        } else if (row.status!=='active' || row.reversalId!=null || rows('financial_reversals').some(x=>x.sourceType==='customer_purchase' && x.sourceId===row.id)) bad('seller reversal');
      }
      parent(row, "reversalId", "financial_reversals", true);
    }
  }
  const sources: Record<string, string> = { sale: "sales", return: "returns", exchange: "exchanges", supplier_payment: "supplier_payments", debt_payment: "debt_payments", installment_payment: "installment_payments", delivery_settlement: "delivery_transactions", cash_session: "cash_register_sessions", cash_transaction: "cash_register_transactions", financial_reversal: "financial_reversals", party_voucher: "xm_party_vouchers", party_voucher_reversal: "xm_party_vouchers" };
  for (const name of ["cash_register_transactions", "journal_entries"]) for (const row of rows(name)) {
    const isAdvance = row.referenceType === 'party_voucher' && lookup('xm_v2_party_vouchers').has(row.referenceId);
    if (isAdvance && lookup('xm_party_vouchers').has(row.referenceId)) bad('ambiguous voucher identity');
    const target = isAdvance ? 'xm_v2_party_vouchers' : sources[String(row.referenceType)];
    if (!target) continue;
    const found = parent({ referenceId: row.referenceId }, "referenceId", target);
    const owner = target === "debt_payments" ? lookup("debts").get(found!.debtId)?.storeId : target === "installment_payments" ? lookup("installments").get(found!.installmentId)?.storeId : found!.storeId;
    if (owner !== row.storeId) bad(`${name}.reference store`);
  }
  for (const session of rows("cash_register_sessions")) {
    let iqd = backupMinor(session.openingBalanceIQD, "cash.openingIQD"), usd = backupMinor(session.openingBalanceUSD, "cash.openingUSD");
    for (const transaction of rows("cash_register_transactions").filter(row => row.sessionId === session.id)) {
      if (!["in", "out"].includes(String(transaction.direction))) bad("cash.direction");
      const amountIQD = backupMinor(transaction.amountIQD, "cash.amountIQD"), amountUSD = backupMinor(transaction.amountUSD, "cash.amountUSD");
      if (amountIQD < 0n || amountUSD < 0n || amountIQD % 100n !== 0n) bad("cash.amount");
      const sign = transaction.direction === "in" ? 1n : -1n;
      iqd += sign * amountIQD; usd += sign * amountUSD;
    }
    if (session.status === "closed" && (backupMinor(session.expectedBalanceIQD, "cash.expectedIQD") !== iqd || backupMinor(session.expectedBalanceUSD, "cash.expectedUSD") !== usd || backupMinor(session.closingBalanceIQD, "cash.closingIQD") - iqd !== backupMinor(session.differenceIQD, "cash.differenceIQD") || backupMinor(session.closingBalanceUSD, "cash.closingUSD") - usd !== backupMinor(session.differenceUSD, "cash.differenceUSD"))) bad("cash.closed balance");
  }
  const portable = Object.fromEntries(["inventory", "sales", "saleItems", "returns", "exchanges"].map(key => [key, rows(tableName(key))]));
  assertPortableRowValues(portable);
  assertPortableComposites(portable, {}, provedExchangeUnits(rows, provedVoidUnits(rows)));
  for (const [name, totalField, payments, ownerField] of [["debts", "totalAmount", "debt_payments", "debtId"], ["installments", "totalPrice", "installment_payments", "installmentId"]]) for (const account of rows(name)) {
    const total = backupMinor(account[totalField], `${name}.${totalField}`), paid = backupMinor(account.paidAmount, `${name}.paidAmount`), remaining = backupMinor(account.remainingAmount, `${name}.remainingAmount`);
    const down = name === "installments" ? backupMinor(account.downPayment, "installments.downPayment") : 0n;
    if (total < 0n || paid < 0n || remaining < 0n || down < 0n || total !== paid + remaining) bad(`${name}.balance`);
    // Down payments already have persisted monthNumber=0 receipts; schedule
    // metadata is never counted as a second payment.
    const sum = rows(payments).filter(row => row[ownerField] === account.id).reduce((sum, row) => sum + backupMinor(row.amount, `${payments}.amount`), 0n);
    if (sum !== paid) bad(`${name}.payments`);
  }
  for (const receipt of rows("xm_operation_receipts")) {
    if (typeof receipt.kind !== "string" || !receipt.kind || typeof receipt.requestId !== "string" || !receipt.requestId || typeof receipt.actorId !== "string" || !receipt.actorId || typeof receipt.fingerprint !== "string" || typeof receipt.result !== "string") bad("operation receipt incomplete");
    // Fenced references are durable too. Never turn a cancellation into a new payment on recovery.
    try {
      const result = JSON.parse(receipt.result as string);
      if (receipt.fingerprint === "cancelled") {
        if (result?.cancelled !== true || Object.keys(result).length !== 1) bad("operation receipt cancellation");
      } else if (!/^[a-f0-9]{64}$/.test(String(receipt.fingerprint)) || !result || !Object.hasOwn(result,"value") || Object.hasOwn(result,"cancelled")) bad("operation receipt result");
    } catch { bad("operation receipt result"); }
  }
}

function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, canonical(value)]));
  return value;
}
/** Exact multiset of all supplied columns, not insertedRows or a self-reported count.
 * Normalizes only physical driver representations; no rounding or historical recalculation. */
export function assertRestoredRows(name: string, expected: BackupRow[], actual: BackupRow[], definitions: Record<string, { dataType: string; getSQLType?: () => string }>): void {
  const normalize = (row: BackupRow) => JSON.stringify(canonical(Object.fromEntries(Object.keys(expected[0] || {}).map(key => {
    let value = row[key]; const column = definitions[key];
    if (value !== null && value !== undefined) {
      if (column?.dataType === "date") { const date = value instanceof Date ? value : new Date(String(value)); if (!Number.isFinite(date.getTime())) bad(`${name}.${key}.date`); value = date.toISOString(); }
      if (column?.dataType === "boolean") { if (![true, false, 0, 1].includes(value as boolean | number)) bad(`${name}.${key}.boolean`); value = value === true || value === 1; }
      if (column?.dataType === "json" && typeof value === "string") { try { value = JSON.parse(value); } catch { bad(`${name}.${key}.json`); } }
      if (/^decimal/i.test(column?.getSQLType?.() || "")) value = backupMinor(value, `${name}.${key}`).toString();
    }
    return [key, value];
  }))));
  if (expected.length !== actual.length || JSON.stringify(expected.map(normalize).sort()) !== JSON.stringify(actual.map(normalize).sort())) bad(`${name}.post-read values/count`);
}

/** This database-only tool has no authority to certify external object recovery.
 * Backups still preserve keys; a drill containing them must remain non-PASS until
 * an independently approved object-store recovery verifier is integrated. */
export function assertNoUnverifiedRestoreAttachments(data: Data): void {
  for (const [name, table] of Object.entries(data)) for (const value of table.rows) {
    const row = value as BackupRow;
    if (["fileKey", "idPhotoKey", "referencePhotoKey", "attachments", "imageUrl"].some(key => row[key] !== null && row[key] !== undefined && row[key] !== "" && row[key] !== "[]")) bad(`${name}.external attachments require independent recovery verification`);
  }
}
