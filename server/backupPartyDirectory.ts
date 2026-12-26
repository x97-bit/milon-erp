import { validateV2PartySnapshot } from "./v2partySnapshot";
import { getTableColumns, sql } from "drizzle-orm";
import { xmParties, xmPartyLinks, xmPartyEvents, xmPartyPrefs, xmPartyDocs } from "../drizzle/partyDirectory";
import { partyVouchers } from "../drizzle/partyVouchers";
import { cashRegisterSessions, cashRegisterTransactions, journalEntries, journalSequences } from "../drizzle/schema";
import { partyRoles } from "../shared/unified";

export const PARTY_DIRECTORY_BACKUP_TABLES = {
  xm_parties: xmParties,
  xm_party_links: xmPartyLinks,
  xm_party_events: xmPartyEvents,
  xm_party_prefs: xmPartyPrefs,
  xm_party_docs: xmPartyDocs,
};
export const PARTY_VOUCHER_BACKUP_TABLES = { xm_party_vouchers: partyVouchers };
export const PARTY_BACKUP_TABLES = { ...PARTY_DIRECTORY_BACKUP_TABLES, ...PARTY_VOUCHER_BACKUP_TABLES };
export const PARTY_STORE_RETENTION = Object.fromEntries(Object.keys(PARTY_BACKUP_TABLES).map(name =>
  [name, "Retained party identities, tenant links, preferences, document and financial evidence fence destructive store teardown."]));

type Column = { tableName: string; columnName: string };
type Row = Record<string, unknown>;
type Data = Record<string, { rows: unknown[] }>;
const objectRow = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value);
const contactColumns = { email: { name: "email", dataType: "string", length: 254, notNull: false },
  secondaryPhone: { name: "secondary_phone", dataType: "string", length: 32, notNull: false } };
/** The backup collector must use physical metadata, never the runtime feature flag. */
export function partyBackupColumns(table: unknown, columns: readonly Column[]) {
  if (table !== xmParties || !columns.some(c => c.tableName === "xm_parties" && c.columnName === "email")) return undefined;
  return { ...getTableColumns(xmParties), email: sql<string | null>`email`.as("email"),
    secondaryPhone: sql<string | null>`secondary_phone`.as("secondaryPhone") };
}
/** Mapping for raw restore planners; does not mutate the legacy Drizzle model. */
export function partyRestoreColumns(table: unknown) {
  return table === xmParties ? { ...getTableColumns(xmParties), ...contactColumns } : undefined;
}
const identifier = (value: unknown, max = 64): value is string => typeof value === "string" && value.length > 0 && value.length <= max && value.trim() === value && !/[\s\u0000-\u001f\u007f]/u.test(value);
const scoped = (...values: unknown[]) => JSON.stringify(values);
const minor = (value: unknown, currency: unknown): bigint => {
  if (typeof value !== "string" && typeof value !== "number" || !/^\d+(?:\.\d{1,2})?$/.test(String(value))) throw new Error("Invalid party monetary evidence in backup");
  const [whole, fraction = ""] = String(value).split(".");
  if (currency === "IQD" && BigInt(fraction || "0") !== 0n) throw new Error("Fractional party IQD evidence in backup");
  return currency === "IQD" ? BigInt(whole) : BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
};

/** Optional generations are detected physically, never from a runtime OFF projection. */
export function assessPartyBackupShape(tableNames: readonly string[], columns: readonly Column[], directoryEnabled = false, vouchersEnabled = false): { directory: boolean; vouchers: boolean } {
  const assess = (tables: Record<string, any>, enabled: boolean): boolean => {
    const names = Object.keys(tables);
    const present = names.filter(name => tableNames.includes(name) || columns.some(column => column.tableName === name));
    if (!present.length && !enabled) return false;
    if (present.length !== names.length || names.some(name => Object.values(getTableColumns(tables[name]) as Record<string, { name: string }>).some(column =>
      !columns.some(actual => actual.tableName === name && actual.columnName === column.name)))) {
      throw new Error("Party schema is incomplete; refusing a partial backup, clear or restore");
    }
    return true;
  };
  const directory = assess(PARTY_DIRECTORY_BACKUP_TABLES, directoryEnabled);
  const vouchers = assess(PARTY_VOUCHER_BACKUP_TABLES, vouchersEnabled);
  const contacts = columns.filter(c => c.tableName === "xm_parties" && ["email", "secondary_phone"].includes(c.columnName));
  if (contacts.length && !["email", "secondary_phone"].every(name => contacts.some(c => c.columnName === name))) {
    throw new Error("Party contact schema is incomplete; refusing partial evidence");
  }
  if (vouchers && !directory) throw new Error("Party voucher schema requires complete party directory evidence");
  return { directory, vouchers };
}

