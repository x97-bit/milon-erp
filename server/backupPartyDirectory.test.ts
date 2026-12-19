import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const h = vi.hoisted(() => ({ columns: [] as any[], rows: new Map<string, any[]>(), selects: [] as string[], query: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(), beginTransaction: vi.fn(), end: vi.fn() }));
vi.mock("./db", () => ({ db: {}, pool: { getConnection: async () => h } }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: () => ({ select: (fields?: any) => ({ from: async (table: any) => {
  const name = getTableName(table); h.selects.push(name); const rows = h.rows.get(name) || [];
  return fields ? rows.map(row => Object.fromEntries(Object.keys(fields).map(key => [key, row[key]]))) : rows;
} }) }) }));
vi.mock("mysql2/promise", () => ({ default: { createPool: () => ({ getConnection: async () => h, end: h.end }) } }));
import { PARTY_BACKUP_TABLES, PARTY_DIRECTORY_BACKUP_TABLES, assessPartyBackupShape, validatePartySnapshot, validatePartyRestoreTarget, assertPortablePartyPayload } from "./backupPartyDirectory";
import { backupCatalogForInstalledSchema, collectConsistentBackupSnapshot, runFullRestoreDrill, validateBackupForRestore } from "./scheduledBackup";
import { encryptBackupPayload } from "./backupEncryption";
import { cashRegisterSessions, cashRegisterTransactions, journalEntries, journalSequences, expenses } from "../drizzle/schema";
import { hardDeleteStoreData } from "./storeHardDelete";
const date = "2026-12-17T00:00:00.000Z";
const columns = (tables: Record<string, any>) => Object.entries(tables).flatMap(([tableName, table]) => Object.values(getTableColumns(table)).map(column => ({ tableName, columnName: column.name, nullable: column.notNull ? "NO" : "YES" })));
const directoryColumns = columns(PARTY_DIRECTORY_BACKUP_TABLES), allColumns = columns(PARTY_BACKUP_TABLES);
function row(table: any, overrides: Record<string, unknown> = {}): any {
  return { ...Object.fromEntries(Object.entries(getTableColumns(table) as Record<string, any>).map(([name, column]) => [name,
    !column.notNull ? null : column.dataType === "date" ? date : column.dataType === "boolean" ? false : column.dataType === "number" ? 1 : column.columnType === "MySqlDecimal" ? "0.00" : "synthetic"])), ...overrides };
}
function snapshot(vouchers = false): any {
  const data: any = {
    stores: { rows: [{ id: "store-a" }, { id: "store-b" }] }, users: { rows: [{ openId: "actor-a", storeId: "store-a", role: "store_admin" }, { openId: "actor-b", storeId: "store-b", role: "store_admin" }] },
    suppliers: { rows: [{ id: "supplier-a", storeId: "store-a" }] }, hr_employees: { rows: [{ id: "employee-a", storeId: "store-a" }] }, delivery_companies: { rows: [{ id: "delivery-a", storeId: "store-a" }] },
    expenses: { rows: [row(expenses, { id: "expense-a", storeId: "store-a", userId: "actor-a" })] },
  };
  for (const [name, table] of Object.entries(PARTY_DIRECTORY_BACKUP_TABLES)) data[name] = { rows: [row(table, { storeId: "store-a", userId: "actor-a", ...(name !== "xm_party_prefs" ? { id: `${name}-a` } : {}),
    ...(name === "xm_parties" ? { id: "party-a", code: "A-CODE", kind: "person", requestHash: "a".repeat(64), payloadHash: "b".repeat(64) } : {}),
    ...(name === "xm_party_links" ? { partyId: "party-a", sourceKey: "supplier:supplier-a", role: "supplier" } : {}),
    ...(["xm_party_docs", "xm_party_events"].includes(name) ? { partyKey: "party:party-a" } : {}),
    ...(name === "xm_party_docs" ? { kind: "expense", sourceId: "expense-a", note: "Synthetic evidence" } : {}),
  })] };
  if (vouchers) {
    data.cash_register_sessions = { rows: [row(cashRegisterSessions, { id: "session-a", storeId: "store-a" })] };
    data.cash_register_transactions = { rows: [row(cashRegisterTransactions, { id: "cash-a", storeId: "store-a", userId: "actor-a", sessionId: "session-a", direction: "in", currency: "USD", amountIQD: 0, amountUSD: "12.50", referenceType: "party_voucher", referenceId: "voucher-a" })] };
    data.journal_entries = { rows: [row(journalEntries, { id: "journal-a", storeId: "store-a", userId: "actor-a", sequenceNumber: 1, entryDate: "2026-12-17", debitAmountIQD: 0, creditAmountIQD: 0, debitAmountUSD: "12.50", creditAmountUSD: "0.00", referenceType: "party_voucher", referenceId: "voucher-a" })] };
    data.journal_sequences = { rows: [row(journalSequences, { storeId: "store-a", lastSequence: 1 })] };
    data.xm_party_vouchers = { rows: [row(PARTY_BACKUP_TABLES.xm_party_vouchers, { id: "voucher-a", storeId: "store-a", userId: "actor-a", partyKey: "party:party-a", idempotencyKey: "synthetic-request-a", requestHash: "c".repeat(64), kind: "receipt", reversalOf: null, direction: "in", currency: "USD", amount: "12.50", effectiveDate: "2026-12-17", sessionId: "session-a", cashTransactionId: "cash-a", journalEntryId: "journal-a", journalSequence: 1 })] };
  }
  return data;
}
function payload(data: any) {
  for (const table of Object.values(data) as any[]) table.count = table.rows.length;
  return encryptBackupPayload(JSON.stringify({ metadata: { version: "2.0", encryption: "aes-256-gcm", tables: Object.keys(data).length, totalRows: Object.values(data).reduce((n: number, table: any) => n + table.count, 0) }, data }));
}
const original = { ...process.env };
beforeEach(() => {
  process.env.JWT_SECRET = "synthetic-party-backup-only"; delete process.env.BACKUP_ENCRYPTION_SECRET; delete process.env.BACKUP_ENCRYPTION_PREVIOUS_SECRETS;
  delete process.env.MILON_CUSTOMER_DIRECTORY_ENABLED; delete process.env.MILON_CUSTOMER_WORKFLOW_ENABLED;
  delete process.env.DATABASE_URL; delete process.env.BACKUP_RESTORE_DRILL_DATABASE_URL;
  h.columns = []; h.rows.clear(); h.selects.length = 0; vi.clearAllMocks();
  h.query.mockImplementation(async (sql: string) => sql.includes("information_schema.tables") ? [[...new Set(h.columns.map(c => c.tableName))].map(name => ({ name }))] : sql.includes("information_schema.columns") ? [h.columns] : [[]]);
});
afterEach(() => { process.env = { ...original }; });

