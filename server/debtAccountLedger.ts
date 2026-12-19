import { approvedPrimary } from "./customerMergeDecision";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { resolveUnlinkedReceivable } from "./unlinkedReceivableIdentity";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { createHash } from "node:crypto";
import { nanoid } from "nanoid";
import { schema } from "./db";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { assertCustomerProfileWritable, assertCustomerSaleRollout } from "./customerSaleIdentity";
import {
  debtAccountMatchesIdentity,
  normalizeDebtCustomerPhone,
} from "../shared/debtAccountIdentity";

const HUNDRED = 100n;
/** decimal(14,2): twelve whole digits plus two fractional digits. */
export const DEBT_AMOUNT_MAX_MINOR = 99_999_999_999_999n;
const DEBT_AMOUNT_MAX_NUMBER = Number("999999999999.99");
const RECEIVABLE_ACCOUNT_STATUSES = ["active", "paid", "overdue"] as const;

type DebtRow = typeof schema.debts.$inferSelect;
type DebtAccount = Pick<
  DebtRow,
  | "id"
  | "storeId"
  | "customerName"
  | "customerPhone"
  | "totalAmount"
  | "paidAmount"
  | "legacyOpeningTotalAmount"
> & { customerProfileId?: string | null };

type DebtSource = {
  saleId?: string | null;
  externalMaintenanceId?: string | null;
};

export function normalizeDebtPhone(
  value: string | null | undefined
): string | null {
  const digits = normalizeDebtCustomerPhone(value);
  return digits || null;
}

/**
 * A caller that selected an account by ID must prove that it is the same
 * customer source. Phone is the canonical identity whenever the source has
 * one; without it, explicit selection is limited to a trimmed-name match.
 */
export function debtMatchesSourceIdentity(
  debt: Pick<DebtRow, "customerName" | "customerPhone">,
  source: {
    customerName: string;
    customerPhone?: string | null;
    customerProfileId?: string | null;
  }
): boolean {
  const accountProfile = (debt as { customerProfileId?: string | null }).customerProfileId || null;
  const sourceProfile = source.customerProfileId || null;
  if (accountProfile || sourceProfile) return accountProfile === sourceProfile;
  return debtAccountMatchesIdentity(debt, source);
}

export function decimalNumberToMinor(value: number, field = "المبلغ"): bigint {
  if (!Number.isFinite(value) || value <= 0 || value > DEBT_AMOUNT_MAX_NUMBER) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `${field} يجب أن يكون أكبر من صفر ولا يتجاوز حد الحقل المالي`,
    });
  }
  // Avoid a value * 100 ULP comparison: valid large decimals can otherwise
  // fail only because their binary representation has a tiny tail.
  const fixed = value.toFixed(2);
  if (Number(fixed) !== value) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `${field} يجب أن يحتوي على منزلتين عشريتين كحد أقصى`,
    });
  }
  const [whole, fraction] = fixed.split(".");
  const minor = BigInt(whole) * HUNDRED + BigInt(fraction);
  if (minor > DEBT_AMOUNT_MAX_MINOR) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `${field} يتجاوز الحد الأقصى decimal(14,2)`,
    });
  }
  return minor;
}

/**
 * Currency-aware amount guard for NEW money entering a debt (DEB-04). IQD has
 * no minor unit in the integer cash/journal columns, so a fractional IQD amount
 * is rejected; USD keeps exactly two decimals. Existing stored amounts are
 * never rounded or rejected by this check.
 */