/** Uncached read on the operation's executor; malformed metadata is not an absent schema. */
export async function readPartyBackupShape(executor: { execute: (query: any) => Promise<any> }) {
  const names = Object.keys(PARTY_BACKUP_TABLES);
  const result = await executor.execute(sql`SELECT table_name AS tableName, column_name AS columnName
    FROM information_schema.columns WHERE table_schema = DATABASE()
    AND table_name IN (${sql.join(names.map(name => sql`${name}`), sql`, `)})`);
  if (!Array.isArray(result) || !Array.isArray(result[0]) || result[0].some((row: any) =>
    !row || typeof row.tableName !== "string" || typeof row.columnName !== "string")) {
    throw new Error("Party schema could not be verified");
  }
  return assessPartyBackupShape(result[0].map((row: Column) => row.tableName), result[0]);
}

function completeRow(row: unknown, table: any): Row {
  const hasContacts = table === xmParties && objectRow(row) && Object.keys(contactColumns).some(key => Object.hasOwn(row, key));
  const columns = { ...getTableColumns(table), ...(hasContacts ? contactColumns : {}) } as Record<string, any>;
  if (!objectRow(row) || Object.keys(row).length !== Object.keys(columns).length || Object.keys(columns).some(key => !Object.hasOwn(row, key))) {
    throw new Error("Party snapshot must preserve every evidence column");
  }
  for (const [key, column] of Object.entries(columns)) {
    const value = row[key];
    if (value === null && !column.notNull) continue;
    if (value === null || value === undefined ||
        column.dataType === "string" && (typeof value !== "string" || column.length && value.length > column.length) ||
        column.dataType === "number" && (typeof value !== "number" || !Number.isSafeInteger(value)) ||
        column.dataType === "boolean" && typeof value !== "boolean" ||
        column.dataType === "date" && !(value instanceof Date ? Number.isFinite(value.getTime()) :
          typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) && Number.isFinite(Date.parse(value)))) {
      throw new Error("Party snapshot contains an invalid evidence column");
    }
  }
  return row;
}