describe("party backup integrity and optional physical generations", () => {
  it("keeps genuinely absent prior databases unchanged and uses actual physical names", () => {
    expect(assessPartyBackupShape([], [])).toEqual({ directory: false, vouchers: false });
    for (const [name, table] of Object.entries(PARTY_BACKUP_TABLES)) { expect(getTableName(table)).toBe(name); expect(backupCatalogForInstalledSchema([], false, {})).not.toHaveProperty(name); }
  });
  it.each([false, true])("detects installed evidence regardless of runtime flags, vouchers=%s", vouchers => {
    const actual = vouchers ? allColumns : directoryColumns;
    const catalog = backupCatalogForInstalledSchema([...new Set(actual.map(c => c.tableName))], false, {}, actual);
    expect(catalog).toMatchObject(vouchers ? PARTY_BACKUP_TABLES : PARTY_DIRECTORY_BACKUP_TABLES);
    expect(Object.hasOwn(catalog, "xm_party_vouchers")).toBe(vouchers);
  });
  it.each(Object.keys(PARTY_DIRECTORY_BACKUP_TABLES))("refuses partial physical installation missing %s", name => {
    const actual = directoryColumns.filter(c => c.tableName !== name);
    expect(() => assessPartyBackupShape(actual.map(c => c.tableName), actual)).toThrow(/incomplete/);
  });
  it("rejects incomplete columns and voucher-only installations", () => {
    expect(() => assessPartyBackupShape(Object.keys(PARTY_BACKUP_TABLES), allColumns.slice(0, -1))).toThrow(/incomplete/);
    expect(() => assessPartyBackupShape(["xm_party_vouchers"], columns({ xm_party_vouchers: PARTY_BACKUP_TABLES.xm_party_vouchers }))).toThrow(/requires complete/);
  });
  it.each([false, true])("validates and decrypts complete tenant evidence with vouchers=%s", vouchers => {
    const data = snapshot(vouchers); expect(() => validatePartySnapshot(data)).not.toThrow();
    expect(validateBackupForRestore(payload(data)).data.xm_party_docs.rows).toEqual(data.xm_party_docs.rows);
  });
  it("preserves platform administrators without inventing a tenant for their identity", () => {
    const data = snapshot(); data.users.rows.push({ openId: "platform-actor", storeId: "system", role: "admin" });
    data.xm_party_events.rows[0].userId = "platform-actor";
    expect(() => validatePartySnapshot(data)).not.toThrow();
    data.users.rows[2].role = "store_admin"; expect(() => validatePartySnapshot(data)).toThrow(/unowned|ownership/);
  });
  it.each([...Object.keys(PARTY_DIRECTORY_BACKUP_TABLES), "stores", "users", "suppliers", "hr_employees", "delivery_companies", "expenses"])("rejects omitted complete companion %s even for empty evidence", name => {
    const data = snapshot(); for (const key of Object.keys(PARTY_DIRECTORY_BACKUP_TABLES)) data[key].rows = []; delete data[name];
    expect(() => validatePartySnapshot(data)).toThrow(/complete/);
  });
  it.each(Object.keys(PARTY_BACKUP_TABLES))("rejects omitted, extra, duplicate, invalid and cross-store %s evidence", name => {
    for (const mutate of [(r: any) => { delete r.storeId; }, (r: any) => { r.extra = "private"; }, (r: any) => { r.userId = "actor-b"; }, (r: any) => { r.storeId = "missing"; }]) {
      const data = snapshot(true); mutate(data[name].rows[0]); expect(() => validatePartySnapshot(data)).toThrow();
    }
    const data = snapshot(true); data[name].rows.push({ ...data[name].rows[0] }); expect(() => validatePartySnapshot(data)).toThrow(/duplicate/i);
  });
  it.each(["supplier:missing", "supplier:foreign", "party:missing", "customer:missing", "employee:missing", "delivery:missing", "party:legacy:name", "unknown:party-a"])("rejects missing, foreign and synthetic event source %s", key => {
    const data = snapshot(); data.suppliers.rows.push({ id: "foreign", storeId: "store-b" }); data.xm_party_events.rows[0].partyKey = key;
    expect(() => validatePartySnapshot(data)).toThrow(/reference|source/i);
  });
  it.each(["supplier:supplier-a", "employee:employee-a", "delivery:delivery-a"])("preserves native source event key %s", key => {
    const data = snapshot(); data.xm_party_events.rows[0].partyKey = key; expect(() => validatePartySnapshot(data)).not.toThrow();
  });
  it("refuses missing document expenses and mismatched link roles", () => {
    const data = snapshot(); data.expenses.rows = []; expect(() => validatePartySnapshot(data)).toThrow(/document source/);
    const second = snapshot(); second.xm_party_links.rows[0].role = "customer"; expect(() => validatePartySnapshot(second)).toThrow(/role\/source/);
  });
  it.each(["cash_register_sessions", "cash_register_transactions", "journal_entries", "journal_sequences"])("rejects missing financial companion %s", name => {
    const data = snapshot(true); delete data[name]; expect(() => validatePartySnapshot(data)).toThrow(/complete/);
  });
  it("refuses omitted vouchers while cash or journals reference them", () => {
    const data = snapshot(true); delete data.xm_party_vouchers; expect(() => validatePartySnapshot(data)).toThrow(/complete voucher/);
  });
  it.each([
    (d: any) => { d.cash_register_transactions.rows[0].storeId = "store-b"; },
    (d: any) => { d.cash_register_transactions.rows[0].amountUSD = "12.51"; },
    (d: any) => { d.journal_entries.rows[0].debitAmountUSD = "0.00"; },
    (d: any) => { d.journal_entries.rows[0].referenceId = "missing"; },
    (d: any) => { delete d.cash_register_sessions.rows[0].status; },
    (d: any) => { d.journal_sequences.rows[0].lastSequence = 0; },
    (d: any) => { d.xm_party_vouchers.rows[0].reversalOf = "missing"; },
    (d: any) => { d.xm_party_vouchers.rows[0].effectiveDate = "2026-02-31"; },
  ])("refuses poisoned voucher finance evidence before decrypt/restore writes", mutate => {
    const data = snapshot(true); mutate(data); expect(() => validateBackupForRestore(payload(data))).toThrow();
  });
  it("accepts whole IQD snapshots and exact cash/journal amounts", () => {
    const data = snapshot(true), v = data.xm_party_vouchers.rows[0], c = data.cash_register_transactions.rows[0], j = data.journal_entries.rows[0];
    Object.assign(v, { currency: "IQD", amount: "1500.00" }); Object.assign(c, { currency: "IQD", amountIQD: 1500, amountUSD: "0.00" }); Object.assign(j, { debitAmountIQD: 1500, debitAmountUSD: "0.00" });
    expect(() => validatePartySnapshot(data)).not.toThrow();
  });
  it("restores complete reversible voucher evidence without mutating the original receipt", () => {
    const data = snapshot(true), source = data.xm_party_vouchers.rows[0];
    data.xm_party_vouchers.rows.push({ ...source, id: "reversal-a", reversalOf: source.id, kind: "reversal", direction: "out", idempotencyKey: "synthetic-reversal-a", cashTransactionId: "reverse-cash", journalEntryId: "reverse-journal", journalSequence: 2 });
    data.cash_register_transactions.rows.push({ ...data.cash_register_transactions.rows[0], id: "reverse-cash", direction: "out", referenceId: "reversal-a", referenceType: "party_voucher_reversal" });
    data.journal_entries.rows.push({ ...data.journal_entries.rows[0], id: "reverse-journal", sequenceNumber: 2, debitAmountUSD: "0.00", creditAmountUSD: "12.50", referenceId: "reversal-a", referenceType: "party_voucher_reversal" });
    data.journal_sequences.rows[0].lastSequence = 2;
    expect(() => validatePartySnapshot(data)).not.toThrow();
    data.xm_party_vouchers.rows[1].partyKey = "supplier:supplier-a"; expect(() => validatePartySnapshot(data)).toThrow(/reversal/);
  });
  it("checks target generations even when optional tables are empty", () => {
    expect(() => validatePartyRestoreTarget(snapshot(), allColumns)).toThrow(/must match/);
    expect(() => validatePartyRestoreTarget(snapshot(true), directoryColumns)).toThrow(/must match/);
    expect(() => validatePartyRestoreTarget({}, directoryColumns)).toThrow(/must match/);
    expect(() => validatePartyRestoreTarget({}, [])).not.toThrow();
  });
  it.each([false, true])("collects all installed party rows inside one consistent read-only snapshot, vouchers=%s", async vouchers => {
    const data = snapshot(vouchers); h.columns = vouchers ? allColumns : directoryColumns; for (const [name, content] of Object.entries(data) as any[]) h.rows.set(name, content.rows);
    const collected = await collectConsistentBackupSnapshot();
    for (const name of Object.keys(vouchers ? PARTY_BACKUP_TABLES : PARTY_DIRECTORY_BACKUP_TABLES)) expect(collected[name].rows).toEqual(data[name].rows);
    expect(h.query).toHaveBeenCalledWith("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY"); expect(h.commit).toHaveBeenCalledOnce(); expect(h.release).toHaveBeenCalledOnce();
  });
  it("fails partial schemas before reading any business row", async () => {
    h.columns = directoryColumns.slice(0, -1); await expect(collectConsistentBackupSnapshot()).rejects.toThrow(/incomplete/);
    expect(h.selects).toEqual([]); expect(h.commit).not.toHaveBeenCalled(); expect(h.rollback).toHaveBeenCalledOnce();
  });
  it.each(["xmParties", "xm_parties", "xmPartyLinks", "xm_party_links", "xmPartyEvents", "xm_party_events", "xmPartyPrefs", "xm_party_prefs", "xmPartyDocs", "xm_party_docs", "partyVouchers", "xm_party_vouchers", "partyKey", "party_id", "source_key", "partyDirectoryRestore"])("rejects raw nested portable %s before stripping", name => {
    expect(() => assertPortablePartyPayload({ data: { sales: [{ nested: { [name]: [] } }] } })).toThrow(/cannot preserve/);
  });
  it("rejects isolated target mismatch before transaction, deletes or FK disabling", async () => {
    process.env.BACKUP_RESTORE_DRILL_DATABASE_URL = "mysql://fixture@invalid.example/isolated_fixture";
    h.query.mockImplementation(async (sql: string) => sql === "SELECT DATABASE() AS database_name" ? [[{ database_name: "isolated_fixture" }]] : sql.includes("information_schema.columns") ? [directoryColumns] : [[]]);
    await expect(runFullRestoreDrill(payload(snapshot(true)))).rejects.toThrow(/must match/);
    expect(h.beginTransaction).not.toHaveBeenCalled(); expect(h.query.mock.calls.some(([sql]) => /^(DELETE|INSERT|SET FOREIGN_KEY_CHECKS = 0)/.test(sql))).toBe(false);
  });
  it("restores complete party and finance evidence atomically into a mocked isolated target", async () => {
    const data = snapshot(true); process.env.BACKUP_RESTORE_DRILL_DATABASE_URL = "mysql://fixture@invalid.example/isolated_fixture";
    const physical = [...allColumns, ...columns({ cash_register_sessions: cashRegisterSessions, cash_register_transactions: cashRegisterTransactions, journal_entries: journalEntries, journal_sequences: journalSequences, expenses }),
      { tableName: "stores", columnName: "id", nullable: "NO" }, ...["users", "suppliers", "hr_employees", "delivery_companies"].flatMap(tableName => (tableName === "users" ? ["openId", "store_id", "role"] : ["id", "store_id"]).map(columnName => ({ tableName, columnName, nullable: "NO" })))];
    h.query.mockImplementation(async (sql: string) => sql === "SELECT DATABASE() AS database_name" ? [[{ database_name: "isolated_fixture" }]] : sql.includes("information_schema.columns") ? [physical] : sql === "SHOW TABLES LIKE ?" ? [[{ exists: true }]] : [[]]);
    await expect(runFullRestoreDrill(payload(data))).resolves.toMatchObject({ status: "passed", tableCount: Object.keys(data).length });
    expect(h.beginTransaction).toHaveBeenCalledOnce(); expect(h.commit).toHaveBeenCalledOnce();
    for (const name of Object.keys(PARTY_BACKUP_TABLES)) expect(h.query.mock.calls.some(([sql]) => sql.startsWith(`INSERT INTO \`${name}\``))).toBe(true);
  });
  it("rolls back every prior clear and insert if a party evidence insert fails", async () => {
    const data = snapshot(); process.env.BACKUP_RESTORE_DRILL_DATABASE_URL = "mysql://fixture@invalid.example/isolated_fixture";
    const physical = [...directoryColumns, ...columns({ expenses }), { tableName: "stores", columnName: "id", nullable: "NO" },
      ...["users", "suppliers", "hr_employees", "delivery_companies"].flatMap(tableName => (tableName === "users" ? ["openId", "store_id", "role"] : ["id", "store_id"]).map(columnName => ({ tableName, columnName, nullable: "NO" })))];
    h.query.mockImplementation(async (sql: string) => {
      if (sql.startsWith("INSERT INTO `xm_party_events`")) throw new Error("synthetic party insert failure");
      return sql === "SELECT DATABASE() AS database_name" ? [[{ database_name: "isolated_fixture" }]] : sql.includes("information_schema.columns") ? [physical] : sql === "SHOW TABLES LIKE ?" ? [[{ exists: true }]] : [[]];
    });
    await expect(runFullRestoreDrill(payload(data))).rejects.toThrow("synthetic party insert failure");
    expect(h.beginTransaction).toHaveBeenCalledOnce(); expect(h.rollback).toHaveBeenCalledOnce(); expect(h.commit).not.toHaveBeenCalled();
    expect(h.query).toHaveBeenCalledWith("SET FOREIGN_KEY_CHECKS = 1"); expect(h.release).toHaveBeenCalledOnce();
  });
  it.each(Object.keys(PARTY_BACKUP_TABLES))("store erasure refuses retained %s under tenant-bound locking reads", async name => {
    const dialect = new MySqlDialect(), statements: any[] = [];
    const tx = { execute: vi.fn(async (query: any) => {
      const q = dialect.sqlToQuery(query); statements.push(q);
      if (q.sql.includes("information_schema.COLUMNS")) return [allColumns.map(c => ({ name: c.tableName, columnName: c.columnName }))];
      if (q.sql.includes("SELECT id, is_active FROM stores")) return [[{ id: "store-a", is_active: true }]];
      if (q.sql.includes(`FROM \`${name}\``)) return [[{ store_id: "store-a" }]];
      return [[]];
    }) };
    await expect(hardDeleteStoreData(tx, "store-a")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(statements.some(q => /^DELETE/i.test(q.sql))).toBe(false);
    expect(statements.find(q => q.sql.includes(`FROM \`${name}\``))).toMatchObject({ params: ["store-a"] });
  });
});