export function assertDebtAmountForCurrency(
  currency: string | null | undefined,
  amount: number,
  field = "المبلغ"
): void {
  if (currency === "USD") return;
  if (!Number.isInteger(amount)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `${field} بالدينار العراقي يجب أن يكون عدداً صحيحاً بدون كسور`,
    });
  }
}
export function decimalStringToMinor(
  value: string | number | null | undefined,
  field = "المبلغ المسجل"
): bigint {
  const text = String(value ?? "").trim();
  const match = text.match(/^([+-]?)(\d+)(?:\.(\d{1,2}))?$/);
  if (!match)
    throw new TRPCError({
      code: "CONFLICT",
      message: `${field} غير صالح ولا يمكن تعديل الحساب بأمان`,
    });
  const sign = match[1] === "-" ? -1n : 1n;
  const minor =
    sign *
    (BigInt(match[2]) * HUNDRED +
      BigInt((match[3] || "").padEnd(2, "0") || "0"));
  if (minor < -DEBT_AMOUNT_MAX_MINOR || minor > DEBT_AMOUNT_MAX_MINOR) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `${field} يتجاوز سعة الحقل المالي`,
    });
  }
  return minor;
}

export function minorToDecimal(value: bigint): string {
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  return `${sign}${absolute / HUNDRED}.${String(absolute % HUNDRED).padStart(2, "0")}`;
}

export function minorToNumber(value: bigint): number {
  return Number(value) / 100;
}

export function manualDebtIncreaseTransactionId(
  storeId: string,
  debtId: string,
  requestId: string
): string {
  const digest = createHash("sha256")
    .update(`${storeId}:${debtId}:${requestId}`)
    .digest("hex")
    .slice(0, 40);
  return `dtx-request-${digest}`;
}

function assertDebtTotalWithinColumn(value: bigint) {
  if (value > DEBT_AMOUNT_MAX_MINOR) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "إجمالي الدين بعد الزيادة يتجاوز حد decimal(14,2)",
    });
  }
}

/** Locks a same-store receivable IQD account whose lifecycle permits a new charge. */
export async function lockSelectedReceivableDebtAccount(
  tx: any,
  input: {
    storeId: string;
    debtId: string;
    source: { customerName: string; customerPhone?: string | null; customerProfileId?: string | null };
  }
): Promise<DebtAccount> {
  const [debt] = await tx
    .select()
    .from(schema.debts)
    .where(
      and(
        eq(schema.debts.id, input.debtId),
        eq(schema.debts.storeId, input.storeId),
        eq(schema.debts.direction, "receivable"),
        eq(schema.debts.currency, "IQD"),
        inArray(schema.debts.status, [...RECEIVABLE_ACCOUNT_STATUSES])
      )
    )
    .for("update");
  // Do not distinguish a foreign / unavailable ID from a missing account.
  if (!debt || debt.storeId !== input.storeId || debt.id !== input.debtId)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "حساب الدين غير موجود في متجرك",
    });
  if (!debtMatchesSourceIdentity(debt, input.source)) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "حساب الدين المختار لا يطابق هوية العميل في المصدر",
    });
  }
  if (input.source.customerProfileId && (debt.direction !== "receivable" || debt.currency !== "IQD" || !RECEIVABLE_ACCOUNT_STATUSES.includes(debt.status as any))) {
    throw new TRPCError({ code: "CONFLICT", message: "حساب الدين المختار غير متوافق مع البيع الآجل بالدينار" });
  }
  return debt;
}

/**
 * Legacy automatic reuse is intentionally phone-only. A name alone is never
 * a financial merge key. Multiple matching phone accounts are ambiguous and
 * therefore only fall through to a new account in the old, workflow-off path.
 * In the protected workflow ambiguity always stops the transaction.
 */
