import { createHash } from "node:crypto";
import { and, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import type { AnyMySqlColumn } from "drizzle-orm/mysql-core";
import { db, schema } from "./db";
import { xmParties, xmPartyLinks, xmPartyDocs, xmPartyEvents } from "../drizzle/partyDirectory";
import { partyVouchers } from "../drizzle/partyVouchers";
import { partyFinanceEnabled } from "./partyObligation";
import { partyObligations } from "../drizzle/rem24party";
import { customerNameKey, customerPhoneKey } from "../shared/customerDirectory";

// No physical deletion: legacy name-only postings and backup history cannot be
// exhaustively proven absent without a schema/history contract. An empty-account
// removal is an audited archive, recoverable through the existing restore path.
// Keep the entire party row (including the unique immutable requestHash) and all
// evidence. The receipt additionally makes a create retry fail even after restore.
export const removalReceiptId = (storeId: string, requestHash: string) =>
  createHash("sha256").update(JSON.stringify(["party-removal-v1", storeId, requestHash])).digest("hex");
export type RemovalRow = typeof xmParties.$inferSelect;
type Reader = Pick<typeof db, "select">;
export type RemovalBlocker = "ALREADY_ARCHIVED" | "LINKAGE" | "VOUCHERS" | "DOCUMENTS" |
  "TRANSACTIONS" | "IDENTITY_UNCERTAIN" | "HISTORY_USED" | "HISTORY_UNPROVEN" | "EVIDENCE_UNAVAILABLE";

function normalized(column: AnyMySqlColumn): SQL {
  let result = sql`LOWER(TRIM(${column}))`;
  const pairs: [string, string][] = [["أ", "ا"], ["إ", "ا"], ["آ", "ا"], ["ٱ", "ا"], ["ى", "ي"], ["ـ", ""]];
  for (const mark of "ًٌٍَُِّْٰ") pairs.push([mark, ""]);
  for (let i = 0; i < 10; i++) pairs.push([String.fromCharCode(0x660 + i), String(i)], [String.fromCharCode(0x6f0 + i), String(i)]);
  for (const [from, to] of pairs) result = sql`REPLACE(${result}, ${from}, ${to})`;
  return sql`REGEXP_REPLACE(${result}, '[[:space:]]+', ' ')`;
}

/** Only a new, bound creation receipt and a complete known lifecycle prove empty
 * history. Unknown actions, missing versions, edits (old identity), removed links,
 * detached documents and legacy creation receipts all fail closed. */
export function emptyHistoryBlocker(row: RemovalRow, history: typeof xmPartyEvents.$inferSelect[]): RemovalBlocker | null {
  if (!Number.isInteger(row.version) || row.version < 1 || history.length > 200 ||
      !/^[a-f0-9]{64}$/.test(row.requestHash) || !/^[a-f0-9]{64}$/.test(row.payloadHash)) return "HISTORY_UNPROVEN";
  try {
    const currentPayload = createHash("sha256").update(JSON.stringify({
      kind: row.kind, name: row.name, phone: row.phone ?? "", category: row.category,
      address: row.address ?? "", note: row.note ?? "",
    })).digest("hex");
    // Even an unlogged edit cannot silently discard the original identity and
    // pass the empty-account check. Extended-contact creations are ineligible.
    if (row.payloadHash !== currentPayload || row.nameKey !== customerNameKey(row.name)) return "HISTORY_UNPROVEN";
    const parsed = history.map(event => {
      if (event.storeId !== row.storeId || event.partyKey !== "party:" + row.id || !event.userId) throw Error();
      const details = JSON.parse(event.details);
      if (!details || typeof details !== "object" || Array.isArray(details)) throw Error();
      return { ...event, details };
    });
    const creations = parsed.filter(e => e.action === "create");
    const creation = creations[0];
    if (creations.length !== 1 || creation.userId !== row.userId ||
        creation.details.removalEvidence !== 1 || creation.details.code !== row.code ||
        creation.details.requestHash !== row.requestHash || creation.details.payloadHash !== row.payloadHash ||
        !Array.isArray(creation.details.reviewed) || creation.details.reviewed.length !== 0) return "HISTORY_UNPROVEN";
    const lifecycle = new Map<number, { action: string; details: Record<string, unknown> }>();
    let receiptCount = 0;
    for (const event of parsed) {
      if (event.action === "create") continue;
      if (event.action === "removal_receipt") {
        if (++receiptCount > 1 || event.id !== removalReceiptId(row.storeId, row.requestHash) ||
            event.details.requestHash !== row.requestHash) return "HISTORY_UNPROVEN";
        continue;
      }
      if (!["archive", "restore", "remove_empty"].includes(event.action)) return "HISTORY_USED";
      const version = event.details.version;
      if (!Number.isInteger(version) || version < 1 || version >= row.version || lifecycle.has(version) ||
          event.details.code !== row.code || typeof event.details.reason !== "string" ||
          event.details.reason.trim().length < 3 || event.details.reason.length > 500 ||
          /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(event.details.reason) ||
          event.action === "remove_empty" && (event.details.kind !== "reversible" || event.details.physicalDelete !== false)) return "HISTORY_UNPROVEN";
      lifecycle.set(version, event);
    }
    if (lifecycle.size !== row.version - 1) return "HISTORY_UNPROVEN";
    let archived = false;
    let hasRemoval = false;
    for (let version = 1; version < row.version; version++) {
      const action = lifecycle.get(version)?.action;
      if (action === "restore") { if (!archived) return "HISTORY_UNPROVEN"; archived = false; }
      else if (action === "archive" || action === "remove_empty") {
        if (archived) return "HISTORY_UNPROVEN";
        archived = true;
        if (action === "remove_empty") hasRemoval = true;
      } else return "HISTORY_UNPROVEN";
    }
    if (archived !== row.archived || hasRemoval !== (receiptCount === 1)) return "HISTORY_UNPROVEN";
    return null;
  } catch { return "HISTORY_UNPROVEN"; }
}

/** Caller must hold the active store row lock and the exact party row lock in
 * the same transaction. Every evidence read is a CURRENT locking read, not a
 * repeatable-read snapshot. Never return source ids, names, phones or hashes. */
export async function inspectPartyRemoval(tx: Reader, storeId: string, row: RemovalRow) {
  const reasons: RemovalBlocker[] = row.archived ? ["ALREADY_ARCHIVED"] : [];
  try {
    if (row.storeId !== storeId) throw Error("Store mismatch");
    const partyKey = "party:" + row.id;
    const [link] = await tx.select({ id: xmPartyLinks.id }).from(xmPartyLinks)
      .where(and(eq(xmPartyLinks.storeId, storeId), or(eq(xmPartyLinks.partyId, row.id), eq(xmPartyLinks.sourceKey, partyKey))))
      .limit(1).for("update");
    if (link) reasons.push("LINKAGE");
    // Deliberately ALL vouchers: zero balance, cancellation and reversal are not unused.
    const [voucher] = await tx.select({ id: partyVouchers.id }).from(partyVouchers)
      .where(and(eq(partyVouchers.storeId, storeId), eq(partyVouchers.partyKey, partyKey))).limit(1).for("update");
    if (voucher) reasons.push("VOUCHERS");
    const [doc] = await tx.select({ id: xmPartyDocs.id }).from(xmPartyDocs)
      .where(and(eq(xmPartyDocs.storeId, storeId), eq(xmPartyDocs.partyKey, partyKey))).limit(1).for("update");
    if (doc) reasons.push("DOCUMENTS");
    const history = await tx.select().from(xmPartyEvents)
      .where(and(eq(xmPartyEvents.storeId, storeId), eq(xmPartyEvents.partyKey, partyKey)))
      .limit(201).for("update");
    const historyBlocker = emptyHistoryBlocker(row, history);
    if (historyBlocker) reasons.push(historyBlocker);
    const phone = customerPhoneKey(row.phone ?? "");
    const identity = (name: AnyMySqlColumn, phoneColumn?: AnyMySqlColumn) => or(
      eq(normalized(name), customerNameKey(row.name)),
      phone && phoneColumn ? sql`RIGHT(REGEXP_REPLACE(${normalized(phoneColumn)}, '[^0-9]', ''), 10) = ${phone.slice(-10)}` : undefined,
    );
    // Conservative ambiguity checks, never identity linking. All statuses and
    // dates are included; a settled debt/returned sale still counts as use.
    for (const table of [schema.storeCustomers, schema.suppliers, schema.hrEmployees, schema.deliveryCompanies]) {
      const [source] = await tx.select({ id: table.id }).from(table)
        .where(and(eq(table.storeId, storeId), or(eq(table.id, row.id), identity(table.name, table.phone))))
        .limit(1).for("update");
      if (source && !reasons.includes("IDENTITY_UNCERTAIN")) reasons.push("IDENTITY_UNCERTAIN");
    }
    for (const table of [schema.sales, schema.debts, schema.installments, schema.externalMaintenance, schema.maintenanceAppointments]) {
      const [source] = await tx.select({ id: table.id }).from(table)
        .where(and(eq(table.storeId, storeId), or(eq(table.id, row.id), identity(table.customerName, table.customerPhone))))
        .limit(1).for("update");
      if (source && !reasons.includes("TRANSACTIONS")) reasons.push("TRANSACTIONS");
    }
    const cash = schema.cashRegisterTransactions, journal = schema.journalEntries;
    const reference = (column: AnyMySqlColumn) => or(eq(column, row.id), eq(column, partyKey), eq(column, row.code));
    const [cashRow] = await tx.select({ id: cash.id }).from(cash)
      .where(and(eq(cash.storeId, storeId), reference(cash.referenceId))).limit(1).for("update");
    const [journalRow] = await tx.select({ id: journal.id }).from(journal)
      .where(and(eq(journal.storeId, storeId), or(reference(journal.referenceId), identity(journal.relatedParty))))
      .limit(1).for("update");
    if ((cashRow || journalRow) && !reasons.includes("TRANSACTIONS")) reasons.push("TRANSACTIONS");
    const removed = row.archived && history.some(event => {
      if (event.action !== "remove_empty") return false;
      try { return JSON.parse(event.details).version === row.version - 1; } catch { return false; }
    });
    return { allowed: reasons.length === 0, reasons, removed, kind: "reversible" as const };
  } catch {
    return { allowed: false, reasons: [...reasons, "EVIDENCE_UNAVAILABLE" as const], removed: false, kind: "reversible" as const };
  }
}

/** Preserve the existing archive policy, independent of the stricter removal
 * policy: current links and unreversed original vouchers block archive; restore
 * does not remove links or cancel/modify any money movement. */
export async function inspectPartyArchive(tx: Reader, storeId: string, row: RemovalRow) {
  const reasons: ("ACTIVE_ROLE" | "ACTIVE_VOUCHER")[] = [];
  if (!row.archived) {
    const [link] = await tx.select({ id: xmPartyLinks.id }).from(xmPartyLinks)
      .where(and(eq(xmPartyLinks.storeId, storeId), eq(xmPartyLinks.partyId, row.id))).limit(1).for("update");
    if (link) reasons.push("ACTIVE_ROLE");
    if (partyFinanceEnabled()) {
      const [obligation] = await tx.select({ id: partyObligations.id }).from(partyObligations)
        .where(and(eq(partyObligations.storeId, storeId), eq(partyObligations.partyId, row.id))).limit(1).for("update");
      if (obligation && !reasons.includes("ACTIVE_ROLE")) reasons.push("ACTIVE_ROLE");
    }
    const [live] = await tx.select({ id: partyVouchers.id }).from(partyVouchers)
      .where(and(eq(partyVouchers.storeId, storeId), eq(partyVouchers.partyKey, "party:" + row.id),
        isNull(partyVouchers.reversalOf),
        sql`NOT EXISTS (SELECT 1 FROM xm_party_vouchers rev WHERE rev.store_id=${storeId} AND rev.reversal_of=${partyVouchers.id})`))
      .limit(1).for("update");
    if (live) reasons.push("ACTIVE_VOUCHER");
  }
  return { allowed: reasons.length === 0, reasons };
}
