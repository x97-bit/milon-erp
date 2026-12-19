import { TRPCError } from "@trpc/server";
import { createHash } from "node:crypto";
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { attendanceFullDayApprovals } from "../../drizzle/attendanceFullDayApprovalsSchema";
import type {
  AdministrativeAttendanceDay,
  AdministrativeFullDayApproval,
} from "../../shared/attendance/fullDayApproval";
import type { DayResult } from "../../shared/attendance/engine/day";
import { db } from "../db";

const ID_MAX_LENGTH = 64;
const USER_ID_MAX_LENGTH = 255;
const REASON_MAX_LENGTH = 1000;
const ORIGINAL_STATE_MAX_LENGTH = 4096;
const FINGERPRINT_RE = /^[a-f0-9]{64}$/;

/** Accepted-punch fields needed to verify a decision without exposing biometric data. */
export type RawAcceptedPunchForFullDayApproval = {
  id: string;
  kind: string;
  serverTime: number;
  workDate?: string;
  /** Optional because callers normally query only accepted punches. */
  status?: string;
};

type AcceptedIn = {
  id: string;
  serverTime: number;
  workDate?: string;
};

export type AcceptedInApprovalAnchors = {
  firstAcceptedInPunchId: string;
  lastAcceptedInPunchId: string;
  acceptedInFingerprint: string;
  firstAcceptedInServerTime: number;
  lastAcceptedInServerTime: number;
  acceptedInCount: number;
};

export type VerifiedFullDayApproval = Pick<
  AdministrativeFullDayApproval,
  | "id"
  | "storeId"
  | "employeeId"
  | "workDate"
  | "firstAcceptedInPunchId"
  | "lastAcceptedInPunchId"
  | "acceptedInFingerprint"
  | "reason"
  | "approvedByUserId"
  | "approvedAt"
> & AcceptedInApprovalAnchors;

type OriginalStateV1 = {
  version: 1;
  decision: "full_day_and_late_waiver";
  storeId: string;
  employeeId: string;
  workDate: string;
  firstAcceptedInPunchId: string;
  lastAcceptedInPunchId: string;
  acceptedInFingerprint: string;
  waiveHalfDay: true;
  waiveLate: true;
};

function precondition(message: string): never {
  throw new TRPCError({ code: "PRECONDITION_FAILED", message });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function canonicalDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

function requiredTrimmedString(value: unknown, maxLength: number, field: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength || value.trim() !== value) {
    precondition(`سجل اعتماد اليوم الكامل غير صالح: ${field}`);
  }
  return value;
}

function requiredEpochMs(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    precondition(`سجل اعتماد اليوم الكامل غير صالح: ${field}`);
  }
  return value;
}

/**
 * Normalizes only accepted punch rows. A rejected row, when supplied, is not
 * attendance evidence and therefore cannot invalidate an accepted-IN decision.
 * Any malformed row presented as accepted fails closed instead of being ignored.
 */
function acceptedInTimeline(rawAcceptedPunches: readonly RawAcceptedPunchForFullDayApproval[]): AcceptedIn[] {
  if (!Array.isArray(rawAcceptedPunches)) {
    precondition("تعذر التحقق من بصمات الحضور المعتمدة");
  }
  const acceptedIns: AcceptedIn[] = [];
  const seenIds = new Set<string>();
  for (const raw of rawAcceptedPunches) {
    if (!isPlainRecord(raw)) {
      precondition("تعذر التحقق من بصمات الحضور المعتمدة");
    }
    // Some callers pass all raw punches. Explicit rejected rows are deliberately
    // outside the accepted-evidence timeline; absent status means the caller has
    // already selected accepted rows (as the service query does). An unexpected
    // status is malformed evidence and must fail closed rather than be discarded.
    if (raw.status === "rejected") continue;
    if (raw.status !== undefined && raw.status !== "accepted") {
      precondition("تعذر التحقق من حالة بصمة الحضور");
    }
    const id = requiredTrimmedString(raw.id, ID_MAX_LENGTH, "punch id");
    if (seenIds.has(id)) precondition("تعذر التحقق من بصمات حضور مكررة");
    seenIds.add(id);
    if (raw.kind !== "in" && raw.kind !== "out") {
      precondition("تعذر التحقق من نوع بصمة الحضور");
    }
    const serverTime = requiredEpochMs(raw.serverTime, "punch server time");
    if (raw.workDate !== undefined && !canonicalDate(raw.workDate)) {
      precondition("تعذر التحقق من تاريخ بصمة الحضور");
    }
    if (raw.kind === "in") acceptedIns.push({ id, serverTime, workDate: raw.workDate });
  }
  return acceptedIns.sort((a, b) => a.serverTime - b.serverTime || a.id.localeCompare(b.id));
}