export async function findAndLockAutomaticReceivableDebtAccount(
  tx: any,
  input: {
    storeId: string;
    source: { customerName: string; customerPhone?: string | null; customerProfileId?: string | null };
  }
): Promise<DebtRow | null> {
  if (input.source.customerProfileId) {
    const candidates = await tx.select().from(schema.debts).where(and(
      eq(schema.debts.storeId, input.storeId), eq(schema.debts.customerProfileId, input.source.customerProfileId),
      eq(schema.debts.direction, "receivable"), eq(schema.debts.currency, "IQD"),
      inArray(schema.debts.status, [...RECEIVABLE_ACCOUNT_STATUSES]),
    )).for("update");
    const matches = candidates.filter((debt: DebtRow) => debt.storeId === input.storeId && debt.customerProfileId === input.source.customerProfileId && debt.direction === "receivable" && debt.currency === "IQD" && RECEIVABLE_ACCOUNT_STATUSES.includes(debt.status as any));
    if (matches.length > 1) {
      const primary = customerWorkflowEnabled() ? await approvedPrimary(tx, input.storeId, input.source.customerProfileId, "IQD", matches.map((row: DebtRow) => row.id)) : null;
      const chosen = primary && matches.find((row: DebtRow) => row.id === primary);
      if (chosen) return chosen;
      throw new TRPCError({ code: "CONFLICT", message: "للعميل أكثر من حساب دين متوافق؛ اختر حساباً محدداً" });
    }
    return matches[0] || null;
  }
  const canonicalPhone = normalizeDebtPhone(input.source.customerPhone);
  const protectedWorkflow = customerWorkflowEnabled();
  if (!protectedWorkflow) {
    if (!canonicalPhone) return null;
  }

  // Lock all eligible same-store candidates before normalized comparison. An
  // exact raw-phone fast path would overlook a second row whose punctuation
  // differs but whose normalized phone is the same, and would merge into an
  // arbitrary account. A name-only fallback is intentionally never performed.
  const candidates = await tx
    .select()
    .from(schema.debts)
    .where(
      and(
        eq(schema.debts.storeId, input.storeId),
        eq(schema.debts.direction, "receivable"),
        eq(schema.debts.currency, "IQD"),
        customerDirectoryEnabled() ? isNull(schema.debts.customerProfileId) : undefined,
        inArray(schema.debts.status, [...RECEIVABLE_ACCOUNT_STATUSES])
      )
    )
    .for("update");
  if (protectedWorkflow) return resolveUnlinkedReceivable<DebtRow>(input.source, candidates);
  const normalizedMatches = candidates.filter(
    (debt: DebtRow) => !debt.customerProfileId && normalizeDebtPhone(debt.customerPhone) === canonicalPhone
  );
  if (normalizedMatches.length !== 1) return null;
  return normalizedMatches[0];
}

export async function resolveReceivableDebtAccount(
  tx: any,
  input: {
    storeId: string;
    existingDebtId?: string | null;
    source: { customerName: string; customerPhone?: string | null; customerProfileId?: string | null };
  }
): Promise<DebtAccount | null> {
  if (input.existingDebtId) {
    return lockSelectedReceivableDebtAccount(tx, {
      storeId: input.storeId,
      debtId: input.existingDebtId,
      source: input.source,
    });
  }
  return findAndLockAutomaticReceivableDebtAccount(tx, input);
}

/**
 * Adds a source-backed increase to an already locked debt. If this is an old
 * record with no movement evidence, its pre-increase total is captured once
 * as an undated opening seed. No historical movement is invented or backfilled.
 */