/** FK checks are disabled by the isolated restore: preserve and verify every tenant/source edge first. */
export function validatePartySnapshot(data: Data): void {
  const directoryNames = Object.keys(PARTY_DIRECTORY_BACKUP_TABLES);
  const directory = directoryNames.some(name => Object.hasOwn(data, name));
  const vouchers = Object.hasOwn(data, "xm_party_vouchers");
  const financeRefs = ["cash_register_transactions", "journal_entries"].flatMap(name => data[name]?.rows || []).filter(row =>
    objectRow(row) && ["party_voucher", "party_voucher_reversal"].includes(String(row.referenceType)));
  if (financeRefs.length && !vouchers) throw new Error("Party cash/journal references require complete voucher evidence");
  if (!directory && !vouchers) return;
  const companions = ["stores", "users", "suppliers", "hr_employees", "delivery_companies", "expenses"];
  if (!directoryNames.every(name => Object.hasOwn(data, name)) || !companions.every(name => Object.hasOwn(data, name))) {
    throw new Error("Party snapshot requires complete evidence and tenant/source companion tables");
  }
  const stores = new Set<unknown>();
  for (const row of data.stores.rows) {
    if (!objectRow(row) || !identifier(row.id) || stores.has(row.id)) throw new Error("Invalid or duplicate party store in backup");
    stores.add(row.id);
  }
  const owners = (name: string, idKey = "id"): Map<string, Row> => {
    const result = new Map<string, Row>();
    for (const row of data[name]?.rows || []) {
      const platformActor = name === "users" && objectRow(row) && ["admin", "super_admin"].includes(String(row.role));
      if (!objectRow(row) || !identifier(row[idKey]) || !identifier(row.storeId) || !stores.has(row.storeId) && !platformActor || result.has(row[idKey])) {
        throw new Error("Invalid, duplicate or unowned party companion in backup");
      }
      result.set(row[idKey], row);
    }
    return result;
  };
  const users = owners("users", "openId");
  const actorInStore = (userId: unknown, storeId: unknown): boolean => {
    const actor = typeof userId === "string" ? users.get(userId) : undefined;
    return !!actor && (actor.storeId === storeId || ["admin", "super_admin"].includes(String(actor.role)));
  };
  const expenses = owners("expenses");
  const sources: Record<string, Map<string, Row>> = {
    party: owners("xm_parties"), customer: owners("store_customers"), supplier: owners("suppliers"),
    employee: owners("hr_employees"), delivery: owners("delivery_companies"),
  };
  const resolve = (key: unknown, storeId: unknown, allowParty = true): Row => {
    if (!identifier(key, 128)) throw new Error("Invalid party source key in backup");
    const match = /^(party|customer|supplier|employee|delivery):([^:]+)$/.exec(key);
    const parent = match && identifier(match[2]) && (allowParty || match[1] !== "party") ? sources[match[1]].get(match[2]) : undefined;
    if (!parent || parent.storeId !== storeId) throw new Error("Invalid, missing or cross-store party source reference in backup");
    return parent;
  };
  const unique = new Map<string, Set<string>>();
  const claim = (name: string, values: unknown[]) => {
    const seen = unique.get(name) || new Set<string>(); const key = scoped(...values);
    if (seen.has(key)) throw new Error("Duplicate store-scoped party evidence in backup");
    seen.add(key); unique.set(name, seen);
  };
  for (const [name, table] of Object.entries(PARTY_BACKUP_TABLES)) {
    if (!Object.hasOwn(data, name)) continue;
    for (const raw of data[name].rows) {
      const row = completeRow(raw, table);
      if (!identifier(row.storeId) || !stores.has(row.storeId) || !identifier(row.userId, 255) || !actorInStore(row.userId, row.storeId)) {
        throw new Error("Invalid or missing party tenant/actor ownership in backup");
      }
      if (name === "xm_party_prefs") {
        claim(name, [row.storeId, row.userId]);
      } else {
        if (!identifier(row.id)) throw new Error("Invalid party evidence identifier in backup");
        claim(`${name}:id`, [row.id]);
      }
      if (name === "xm_parties") {
        if (!identifier(row.code, 40) || !["person", "company"].includes(String(row.kind)) || !/^[a-f0-9]{64}$/.test(String(row.requestHash)) || !/^[a-f0-9]{64}$/.test(String(row.payloadHash))) {
          throw new Error("Invalid party identity or idempotency evidence in backup");
        }
        claim(`${name}:code`, [row.storeId, row.code]); claim(`${name}:request`, [row.storeId, row.requestHash]);
      }
      if (name === "xm_party_links") {
        if (!identifier(row.partyId) || sources.party.get(row.partyId)?.storeId !== row.storeId || !partyRoles.some(role => role === row.role)) {
          throw new Error("Invalid or cross-store party link owner in backup");
        }
        resolve(row.sourceKey, row.storeId, false);
        if (typeof row.sourceKey !== "string" || row.sourceKey.split(":")[0] !== row.role) throw new Error("Party link role/source mismatch in backup");
        if (row.role === "delivery" && sources.party.get(row.partyId)?.kind !== "company") throw new Error("Party delivery link requires a company in backup");
        claim(`${name}:source`, [row.storeId, row.sourceKey]); claim(`${name}:role`, [row.storeId, row.partyId, row.role]);
      }
      if (Object.hasOwn(row, "partyKey")) resolve(row.partyKey, row.storeId);
      if (name === "xm_party_docs") {
        if (!identifier(row.sourceId) || !["expense", "note", "reference"].includes(String(row.kind)) ||
            row.kind === "expense" && expenses.get(row.sourceId)?.storeId !== row.storeId) throw new Error("Invalid, missing or cross-store party document source in backup");
        claim(`${name}:source`, [row.storeId, row.kind, row.sourceId]);
      }
    }
  }
  validateV2PartySnapshot(data);
  if (!vouchers) return;
  const financeTables = { cash_register_sessions: cashRegisterSessions, cash_register_transactions: cashRegisterTransactions, journal_entries: journalEntries, journal_sequences: journalSequences };
  if (!Object.keys(financeTables).every(name => Object.hasOwn(data, name))) throw new Error("Party vouchers require complete cash and journal companion evidence");
  const sessions = owners("cash_register_sessions"), cash = owners("cash_register_transactions"), journals = owners("journal_entries"), voucherRows = owners("xm_party_vouchers");
  const advanceRows = Object.hasOwn(data, 'xm_v2_party_vouchers') ? owners('xm_v2_party_vouchers') : new Map<string,Row>();
  for (const [id, v] of advanceRows) {
    if (voucherRows.has(id) || !actorInStore(v.userId,v.storeId) || sessions.get(String(v.sessionId))?.storeId !== v.storeId) throw new Error('Invalid or ambiguous advance voucher ownership');
  }
  for (const raw of financeRefs) {
    const row = raw as Row;
    if (!identifier(row.referenceId) || (voucherRows.get(row.referenceId) ?? advanceRows.get(row.referenceId))?.storeId !== row.storeId) throw new Error("Missing or cross-store party voucher referenced by cash/journal evidence");
  }
  const sequences = new Map<unknown, Row>();
  for (const raw of data.journal_sequences.rows) {
    const row = completeRow(raw, journalSequences);
    if (!stores.has(row.storeId) || sequences.has(row.storeId)) throw new Error("Invalid or duplicate party journal sequence in backup");
    sequences.set(row.storeId, row);
  }
  // Index once: running a full journal scan per voucher would make backup quadratic.
  function evidenceIndex(records: Map<string, Row>) {
    const index = new Map<string, number>();
    for (const r of records.values()) {
      if (r.referenceType !== 'party_voucher' && r.referenceType !== 'party_voucher_reversal') continue;
      const key = JSON.stringify([r.storeId,r.referenceId,r.referenceType]);
      index.set(key, (index.get(key) ?? 0) + 1);
    }
    return index;
  }
  const cashIndex = evidenceIndex(cash), journalIndex = evidenceIndex(journals);
  for (const [id,v] of advanceRows) {
    const ref = JSON.stringify([v.storeId,id,'party_voucher']);
    const reversal = JSON.stringify([v.storeId,id,'party_voucher_reversal']);
    if (cashIndex.has(reversal) || journalIndex.has(reversal)) throw new Error('Unexpected advance voucher reversal');
    if (cashIndex.get(ref)!==1 || journalIndex.get(ref)!==1 || cash.get(String(v.cashTransactionId))?.userId!==v.userId || journals.get(String(v.journalEntryId))?.userId!==v.userId || !sequences.has(v.storeId) || Number(sequences.get(v.storeId)?.lastSequence)<Number(v.journalSequence)) throw new Error('Invalid advance voucher companion evidence');
  }
  for (const raw of data.xm_party_vouchers.rows) {
    const row = raw as Row;
    for (const key of ["sessionId", "cashTransactionId", "journalEntryId"]) if (!identifier(row[key])) throw new Error("Invalid party voucher finance reference in backup");
    const session = sessions.get(row.sessionId as string), transaction = cash.get(row.cashTransactionId as string), journal = journals.get(row.journalEntryId as string);
    if (!session || !transaction || !journal || [session, transaction, journal].some(parent => parent.storeId !== row.storeId) ||
        transaction.sessionId !== row.sessionId || transaction.referenceId !== row.id || journal.referenceId !== row.id ||
        journal.sequenceNumber !== row.journalSequence || Number(sequences.get(row.storeId)?.lastSequence) < Number(row.journalSequence) || !sequences.has(row.storeId)) {
      throw new Error("Invalid, incomplete or cross-store party voucher cash/journal ownership in backup");
    }
    completeRow(session, cashRegisterSessions); completeRow(transaction, cashRegisterTransactions); completeRow(journal, journalEntries);
    if (!identifier(row.idempotencyKey, 96) || !/^[a-f0-9]{64}$/.test(String(row.requestHash)) ||
        !["IQD", "USD"].includes(String(row.currency)) || !["in", "out"].includes(String(row.direction)) ||
        !/^\d{1,10}(?:\.\d{1,2})?$/.test(String(row.amount)) || minor(row.amount, row.currency) <= 0n ||
        transaction.direction !== row.direction || transaction.currency !== row.currency || !Number.isSafeInteger(row.journalSequence) || Number(row.journalSequence) < 1 ||
        !/^\d{4}-\d\d-\d\d$/.test(String(row.effectiveDate)) || !Number.isFinite(Date.parse(String(row.effectiveDate))) ||
        new Date(String(row.effectiveDate)).toISOString().slice(0, 10) !== row.effectiveDate) throw new Error("Invalid party voucher monetary evidence in backup");
    const amount = minor(row.amount, row.currency), iqd = row.currency === "IQD" ? amount : 0n, usd = row.currency === "USD" ? amount : 0n;
    const referenceType = row.reversalOf === null ? "party_voucher" : "party_voucher_reversal";
    if (row.kind !== (row.reversalOf === null ? row.direction === "in" ? "receipt" : "payment" : "reversal") ||
        transaction.referenceType !== referenceType || journal.referenceType !== referenceType || transaction.userId !== row.userId || journal.userId !== row.userId ||
        journal.entryDate !== row.effectiveDate || minor(transaction.amountIQD, "IQD") !== iqd || minor(transaction.amountUSD, "USD") !== usd ||
        minor(journal.debitAmountIQD, "IQD") !== (row.direction === "in" ? iqd : 0n) || minor(journal.creditAmountIQD, "IQD") !== (row.direction === "out" ? iqd : 0n) ||
        minor(journal.debitAmountUSD, "USD") !== (row.direction === "in" ? usd : 0n) || minor(journal.creditAmountUSD, "USD") !== (row.direction === "out" ? usd : 0n) ||
        cashIndex.get(JSON.stringify([row.storeId,row.id,referenceType])) !== 1 ||
        journalIndex.get(JSON.stringify([row.storeId,row.id,referenceType])) !== 1) {
      throw new Error("Party voucher cash/journal monetary evidence mismatch in backup");
    }
    claim("voucher:request", [row.storeId, row.idempotencyKey]); claim("voucher:cash", [row.storeId, row.cashTransactionId]); claim("voucher:journal", [row.storeId, row.journalEntryId]);
    if (row.reversalOf !== null) {
      const original = identifier(row.reversalOf) ? voucherRows.get(row.reversalOf) : undefined;
      if (!original || original.reversalOf !== null || original.storeId !== row.storeId || original.partyKey !== row.partyKey ||
          original.currency !== row.currency || minor(original.amount, original.currency) !== amount || original.direction === row.direction || original.id === row.id) {
        throw new Error("Invalid, missing or cross-store party voucher reversal evidence in backup");
      }
      claim("voucher:reversal", [row.storeId, row.reversalOf]);
    }
  }
}