/**
 * Stable SHA-256 evidence fingerprint of every accepted IN id and server time.
 * OUT punches are intentionally excluded so a later legitimate checkout does
 * not invalidate the manager's full-day / late-waiver decision.
 */
export function fingerprintAcceptedIns(rawAcceptedPunches: readonly RawAcceptedPunchForFullDayApproval[]): string {
  const acceptedIns = acceptedInTimeline(rawAcceptedPunches);
  const canonical = [
    "attendance-full-day-approval:v1",
    String(acceptedIns.length),
    ...acceptedIns.map(punch => `${punch.id}\t${punch.serverTime}`),
  ].join("\n");
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/** Derive the persisted anchors and matching fingerprint from the accepted-IN evidence. */
export function acceptedInApprovalAnchors(
  rawAcceptedPunches: readonly RawAcceptedPunchForFullDayApproval[]
): AcceptedInApprovalAnchors {
  const acceptedIns = acceptedInTimeline(rawAcceptedPunches);
  const first = acceptedIns[0];
  const last = acceptedIns[acceptedIns.length - 1];
  if (!first || !last) {
    precondition("يلزم وجود بصمة حضور مقبولة لاعتماد اليوم الكامل");
  }
  return {
    firstAcceptedInPunchId: first.id,
    lastAcceptedInPunchId: last.id,
    acceptedInFingerprint: fingerprintAcceptedIns(rawAcceptedPunches),
    firstAcceptedInServerTime: first.serverTime,
    lastAcceptedInServerTime: last.serverTime,
    acceptedInCount: acceptedIns.length,
  };
}

/**
 * Builds the exact immutable v1 snapshot required by validateFullDayApproval.
 * Writers must persist the returned string unchanged with the matching anchors
 * from acceptedInApprovalAnchors; do not hand-write an arbitrary marker.
 */
export function buildOriginalStateJson(params: {
  storeId: string;
  employeeId: string;
  workDate: string;
  rawAcceptedPunches: readonly RawAcceptedPunchForFullDayApproval[];
}): string {
  const storeId = requiredTrimmedString(params.storeId, ID_MAX_LENGTH, "store id");
  const employeeId = requiredTrimmedString(params.employeeId, ID_MAX_LENGTH, "employee id");
  if (!canonicalDate(params.workDate)) precondition("سجل اعتماد اليوم الكامل غير صالح: work date");
  const anchors = acceptedInApprovalAnchors(params.rawAcceptedPunches);
  const original: OriginalStateV1 = {
    version: 1,
    decision: "full_day_and_late_waiver",
    storeId,
    employeeId,
    workDate: params.workDate,
    firstAcceptedInPunchId: anchors.firstAcceptedInPunchId,
    lastAcceptedInPunchId: anchors.lastAcceptedInPunchId,
    acceptedInFingerprint: anchors.acceptedInFingerprint,
    waiveHalfDay: true,
    waiveLate: true,
  };
  return JSON.stringify(original);
}

function parseOriginalStateJson(value: unknown): OriginalStateV1 {
  const json = requiredTrimmedString(value, ORIGINAL_STATE_MAX_LENGTH, "original state");
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    precondition("سجل اعتماد اليوم الكامل يحتوي دليلاً أصلياً غير صالح");
  }
  if (!isPlainRecord(parsed)) precondition("سجل اعتماد اليوم الكامل يحتوي دليلاً أصلياً غير صالح");
  const expectedKeys = [
    "acceptedInFingerprint",
    "decision",
    "employeeId",
    "firstAcceptedInPunchId",
    "lastAcceptedInPunchId",
    "storeId",
    "version",
    "waiveHalfDay",
    "waiveLate",
    "workDate",
  ];
  const actualKeys = Object.keys(parsed).sort();
  if (actualKeys.length !== expectedKeys.length || actualKeys.some((key, index) => key !== expectedKeys[index])) {
    precondition("سجل اعتماد اليوم الكامل يحتوي دليلاً أصلياً غير صالح");
  }
  if (
    parsed.version !== 1 ||
    parsed.decision !== "full_day_and_late_waiver" ||
    parsed.waiveHalfDay !== true ||
    parsed.waiveLate !== true ||
    !canonicalDate(parsed.workDate) ||
    !FINGERPRINT_RE.test(String(parsed.acceptedInFingerprint))
  ) {
    precondition("سجل اعتماد اليوم الكامل يحتوي دليلاً أصلياً غير صالح");
  }
  return {
    version: 1,
    decision: "full_day_and_late_waiver",
    storeId: requiredTrimmedString(parsed.storeId, ID_MAX_LENGTH, "original store id"),
    employeeId: requiredTrimmedString(parsed.employeeId, ID_MAX_LENGTH, "original employee id"),
    workDate: parsed.workDate,
    firstAcceptedInPunchId: requiredTrimmedString(parsed.firstAcceptedInPunchId, ID_MAX_LENGTH, "original first IN"),
    lastAcceptedInPunchId: requiredTrimmedString(parsed.lastAcceptedInPunchId, ID_MAX_LENGTH, "original last IN"),
    acceptedInFingerprint: String(parsed.acceptedInFingerprint),
    waiveHalfDay: true,
    waiveLate: true,
  };
}