export async function appendDebtIncrease(
  tx: any,
  input: {
    storeId: string;
    debt: DebtAccount;
    amountMinor: bigint;
    transactionId?: string;
    transactionDate: string;
    description: string;
    notes?: string | null;
    source?: DebtSource;
    captureLegacyOpening?: boolean;
  }
) {
  assertCustomerProfileWritable(input.debt);
  if (input.amountMinor <= 0n || input.amountMinor > DEBT_AMOUNT_MAX_MINOR) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "مبلغ زيادة الدين غير صالح",
    });
  }
  // A locking existence read sees the latest committed ledger even when an
  // earlier period/permission query established a Repeatable Read snapshot.
  const [previousMovement] = await tx
    .select({ id: schema.debtTransactions.id })
    .from(schema.debtTransactions)
    .where(eq(schema.debtTransactions.debtId, input.debt.id))
    .limit(1)
    .for("update");
  const currentTotalMinor = decimalStringToMinor(
    input.debt.totalAmount,
    "إجمالي الدين المسجل"
  );
  const currentPaidMinor = decimalStringToMinor(
    input.debt.paidAmount,
    "مدفوع الدين المسجل"
  );
  const newTotalMinor = currentTotalMinor + input.amountMinor;
  assertDebtTotalWithinColumn(newTotalMinor);
  const newRemainingMinor =
    newTotalMinor > currentPaidMinor ? newTotalMinor - currentPaidMinor : 0n;
  const captureLegacyOpening =
    input.captureLegacyOpening !== false &&
    (input.debt.legacyOpeningTotalAmount === null ||
    input.debt.legacyOpeningTotalAmount === undefined
      ? !previousMovement
      : false);
  const transactionId = input.transactionId || `dtx-${nanoid(10)}`;

  await tx.insert(schema.debtTransactions).values({
    id: transactionId,
    debtId: input.debt.id,
    type: "purchase",
    amount: minorToDecimal(input.amountMinor),
    description: input.description,
    transactionDate: input.transactionDate,
    saleId: input.source?.saleId || null,
    externalMaintenanceId: input.source?.externalMaintenanceId || null,
    notes: input.notes || null,
  });
  await tx
    .update(schema.debts)
    .set({
      totalAmount: minorToDecimal(newTotalMinor),
      remainingAmount: minorToDecimal(newRemainingMinor),
      status: newRemainingMinor > 0n ? "active" : "paid",
      ...(captureLegacyOpening
        ? { legacyOpeningTotalAmount: minorToDecimal(currentTotalMinor) }
        : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.debts.id, input.debt.id),
        eq(schema.debts.storeId, input.storeId)
      )
    );

  return {
    id: transactionId,
    newTotalMinor,
    newRemainingMinor,
    capturedLegacyOpening: captureLegacyOpening,
  };
}

/** Creates a fresh account and its first source movement without an opening seed. */
export async function createReceivableDebtAccountWithIncrease(
  tx: any,
  input: {
    storeId: string;
    userId: string;
    customerName: string;
    customerPhone?: string | null;
    customerProfileId?: string | null;
    description: string;
    notes?: string | null;
    amountMinor: bigint;
    transactionDate: string;
    transactionDescription: string;
    source?: DebtSource;
  }
) {
  assertCustomerSaleRollout(input);
  if (input.amountMinor <= 0n || input.amountMinor > DEBT_AMOUNT_MAX_MINOR) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "مبلغ زيادة الدين غير صالح",
    });
  }
  const debtId = `debt-${nanoid(10)}`;
  await tx.insert(schema.debts).values({
    id: debtId,
    storeId: input.storeId,
    userId: input.userId,
    customerName: input.customerName,
    customerPhone: input.customerPhone || null,
    ...(input.customerProfileId ? { customerProfileId: input.customerProfileId } : {}),
    description: input.description,
    direction: "receivable",
    currency: "IQD",
    totalAmount: minorToDecimal(input.amountMinor),
    paidAmount: "0.00",
    remainingAmount: minorToDecimal(input.amountMinor),
    status: "active",
    notes: input.notes || null,
  });
  const increase = await appendDebtIncrease(tx, {
    storeId: input.storeId,
    debt: {
      id: debtId,
      storeId: input.storeId,
      customerName: input.customerName,
      customerPhone: input.customerPhone || null,
      customerProfileId: input.customerProfileId || null,
      totalAmount: "0.00",
      paidAmount: "0.00",
      legacyOpeningTotalAmount: null,
    },
    amountMinor: input.amountMinor,
    transactionDate: input.transactionDate,
    description: input.transactionDescription,
    notes: input.notes || null,
    source: input.source,
    captureLegacyOpening: false,
  });
  return { debtId, ...increase };
}
