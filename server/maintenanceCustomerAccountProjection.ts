import { TRPCError } from "@trpc/server";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import {
  MAINTENANCE_CUSTOMER_ACCOUNT_MAX_GROUP_SOURCE_ROWS,
  maintenanceCustomerAccountReceiptMetadataSchema,
  type MaintenanceCustomerAccountCapabilities,
  type MaintenanceCustomerAccountDebtAccount,
  type MaintenanceCustomerAccountDevice,
  type MaintenanceCustomerAccountGroupSummary,
  type MaintenanceCustomerAccountKey,
  type MaintenanceCustomerAccountReceiptMetadata,
  type MaintenanceCustomerAccountReview,
  type MaintenanceCustomerAccountReviewReason,
  type MaintenanceCustomerAccountTotals,
} from "../shared/maintenanceCustomerAccount";
import {
  normalizeDebtCustomerPhone,
  debtAccountMatchesIdentity,
} from "../shared/debtAccountIdentity";
import { db, schema } from "./db";
import { serviceDepositTotal } from "./maintenanceFinancialRules";
import { calculateRemainingMaintenanceCollection } from "./maintenancePartRequest";
import {
  isSimpleMaintenanceRecord,
  SIMPLE_MAINTENANCE_FLOW,
  SIMPLE_MAINTENANCE_SERIES_ID,
} from "../shared/simpleMaintenance";

type Executor = typeof db | any;
type RepairRow = typeof schema.externalMaintenance.$inferSelect;
type DebtRow = typeof schema.debts.$inferSelect;
type DebtTransactionRow = typeof schema.debtTransactions.$inferSelect;
type DebtPaymentRow = typeof schema.debtPayments.$inferSelect;
type EventRow = typeof schema.maintenanceEvents.$inferSelect;

export type CustomerAccountProjection = {
  key: MaintenanceCustomerAccountKey;
  rows: RepairRow[];
  summary: MaintenanceCustomerAccountGroupSummary;
  customerNameVariants: string[];
  debtAccounts: MaintenanceCustomerAccountDebtAccount[];
  devices: MaintenanceCustomerAccountDevice[];
  projectionRevision: string;
  validReceipts: Array<{
    metadata: MaintenanceCustomerAccountReceiptMetadata;
    event: EventRow;
  }>;
  rawDebts: Map<string, DebtRow>;
  rawDebtTransactions: Map<string, DebtTransactionRow[]>;
};

type ProjectionOptions = {
  executor?: Executor;
  storeId: string;
  customerKey: MaintenanceCustomerAccountKey;
  canViewLinkedDebt: boolean;
  capabilities: MaintenanceCustomerAccountCapabilities;
  lockRows?: boolean;
};

export type ReceiptProvenanceSources = {
  repairs: RepairRow[];
  parts: Array<typeof schema.maintenancePartRequests.$inferSelect>;
  debts: DebtRow[];
  debtTransactions: DebtTransactionRow[];
  debtPayments: DebtPaymentRow[];
  receiptEvents: EventRow[];
  cashTransactions: Array<typeof schema.cashRegisterTransactions.$inferSelect>;
  journalEntries: Array<typeof schema.journalEntries.$inferSelect>;
  deliveryEvents?: EventRow[];
  servicePaymentEvents?: EventRow[];
};

type ReceiptValidation = {
  valid: Array<{
    metadata: MaintenanceCustomerAccountReceiptMetadata;
    event: EventRow;
  }>;
  invalidReasons: Map<string, MaintenanceCustomerAccountReviewReason[]>;
};

export type ReceiptProvenanceInput = {
  storeId: string;
  customerKey: MaintenanceCustomerAccountKey;
  event: EventRow;
  sources: ReceiptProvenanceSources;
};

const EMPTY_REVIEW: MaintenanceCustomerAccountReview = {
  required: false,
  reasons: [],
};
const MAX_TEXT_BYTES = 65_535;

function conflict(message: string): never {
  throw new TRPCError({ code: "CONFLICT", message });
}

function review(
  ...reasons: MaintenanceCustomerAccountReviewReason[]
): MaintenanceCustomerAccountReview {
  const unique = [...new Set(reasons)];
  return { required: unique.length > 0, reasons: unique };
}

function combineReviews(
  ...reviews: MaintenanceCustomerAccountReview[]
): MaintenanceCustomerAccountReview {
  return review(...reviews.flatMap(value => value.reasons));
}

function validIqdInteger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 2_000_000_000
  );
}

/** Strictly reads decimal(14,2) values as whole IQD; fractions are not silently rounded. */
export function readWholeIqd(
  value: string | number | null | undefined
): number | null {
  const text = String(value ?? "").trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  if ((match[2] || "").padEnd(2, "0") !== "00") return null;
  const numberValue = Number(match[1]);
  return validIqdInteger(numberValue) ? numberValue : null;
}