/**
 * Verify a persisted approval against its scoped accepted-IN evidence. Any bad
 * scope, malformed snapshot, changed IN, or changed fingerprint is a hard
 * PRECONDITION_FAILED error; it is never silently treated as no approval.
 */
export function validateFullDayApproval(params: {
  approval: unknown;
  rawAcceptedPunches: readonly RawAcceptedPunchForFullDayApproval[];
  storeId: string;
  employeeId: string;
  workDate: string;
}): VerifiedFullDayApproval {
  const storeId = requiredTrimmedString(params.storeId, ID_MAX_LENGTH, "requested store id");
  const employeeId = requiredTrimmedString(params.employeeId, ID_MAX_LENGTH, "requested employee id");
  if (!canonicalDate(params.workDate)) precondition("سجل اعتماد اليوم الكامل غير صالح: requested work date");
  if (!isPlainRecord(params.approval)) precondition("سجل اعتماد اليوم الكامل غير صالح");
  const approval = params.approval;
  const snapshot = parseOriginalStateJson(approval.originalStateJson);
  const normalized: AdministrativeFullDayApproval = {
    id: requiredTrimmedString(approval.id, ID_MAX_LENGTH, "id"),
    storeId: requiredTrimmedString(approval.storeId, ID_MAX_LENGTH, "store id"),
    employeeId: requiredTrimmedString(approval.employeeId, ID_MAX_LENGTH, "employee id"),
    workDate: typeof approval.workDate === "string" && canonicalDate(approval.workDate)
      ? approval.workDate
      : precondition("سجل اعتماد اليوم الكامل غير صالح: work date"),
    firstAcceptedInPunchId: requiredTrimmedString(approval.firstAcceptedInPunchId, ID_MAX_LENGTH, "first IN"),
    lastAcceptedInPunchId: requiredTrimmedString(approval.lastAcceptedInPunchId, ID_MAX_LENGTH, "last IN"),
    acceptedInFingerprint: requiredTrimmedString(approval.acceptedInFingerprint, 64, "IN fingerprint"),
    reason: requiredTrimmedString(approval.reason, REASON_MAX_LENGTH, "reason"),
    approvedByUserId: requiredTrimmedString(approval.approvedByUserId, USER_ID_MAX_LENGTH, "approved by"),
    approvedAt: requiredEpochMs(approval.approvedAt, "approved at"),
    originalStateJson: requiredTrimmedString(approval.originalStateJson, ORIGINAL_STATE_MAX_LENGTH, "original state"),
  };
  if (!FINGERPRINT_RE.test(normalized.acceptedInFingerprint)) {
    precondition("سجل اعتماد اليوم الكامل غير صالح: IN fingerprint");
  }
  if (
    normalized.storeId !== storeId ||
    normalized.employeeId !== employeeId ||
    normalized.workDate !== params.workDate
  ) {
    precondition("اعتماد اليوم الكامل خارج نطاق المتجر أو الموظف أو التاريخ المطلوب");
  }

  const anchors = acceptedInApprovalAnchors(params.rawAcceptedPunches);
  const allInAreForWorkDate = acceptedInTimeline(params.rawAcceptedPunches)
    .every(punch => punch.workDate === undefined || punch.workDate === params.workDate);
  if (!allInAreForWorkDate) {
    precondition("بصمات اعتماد اليوم الكامل لا تطابق تاريخ الدوام");
  }
  if (
    normalized.firstAcceptedInPunchId !== anchors.firstAcceptedInPunchId ||
    normalized.lastAcceptedInPunchId !== anchors.lastAcceptedInPunchId ||
    normalized.acceptedInFingerprint !== anchors.acceptedInFingerprint
  ) {
    precondition("اعتماد اليوم الكامل قديم أو لا يطابق بصمات الحضور المعتمدة");
  }
  if (
    snapshot.storeId !== normalized.storeId ||
    snapshot.employeeId !== normalized.employeeId ||
    snapshot.workDate !== normalized.workDate ||
    snapshot.firstAcceptedInPunchId !== normalized.firstAcceptedInPunchId ||
    snapshot.lastAcceptedInPunchId !== normalized.lastAcceptedInPunchId ||
    snapshot.acceptedInFingerprint !== normalized.acceptedInFingerprint
  ) {
    precondition("دليل اعتماد اليوم الكامل لا يطابق القرار المحفوظ");
  }
  return { ...normalized, ...anchors };
}