export function validatePartyRestoreTarget(data: Data, columns: readonly Column[]): void {
  const shape = assessPartyBackupShape(columns.map(column => column.tableName), columns);
  if (Object.keys(PARTY_DIRECTORY_BACKUP_TABLES).some(name => shape.directory !== Object.hasOwn(data, name)) || shape.vouchers !== Object.hasOwn(data, "xm_party_vouchers")) {
    throw new Error("Restore target and snapshot must match the party schema; refusing omitted evidence or mixed generations");
  }
  const contactsInstalled = columns.some(c => c.tableName === "xm_parties" && c.columnName === "email");
  if ((data.xm_parties?.rows || []).some(row => !objectRow(row) ||
      Object.keys(contactColumns).some(key => Object.hasOwn(row, key) !== contactsInstalled))) {
    throw new Error("Restore target and snapshot must match the party contact schema");
  }
  validatePartySnapshot(data);
}

const portableKeys = new Set([...Object.keys(PARTY_BACKUP_TABLES), "xmParties", "xmPartyLinks", "xmPartyEvents", "xmPartyPrefs", "xmPartyDocs", "partyVouchers", "partyDirectory", "partyDirectoryRestore", "partyKey", "sourceKey", "partyId"].map(key => key.replace(/[_-]/g, "").toLowerCase()));
/** Examine raw input BEFORE Zod strips unknown party collections or ownership columns. */
export function assertPortablePartyPayload(value: Record<string, unknown>): void {
  const visit = (item: unknown): void => {
    if (!item || typeof item !== "object") return;
    if (Array.isArray(item)) { item.forEach(visit); return; }
    for (const [key, child] of Object.entries(item)) {
      if (portableKeys.has(key.replace(/[_-]/g, "").toLowerCase())) throw new Error("Portable import cannot preserve party evidence; use the complete encrypted restore");
      visit(child);
    }
  };
  visit(value);
}