export function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value))
    return `[${value.map(stableJson).join(",")} ]`.replace(", ]", "]");
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map(key => `${JSON.stringify(key)}:${stableJson(object[key])}`)
    .join(",")}}`;
}

export function sha256(value: unknown): string {
  return createHash("sha256")
    .update(typeof value === "string" ? value : stableJson(value))
    .digest("hex");
}

export function encodeAccountCursor(value: unknown): string {
  return Buffer.from(stableJson(value), "utf8").toString("base64url");
}

export function decodeAccountCursor<T extends Record<string, unknown>>(
  cursor: string | undefined
): T | null {
  if (!cursor) return null;
  try {
    const decoded = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8")
    );
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded))
      throw new Error("invalid");
    return decoded as T;
  } catch {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "مؤشر الحساب غير صالح",
    });
  }
}

export function keyIdentity(key: MaintenanceCustomerAccountKey): string {
  if (key.kind === "profile") return `profile:${key.customerProfileId}`;
  return key.kind === "phone"
    ? `phone:${key.normalizedPhone}`
    : `repair:${key.maintenanceId}`;
}

export function keyForRepair(
  row: Pick<RepairRow, "id" | "customerPhone"> & { customerProfileId?: string | null }
): MaintenanceCustomerAccountKey {
  if (row.customerProfileId)
    return { kind: "profile", customerProfileId: row.customerProfileId };
  const normalizedPhone = normalizeDebtCustomerPhone(row.customerPhone);
  return normalizedPhone
    ? { kind: "phone", normalizedPhone }
    : { kind: "repair", maintenanceId: row.id };
}

function assertProjectionBound(rows: unknown[]) {
  if (rows.length > MAINTENANCE_CUSTOMER_ACCOUNT_MAX_GROUP_SOURCE_ROWS) {
    conflict("group_projection_limit_exceeded");
  }
}

/**
 * The database has no normalized-phone column. A bounded same-store read is
 * therefore intentional: Arabic/Persian digit normalization must happen before
 * membership is decided, never via a raw-phone SQL equality guess.
 */
export async function loadStoreRepairRows(
  executor: Executor,
  storeId: string,
  lockRows = false
): Promise<RepairRow[]> {
  // SQL only narrows to the frozen product-owned marker, guarding malformed JSON.
  // The original strict classifier remains the final source of membership.
  const safeSnapshot = sql`case when json_valid(${schema.externalMaintenance.workflowTemplateSnapshot}) then ${schema.externalMaintenance.workflowTemplateSnapshot} else '{}' end`;
  const query = executor
    .select()
    .from(schema.externalMaintenance)
    .where(
      and(
        eq(schema.externalMaintenance.storeId, storeId),
        sql`json_unquote(json_extract(${safeSnapshot}, '$.flow')) = ${SIMPLE_MAINTENANCE_FLOW}`,
        sql`json_unquote(json_extract(${safeSnapshot}, '$.seriesId')) = ${SIMPLE_MAINTENANCE_SERIES_ID}`,
        sql`json_extract(${safeSnapshot}, '$.version') = 1`
      )
    )
    .orderBy(schema.externalMaintenance.id)
    .limit(MAINTENANCE_CUSTOMER_ACCOUNT_MAX_GROUP_SOURCE_ROWS + 1);
  const rows = lockRows ? await query.for("update") : await query;
  assertProjectionBound(rows);
  return rows.filter(isSimpleMaintenanceRecord);
}

export function rowsForKey(
  rows: RepairRow[],
  key: MaintenanceCustomerAccountKey
): RepairRow[] {
  if (key.kind === "profile") {
    const matches = rows.filter(row => row.customerProfileId === key.customerProfileId);
    if (matches.length === 0) conflict("حساب العميل غير موجود في هذا المتجر");
    return matches;
  }
  if (key.kind === "phone") {
    const matches = rows.filter(
      row =>
        !row.customerProfileId &&
        normalizeDebtCustomerPhone(row.customerPhone) === key.normalizedPhone
    );
    if (matches.length === 0) conflict("حساب العميل غير موجود في هذا المتجر");
    return matches;
  }
  const row = rows.find(item => item.id === key.maintenanceId && !item.customerProfileId);
  if (!row) conflict("حساب العميل غير موجود في هذا المتجر");
  if (normalizeDebtCustomerPhone(row.customerPhone)) {
    conflict("المفتاح الفردي متاح فقط لجهاز بلا هاتف صالح");
  }
  return [row];
}

function safeIso(value: Date | null | undefined): string | null {
  if (!value) return null;
  const time = value.getTime();
  return Number.isFinite(time) ? value.toISOString() : null;
}

function requireDate(value: string | null | undefined, field: string): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    conflict(`${field} غير صالح في مصدر الصيانة`);
  return value;
}

function sourceReviewForReady(
  row: RepairRow,
  charge: number | null,
  deposit: number | null
): MaintenanceCustomerAccountReview {
  const reasons: MaintenanceCustomerAccountReviewReason[] = [];
  if (charge === null || deposit === null)
    reasons.push("invalid_or_missing_amount");
  if (
    row.status === "completed" &&
    !isSimpleMaintenanceRecord(row) &&
    !["passed", "overridden", "legacy_passed"].includes(
      row.qaStatus || "not_started"
    )
  ) {
    reasons.push("unsupported_repair_status");
  }
  return review(...reasons);
}

function receiptRequestHash(
  metadata: MaintenanceCustomerAccountReceiptMetadata
): string {
  return sha256({
    requestId: metadata.requestId,
    requestPayload: metadata.requestPayload,
  });
}

function debtPaymentAmountMatches(
  row: DebtPaymentRow | undefined,
  amount: number
): boolean {
  return Boolean(row && readWholeIqd(row.amount) === amount);
}

function sameValue(left: unknown, right: unknown): boolean {
  return stableJson(left) === stableJson(right);
}

function sameIdSet(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    new Set(left).size === left.length &&
    new Set(right).size === right.length &&
    [...left].sort().every((value, index) => value === [...right].sort()[index])
  );
}

function decimalIsZero(value: unknown): boolean {
  return /^(?:0+)(?:\.0{1,2})?$/.test(String(value ?? "").trim());
}

function receiptIdForStoredRequest(storeId: string, requestId: string): string {
  return `mca-receipt-${sha256(`${storeId}\0${requestId}`).slice(0, 52)}`;
}

function noteReferencesReceipt(value: unknown, receiptId: string): boolean {
  return typeof value === "string" && value.includes(receiptId);
}

function receiptPlanMatchesReady(
  metadata: MaintenanceCustomerAccountReceiptMetadata
): boolean {
  if (
    metadata.kind !== "ready_settlement" ||
    metadata.requestPayload.operation !== "settlement"
  )
    return false;
  const plan = metadata.requestPayload.plan;
  if (
    !sameValue(plan.customerKey, metadata.customerKey) ||
    plan.paymentMethod !== metadata.paymentMethod ||
    plan.totalIqd !== metadata.totalIqd ||
    !sameIdSet(
      plan.maintenanceIds,
      metadata.allocations.map(allocation =>
        "maintenanceId" in allocation ? allocation.maintenanceId : ""
      )
    )
  )
    return false;
  if (
    (metadata.paymentMethod !== "credit" && plan.existingDebtId !== null) ||
    (metadata.paymentMethod === "credit" &&
      plan.existingDebtId !== null &&
      plan.allocations.some(
        allocation => allocation.debtId !== plan.existingDebtId
      ))
  )
    return false;
  if (metadata.debtPayments.length > 0) return false;
  const planByRepair = new Map(
    plan.allocations.map(allocation => [allocation.maintenanceId, allocation])
  );
  if (
    planByRepair.size !== plan.allocations.length ||
    planByRepair.size !== metadata.allocations.length
  )
    return false;
  return metadata.allocations.every(allocation => {
    if (!("maintenanceId" in allocation) || "target" in allocation)
      return false;
    const planned = planByRepair.get(allocation.maintenanceId);
    if (!planned || planned.amountIqd !== allocation.amountIqd) return false;
    if (metadata.paymentMethod !== "credit")
      return planned.debtId === null && allocation.debtId === null;
    return planned.debtId === null || planned.debtId === allocation.debtId;
  });
}

function receiptPlanMatchesCollection(
  metadata: MaintenanceCustomerAccountReceiptMetadata
): boolean {
  if (
    metadata.kind !== "delivered_credit_collection" ||
    metadata.requestPayload.operation !== "debt_payment"
  )
    return false;
  const plan = metadata.requestPayload.plan;
  if (
    !sameValue(plan.customerKey, metadata.customerKey) ||
    plan.paymentMethod !== metadata.paymentMethod ||
    plan.totalIqd !== metadata.totalIqd ||
    metadata.debtTransactionIds.length > 0
  )
    return false;
  if (plan.allocations.length !== metadata.allocations.length) return false;
  const allocationKeys = (allocations: typeof plan.allocations) =>
    allocations
      .map(allocation =>
        allocation.target === "repair"
          ? `repair:${allocation.maintenanceId}:${allocation.debtId}:${allocation.amountIqd}`
          : `debt:${allocation.debtId}:${allocation.amountIqd}`
      )
      .sort();
  return sameValue(
    allocationKeys(plan.allocations),
    allocationKeys(
      metadata.allocations.filter(
        (
          allocation
        ): allocation is Extract<
          typeof allocation,
          { target: "repair" | "debt_account" }
        > => "target" in allocation
      )
    )
  );
}

function verifiedServiceDeposit(sources: ReceiptProvenanceSources, storeId: string, repairId: string): number {
  const events = (sources.servicePaymentEvents || []).filter(e => e.storeId === storeId && e.maintenanceType === "external" && e.maintenanceId === repairId);
  const total = serviceDepositTotal(events);
  for (const e of events) {
    const m = JSON.parse(e.metadata || "{}");
    const direction = e.eventType === "service_deposit" ? "in" : "out";
    const journal = sources.journalEntries.find(j => j.id === m.journalEntryId);
    const cash = sources.cashTransactions.find(c => c.id === m.cashTransactionId);
    if (!journal || journal.storeId !== storeId || journal.referenceType !== "maintenance_payment" || journal.referenceId !== e.id || (direction === "in" ? journal.debitAmountIQD : journal.creditAmountIQD) !== m.amountIqd || !decimalIsZero(direction === "in" ? journal.creditAmountIQD : journal.debitAmountIQD) || (m.paymentMethod === "cash" && (!cash || cash.storeId !== storeId || cash.referenceType !== "maintenance_payment" || cash.referenceId !== e.id || cash.direction !== direction || cash.amountIQD !== m.amountIqd))) throw new Error("service deposit evidence conflicts with financial ledger");
  }
  return total;
}

function explicitDeliveryCollection(row: RepairRow, sources: ReceiptProvenanceSources): number | null {
  const events = (sources.deliveryEvents || []).filter(e => e.maintenanceId === row.id && e.storeId === row.storeId && e.maintenanceType === "external" && e.eventType === "delivered");
  const explicit = events.filter(e => { try { return Boolean(JSON.parse(e.metadata || "{}").allocations); } catch { return false; } });
  if (!explicit.length) return 0;
  if (explicit.length !== 1) return null;
  try {
    const m = JSON.parse(explicit[0].metadata || "{}");
    if (m.originalChargeAmount !== row.chargeAmount || !validIqdInteger(m.amountCollected) || !validIqdInteger(m.creditAmount) || !validIqdInteger(m.depositApplied) || m.amountCollected + m.creditAmount + m.depositApplied !== m.originalChargeAmount || m.paymentMethod !== row.paymentMethod || m.linkedDebtId !== row.linkedDebtId || !Array.isArray(m.allocations)) return null;
    let total = 0; const channels = new Set();
    for (const a of m.allocations) {
      if (!["cash", "card"].includes(a.paymentMethod) || channels.has(a.paymentMethod) || !validIqdInteger(a.amountIqd) || a.amountIqd <= 0) return null;
      channels.add(a.paymentMethod);
      const j = sources.journalEntries.find(j => j.id === a.journalEntryId);
      if (!j || j.storeId !== row.storeId || j.referenceType !== "external_maintenance" || j.referenceId !== row.id || j.entryType !== "maintenance" || j.debitAmountIQD !== a.amountIqd || !decimalIsZero(j.creditAmountIQD)) return null;
      if (a.paymentMethod === "cash") {
        const c = sources.cashTransactions.find(c => c.id === a.cashTransactionId);
        if (!c || c.storeId !== row.storeId || c.direction !== "in" || c.referenceType !== "external_maintenance" || c.referenceId !== row.id || c.transactionType !== "maintenance_collection" || c.amountIQD !== a.amountIqd) return null;
      } else if (a.cashTransactionId || !a.paymentReference) return null;
      total += a.amountIqd;
    }
    return total === m.amountCollected ? total : null;
  } catch { return null; }
}

function receiptDepositForRepair(
  repair: RepairRow,
  sources: ReceiptProvenanceSources,
  storeId: string
): number | null {
  let total = 0;
  for (const part of sources.parts.filter(
    item => item.externalMaintenanceId === repair.id
  )) {
    if (
      part.storeId !== storeId ||
      !validIqdInteger(part.depositAmount) ||
      !validIqdInteger(part.depositRefundAmount) ||
      part.depositRefundAmount > part.depositAmount ||
      total + part.depositAmount - part.depositRefundAmount > 2_000_000_000
    )
      return null;
    total += part.depositAmount - part.depositRefundAmount;
  }
  try { total += verifiedServiceDeposit(sources, storeId, repair.id); } catch { return null; }
  return total;
}

/**
 * Receipt metadata is only historical allocation evidence after this complete
 * cross-check against the durable financial and source records succeeds.
 * It intentionally accepts immutable old source relationships even if later
 * payments have made a debt's current remaining amount smaller or zero.
 */
export function validateCustomerAccountReceiptProvenance(
  input: ReceiptProvenanceInput
): {
  metadata: MaintenanceCustomerAccountReceiptMetadata | null;
  reason: MaintenanceCustomerAccountReviewReason | null;
} {
  const { event, sources, storeId, customerKey } = input;
  let parsed: MaintenanceCustomerAccountReceiptMetadata;
  try {
    parsed = maintenanceCustomerAccountReceiptMetadataSchema.parse(
      JSON.parse(event.metadata || "")
    );
  } catch {
    return { metadata: null, reason: "receipt_metadata_invalid" };
  }
  if (
    event.id !== parsed.receiptId ||
    event.id !== receiptIdForStoredRequest(storeId, parsed.requestId) ||
    event.storeId !== storeId ||
    event.maintenanceType !== "external" ||
    event.eventType !== "customer_account_receipt" ||
    event.maintenanceId !== parsed.anchorMaintenanceId ||
    !sameValue(parsed.customerKey, customerKey)
  ) {
    return { metadata: null, reason: "receipt_metadata_conflicts_with_ledger" };
  }
  if (receiptRequestHash(parsed) !== parsed.requestPayloadHash) {
    return { metadata: null, reason: "receipt_metadata_invalid" };
  }
  const allocationTotal = parsed.allocations.reduce(
    (sum, allocation) => sum + allocation.amountIqd,
    0
  );
  if (
    !Number.isSafeInteger(allocationTotal) ||
    allocationTotal !== parsed.totalIqd
  ) {
    return { metadata: null, reason: "receipt_metadata_conflicts_with_ledger" };
  }
  const ownedRepairs = new Map(
    sources.repairs
      .filter(
        row =>
          row.storeId === storeId &&
          isSimpleMaintenanceRecord(row) &&
          keyIdentity(keyForRepair(row)) === keyIdentity(customerKey)
      )
      .map(row => [row.id, row])
  );
  const anchor = ownedRepairs.get(parsed.anchorMaintenanceId);
  if (!anchor)
    return { metadata: null, reason: "receipt_metadata_conflicts_with_ledger" };
  const debtById = new Map(
    sources.debts
      .filter(
        row =>
          row.storeId === storeId &&
          (customerKey.kind === "profile"
            ? row.customerProfileId === customerKey.customerProfileId
            : !row.customerProfileId) &&
          row.direction === "receivable" &&
          row.currency === "IQD"
      )
      .map(row => [row.id, row])
  );
  const ownedDebt = (debtId: string): boolean =>
    Boolean(
      debtById.has(debtId) &&
      [...ownedRepairs.values()].some(row => row.linkedDebtId === debtId)
    );
  const debtPaymentById = new Map(
    sources.debtPayments.map(row => [row.id, row])
  );
  const transactionById = new Map(
    sources.debtTransactions.map(row => [row.id, row])
  );
  const cashById = new Map(sources.cashTransactions.map(row => [row.id, row]));
  const journalById = new Map(sources.journalEntries.map(row => [row.id, row]));
  const cashForReceipt = sources.cashTransactions.filter(
    row => row.storeId === storeId && row.referenceId === parsed.receiptId
  );
  const journalsForReceipt = sources.journalEntries.filter(
    row => row.storeId === storeId && row.referenceId === parsed.receiptId
  );
  const hasExactCash = (
    expectedType: "maintenance_collection" | "debt_collection"
  ): boolean => {
    if (
      !parsed.cashTransactionId ||
      cashForReceipt.length !== 1 ||
      cashForReceipt[0].id !== parsed.cashTransactionId
    )
      return false;
    const cash = cashById.get(parsed.cashTransactionId);
    return Boolean(
      cash &&
      cash.storeId === storeId &&
      cash.transactionType === expectedType &&
      cash.direction === "in" &&
      cash.currency === "IQD" &&
      validIqdInteger(cash.amountIQD) &&
      cash.amountIQD === parsed.totalIqd &&
      decimalIsZero(cash.amountUSD) &&
      cash.referenceType === "maintenance_customer_receipt" &&
      cash.referenceId === parsed.receiptId
    );
  };
  const hasExactJournal = (
    expectedType: "maintenance" | "debt_collection"
  ): boolean => {
    if (
      !parsed.journalEntryId ||
      journalsForReceipt.length !== 1 ||
      journalsForReceipt[0].id !== parsed.journalEntryId
    )
      return false;
    const journal = journalById.get(parsed.journalEntryId);
    return Boolean(
      journal &&
      journal.storeId === storeId &&
      journal.entryType === expectedType &&
      readWholeIqd(journal.debitAmountIQD) === parsed.totalIqd &&
      readWholeIqd(journal.creditAmountIQD) === 0 &&
      decimalIsZero(journal.debitAmountUSD) &&
      decimalIsZero(journal.creditAmountUSD) &&
      journal.referenceType === "maintenance_customer_receipt" &&
      journal.referenceId === parsed.receiptId
    );
  };
  const noCashOrJournal = (): boolean =>
    parsed.cashTransactionId === null &&
    parsed.journalEntryId === null &&
    cashForReceipt.length === 0 &&
    journalsForReceipt.length === 0;

  if (parsed.kind === "ready_settlement") {
    if (!receiptPlanMatchesReady(parsed))
      return { metadata: null, reason: "receipt_metadata_invalid" };
    const allocations = parsed.allocations.filter(
      (
        allocation
      ): allocation is Extract<typeof allocation, { maintenanceId: string }> =>
        "maintenanceId" in allocation && !("target" in allocation)
    );
    if (
      allocations.length !== parsed.allocations.length ||
      new Set(allocations.map(allocation => allocation.maintenanceId)).size !==
        allocations.length ||
      !allocations.some(
        allocation => allocation.maintenanceId === parsed.anchorMaintenanceId
      )
    ) {
      return {
        metadata: null,
        reason: "receipt_metadata_conflicts_with_ledger",
      };
    }
    for (const allocation of allocations) {
      const repair = ownedRepairs.get(allocation.maintenanceId);
      const deposit = repair
        ? receiptDepositForRepair(repair, sources, storeId)
        : null;
      if (
        !repair ||
        repair.status !== "delivered" ||
        repair.paymentMethod !== parsed.paymentMethod ||
        !validIqdInteger(repair.chargeAmount) ||
        deposit === null ||
        deposit > repair.chargeAmount ||
        allocation.amountIqd !== repair.chargeAmount - deposit
      ) {
        return {
          metadata: null,
          reason: "receipt_metadata_conflicts_with_ledger",
        };
      }
      if (parsed.paymentMethod === "cash") {
        if (
          repair.cashTransactionId !== parsed.cashTransactionId ||
          repair.journalEntryId !== parsed.journalEntryId ||
          repair.linkedDebtId !== null
        )
          return {
            metadata: null,
            reason: "receipt_metadata_conflicts_with_ledger",
          };
      } else if (parsed.paymentMethod === "card") {
        if (
          repair.cashTransactionId !== null ||
          repair.journalEntryId !== parsed.journalEntryId ||
          repair.linkedDebtId !== null
        )
          return {
            metadata: null,
            reason: "receipt_metadata_conflicts_with_ledger",
          };
      } else if (parsed.paymentMethod === "credit") {
        if (
          !allocation.debtId ||
          repair.linkedDebtId !== allocation.debtId ||
          repair.cashTransactionId !== null ||
          repair.journalEntryId !== null ||
          !ownedDebt(allocation.debtId)
        ) {
          return {
            metadata: null,
            reason: "receipt_metadata_conflicts_with_ledger",
          };
        }
      } else {
        return {
          metadata: null,
          reason: "receipt_metadata_conflicts_with_ledger",
        };
      }
    }
    if (
      parsed.paymentMethod === "cash" &&
      (!hasExactCash("maintenance_collection") ||
        !hasExactJournal("maintenance"))
    )
      return {
        metadata: null,
        reason: "receipt_metadata_conflicts_with_ledger",
      };
    if (
      parsed.paymentMethod === "card" &&
      (parsed.cashTransactionId !== null ||
        cashForReceipt.length !== 0 ||
        !hasExactJournal("maintenance"))
    )
      return {
        metadata: null,
        reason: "receipt_metadata_conflicts_with_ledger",
      };
    if (parsed.paymentMethod === "credit") {
      if (
        !noCashOrJournal() ||
        !sameIdSet(parsed.debtTransactionIds, parsed.debtTransactionIds) ||
        parsed.debtTransactionIds.length !== allocations.length
      ) {
        return {
          metadata: null,
          reason: "receipt_metadata_conflicts_with_ledger",
        };
      }
      const receiptDebtIds = new Set(
        allocations.map(allocation => allocation.debtId)
      );
      if (receiptDebtIds.size !== 1 || receiptDebtIds.has(null))
        return {
          metadata: null,
          reason: "receipt_metadata_conflicts_with_ledger",
        };
      const allocationByRepair = new Map(
        allocations.map(allocation => [allocation.maintenanceId, allocation])
      );
      const receiptTransactions = sources.debtTransactions.filter(row =>
        noteReferencesReceipt(row.notes, parsed.receiptId)
      );
      if (
        !sameIdSet(
          receiptTransactions.map(row => row.id),
          parsed.debtTransactionIds
        ) ||
        !sameIdSet(
          receiptTransactions.map(row => row.externalMaintenanceId || ""),
          allocations.map(allocation => allocation.maintenanceId)
        )
      ) {
        return {
          metadata: null,
          reason: "receipt_metadata_conflicts_with_ledger",
        };
      }
      for (const transactionId of parsed.debtTransactionIds) {
        const transaction = transactionById.get(transactionId);
        const allocation = transaction?.externalMaintenanceId
          ? allocationByRepair.get(transaction.externalMaintenanceId)
          : undefined;
        if (
          !transaction ||
          !allocation ||
          transaction.debtId !== allocation.debtId ||
          transaction.type !== "purchase" ||
          transaction.saleId !== null ||
          readWholeIqd(transaction.amount) !== allocation.amountIqd ||
          !noteReferencesReceipt(transaction.notes, parsed.receiptId)
        ) {
          return {
            metadata: null,
            reason: "receipt_metadata_conflicts_with_ledger",
          };
        }
      }
    } else if (
      parsed.debtTransactionIds.length > 0 ||
      sources.debtTransactions.some(row =>
        noteReferencesReceipt(row.notes, parsed.receiptId)
      )
    ) {
      return {
        metadata: null,
        reason: "receipt_metadata_conflicts_with_ledger",
      };
    }
    return { metadata: parsed, reason: null };
  }

  if (
    !receiptPlanMatchesCollection(parsed) ||
    !hasExactJournal("debt_collection") ||
    (parsed.paymentMethod === "cash"
      ? !hasExactCash("debt_collection")
      : parsed.cashTransactionId !== null || cashForReceipt.length !== 0) ||
    sources.debtTransactions.some(row =>
      noteReferencesReceipt(row.notes, parsed.receiptId)
    )
  ) {
    return { metadata: null, reason: "receipt_metadata_conflicts_with_ledger" };
  }
  const allocations = parsed.allocations.filter(
    (
      allocation
    ): allocation is Extract<
      typeof allocation,
      { target: "repair" | "debt_account" }
    > => "target" in allocation
  );
  const targetKeys = allocations.map(allocation =>
    allocation.target === "repair"
      ? `repair:${allocation.maintenanceId}`
      : `debt:${allocation.debtId}`
  );
  if (
    allocations.length !== parsed.allocations.length ||
    new Set(targetKeys).size !== targetKeys.length
  )
    return { metadata: null, reason: "receipt_metadata_conflicts_with_ledger" };
  const amountByDebt = new Map<string, number>();
  for (const allocation of allocations) {
    if (!ownedDebt(allocation.debtId))
      return {
        metadata: null,
        reason: "receipt_metadata_conflicts_with_ledger",
      };
    amountByDebt.set(
      allocation.debtId,
      (amountByDebt.get(allocation.debtId) || 0) + allocation.amountIqd
    );
    const ownedSources = sources.debtTransactions.filter(
      transaction =>
        transaction.debtId === allocation.debtId &&
        transaction.externalMaintenanceId &&
        ownedRepairs.has(transaction.externalMaintenanceId) &&
        transaction.saleId === null &&
        readWholeIqd(transaction.amount) !== null
    );
    const sourceTotal = ownedSources.reduce(
      (sum, transaction) => sum + (readWholeIqd(transaction.amount) || 0),
      0
    );
    if (!ownedSources.length || allocation.amountIqd > sourceTotal)
      return {
        metadata: null,
        reason: "receipt_metadata_conflicts_with_ledger",
      };
    if (allocation.target === "repair") {
      const repair = ownedRepairs.get(allocation.maintenanceId);
      const sourceTransactions = sources.debtTransactions.filter(
        transaction =>
          transaction.debtId === allocation.debtId &&
          transaction.externalMaintenanceId === allocation.maintenanceId &&
          transaction.saleId === null &&
          readWholeIqd(transaction.amount) !== null
      );
      if (
        !repair ||
        repair.status !== "delivered" ||
        repair.paymentMethod !== "credit" ||
        repair.linkedDebtId !== allocation.debtId ||
        sourceTransactions.length !== 1 ||
        allocation.amountIqd > readWholeIqd(sourceTransactions[0].amount)!
      ) {
        return {
          metadata: null,
          reason: "receipt_metadata_conflicts_with_ledger",
        };
      }
    }
  }
  const receiptPayments = sources.debtPayments.filter(row =>
    noteReferencesReceipt(row.notes, parsed.receiptId)
  );
  if (
    parsed.debtPayments.length !== amountByDebt.size ||
    !sameIdSet(
      receiptPayments.map(row => row.id),
      parsed.debtPayments.map(payment => payment.debtPaymentId)
    ) ||
    new Set(parsed.debtPayments.map(payment => payment.debtPaymentId)).size !==
      parsed.debtPayments.length ||
    new Set(parsed.debtPayments.map(payment => payment.debtId)).size !==
      parsed.debtPayments.length
  ) {
    return { metadata: null, reason: "receipt_metadata_conflicts_with_ledger" };
  }
  for (const payment of parsed.debtPayments) {
    const row = debtPaymentById.get(payment.debtPaymentId);
    if (
      !ownedDebt(payment.debtId) ||
      !row ||
      row.debtId !== payment.debtId ||
      !debtPaymentAmountMatches(row, payment.amountIqd) ||
      row.paymentMethod !== parsed.paymentMethod ||
      !noteReferencesReceipt(row.notes, parsed.receiptId) ||
      amountByDebt.get(payment.debtId) !== payment.amountIqd
    ) {
      return {
        metadata: null,
        reason: "receipt_metadata_conflicts_with_ledger",
      };
    }
  }
  const anchorIsTargetOrOwnedSource =
    allocations.some(
      allocation =>
        allocation.target === "repair" &&
        allocation.maintenanceId === parsed.anchorMaintenanceId
    ) ||
    allocations.some(allocation =>
      sources.debtTransactions.some(
        transaction =>
          transaction.debtId === allocation.debtId &&
          transaction.externalMaintenanceId === parsed.anchorMaintenanceId &&
          transaction.saleId === null
      )
    );
  if (!anchorIsTargetOrOwnedSource)
    return { metadata: null, reason: "receipt_metadata_conflicts_with_ledger" };
  return { metadata: parsed, reason: null };
}

function validateReceipts(
  events: EventRow[],
  sources: ReceiptProvenanceSources,
  storeId: string,
  customerKey: MaintenanceCustomerAccountKey
): ReceiptValidation {
  const valid: ReceiptValidation["valid"] = [];
  const invalidReasons = new Map<
    string,
    MaintenanceCustomerAccountReviewReason[]
  >();
  for (const event of events) {
    const result = validateCustomerAccountReceiptProvenance({
      event,
      sources,
      storeId,
      customerKey,
    });
    if (result.metadata) valid.push({ metadata: result.metadata, event });
    else
      invalidReasons.set(event.maintenanceId, [
        result.reason || "receipt_metadata_invalid",
      ]);
  }
  return { valid, invalidReasons };
}

async function loadSources(
  executor: Executor,
  storeId: string,
  rows: RepairRow[],
  canViewLinkedDebt: boolean
): Promise<ReceiptProvenanceSources> {
  const ids = rows.map(row => row.id);
  const freeDeliveryIds = rows
    .filter(row => row.status === "delivered" && row.chargeAmount === 0)
    .map(row => row.id);
  const deliveryEvents: EventRow[] | undefined = freeDeliveryIds.length
    ? await executor
        .select()
        .from(schema.maintenanceEvents)
        .where(
          and(
            eq(schema.maintenanceEvents.storeId, storeId),
            eq(schema.maintenanceEvents.maintenanceType, "external"),
            eq(schema.maintenanceEvents.eventType, "delivered"),
            inArray(schema.maintenanceEvents.maintenanceId, freeDeliveryIds)
          )
        )
    : undefined;
  const parts =
    ids.length === 0
      ? []
      : await executor
          .select()
          .from(schema.maintenancePartRequests)
          .where(
            and(
              eq(schema.maintenancePartRequests.storeId, storeId),
              inArray(schema.maintenancePartRequests.externalMaintenanceId, ids)
            )
          );
  const accountAndPaymentEvents: EventRow[] = await executor
    .select()
    .from(schema.maintenanceEvents)
    .where(
      and(
        eq(schema.maintenanceEvents.storeId, storeId),
        eq(schema.maintenanceEvents.maintenanceType, "external"),
        inArray(schema.maintenanceEvents.eventType, ["customer_account_receipt", "service_deposit", "service_deposit_refund", "delivered"]),
        inArray(schema.maintenanceEvents.maintenanceId, ids)
      )
    );
  const receiptEvents = accountAndPaymentEvents.filter(event => event.eventType === "customer_account_receipt");
  const allocationDeliveryEvents = accountAndPaymentEvents.filter(event => event.eventType === "delivered");
  const servicePaymentEvents = accountAndPaymentEvents.filter(event => event.eventType === "service_deposit" || event.eventType === "service_deposit_refund");
  const metadataRows: MaintenanceCustomerAccountReceiptMetadata[] =
    receiptEvents
      .map((event: EventRow) => {
        try {
          return maintenanceCustomerAccountReceiptMetadataSchema.parse(
            JSON.parse(event.metadata || "")
          );
        } catch {
          return null;
        }
      })
      .filter(
        (
          value: MaintenanceCustomerAccountReceiptMetadata | null
        ): value is MaintenanceCustomerAccountReceiptMetadata => Boolean(value)
      );
  const receiptIds = [...new Set(metadataRows.map(value => value.receiptId))];
  const cashIds: string[] = [
    ...new Set(
      [
        ...metadataRows.map(
          (value: MaintenanceCustomerAccountReceiptMetadata) =>
            value.cashTransactionId
        ),
        ...servicePaymentEvents.map(e => { try { return JSON.parse(e.metadata || "{}").cashTransactionId; } catch { return null; } }),
        ...allocationDeliveryEvents.flatMap(e => { try { return (JSON.parse(e.metadata || "{}").allocations || []).map((a: any) => a.cashTransactionId); } catch { return []; } }),
        ...rows
          .filter(
            row => row.status === "delivered" && row.paymentMethod === "cash"
          )
          .map(row => row.cashTransactionId),
      ].filter((id: string | null): id is string => Boolean(id))
    ),
  ];
  const journalIds: string[] = [
    ...new Set(
      [
        ...metadataRows.map(
          (value: MaintenanceCustomerAccountReceiptMetadata) =>
            value.journalEntryId
        ),
        ...servicePaymentEvents.map(e => { try { return JSON.parse(e.metadata || "{}").journalEntryId; } catch { return null; } }),
        ...allocationDeliveryEvents.flatMap(e => { try { return (JSON.parse(e.metadata || "{}").allocations || []).map((a: any) => a.journalEntryId); } catch { return []; } }),
        ...rows
          .filter(
            row =>
              row.status === "delivered" &&
              (row.paymentMethod === "cash" || row.paymentMethod === "card")
          )
          .map(row => row.journalEntryId),
      ].filter((id: string | null): id is string => Boolean(id))
    ),
  ];
  const [cashTransactions, journalEntries] = await Promise.all([
    cashIds.length || receiptIds.length || freeDeliveryIds.length
      ? executor
          .select()
          .from(schema.cashRegisterTransactions)
          .where(
            and(
              eq(schema.cashRegisterTransactions.storeId, storeId),
              or(
                ...[
                  ...(freeDeliveryIds.length
                    ? [and(
                        eq(schema.cashRegisterTransactions.referenceType, "external_maintenance"),
                        inArray(schema.cashRegisterTransactions.referenceId, freeDeliveryIds)
                      )]
                    : []),
                  ...(cashIds.length
                    ? [inArray(schema.cashRegisterTransactions.id, cashIds)]
                    : []),
                  ...(receiptIds.length
                    ? [
                        inArray(
                          schema.cashRegisterTransactions.referenceId,
                          receiptIds
                        ),
                      ]
                    : []),
                ]
              )
            )
          )
      : [],
    journalIds.length || receiptIds.length || freeDeliveryIds.length
      ? executor
          .select()
          .from(schema.journalEntries)
          .where(
            and(
              eq(schema.journalEntries.storeId, storeId),
              or(
                ...[
                  ...(freeDeliveryIds.length
                    ? [and(
                        eq(schema.journalEntries.referenceType, "external_maintenance"),
                        inArray(schema.journalEntries.referenceId, freeDeliveryIds)
                      )]
                    : []),
                  ...(journalIds.length
                    ? [inArray(schema.journalEntries.id, journalIds)]
                    : []),
                  ...(receiptIds.length
                    ? [inArray(schema.journalEntries.referenceId, receiptIds)]
                    : []),
                ]
              )
            )
          )
      : [],
  ]);
  const debtIds = [
    ...new Set(
      rows
        .map(row => row.linkedDebtId)
        .filter((id): id is string => Boolean(id))
    ),
  ].sort();
  const debts: DebtRow[] =
    debtIds.length === 0
      ? []
      : await executor
          .select()
          .from(schema.debts)
          .where(
            and(
              eq(schema.debts.storeId, storeId),
              inArray(schema.debts.id, debtIds)
            )
          );
  const visibleDebtIds = debts.map(row => row.id);
  const [debtTransactions, debtPayments]: [
    DebtTransactionRow[],
    DebtPaymentRow[],
  ] = await Promise.all([
    visibleDebtIds.length || freeDeliveryIds.length
      ? executor
          .select()
          .from(schema.debtTransactions)
          .where(or(
            ...(visibleDebtIds.length
              ? [inArray(schema.debtTransactions.debtId, visibleDebtIds)] : []),
            ...(freeDeliveryIds.length
              ? [inArray(schema.debtTransactions.externalMaintenanceId, freeDeliveryIds)] : [])
          ))
      : [],
    visibleDebtIds.length
      ? executor
          .select()
          .from(schema.debtPayments)
          .where(inArray(schema.debtPayments.debtId, visibleDebtIds))
      : [],
  ]);
  // Evidence is loaded even when linked-debt values are hidden from the caller:
  // ready cash/card receipt provenance must not depend on debtsView, while all
  // debt-derived output remains gated in the projection below.
  return {
    repairs: rows,
    parts,
    debts,
    debtTransactions,
    debtPayments,
    receiptEvents,
    servicePaymentEvents,
    cashTransactions,
    journalEntries,
    ...((deliveryEvents?.length || allocationDeliveryEvents.length) ? { deliveryEvents: [...new Map([...(deliveryEvents || []), ...allocationDeliveryEvents].map(e => [e.id, e])).values()] } : {}),
  };
}

function canonicalProjectionSource(
  key: MaintenanceCustomerAccountKey,
  sources: ReceiptProvenanceSources
): unknown {
  const sortById = <T extends { id: string }>(items: T[]) =>
    [...items].sort((a, b) => a.id.localeCompare(b.id));
  return {
    key,
    repairs: sortById(sources.repairs).map(row => ({
      id: row.id,
      customerName: row.customerName,
      customerPhone: row.customerPhone,
      // Keep legacy canonical revisions byte-for-byte unchanged. Profile
      // ownership is included only for the newly explicit identity variant.
      ...(key.kind === "profile" ? { customerProfileId: row.customerProfileId } : {}),
      deviceModel: row.deviceModel,
      status: row.status,
      qaStatus: row.qaStatus,
      chargeAmount: row.chargeAmount,
      paymentMethod: row.paymentMethod,
      linkedDebtId: row.linkedDebtId,
      cashTransactionId: row.cashTransactionId,
      journalEntryId: row.journalEntryId,
      receivedDate: row.receivedDate,
      completedDate: row.completedDate,
      deliveredAt: safeIso(row.deliveredAt),
      workflowTemplateSnapshot: row.workflowTemplateSnapshot,
    })),
    parts: sortById(sources.parts).map(row => ({
      id: row.id,
      maintenanceId: row.externalMaintenanceId,
      depositAmount: row.depositAmount,
      depositRefundAmount: row.depositRefundAmount,
    })),
    debts: sortById(sources.debts).map(row => ({
      id: row.id,
      customerName: row.customerName,
      customerPhone: row.customerPhone,
      customerProfileId: row.customerProfileId || null,
      direction: row.direction,
      currency: row.currency,
      status: row.status,
      totalAmount: row.totalAmount,
      paidAmount: row.paidAmount,
      remainingAmount: row.remainingAmount,
      legacyOpeningTotalAmount: row.legacyOpeningTotalAmount,
    })),
    transactions: sortById(sources.debtTransactions).map(row => ({
      id: row.id,
      debtId: row.debtId,
      type: row.type,
      amount: row.amount,
      saleId: row.saleId,
      externalMaintenanceId: row.externalMaintenanceId,
      notes: row.notes,
    })),
    payments: sortById(sources.debtPayments).map(row => ({
      id: row.id,
      debtId: row.debtId,
      amount: row.amount,
      paymentDate: row.paymentDate,
      paymentMethod: row.paymentMethod,
      notes: row.notes,
    })),
    cash: sortById(sources.cashTransactions).map(row => ({
      id: row.id,
      storeId: row.storeId,
      transactionType: row.transactionType,
      direction: row.direction,
      amountIQD: row.amountIQD,
      amountUSD: row.amountUSD,
      currency: row.currency,
      referenceType: row.referenceType,
      referenceId: row.referenceId,
    })),
    journals: sortById(sources.journalEntries).map(row => ({
      id: row.id,
      storeId: row.storeId,
      entryType: row.entryType,
      debitAmountIQD: row.debitAmountIQD,
      creditAmountIQD: row.creditAmountIQD,
      debitAmountUSD: row.debitAmountUSD,
      creditAmountUSD: row.creditAmountUSD,
      referenceType: row.referenceType,
      referenceId: row.referenceId,
    })),
    ...((sources.servicePaymentEvents || []).length ? { servicePayments: sortById(sources.servicePaymentEvents || []).map(e => ({ id: e.id, maintenanceId: e.maintenanceId, metadata: e.metadata, eventType: e.eventType })) } : {}),
    receipts: sortById(sources.receiptEvents).map(row => ({
      id: row.id,
      storeId: row.storeId,
      maintenanceType: row.maintenanceType,
      maintenanceId: row.maintenanceId,
      eventType: row.eventType,
      metadata: row.metadata,
      createdAt: safeIso(row.createdAt),
    })),
    ...(sources.deliveryEvents ? {
      deliveries: sortById(sources.deliveryEvents).map(row => ({
        id: row.id,
        storeId: row.storeId,
        maintenanceType: row.maintenanceType,
        maintenanceId: row.maintenanceId,
        eventType: row.eventType,
        fromStatus: row.fromStatus,
        toStatus: row.toStatus,
        metadata: row.metadata,
        createdAt: safeIso(row.createdAt),
      })),
    } : {}),
  };
}

function sumNullable(values: Array<number | null>): number | null {
  if (values.some(value => value === null)) return null;
  const total = values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  return validIqdInteger(total) ? total : null;
}

function deviceFields(row: RepairRow, key: MaintenanceCustomerAccountKey) {
  const normalizedCustomerPhone =
    normalizeDebtCustomerPhone(row.customerPhone) || null;
  return {
    maintenanceId: row.id,
    customerKey: key,
    customerName: row.customerName.trim() || "غير متاح",
    customerPhone: row.customerPhone || null,
    normalizedCustomerPhone,
    deviceModel: row.deviceModel.trim() || "غير متاح",
    deviceImei: row.deviceImei || null,
    issueDescription: row.issueDescription || null,
    receivedDate: requireDate(row.receivedDate, "تاريخ الاستلام"),
    completedDate: row.completedDate
      ? requireDate(row.completedDate, "تاريخ الإكمال")
      : null,
    deliveredAt: safeIso(row.deliveredAt),
    status: row.status as MaintenanceCustomerAccountDevice["status"],
  };
}

function isDeliveredSettled(row: RepairRow): boolean {
  return (
    row.status === "delivered" &&
    (row.paymentMethod === "cash" || row.paymentMethod === "card")
  );
}

/** A free delivery has no payment: only explicit zero source/event values prove it. */
function isConfirmedFreeDelivery(
  row: RepairRow,
  deposit: number | null,
  sources: ReceiptProvenanceSources
): boolean {
  if (
    !isSimpleMaintenanceRecord(row) ||
    row.status !== "delivered" || row.chargeAmount !== 0 || deposit !== 0 ||
    !safeIso(row.deliveredAt) ||
    !["cash", "card", "credit"].includes(row.paymentMethod || "") ||
    row.linkedDebtId !== null || row.cashTransactionId !== null || row.journalEntryId !== null ||
    sources.debtTransactions.some(item => item.externalMaintenanceId === row.id) ||
    sources.cashTransactions.some(item => item.storeId === row.storeId &&
      item.referenceType === "external_maintenance" && item.referenceId === row.id) ||
    sources.journalEntries.some(item => item.storeId === row.storeId &&
      item.referenceType === "external_maintenance" && item.referenceId === row.id) ||
    sources.receiptEvents.some(item => item.maintenanceId === row.id)
  ) return false;
  const events = (sources.deliveryEvents || []).filter(item => item.maintenanceId === row.id);
  if (events.length !== 1) return false;
  const event = events[0];
  if (event.storeId !== row.storeId || event.maintenanceType !== "external" ||
    event.eventType !== "delivered" || event.fromStatus !== "completed" ||
    event.toStatus !== "delivered" || !safeIso(event.createdAt)) return false;
  try {
    const metadata = JSON.parse(event.metadata || "");
    return Boolean(metadata && typeof metadata === "object" && !Array.isArray(metadata) &&
      metadata.amount === 0 && metadata.originalChargeAmount === 0 &&
      metadata.depositApplied === 0 && metadata.paymentMethod === row.paymentMethod &&
      metadata.linkedDebtId === null && metadata.cashTransactionId === null &&
      metadata.journalEntryId === null &&
      (metadata.customerProfileId ?? null) === (row.customerProfileId || null));
  } catch {
    return false;
  }
}

function emptyDebtAccount(
  debtId: string,
  reason: MaintenanceCustomerAccountReviewReason
): MaintenanceCustomerAccountDebtAccount {
  return {
    debtId,
    direction: "receivable",
    currency: "IQD",
    status: "active",
    totalIqd: null,
    paidIqd: null,
    remainingIqd: null,
    maintenanceSourceTotalIqd: null,
    nonMaintenanceSourceTotalIqd: null,
    historicalUnallocatedPaymentIqd: null,
    allocationState: "not_collectible",
    confirmedMaintenanceGroupRemainingIqd: null,
    review: review(reason),
  };
}

export async function buildCustomerAccountProjection(
  options: ProjectionOptions
): Promise<CustomerAccountProjection> {
  const executor = options.executor || db;
  const storeRows = await loadStoreRepairRows(
    executor,
    options.storeId,
    options.lockRows
  );
  return buildCustomerAccountProjectionFromRows({
    ...options,
    executor,
    storeRows,
  });
}

export async function buildCustomerAccountProjectionFromRows(
  options: ProjectionOptions & { storeRows: RepairRow[] }
): Promise<CustomerAccountProjection> {
  const executor = options.executor || db;
  const rows = rowsForKey(
    options.storeRows.filter(row => row.storeId === options.storeId && isSimpleMaintenanceRecord(row)),
    options.customerKey
  ).sort((a, b) => a.id.localeCompare(b.id));
  const sources = await loadSources(
    executor,
    options.storeId,
    rows,
    options.canViewLinkedDebt
  );
  const projectionRevision = sha256(
    canonicalProjectionSource(options.customerKey, sources)
  );
  const partsByRepair = new Map<
    string,
    Array<typeof schema.maintenancePartRequests.$inferSelect>
  >();
  for (const part of sources.parts) {
    const items = partsByRepair.get(part.externalMaintenanceId) || [];
    items.push(part);
    partsByRepair.set(part.externalMaintenanceId, items);
  }
  const depositByRepair = new Map<string, number | null>();
  for (const row of rows) {
    const requests = partsByRepair.get(row.id) || [];
    let total = 0;
    let valid = true;
    for (const request of requests) {
      const deposit = request.depositAmount;
      const refund = request.depositRefundAmount;
      if (
        !validIqdInteger(deposit) ||
        !validIqdInteger(refund) ||
        refund > deposit ||
        total + deposit - refund > 2_000_000_000
      ) {
        valid = false;
        break;
      }
      total += deposit - refund;
    }
    try { total += verifiedServiceDeposit(sources, options.storeId, row.id); } catch { valid = false; }
    depositByRepair.set(row.id, valid ? total : null);
  }

  const receiptValidation = validateReceipts(
    sources.receiptEvents,
    sources,
    options.storeId,
    options.customerKey
  );
  const cashById = new Map(sources.cashTransactions.map(row => [row.id, row]));
  const journalById = new Map(sources.journalEntries.map(row => [row.id, row]));
  const debtsById = new Map(sources.debts.map(row => [row.id, row]));
  const txByDebt = new Map<string, DebtTransactionRow[]>();
  const paymentsByDebt = new Map<string, DebtPaymentRow[]>();
  for (const transaction of sources.debtTransactions)
    txByDebt.set(transaction.debtId, [
      ...(txByDebt.get(transaction.debtId) || []),
      transaction,
    ]);
  for (const payment of sources.debtPayments)
    paymentsByDebt.set(payment.debtId, [
      ...(paymentsByDebt.get(payment.debtId) || []),
      payment,
    ]);
  const rowsByDebt = new Map<string, RepairRow[]>();
  for (const row of rows)
    if (row.linkedDebtId)
      rowsByDebt.set(row.linkedDebtId, [
        ...(rowsByDebt.get(row.linkedDebtId) || []),
        row,
      ]);

  type DebtClassification = {
    output: MaintenanceCustomerAccountDebtAccount;
    sourceByRepair: Map<string, { transactionId: string; amount: number }>;
    paidByRepair: Map<string, number>;
    receiptAllocationsByRepair: Map<
      string,
      MaintenanceCustomerAccountDevice["receiptAllocations"]
    >;
    state: "exact" | "aggregate" | "mixed" | "not_collectible";
  };
  const classifications = new Map<string, DebtClassification>();
  const linkedDebtIds = [...rowsByDebt.keys()].sort();
  for (const debtId of linkedDebtIds) {
    const debt = debtsById.get(debtId);
    if (!debt) {
      classifications.set(debtId, {
        output: emptyDebtAccount(debtId, "missing_linked_debt"),
        sourceByRepair: new Map(),
        paidByRepair: new Map(),
        receiptAllocationsByRepair: new Map(),
        state: "not_collectible",
      });
      continue;
    }
    const debtReasons: MaintenanceCustomerAccountReviewReason[] = [];
    const identityRow = (rowsByDebt.get(debtId) || [])[0];
    if (
      debt.direction !== "receivable" ||
      debt.currency !== "IQD" ||
      !["active", "paid", "overdue"].includes(debt.status)
    )
      debtReasons.push("linked_debt_not_receivable_iqd");
    if (
      !identityRow ||
      !debtAccountMatchesIdentity(debt, {
        customerName: identityRow.customerName,
        customerPhone: identityRow.customerPhone,
        customerProfileId: identityRow.customerProfileId,
      })
    )
      debtReasons.push("linked_debt_customer_identity_mismatch");
    const total = readWholeIqd(debt.totalAmount);
    const paid = readWholeIqd(debt.paidAmount);
    const remaining = readWholeIqd(debt.remainingAmount);
    if (
      total === null ||
      paid === null ||
      remaining === null ||
      paid > total ||
      total - paid !== remaining
    )
      debtReasons.push("debt_account_total_unreconciled");
    const legacyOpening =
      debt.legacyOpeningTotalAmount === null ||
      debt.legacyOpeningTotalAmount === undefined
        ? 0
        : readWholeIqd(debt.legacyOpeningTotalAmount);
    if (legacyOpening === null)
      debtReasons.push("debt_account_fractional_iqd_amount");
    if ((legacyOpening || 0) > 0)
      debtReasons.push("debt_account_has_legacy_opening");
    const txs = txByDebt.get(debtId) || [];
    const sourceByRepair = new Map<
      string,
      { transactionId: string; amount: number }
    >();
    let maintenanceTotal = 0;
    let nonMaintenanceTotal = 0;
    let malformedSource = false;
    for (const transaction of txs) {
      const amount = readWholeIqd(transaction.amount);
      if (amount === null || amount <= 0) {
        malformedSource = true;
        continue;
      }
      if (
        transaction.externalMaintenanceId &&
        rows.some(row => row.id === transaction.externalMaintenanceId) &&
        !transaction.saleId
      ) {
        if (sourceByRepair.has(transaction.externalMaintenanceId))
          malformedSource = true;
        else {
          sourceByRepair.set(transaction.externalMaintenanceId, {
            transactionId: transaction.id,
            amount,
          });
          maintenanceTotal += amount;
        }
      } else {
        nonMaintenanceTotal += amount;
      }
    }
    if (malformedSource) debtReasons.push("linked_debt_source_conflict");
    const linkedRows = rowsByDebt.get(debtId) || [];
    for (const linked of linkedRows)
      if (!sourceByRepair.has(linked.id))
        debtReasons.push("linked_debt_source_missing");
    if (nonMaintenanceTotal > 0) debtReasons.push("debt_account_mixed_sources");
    if (
      total !== null &&
      maintenanceTotal + nonMaintenanceTotal + (legacyOpening || 0) !== total
    )
      debtReasons.push("debt_account_total_unreconciled");

    const paymentRows = paymentsByDebt.get(debtId) || [];
    const paymentTotal = sumNullable(
      paymentRows.map(payment => readWholeIqd(payment.amount))
    );
    if (paymentTotal === null || (paid !== null && paymentTotal !== paid))
      debtReasons.push("debt_account_total_unreconciled");
    const paidByRepair = new Map<string, number>();
    const receiptAllocationsByRepair = new Map<
      string,
      MaintenanceCustomerAccountDevice["receiptAllocations"]
    >();
    const typedPaymentIds = new Set<string>();
    let aggregateTypedPayment = false;
    for (const { metadata, event } of receiptValidation.valid) {
      if (metadata.kind !== "delivered_credit_collection") continue;
      for (const row of metadata.debtPayments)
        if (row.debtId === debtId) typedPaymentIds.add(row.debtPaymentId);
      for (const allocation of metadata.allocations) {
        if (!("target" in allocation) || allocation.debtId !== debtId) continue;
        if (allocation.target === "repair") {
          const current = paidByRepair.get(allocation.maintenanceId) || 0;
          paidByRepair.set(
            allocation.maintenanceId,
            current + allocation.amountIqd
          );
          const entries =
            receiptAllocationsByRepair.get(allocation.maintenanceId) || [];
          entries.push({
            receiptId: metadata.receiptId,
            requestId: metadata.requestId,
            debtPaymentId:
              metadata.debtPayments.find(item => item.debtId === debtId)
                ?.debtPaymentId || null,
            allocation,
            createdAt: safeIso(event.createdAt) || new Date(0).toISOString(),
          });
          receiptAllocationsByRepair.set(allocation.maintenanceId, entries);
        } else {
          aggregateTypedPayment = true;
        }
      }
    }
    const unknownPayments = paymentRows.filter(
      payment => !typedPaymentIds.has(payment.id)
    );
    const unknownPaymentTotal = sumNullable(
      unknownPayments.map(payment => readWholeIqd(payment.amount))
    );
    if (unknownPayments.length > 0)
      debtReasons.push("historical_payment_allocation_unknown");
    for (const [repairId, paidAmount] of paidByRepair) {
      const source = sourceByRepair.get(repairId);
      if (!source || paidAmount > source.amount)
        debtReasons.push("receipt_metadata_conflicts_with_ledger");
    }
    const allMaintenanceOnly = debtReasons.every(
      reason =>
        ![
          "linked_debt_not_receivable_iqd",
          "linked_debt_customer_identity_mismatch",
          "debt_account_mixed_sources",
          "debt_account_has_legacy_opening",
          "debt_account_total_unreconciled",
          "linked_debt_source_missing",
          "linked_debt_source_conflict",
          "debt_account_fractional_iqd_amount",
        ].includes(reason)
    );
    const exact =
      allMaintenanceOnly &&
      unknownPayments.length === 0 &&
      !aggregateTypedPayment &&
      debtReasons.every(
        reason => reason !== "receipt_metadata_conflicts_with_ledger"
      ) &&
      linkedRows.every(row => sourceByRepair.has(row.id));
    const aggregate = allMaintenanceOnly && remaining !== null && !exact;
    const allocationState = exact
      ? "exact_per_repair"
      : aggregate
        ? "maintenance_group_aggregate_only"
        : debtReasons.length
          ? "mixed_or_unverifiable"
          : "not_collectible";
    const output: MaintenanceCustomerAccountDebtAccount = {
      debtId,
      direction: "receivable",
      currency: "IQD",
      status: ["active", "paid", "overdue"].includes(debt.status)
        ? (debt.status as "active" | "paid" | "overdue")
        : "active",
      totalIqd: total,
      paidIqd: paid,
      remainingIqd: remaining,
      maintenanceSourceTotalIqd: malformedSource ? null : maintenanceTotal,
      nonMaintenanceSourceTotalIqd: malformedSource
        ? null
        : nonMaintenanceTotal,
      historicalUnallocatedPaymentIqd: unknownPayments.length
        ? unknownPaymentTotal
        : 0,
      allocationState,
      confirmedMaintenanceGroupRemainingIqd: aggregate ? remaining : null,
      review: review(...debtReasons),
    };
    classifications.set(debtId, {
      output,
      sourceByRepair,
      paidByRepair,
      receiptAllocationsByRepair,
      state: exact
        ? "exact"
        : aggregate
          ? "aggregate"
          : debtReasons.length
            ? "mixed"
            : "not_collectible",
    });
  }

  const devices: MaintenanceCustomerAccountDevice[] = [];
  for (const row of rows) {
    const base = deviceFields(row, options.customerKey);
    const charge = validIqdInteger(row.chargeAmount) ? row.chargeAmount : null;
    const deposit = depositByRepair.get(row.id) ?? null;
    const deliveryCollected = explicitDeliveryCollection(row, sources);
    let due: number | null = null;
    if (charge !== null && deposit !== null) {
      try {
        due = calculateRemainingMaintenanceCollection(charge, deposit);
      } catch {
        due = null;
      }
    }
    let deviceReview = sourceReviewForReady(row, charge, deposit);
    let financialState: MaintenanceCustomerAccountDevice["financialState"] =
      "not_collectible";
    let linkedDebtId: string | null = null;
    let sourceDebtTransactionId: string | null = null;
    let creditSourceAmountIqd: number | null = null;
    let historicallyAllocatedPaidIqd: number | null = null;
    let confirmedRemainingIqd: number | null = null;
    let receiptAllocations: MaintenanceCustomerAccountDevice["receiptAllocations"] =
      [];

    if (row.status === "completed") {
      // A free repair has no receivable to collect. Custody delivery still
      // requires its own evidence before the zero-price device can be settled.
      if (!deviceReview.required && charge === 0 && deposit === 0) {
        financialState = "not_collectible";
      } else if (!deviceReview.required && due !== null && due >= 0)
        financialState = "ready_to_settle";
      else if (!deviceReview.required)
        deviceReview = review("invalid_or_missing_amount");
    } else if (row.status === "delivered" && charge === 0) {
      if (isConfirmedFreeDelivery(row, deposit, sources) && !deviceReview.required) {
        financialState = "settled";
        confirmedRemainingIqd = 0;
      } else {
        deviceReview = combineReviews(deviceReview, review("invoice_amounts_not_confirmed"));
        financialState = "needs_review";
      }
    } else if (isDeliveredSettled(row)) {
      if (charge === null || deposit === null || due === null)
        deviceReview = combineReviews(
          deviceReview,
          review("invalid_or_missing_amount")
        );
      const groupedReceipt = receiptValidation.valid.find(
        ({ metadata }) =>
          metadata.kind === "ready_settlement" &&
          metadata.paymentMethod === row.paymentMethod &&
          metadata.allocations.some(
            allocation =>
              "maintenanceId" in allocation &&
              allocation.maintenanceId === row.id &&
              allocation.amountIqd === due
          )
      );
      const legacyCash =
        row.paymentMethod === "cash"
          ? cashById.get(row.cashTransactionId || "")
          : null;
      const legacyJournal = journalById.get(row.journalEntryId || "");
      const legacyEvidence =
        row.paymentMethod === "cash"
          ? Boolean(
              legacyCash &&
              legacyCash.storeId === options.storeId &&
              legacyCash.direction === "in" &&
              legacyCash.transactionType === "maintenance_collection" &&
              legacyCash.referenceType === "external_maintenance" &&
              legacyCash.referenceId === row.id &&
              legacyCash.amountIQD === due
            )
          : Boolean(
              legacyJournal &&
              legacyJournal.storeId === options.storeId &&
              legacyJournal.entryType === "maintenance" &&
              legacyJournal.referenceType === "external_maintenance" &&
              legacyJournal.referenceId === row.id &&
              legacyJournal.debitAmountIQD === due
            );
      if (!groupedReceipt && !legacyEvidence && !(deliveryCollected !== null && deliveryCollected > 0 && deliveryCollected === due))
        deviceReview = combineReviews(
          deviceReview,
          review("invoice_amounts_not_confirmed")
        );
      financialState = deviceReview.required ? "needs_review" : "settled";
      if (financialState === "settled") confirmedRemainingIqd = 0;
    } else if (row.status === "delivered" && row.paymentMethod === "credit") {
      if (!options.canViewLinkedDebt) {
        deviceReview = combineReviews(
          deviceReview,
          review("linked_debt_view_not_permitted")
        );
        financialState = "needs_review";
      } else if (!row.linkedDebtId) {
        deviceReview = combineReviews(
          deviceReview,
          review("missing_linked_debt", "unlinked_credit_delivery")
        );
        financialState = "needs_review";
      } else {
        linkedDebtId = row.linkedDebtId;
        const classification = classifications.get(row.linkedDebtId);
        if (!classification) {
          deviceReview = combineReviews(
            deviceReview,
            review("missing_linked_debt")
          );
          financialState = "needs_review";
        } else {
          const source = classification.sourceByRepair.get(row.id);
          if (source && deliveryCollected !== null && charge !== null && deposit !== null && source.amount + deliveryCollected + deposit !== charge) {
            deviceReview = combineReviews(deviceReview, review("linked_debt_source_conflict"));
            financialState = "needs_review";
          }
          if (source) {
            sourceDebtTransactionId = source.transactionId;
            creditSourceAmountIqd = source.amount;
          }
          receiptAllocations =
            classification.receiptAllocationsByRepair.get(row.id) || [];
          if (classification.state === "exact" && source && !deviceReview.required) {
            historicallyAllocatedPaidIqd =
              classification.paidByRepair.get(row.id) || 0;
            confirmedRemainingIqd =
              source.amount - historicallyAllocatedPaidIqd;
            financialState =
              confirmedRemainingIqd >= 0
                ? "credit_collectible_exact"
                : "needs_review";
            if (financialState === "needs_review")
              deviceReview = combineReviews(
                deviceReview,
                review("receipt_metadata_conflicts_with_ledger")
              );
          } else if (classification.state === "aggregate") {
            financialState = "credit_account_aggregate_only";
            deviceReview = combineReviews(
              deviceReview,
              classification.output.review
            );
          } else {
            financialState = "needs_review";
            deviceReview = combineReviews(
              deviceReview,
              classification.output.review
            );
          }
        }
      }
    }
    if (deliveryCollected === null) { deviceReview = combineReviews(deviceReview, review("invoice_amounts_not_confirmed")); financialState = "needs_review"; }
    const metadataReasons = receiptValidation.invalidReasons.get(row.id) || [];
    if (metadataReasons.length) {
      deviceReview = combineReviews(deviceReview, review(...metadataReasons));
      if (financialState.startsWith("credit_")) financialState = "needs_review";
    }
    if (options.customerKey.kind === "repair")
      deviceReview = combineReviews(
        deviceReview,
        review("missing_phone_identity", "identity_confirmation_required")
      );
    devices.push({
      ...base,
      chargeAmountIqd: charge,
      depositAppliedIqd: deposit,
      deliveryDueIqd: due,
      originalPaymentMethod: ["cash", "card", "credit"].includes(
        row.paymentMethod || ""
      )
        ? (row.paymentMethod as "cash" | "card" | "credit")
        : null,
      linkedDebtId,
      sourceDebtTransactionId,
      creditSourceAmountIqd,
      deliveryCollectedIqd: deliveryCollected,
      historicallyAllocatedPaidIqd,
      confirmedRemainingIqd,
      financialState,
      receiptAllocations,
      review: deviceReview,
    });
  }

  const debtAccounts = options.canViewLinkedDebt
    ? [...classifications.values()]
        .map(value => value.output)
        .sort((a, b) => a.debtId.localeCompare(b.debtId))
    : [];
  const visibleReceipts = options.canViewLinkedDebt
    ? receiptValidation.valid
    : receiptValidation.valid.filter(
        ({ metadata }) =>
          metadata.kind === "ready_settlement" &&
          (metadata.paymentMethod === "cash" ||
            metadata.paymentMethod === "card")
      );
  const billedDevices = devices.filter(
    device =>
      ["completed", "delivered"].includes(device.status) &&
      device.financialState !== "not_collectible"
  );
  const totalCharges = sumNullable(
    billedDevices.map(device => device.chargeAmountIqd)
  );
  const settledIqd = sumNullable(
    devices
      .filter(device => device.financialState === "settled")
      .map(device =>
        device.deliveryDueIqd === null || device.depositAppliedIqd === null
          ? null
          : device.deliveryDueIqd + device.depositAppliedIqd
      )
  );
  const readyIqd = sumNullable(
    devices
      .filter(device => device.financialState === "ready_to_settle")
      .map(device => device.deliveryDueIqd)
  );
  const credits = devices.filter(
    device => device.originalPaymentMethod === "credit" &&
      !(device.financialState === "settled" && device.chargeAmountIqd === 0)
  );
  const creditChargedIqd = options.canViewLinkedDebt
    ? sumNullable(credits.map(device => device.creditSourceAmountIqd))
    : null;
  const creditPaidAllocatedIqd = options.canViewLinkedDebt
    ? sumNullable(
        credits.map(device =>
          device.financialState === "credit_collectible_exact"
            ? device.historicallyAllocatedPaidIqd
            : null
        )
      )
    : null;
  const creditRemainingExactIqd = options.canViewLinkedDebt
    ? sumNullable(
        credits.map(device =>
          device.financialState === "credit_collectible_exact"
            ? device.confirmedRemainingIqd
            : null
        )
      )
    : null;
  const aggregateAccounts = debtAccounts.filter(
    account => account.allocationState === "maintenance_group_aggregate_only"
  );
  const creditRemainingGroupAggregateIqd = aggregateAccounts.length
    ? sumNullable(
        aggregateAccounts.map(
          account => account.confirmedMaintenanceGroupRemainingIqd
        )
      )
    : 0;
  const unsafeCredits = credits.some(
    device =>
      !["credit_collectible_exact", "credit_account_aggregate_only"].includes(
        device.financialState
      )
  );
  const allRemainingCollectibleIqd =
    unsafeCredits || (!options.canViewLinkedDebt && credits.length > 0)
      ? null
      : creditRemainingExactIqd !== null &&
          creditRemainingGroupAggregateIqd !== null
        ? creditRemainingExactIqd + creditRemainingGroupAggregateIqd
        : null;
  const unconfirmedIqd = sumNullable(
    billedDevices
      .filter(device => device.financialState === "needs_review")
      .map(device => device.deliveryDueIqd ?? device.chargeAmountIqd)
  );
  let statementPaidIqd: number | null = 0;
  let statementRemainingIqd: number | null = 0;
  const aggregateDebtIds = new Set<string>();
  for (const device of billedDevices) {
    if (
      device.financialState === "settled" &&
      device.chargeAmountIqd !== null
    ) {
      statementPaidIqd += device.chargeAmountIqd;
    } else if (
      device.financialState === "ready_to_settle" &&
      device.depositAppliedIqd !== null &&
      device.deliveryDueIqd !== null
    ) {
      statementPaidIqd += device.depositAppliedIqd;
      statementRemainingIqd += device.deliveryDueIqd;
    } else if (
      device.financialState === "credit_collectible_exact" &&
      device.depositAppliedIqd !== null &&
      device.historicallyAllocatedPaidIqd !== null &&
      device.confirmedRemainingIqd !== null
    ) {
      statementPaidIqd +=
        device.depositAppliedIqd + device.historicallyAllocatedPaidIqd + (device.deliveryCollectedIqd || 0);
      statementRemainingIqd += device.confirmedRemainingIqd;
    } else if (
      device.financialState === "credit_account_aggregate_only" &&
      device.linkedDebtId
    ) {
      aggregateDebtIds.add(device.linkedDebtId);
    } else {
      statementPaidIqd = null;
      statementRemainingIqd = null;
      break;
    }
  }
  if (statementPaidIqd !== null && statementRemainingIqd !== null) {
    for (const debtId of aggregateDebtIds) {
      const account = debtAccounts.find(value => value.debtId === debtId);
      const accountDevices = billedDevices.filter(
        device => device.linkedDebtId === debtId
      );
      const gross = sumNullable(
        accountDevices.map(device => device.chargeAmountIqd)
      );
      const remaining = account?.confirmedMaintenanceGroupRemainingIqd ?? null;
      if (gross === null || remaining === null || remaining > gross) {
        statementPaidIqd = null;
        statementRemainingIqd = null;
        break;
      }
      statementPaidIqd += gross - remaining;
      statementRemainingIqd += remaining;
    }
  }
  const totals: MaintenanceCustomerAccountTotals = {
    currency: "IQD",
    deviceCount: devices.length,
    readyToSettleDeviceCount: devices.filter(
      device => device.financialState === "ready_to_settle"
    ).length,
    deliveredCreditDeviceCount: devices.filter(
      device => device.originalPaymentMethod === "credit" &&
        !(device.financialState === "settled" && device.chargeAmountIqd === 0)
    ).length,
    settledDeviceCount: devices.filter(
      device => device.financialState === "settled"
    ).length,
    reviewDeviceCount: devices.filter(device => device.review.required).length,
    serviceTotalIqd: totalCharges,
    statementPaidIqd,
    statementRemainingIqd,
    settledIqd,
    readyToSettleIqd: readyIqd,
    creditChargedIqd,
    creditPaidAllocatedIqd,
    creditRemainingExactIqd,
    creditRemainingGroupAggregateIqd,
    allRemainingCollectibleIqd,
    unconfirmedIqd,
  };
  const groupReview = combineReviews(
    ...devices.map(device => device.review),
    ...debtAccounts.map(account => account.review)
  );
  const customerNameVariants = [
    ...new Set(rows.map(row => row.customerName.trim()).filter(Boolean)),
  ].sort((a, b) => a.localeCompare(b, "ar"));
  const displayRow = rows[0];
  const summary: MaintenanceCustomerAccountGroupSummary = {
    customerKey: options.customerKey,
    displayName:
      customerNameVariants[0] || displayRow.customerName || "غير متاح",
    displayPhone:
      options.customerKey.kind === "phone"
        ? displayRow.customerPhone || options.customerKey.normalizedPhone
        : options.customerKey.kind === "profile"
          ? displayRow.customerPhone || null
          : null,
    totals,
    review: groupReview,
    capabilities: options.capabilities,
    projectionRevision,
  };
  return {
    key: options.customerKey,
    rows,
    summary,
    customerNameVariants,
    debtAccounts,
    devices,
    projectionRevision,
    validReceipts: visibleReceipts,
    rawDebts: debtsById,
    rawDebtTransactions: txByDebt,
  };
}

export function receiptMetadataByteLength(
  metadata: MaintenanceCustomerAccountReceiptMetadata
): number {
  return Buffer.byteLength(JSON.stringify(metadata), "utf8");
}

export function assertReceiptMetadataFits(
  metadata: MaintenanceCustomerAccountReceiptMetadata
) {
  if (receiptMetadataByteLength(metadata) > MAX_TEXT_BYTES) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "too_many_receipt_allocations",
    });
  }
}

export function sourceRepairForDebt(
  projection: CustomerAccountProjection,
  debtId: string
): string | null {
  return (
    projection.devices
      .filter(
        device =>
          device.linkedDebtId === debtId && device.sourceDebtTransactionId
      )
      .map(device => device.maintenanceId)
      .sort()[0] || null
  );
}

export function receiptFromMetadata(
  metadata: MaintenanceCustomerAccountReceiptMetadata,
  alreadyApplied: boolean
) {
  if (metadata.kind === "ready_settlement") {
    return {
      receiptId: metadata.receiptId,
      requestId: metadata.requestId,
      kind: "ready_settlement" as const,
      customerKey: metadata.customerKey,
      paymentMethod: metadata.paymentMethod as "cash" | "card" | "credit",
      totalIqd: metadata.totalIqd,
      allocations: metadata.allocations.flatMap(allocation =>
        "maintenanceId" in allocation
          ? [
              {
                maintenanceId: allocation.maintenanceId,
                amountIqd: allocation.amountIqd,
                debtId: allocation.debtId,
              },
            ]
          : []
      ),
      cashTransactionId: metadata.cashTransactionId,
      journalEntryId: metadata.journalEntryId,
      debtTransactionIds: metadata.debtTransactionIds,
      alreadyApplied,
    };
  }
  return {
    receiptId: metadata.receiptId,
    requestId: metadata.requestId,
    kind: "delivered_credit_collection" as const,
    customerKey: metadata.customerKey,
    paymentMethod: metadata.paymentMethod as "cash" | "card" | "transfer",
    totalIqd: metadata.totalIqd,
    allocations: metadata.allocations.filter(
      (
        allocation
      ): allocation is Extract<
        typeof allocation,
        { target: "repair" | "debt_account" }
      > => "target" in allocation
    ) as any,
    debtPayments: metadata.debtPayments,
    cashTransactionId: metadata.cashTransactionId,
    journalEntryId: metadata.journalEntryId || "missing-journal",
    alreadyApplied,
  };
}

export function findProjectionReceipt(
  projection: CustomerAccountProjection,
  receiptId: string | undefined
) {
  if (!receiptId) return null;
  const receipt = projection.validReceipts.find(
    value => value.metadata.receiptId === receiptId
  );
  return receipt ? receiptFromMetadata(receipt.metadata, false) : null;
}