/**
 * Apply only the non-physical administrative waiver after computeDay. The raw
 * engine status (including missing_out), punch times, worked time, early leave,
 * overtime, and raw lateness remain untouched.
 */
export function applyVerifiedFullDayApproval(
  day: DayResult,
  approval: VerifiedFullDayApproval
): AdministrativeAttendanceDay {
  if (day.date !== approval.workDate || !day.isWorkingDay || day.firstIn === null) {
    precondition("لا يمكن تطبيق اعتماد يوم كامل خارج يوم عمل ذي بصمة حضور");
  }
  if (day.firstIn !== approval.firstAcceptedInServerTime) {
    precondition("مرساة بصمة الدخول الأولى لا تطابق نتيجة الدوام");
  }
  return {
    ...day,
    lateMinutes: 0,
    halfDayAbsence: false,
    administrativeFullDayApproval: {
      id: approval.id,
      reason: approval.reason,
      approvedAt: approval.approvedAt,
    },
  };
}

/**
 * One bounded, store- and employee-scoped approval query for a recomputation
 * range. Database failures intentionally propagate: a failed read must never
 * silently erase a real administrative decision from attendance processing.
 */
export async function loadFullDayApprovalsForRange(params: {
  storeId: string;
  employeeId: string;
  from: string;
  to: string;
}): Promise<AdministrativeFullDayApproval[]> {
  return db
    .select()
    .from(attendanceFullDayApprovals)
    .where(and(
      eq(attendanceFullDayApprovals.storeId, params.storeId),
      eq(attendanceFullDayApprovals.employeeId, params.employeeId),
      gte(attendanceFullDayApprovals.workDate, params.from),
      lte(attendanceFullDayApprovals.workDate, params.to),
    ))
    .orderBy(asc(attendanceFullDayApprovals.workDate));
}
