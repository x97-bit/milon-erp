import {
  hrPayrollAttendanceReportSchema,
  type HRPayrollAttendanceDay,
  type HRPayrollAttendanceReport,
  type HRPayrollAttendanceReportEmployee,
} from "@shared/hrPayrollAttendanceReport";
import { CAIRO_FONT_BASE64 } from "@/utils/cairoFont";
import { createExcelWorkbook, downloadExcelWorkbook, sanitizeSpreadsheetText } from "@/utils/excelWorkbook";

const TITLE_COLOR = "112B4F";
const HEADER_COLOR = "233F63";
const BORDER_COLOR = "CBD5E1";
const WHITE = "FFFFFF";
const IQD_FORMAT = "#,##0;(#,##0);-";
const USD_FORMAT = "#,##0.00;(#,##0.00);-";
const PDF_FONT = "Cairo";
const PDF_FONT_FILE = "Cairo-Bold.ttf";
const PDF_MARGIN = 14;
const PDF_BOTTOM = 14;
const PDF_CONTINUATION_TOP = 45;

const PDF_RGB = {
  navy: [17, 43, 79] as const,
  header: [35, 63, 99] as const,
  border: [203, 213, 225] as const,
  slate: [71, 85, 105] as const,
  pale: [241, 245, 249] as const,
  orange: [234, 88, 12] as const,
  orangePale: [255, 247, 237] as const,
  red: [185, 28, 28] as const,
  ink: [17, 24, 39] as const,
};

type NativePdf = import("jspdf").jsPDF;
type AutoTable = (document: NativePdf, options: Record<string, unknown>) => void;
type CellDirection = "rtl" | "ltr";

type PdfCell = {
  value: string;
  direction?: CellDirection;
  align?: "right" | "left" | "center";
  color?: readonly number[];
  /** Values such as ISO-formatted dates must never split across table lines. */
  noWrap?: boolean;
};

type DailyDeductionEvidence = {
  verification: "verified_snapshot" | "current_rules_estimate" | "unavailable";
  basis: "saved_snapshot" | "current_rules" | "none";
  provisional: boolean;
  policyVersion: "missing_out_review_v2" | "legacy_missing_out_half_day_v1" | "unavailable";
  historical: boolean;
  review: { required: boolean; reason: "missing_checkout" | null };
  currency: "IQD" | "USD" | null;
  method: { monthlyRounding: string; allocation: string };
  scheduled: { start: string | null; end: string | null; nightShift: boolean | null } | null;
  actual: { in: string | null; out: string | null } | null;
  late: {
    rawMinutes: number | null;
    engineChargeableMinutes?: number | null;
    chargeableMinutes: number | null;
    graceMinutes: number | null;
    lateCountMode: "after_grace" | "from_start" | null;
    perMinuteRate: number | null;
  } | null;
  absence: {
    units: number | null;
    dailyRate: number | null;
    absentDeductionDays: number | null;
    reason: string | null;
  } | null;
  components: { absence: number | null; late: number | null; earlyLeave: number | null; total: number | null };
  componentReasons: { absence: string; late: string; earlyLeave: string };
  totalAmount: number | null;
  reason: string;
};

type DayWithDailyEvidence = HRPayrollAttendanceDay & { deduction?: unknown };

export class HRPayrollAttendanceReportExportError extends Error {
  constructor(
    public readonly code:
      | "HR_REPORT_EXPORT_UNAVAILABLE"
      | "HR_REPORT_INVALID"
      | "HR_REPORT_EMPLOYEE_NOT_FOUND"
      | "HR_REPORT_SCOPED_RESPONSE_INVALID"
      | "HR_REPORT_PDF_LOGO_UNAVAILABLE"
      | "HR_REPORT_PDF_RENDER_EMPTY"
      // Kept for callers compiled against the capture implementation. Native PDFs do not use canvases.
      | "HR_REPORT_PDF_PAGE_OVERFLOW"
      | "HR_REPORT_PDF_CANVAS_INVALID",
  ) {
    super(code);
    this.name = "HRPayrollAttendanceReportExportError";
  }
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function safeExcelText(value: unknown): string {
  return sanitizeSpreadsheetText(String(value ?? ""));
}

function formatDate(value: string): string {
  if (!value) return "—";
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "Asia/Baghdad",
    }).format(date);
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Baghdad",
    }).format(date);
}

function formatMoney(value: number, currency: "IQD" | "USD"): string {
  return currency === "USD"
    ? `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`
    : `${value.toLocaleString("en-US", { maximumFractionDigits: 0 })} IQD`;
}

function formatMinutes(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  return hours > 0 ? `${hours} س ${minutes} د` : `${minutes} د`;
}

function minutesForEvidence(value: number | null | undefined): string {
  return value === null || value === undefined ? "غير متاح" : `${value} دقيقة`;
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    draft: "مسودة",
    calculated: "محسوب",
    approved: "معتمد",
    confirmed: "معتمد للصرف",
    paid: "مدفوع",
    present: "حاضر",
    late: "متأخر",
    half_day: "نصف يوم",
    absent: "غياب محسوب",
    holiday: "عطلة",
    day_off: "إجازة معتمدة",
  };
  return labels[status] ?? status;
}

function dayStatusLabel(day: HRPayrollAttendanceDay, throughDate: string): string {
  if (day.date > throughDate) return "يوم مستقبلي / غير محتسب";
  if (day.administrativeInitialGrace) return day.checkInTime === null
    ? "سماح بداية العمل بموافقة الإدارة — لا توجد بصمة حضور"
    : day.status;
  if (day.administrativeFullDayApproval) return "حاضر كامل بموافقة إدارية — انصراف غير مسجل";
  if (day.missingCheckout) return "انصراف غير مسجل — يحتاج معالجة";
  return statusLabel(day.status);
}

function missingCheckoutLateAmountLabel(evidence: DailyDeductionEvidence | null): string {
  if (!evidence || evidence.components.late === null || !evidence.currency) {
    return "مبلغ تأخير الدخول غير متاح؛ لا يُفترض صفراً.";
  }
  const source = evidence.verification === "current_rules_estimate" ? "تقدير لتأخير الدخول فقط" : "قيمة محفوظة لتأخير الدخول فقط";
  return `${source}: ${formatMoney(evidence.components.late, evidence.currency)} — ليست تسوية نهائية ولا إثبات صرف.`;
}

function missingCheckoutReviewLabel(
  day: HRPayrollAttendanceDay,
  evidence: DailyDeductionEvidence | null
): string {
  if (day.administrativeInitialGrace) return evidence?.reason ||
    `سماح بداية العمل بموافقة الإدارة: ${day.administrativeInitialGrace.reason}؛ إعفاء خصومات الحضور فقط. الانصراف غير مسجل ويحتاج معالجة ولا يرفع السماح حاجز الاعتماد أو الصرف.`;
  if (day.administrativeFullDayApproval) {
    return evidence?.reason
      || "اعتماد يوم كامل وإعفاء التأخير بموافقة إدارية؛ الانصراف غير مسجل ويبقى بحاجة إلى معالجة.";
  }
  return `انصراف غير مسجل — يحتاج معالجة. لا غياب أو نصف يوم تلقائياً، ولا انصراف مبكر أو إضافي مفترض. ${missingCheckoutLateAmountLabel(evidence)}`;
}

function hasHistoricalVerifiedEvidence(evidence: DailyDeductionEvidence | null): boolean {
  return evidence?.historical === true
    && evidence.verification === "verified_snapshot"
    && evidence.policyVersion === "legacy_missing_out_half_day_v1";
}

function needsCurrentMissingCheckoutReview(
  day: HRPayrollAttendanceDay,
  evidence: DailyDeductionEvidence | null
): boolean {
  return day.missingCheckout
    && !hasHistoricalVerifiedEvidence(evidence)
    && evidence?.policyVersion === "missing_out_review_v2"
    && evidence.review.required === true;
}

function payrollStatusMessage(employee: HRPayrollAttendanceReportEmployee, report: HRPayrollAttendanceReport): string | null {
  if (!employee.payroll) return "لا يوجد كشف راتب مخزن لهذه الفترة؛ لا تُحتسب الأجور داخل التقرير.";
  if (employee.payroll.locked) return "كشف الراتب مقفل؛ الحضور المعروض حالي حتى تاريخ التقرير ولا يعيد تعديل المبلغ المقفل.";
  const payrollUpdated = new Date(employee.payroll.updatedAt).getTime();
  const reportIssued = new Date(report.generatedAt).getTime();
  if (Number.isFinite(payrollUpdated) && Number.isFinite(reportIssued) && payrollUpdated < reportIssued) {
    return "قد تكون بيانات الحضور أحدث من آخر تحديث كشف الراتب؛ المبالغ المعروضة هي القيم المخزنة فقط.";
  }
  return null;
}

function storedOvertimePolicyLabel(employee: HRPayrollAttendanceReportEmployee): string | null {
  if (!employee.payroll || employee.storeOvertimePayPolicy?.enabled !== false) return null;
  return `ساعات الإضافي مسجلة دون أجر اعتباراً من ${employee.storeOvertimePayPolicy.effectiveFrom} — دليل سياسة محفوظ؛ أجر الإضافي المخزن فقط: ${formatMoney(employee.payroll.overtime, employee.currency)}.`;
}

function reportInvalid(): never {
  throw new HRPayrollAttendanceReportExportError("HR_REPORT_INVALID");
}

function assertNonNegativeSafeInteger(value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) reportInvalid();
}

/**
 * The shared Zod contract verifies the stable fields. This second guard deliberately
 * applies server-equivalent non-negative integer rules before any export formatting,
 * so bad monetary or attendance values cannot be silently rendered as zero.
 */
function assertExportableReport(value: unknown): asserts value is HRPayrollAttendanceReport {
  const parsed = hrPayrollAttendanceReportSchema.safeParse(value);
  if (!parsed.success) reportInvalid();
  const report = parsed.data;
  report.totalsByCurrency.forEach((total) => {
    assertNonNegativeSafeInteger(total.net);
    if (total.employeeCount !== undefined) assertNonNegativeSafeInteger(total.employeeCount);
  });
  report.employees.forEach((employee) => {
    const summary = employee.attendance.summary;
    [summary.presentDays, summary.absentDays, summary.lateMinutes, summary.earlyLeaveMinutes, summary.overtimeMinutes, summary.workedMinutes, summary.missingCheckoutDays].forEach(assertNonNegativeSafeInteger);
    employee.attendance.days.forEach((day) => {
      [day.workedMinutes, day.lateMinutes, day.earlyLeaveMinutes, day.overtimeMinutes].forEach((minutes) => {
        if (minutes !== null) assertNonNegativeSafeInteger(minutes);
      });
    });
    if (employee.payroll) {
      [employee.payroll.base, employee.payroll.overtime, employee.payroll.bonuses, employee.payroll.deductions, employee.payroll.advances, employee.payroll.net].forEach(assertNonNegativeSafeInteger);
    }
  });
}

/**
 * A request for one employee must arrive as the server-scoped response. Never filter
 * an all-employee response in the browser and never manufacture totals client-side.
 */
function scopedReportForExport(report: HRPayrollAttendanceReport, employeeId?: string): HRPayrollAttendanceReport {
  if (!employeeId) return report;
  const employees = report.employees.filter((employee) => employee.id === employeeId);
  if (!employees.length) throw new HRPayrollAttendanceReportExportError("HR_REPORT_EMPLOYEE_NOT_FOUND");
  if (employees.length !== 1 || report.employees.length !== 1) {
    throw new HRPayrollAttendanceReportExportError("HR_REPORT_SCOPED_RESPONSE_INVALID");
  }
  const employee = employees[0];
  const totals = report.totalsByCurrency;
  if (!employee.payroll) {
    if (totals.length !== 0) throw new HRPayrollAttendanceReportExportError("HR_REPORT_SCOPED_RESPONSE_INVALID");
  } else if (
    totals.length !== 1
    || totals[0].currency !== employee.currency
    || totals[0].net !== employee.payroll.net
    || totals[0].employeeCount !== 1
  ) {
    throw new HRPayrollAttendanceReportExportError("HR_REPORT_SCOPED_RESPONSE_INVALID");
  }
  return report;
}

function requireBrowser(): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new HRPayrollAttendanceReportExportError("HR_REPORT_EXPORT_UNAVAILABLE");
  }
}

function isNonNegativeSafeIntegerOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function optionalTimeBlock(value: unknown, keys: readonly string[]): Record<string, string | boolean | null> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const output: Record<string, string | boolean | null> = {};
  for (const key of keys) {
    const field = record[key];
    if (field !== null && typeof field !== "string" && typeof field !== "boolean") return null;
    output[key] = field ?? null;
  }
  return output;
}

/**
 * Read the additive daily-evidence contract fail-closed. This adapter intentionally
 * does not calculate, round, allocate, convert, or reconcile an amount. If a newer
 * server has not supplied a complete safe explanation, the report says so instead of
 * inventing a historical deduction.
 */
function dayDeductionEvidence(day: HRPayrollAttendanceDay): DailyDeductionEvidence | null {
  const candidate = (day as DayWithDailyEvidence).deduction;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
  const record = candidate as Record<string, unknown>;
  if (record.kind !== "attendance_deduction_evidence_v1") return null;
  const verification = record.verification;
  if (verification !== "verified_snapshot" && verification !== "current_rules_estimate" && verification !== "unavailable") return null;
  const basis = record.basis;
  if (basis !== "saved_snapshot" && basis !== "current_rules" && basis !== "none") return null;
  if (typeof record.provisional !== "boolean" || !record.method || typeof record.method !== "object" || Array.isArray(record.method)) return null;
  const policyVersion = record.policyVersion;
  if (policyVersion !== "missing_out_review_v2" && policyVersion !== "legacy_missing_out_half_day_v1" && policyVersion !== "unavailable") return null;
  if (typeof record.historical !== "boolean" || !record.review || typeof record.review !== "object" || Array.isArray(record.review)) return null;
  const review = record.review as Record<string, unknown>;
  if (typeof review.required !== "boolean" || (review.reason !== "missing_checkout" && review.reason !== null)) return null;
  const method = record.method as Record<string, unknown>;
  if (typeof method.monthlyRounding !== "string" || typeof method.allocation !== "string" || typeof record.reason !== "string") return null;
  const currency = record.currency;
  if (currency !== "IQD" && currency !== "USD" && currency !== null) return null;
  const componentsSource = record.components;
  const componentReasonsSource = record.componentReasons;
  if (!componentsSource || typeof componentsSource !== "object" || Array.isArray(componentsSource)) return null;
  if (!componentReasonsSource || typeof componentReasonsSource !== "object" || Array.isArray(componentReasonsSource)) return null;
  const components = componentsSource as Record<string, unknown>;
  const componentReasons = componentReasonsSource as Record<string, unknown>;
  const fields = [components.absence, components.late, components.earlyLeave, components.total, record.totalAmount];
  if (!fields.every(isNonNegativeSafeIntegerOrNull)) return null;
  if (![componentReasons.absence, componentReasons.late, componentReasons.earlyLeave].every((reason) => typeof reason === "string")) return null;

  const scheduledRecord = optionalTimeBlock(record.scheduled, ["start", "end", "nightShift"]);
  const actualRecord = optionalTimeBlock(record.actual, ["in", "out"]);
  const lateRecord = record.late;
  const absenceRecord = record.absence;
  if (lateRecord !== null && lateRecord !== undefined && (typeof lateRecord !== "object" || Array.isArray(lateRecord))) return null;
  if (absenceRecord !== null && absenceRecord !== undefined && (typeof absenceRecord !== "object" || Array.isArray(absenceRecord))) return null;
  const late = lateRecord ? lateRecord as Record<string, unknown> : null;
  const absence = absenceRecord ? absenceRecord as Record<string, unknown> : null;
  if (late && ![late.rawMinutes, late.chargeableMinutes, late.graceMinutes, late.perMinuteRate].every(isNonNegativeSafeIntegerOrNull)) return null;
  if (late && late.engineChargeableMinutes !== undefined && !isNonNegativeSafeIntegerOrNull(late.engineChargeableMinutes)) return null;
  if (late && late.lateCountMode !== "after_grace" && late.lateCountMode !== "from_start" && late.lateCountMode !== null) return null;
  if (absence && ![absence.units, absence.dailyRate, absence.absentDeductionDays].every((value) => value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0))) return null;
  if (absence && absence.reason !== null && typeof absence.reason !== "string") return null;
  if (verification === "unavailable" && (record.totalAmount !== null || components.total !== null || components.absence !== null || components.late !== null || components.earlyLeave !== null)) return null;
  if (verification !== "unavailable" && (!currency || record.totalAmount === null || components.total === null)) return null;

  return {
    verification,
    basis,
    provisional: record.provisional,
    policyVersion,
    historical: record.historical,
    review: {
      required: review.required,
      reason: review.reason as "missing_checkout" | null,
    },
    currency,
    method: { monthlyRounding: method.monthlyRounding, allocation: method.allocation },
    scheduled: scheduledRecord ? {
      start: optionalText(scheduledRecord.start),
      end: optionalText(scheduledRecord.end),
      nightShift: typeof scheduledRecord.nightShift === "boolean" ? scheduledRecord.nightShift : null,
    } : null,
    actual: actualRecord ? { in: optionalText(actualRecord.in), out: optionalText(actualRecord.out) } : null,
    late: late ? {
      rawMinutes: late.rawMinutes as number | null,
      engineChargeableMinutes: late.engineChargeableMinutes as number | null | undefined,
      chargeableMinutes: late.chargeableMinutes as number | null,
      graceMinutes: late.graceMinutes as number | null,
      lateCountMode: late.lateCountMode as "after_grace" | "from_start" | null,
      perMinuteRate: late.perMinuteRate as number | null,
    } : null,
    absence: absence ? {
      units: absence.units as number | null,
      dailyRate: absence.dailyRate as number | null,
      absentDeductionDays: absence.absentDeductionDays as number | null,
      reason: optionalText(absence.reason),
    } : null,
    components: {
      absence: components.absence as number | null,
      late: components.late as number | null,
      earlyLeave: components.earlyLeave as number | null,
      total: components.total as number | null,
    },
    componentReasons: {
      absence: componentReasons.absence as string,
      late: componentReasons.late as string,
      earlyLeave: componentReasons.earlyLeave as string,
    },
    totalAmount: record.totalAmount as number | null,
    reason: record.reason,
  };
}

function evidenceLabel(evidence: DailyDeductionEvidence): string {
  if (hasHistoricalVerifiedEvidence(evidence)) return "دليل مالي تاريخي محفوظ — سياسة سابقة (v1)";
  if (evidence.verification === "verified_snapshot") return "مبلغ موثق مع لقطة كشف محفوظة";
  if (evidence.verification === "current_rules_estimate") return "تقدير بالقواعد الحالية — لا يثبت مبلغاً خُصم تاريخياً";
  return "تفصيل مبلغ غير متاح بأمان";
}

function evidenceBasisLabel(evidence: DailyDeductionEvidence): string {
  if (evidence.basis === "saved_snapshot") return "الأساس: لقطة كشف محفوظة";
  if (evidence.basis === "current_rules") return "الأساس: القواعد الحالية";
  return "الأساس: غير متاح";
}

function lateEvidenceLabel(day: HRPayrollAttendanceDay, evidence: DailyDeductionEvidence | null): string {
  if (!evidence?.late) return `تأخير: ${minutesForEvidence(day.lateMinutes)}`;
  const mode = evidence.late.lateCountMode === "after_grace" ? "بعد السماح" : evidence.late.lateCountMode === "from_start" ? "من بداية الدوام" : "أساس غير محدد";
  if (day.administrativeInitialGrace) return `خام: ${minutesForEvidence(evidence.late.rawMinutes)} | محرك: ${minutesForEvidence(evidence.late.engineChargeableMinutes ?? day.lateMinutes)} | لخصم التأخير: ${minutesForEvidence(evidence.late.chargeableMinutes)} | سماح: ${minutesForEvidence(evidence.late.graceMinutes)} | إعفاء أيام البداية`;
  return `خام: ${minutesForEvidence(evidence.late.rawMinutes)} | محتسب: ${minutesForEvidence(evidence.late.chargeableMinutes)} | سماح: ${minutesForEvidence(evidence.late.graceMinutes)} | ${mode}`;
}

function dailyEvidenceAmount(evidence: DailyDeductionEvidence | null): string {
  if (!evidence || evidence.totalAmount === null || !evidence.currency) return "—";
  const label = hasHistoricalVerifiedEvidence(evidence)
    ? "تاريخي محفوظ: "
    : evidence.verification === "current_rules_estimate"
      ? "تقديري: "
      : "موثق: ";
  return `${label}${formatMoney(evidence.totalAmount, evidence.currency)}`;
}

function dayFinancialAmountLabel(day: HRPayrollAttendanceDay, evidence: DailyDeductionEvidence | null): string {
  if (needsCurrentMissingCheckoutReview(day, evidence)) return "مراجعة مطلوبة — لا مبلغ نهائي";
  return dailyEvidenceAmount(evidence);
}

function scheduleLabel(evidence: DailyDeductionEvidence | null): string {
  if (!evidence?.scheduled) return "غير متاح";
  const times = `${compactTime(evidence.scheduled.start)} - ${compactTime(evidence.scheduled.end)}`;
  return evidence.scheduled.nightShift ? `${times} | وردية ليلية` : times;
}

function actualLabel(day: HRPayrollAttendanceDay, evidence: DailyDeductionEvidence | null): string {
  const actual = evidence?.actual;
  return `${compactTime(actual?.in ?? day.checkInTime)} - ${compactTime(actual?.out ?? day.checkOutTime)}`;
}

/** Time table columns are deliberately no-wrap; only a safe HH:mm token may enter them. */
function compactTime(value: string | null | undefined): string {
  return value?.match(/(?:[01]\d|2[0-3]):[0-5]\d/)?.[0] ?? "—";
}

function correctionBrief(day: HRPayrollAttendanceDay): string {
  if (!day.correction) return "";
  return " | تصحيح إداري";
}

/**
 * Keep source text logical and R2L disabled. jsPDF's preProcessText parser shapes
 * it once, which preserves mixed LTR numeric runs in the native text object.
 */
function nativeArabicText(logical: string): string {
  return logical;
}

/**
 * Cairo's compact embedded subset has the base Arabic glyphs and most joining
 * presentation forms, but omits several isolated forms. jsPDF's Arabic parser emits
 * those forms, which previously made letters such as ا / ر / د disappear. The mapping
 * below runs only after jsPDF's one shaping pass; it neither shapes nor reverses text.
 */
const CAIRO_MISSING_ARABIC_PRESENTATION_FORMS: Readonly<Record<string, string>> = {
  "\uFE80": "\u0621", "\uFE81": "\u0622", "\uFE83": "\u0623", "\uFE85": "\u0624", "\uFE87": "\u0625", "\uFE89": "\u0626",
  "\uFE8D": "\u0627", "\uFE8F": "\u0628", "\uFE93": "\u0629", "\uFE95": "\u062A", "\uFE99": "\u062B", "\uFE9D": "\u062C",
  "\uFEA1": "\u062D", "\uFEA5": "\u062E", "\uFEA9": "\u062F", "\uFEAB": "\u0630", "\uFEAD": "\u0631", "\uFEAF": "\u0632",
  "\uFEB1": "\u0633", "\uFEB5": "\u0634", "\uFEB9": "\u0635", "\uFEBD": "\u0636", "\uFEC1": "\u0637", "\uFEC5": "\u0638",
  "\uFEC9": "\u0639", "\uFECD": "\u063A", "\uFED1": "\u0641", "\uFED5": "\u0642", "\uFED9": "\u0643", "\uFEDD": "\u0644",
  "\uFEE1": "\u0645", "\uFEE5": "\u0646", "\uFEE9": "\u0647", "\uFEED": "\u0648", "\uFEEF": "\u0649", "\uFEF1": "\u064A",
};

function repairCairoArabicPresentationForms(value: string): string {
  return value.replace(/[\uFE80\uFE81\uFE83\uFE85\uFE87\uFE89\uFE8D\uFE8F\uFE93\uFE95\uFE99\uFE9D\uFEA1\uFEA5\uFEA9\uFEAB\uFEAD\uFEAF\uFEB1\uFEB5\uFEB9\uFEBD\uFEC1\uFEC5\uFEC9\uFECD\uFED1\uFED5\uFED9\uFEDD\uFEE1\uFEE5\uFEE9\uFEED\uFEEF\uFEF1]/g, (character) => CAIRO_MISSING_ARABIC_PRESENTATION_FORMS[character] ?? character);
}

function repairArabicPayload(value: unknown): unknown {
  if (typeof value === "string") return repairCairoArabicPresentationForms(value);
  if (Array.isArray(value)) return value.map(repairArabicPayload);
  return value;
}

function installCairoArabicFallback(document: NativePdf): void {
  const events = (document.internal as unknown as { events?: { subscribe?: (topic: string, listener: (payload: { text?: unknown }) => void) => string } }).events;
  events?.subscribe?.("preProcessText", (payload) => {
    // jsPDF registers its Arabic parser first. Touch only unsupported Cairo cmap forms.
    payload.text = repairArabicPayload(payload.text);
  });
}

function setPdfFont(document: NativePdf, size: number, color: readonly number[] = PDF_RGB.ink): void {
  document.setFont(PDF_FONT, "bold");
  document.setFontSize(size);
  document.setTextColor(color[0], color[1], color[2]);
  document.setR2L(false);
}

function pageSize(document: NativePdf): { width: number; height: number } {
  return { width: document.internal.pageSize.getWidth(), height: document.internal.pageSize.getHeight() };
}

function drawRtl(document: NativePdf, text: string, right: number, y: number, size = 11, color: readonly number[] = PDF_RGB.ink, align: "right" | "center" = "right"): void {
  setPdfFont(document, size, color);
  // jsPDF preprocesses Arabic before it resolves right alignment, then calculates
  // width through getStringUnitWidth which shapes the payload again. That second
  // parser pass has zero widths for Cairo's omitted isolated presentation forms;
  // the fallback below later substitutes visible base glyphs, making text overrun
  // its right boundary. Place one normal left-aligned text object from the exact
  // one-pass payload Cairo receives instead.
  const width = cairoArabicTextWidth(document, text);
  const x = align === "right" ? right - width : right - width / 2;
  document.text(nativeArabicText(text), x, y, { align: "left", baseline: "alphabetic" });
}

function drawLtr(document: NativePdf, text: string, x: number, y: number, size = 11, color: readonly number[] = PDF_RGB.ink, align: "left" | "center" | "right" = "left"): void {
  setPdfFont(document, size, color);
  document.text(text, x, y, { align, baseline: "alphabetic" });
}

function rtlLines(document: NativePdf, value: string, width: number, size: number): string[] {
  setPdfFont(document, size);
  if (!value) return ["—"];
  const lines: string[] = [];
  const paragraphs = value.split("\n");
  for (const paragraph of paragraphs) {
    if (!paragraph) {
      lines.push("");
      continue;
    }
    const tokens = paragraph.match(/\S+\s*|\s+/g) ?? [paragraph];
    let line = "";
    const pushLongToken = (token: string) => {
      let segment = "";
      for (const character of token) {
        const candidate = segment + character;
        if (segment && cairoArabicTextWidth(document, candidate) > width) {
          lines.push(segment);
          segment = character;
        } else {
          segment = candidate;
        }
      }
      line = segment;
    };
    for (const token of tokens) {
      const candidate = line + token;
      if (!line || cairoArabicTextWidth(document, candidate) <= width) {
        line = candidate;
      } else {
        lines.push(line.replace(/\s+$/, ""));
        if (cairoArabicTextWidth(document, token) > width) pushLongToken(token);
        else line = token.replace(/^\s+/, "");
      }
    }
    if (line || !lines.length) lines.push(line.replace(/\s+$/, ""));
  }
  return lines.length ? lines : ["—"];
}

function ltrLines(document: NativePdf, value: string, width: number, size: number): string[] {
  setPdfFont(document, size);
  const lines = document.splitTextToSize(value || "—", width) as string[];
  return lines.length ? lines : ["—"];
}

/** Returns the one-pass presentation payload delivered to Cairo by preProcessText. */
function cairoArabicDisplayText(document: NativePdf, logical: string): string {
  return repairCairoArabicPresentationForms(document.processArabic(logical));
}

/** Measures the same one-pass, fallback-repaired payload Cairo visibly draws. */
function cairoArabicTextWidth(document: NativePdf, logical: string): number {
  const display = cairoArabicDisplayText(document, logical);
  return document.getCharWidthsArray(display).reduce((sum, unitWidth) => sum + unitWidth, 0) * document.getFontSize() / document.internal.scaleFactor;
}

function cellLines(document: NativePdf, cell: PdfCell, width: number, size: number): string[] {
  if (cell.noWrap) return [cell.value || "—"];
  return (cell.direction ?? "rtl") === "ltr"
    ? ltrLines(document, cell.value, width, size)
    : rtlLines(document, cell.value, width, size);
}

function addCairoFont(document: NativePdf): void {
  document.addFileToVFS(PDF_FONT_FILE, CAIRO_FONT_BASE64);
  document.addFont(PDF_FONT_FILE, PDF_FONT, "bold", undefined, "Identity-H");
  document.setFont(PDF_FONT, "bold");
  document.setR2L(false);
  installCairoArabicFallback(document);
}

function drawBrandHeader(
  document: NativePdf,
  report: HRPayrollAttendanceReport,
  title: string,
  subtitle: string,
  logoDataUrl: string | null,
): number {
  const { width } = pageSize(document);
  const right = width - PDF_MARGIN;
  const top = 13;
  document.setDrawColor(...PDF_RGB.navy);
  document.setLineWidth(0.75);
  document.line(PDF_MARGIN, 32, right, 32);
  if (logoDataUrl) {
    try {
      const properties = document.getImageProperties(logoDataUrl);
      if (!Number.isFinite(properties.width) || !Number.isFinite(properties.height) || properties.width <= 0 || properties.height <= 0) {
        throw new Error("Invalid logo dimensions");
      }
      const scale = Math.min(23 / properties.width, 11 / properties.height);
      const logoWidth = properties.width * scale;
      const logoHeight = properties.height * scale;
      document.addImage(logoDataUrl, PDF_MARGIN + (23 - logoWidth) / 2, top + (11 - logoHeight) / 2, logoWidth, logoHeight, undefined, "FAST");
    } catch {
      // The logo was already prepared as a bounded, origin-clean raster. If a browser
      // decoder still rejects it, retain the honest text lockup rather than fail a report.
      // Omit an unavailable custom image; the actual store name remains on the right.
    }
  } else {
    // No merchant logo supplied. Do not replace it with platform identity.
  }
  drawRtl(document, report.store.name, right, 17.5, 11.5, PDF_RGB.navy);
  drawRtl(document, title, right, 23.4, 9.7, PDF_RGB.slate);
  if (subtitle) drawRtl(document, subtitle, right, 28.6, 8.2, PDF_RGB.slate);
  return 40;
}

function drawSectionTitle(document: NativePdf, title: string, y: number): number {
  const { width } = pageSize(document);
  document.setFillColor(...PDF_RGB.pale);
  document.rect(PDF_MARGIN, y - 6, width - PDF_MARGIN * 2, 8, "F");
  document.setFillColor(...PDF_RGB.navy);
  document.rect(width - PDF_MARGIN - 1.2, y - 6, 1.2, 8, "F");
  drawRtl(document, title, width - PDF_MARGIN - 4, y, 11.5, PDF_RGB.navy);
  return y + 8;
}

function drawNotice(document: NativePdf, text: string, y: number): number {
  const { width } = pageSize(document);
  const available = width - PDF_MARGIN * 2 - 8;
  const lines = rtlLines(document, text, available, 11);
  const height = Math.max(11, lines.length * 5 + 5);
  document.setFillColor(...PDF_RGB.orangePale);
  document.setDrawColor(...PDF_RGB.orange);
  document.setLineWidth(0.25);
  document.roundedRect(PDF_MARGIN, y - 4.5, width - PDF_MARGIN * 2, height, 1.6, 1.6, "FD");
  lines.forEach((line, index) => drawRtl(document, line, width - PDF_MARGIN - 4, y + index * 5, 11, [120, 53, 15]));
  return y + height + 4;
}

function drawNativeTable(
  document: NativePdf,
  autoTable: AutoTable,
  config: {
    headers: PdfCell[];
    rows: PdfCell[][];
    widths: number[];
    startY: number;
    bodyFontSize?: number;
    headerFontSize?: number;
    alternate?: boolean;
    rtl?: boolean;
    cellPadding?: number;
    continuationTop?: number;
    onNewPage?: () => void;
  },
): number {
  const bodyFontSize = config.bodyFontSize ?? 11;
  const headerFontSize = config.headerFontSize ?? 10.5;
  const headerLineHeight = headerFontSize * 1.18 / 2.83465;
  const bodyLineHeight = bodyFontSize * 1.18 / 2.83465;
  const rtl = config.rtl !== false;
  const headers = rtl ? [...config.headers].reverse() : config.headers;
  const rows = config.rows.map((row) => rtl ? [...row].reverse() : row);
  const widths = rtl ? [...config.widths].reverse() : config.widths;
  const cellPadding = config.cellPadding ?? 1.65;
  const width = widths.reduce((sum, value) => sum + value, 0);
  const { width: pageWidth, height: pageHeight } = pageSize(document);
  const tableLeft = Math.max(PDF_MARGIN, (pageWidth - width) / 2);

  autoTable(document, {
    startY: config.startY,
    margin: { top: config.continuationTop ?? PDF_CONTINUATION_TOP, right: tableLeft, bottom: PDF_BOTTOM + 8, left: tableLeft },
    tableWidth: width,
    head: [headers.map(() => "")],
    body: rows.map((row) => row.map(() => "")),
    showHead: "everyPage",
    theme: "grid",
    pageBreak: "auto",
    rowPageBreak: "avoid",
    styles: {
      font: PDF_FONT,
      fontStyle: "bold",
      fontSize: bodyFontSize,
      textColor: PDF_RGB.ink,
      fillColor: [255, 255, 255],
      lineColor: PDF_RGB.border,
      lineWidth: 0.25,
      cellPadding: { top: cellPadding, right: cellPadding, bottom: cellPadding, left: cellPadding },
      overflow: "hidden",
      valign: "middle",
    },
    headStyles: { fillColor: PDF_RGB.header, lineColor: PDF_RGB.header },
    alternateRowStyles: config.alternate === false ? {} : { fillColor: [248, 250, 252] },
    columnStyles: Object.fromEntries(widths.map((cellWidth, index) => [index, { cellWidth }])),
    willDrawPage: () => config.onNewPage?.(),
    didParseCell: (data: any) => {
      const cells = data.section === "head" ? headers : rows[data.row.index];
      const cell = cells?.[data.column.index];
      if (!cell) return;
      const fontSize = data.section === "head" ? headerFontSize : bodyFontSize;
      const lineHeight = data.section === "head" ? headerLineHeight : bodyLineHeight;
      // AutoTable runs didParseCell before it commits calculated column widths. Use
      // our fixed, readable column widths here; using data.cell.width at this stage
      // makes every label wrap at a few millimetres and produces artificial pages.
      const contentWidth = Math.max(4, widths[data.column.index] - cellPadding * 2);
      const lineCount = cellLines(document, cell, contentWidth, fontSize).length;
      data.cell.styles.minCellHeight = Math.max(data.section === "head" ? 9.5 : 10.5, lineCount * lineHeight + cellPadding * 2);
      data.cell.text = [];
    },
    didDrawCell: (data: any) => {
      const cells = data.section === "head" ? headers : rows[data.row.index];
      const cell = cells?.[data.column.index];
      if (!cell) return;
      const fontSize = data.section === "head" ? headerFontSize : bodyFontSize;
      const lineHeight = data.section === "head" ? headerLineHeight : bodyLineHeight;
      const lines = cellLines(document, cell, Math.max(4, data.cell.width - cellPadding * 2), fontSize);
      const direction = cell.direction ?? "rtl";
      const alignment = cell.align ?? (direction === "rtl" ? "right" : "left");
      const textColor = cell.color ?? (data.section === "head" ? [255, 255, 255] : PDF_RGB.ink);
      const firstY = data.cell.y + Math.max(2.1, (data.cell.height - lines.length * lineHeight) / 2) + lineHeight * 0.8;
      lines.forEach((line, index) => {
        const y = firstY + index * lineHeight;
        if (direction === "ltr") {
          const x = alignment === "right" ? data.cell.x + data.cell.width - cellPadding : alignment === "center" ? data.cell.x + data.cell.width / 2 : data.cell.x + cellPadding;
          drawLtr(document, line, x, y, fontSize, textColor, alignment === "right" ? "right" : alignment === "center" ? "center" : "left");
        } else {
          const x = alignment === "left" ? data.cell.x + cellPadding : alignment === "center" ? data.cell.x + data.cell.width / 2 : data.cell.x + data.cell.width - cellPadding;
          drawRtl(document, line, x, y, fontSize, textColor, alignment === "center" ? "center" : "right");
        }
      });
    },
  });

  const last = (document as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
  return Math.min(pageHeight - PDF_BOTTOM, (last?.finalY ?? config.startY) + 6);
}

function drawFooter(document: NativePdf, page: number, total: number): void {
  const { width, height } = pageSize(document);
  document.setDrawColor(...PDF_RGB.border);
  document.setLineWidth(0.25);
  document.line(PDF_MARGIN, height - PDF_BOTTOM + 2, width - PDF_MARGIN, height - PDF_BOTTOM + 2);
  drawRtl(document, `تقرير حضور ورواتب الموظفين — صفحة ${page} من ${total}`, width - PDF_MARGIN, height - 8.2, 8.5, PDF_RGB.slate);
}

function drawSummaryPage(document: NativePdf, autoTable: AutoTable, report: HRPayrollAttendanceReport, logoDataUrl: string | null): number {
  let y = drawBrandHeader(document, report, "ملخص الفترة", "HR", logoDataUrl);
  const { width } = pageSize(document);
  drawRtl(document, `الفترة: ${formatDate(report.period.from)} — ${formatDate(report.period.to)}`, width - PDF_MARGIN, y, 11);
  drawRtl(document, `الحضور حتى: ${formatDate(report.period.throughDate)} | أُصدر: ${formatDateTime(report.generatedAt)} بتوقيت بغداد`, width - PDF_MARGIN, y + 5.6, 10.2, PDF_RGB.slate);
  y += 13;
  y = drawNotice(document, "يعرض الملف حضور الفترة حتى تاريخ «الحضور حتى». الأيام اللاحقة مستقبلية أو غير مكتملة. لا يعيد الملف احتساب أي راتب، ولا يجمع أو يحوّل العملات.", y);
  y = drawSectionTitle(document, "إجماليات الرواتب المخزنة حسب العملة", y);
  const totals: PdfCell[][] = report.totalsByCurrency.length
    ? report.totalsByCurrency.map((total) => [
      { value: total.currency, direction: "ltr" as const, align: "center" as const },
      { value: formatMoney(total.net, total.currency), direction: "ltr" as const, align: "right" as const },
      { value: String(total.employeeCount ?? "—"), direction: "ltr" as const, align: "center" as const },
    ])
    : [[{ value: "لا توجد إجماليات رواتب مخزنة.", align: "center" as const }, { value: "", align: "center" as const }, { value: "", align: "center" as const }]];
  y = drawNativeTable(document, autoTable, {
    startY: y,
    headers: [
      { value: "العملة", align: "center" },
      { value: "الصافي المخزن", align: "center" },
      { value: "عدد الموظفين", align: "center" },
    ],
    rows: totals,
    widths: [45, 88, 45],
    bodyFontSize: 12,
    headerFontSize: 11,
  });
  return drawNotice(document, "دليل خصومات الحضور لهذا اليوم: «موثق مع لقطة كشف محفوظة» فقط يثبت تفصيل خصم حضور تاريخي. «تقدير بالقواعد الحالية» شرح مؤقت ولا يعني أن هذا الخصم حُسم فعلياً، خصوصاً للرواتب المقفلة أو المدفوعة. لا تشمل هذه الخانة الجزاءات اليدوية أو المكافآت أو السلف. «غير متاح» يعني أن الخادم لم يرسل دليلاً آمناً.", y);
}

function employeeOverviewRows(employee: HRPayrollAttendanceReportEmployee): PdfCell[][] {
  const attendance = employee.attendance.summary;
  const rows: PdfCell[][] = [
    [{ value: "أيام الحضور" }, { value: String(attendance.presentDays), direction: "ltr", align: "right" }],
    [{ value: "أيام الغياب" }, { value: String(attendance.absentDays), direction: "ltr", align: "right" }],
    [{ value: "إجمالي التأخير" }, { value: formatMinutes(attendance.lateMinutes), align: "right" }],
    [{ value: "إجمالي الانصراف المبكر" }, { value: formatMinutes(attendance.earlyLeaveMinutes), align: "right" }],
    [{ value: "إجمالي الإضافي" }, { value: formatMinutes(attendance.overtimeMinutes), align: "right" }],
    [{ value: "إجمالي وقت العمل" }, { value: formatMinutes(attendance.workedMinutes), align: "right" }],
    [{ value: "انصراف غير مسجل يحتاج معالجة" }, { value: String(attendance.missingCheckoutDays), direction: "ltr", align: "right" }],
  ];
  if ((attendance.administrativelyExcusedDays ?? 0) > 0) rows.push(
    [{ value: "أيام معفاة إدارياً دون بصمة (ليست حضوراً فعلياً)" }, { value: String(attendance.administrativelyExcusedDays), direction: "ltr", align: "right" }],
  );
  if (attendance.rawLateMinutes !== undefined) rows.push(
    [{ value: "التأخير الخام المحفوظ" }, { value: formatMinutes(attendance.rawLateMinutes), align: "right" }],
  );
  if (attendance.engineLateMinutes !== undefined) rows.push(
    [{ value: "دقائق المحرك قبل الإعفاء الإداري" }, { value: formatMinutes(attendance.engineLateMinutes), align: "right" }],
  );
  const overtimePolicy = storedOvertimePolicyLabel(employee);
  if (overtimePolicy) rows.push([{ value: "دليل سياسة أجر الإضافي المحفوظ" }, { value: overtimePolicy }]);
  if (!employee.payroll) return rows;
  const payroll = employee.payroll;
  rows.push(
    [{ value: "الراتب الأساسي المخزن" }, { value: formatMoney(payroll.base, employee.currency), direction: "ltr", align: "right" }],
    [{ value: "العمل الإضافي المخزن" }, { value: formatMoney(payroll.overtime, employee.currency), direction: "ltr", align: "right" }],
    [{ value: "المكافآت المخزنة" }, { value: formatMoney(payroll.bonuses, employee.currency), direction: "ltr", align: "right" }],
    [{ value: "الخصومات المخزنة" }, { value: formatMoney(payroll.deductions, employee.currency), direction: "ltr", align: "right" }],
    [{ value: "الاستحقاق قبل السلف" }, { value: formatMoney(payroll.net + payroll.advances, employee.currency), direction: "ltr", align: "right" }],
    [{ value: "السلف المخزنة" }, { value: formatMoney(payroll.advances, employee.currency), direction: "ltr", align: "right" }],
    [{ value: "آخر تحديث للكشف المحفوظ (بتوقيت بغداد)" }, { value: formatDateTime(payroll.updatedAt), direction: "ltr", align: "right", noWrap: true }],
    [{ value: "الصافي المخزن" }, { value: formatMoney(payroll.net, employee.currency), direction: "ltr", align: "right", color: PDF_RGB.navy }],
    [{ value: "سياسة تكلفة الرواتب" }, { value: "استرداد السلفة لا يخفض تكلفة الراتب. الكشف قيم حالية؛ أحداث الصرف والعكس المؤرخة في التقرير المالي." }],
  );
  return rows;
}

function drawEmployeeOverviewContents(document: NativePdf, autoTable: AutoTable, employee: HRPayrollAttendanceReportEmployee, report: HRPayrollAttendanceReport, startY: number): number {
  let y = startY;
  const { width } = pageSize(document);
  drawRtl(document, `العملة: ${employee.currency} | الفترة: ${formatDate(report.period.from)} — ${formatDate(report.period.to)}`, width - PDF_MARGIN, y, 10.4, PDF_RGB.slate);
  drawRtl(document, `أُصدر التقرير: ${formatDateTime(report.generatedAt)} بتوقيت بغداد`, width - PDF_MARGIN, y + 5.2, 9.7, PDF_RGB.slate);
  y += 14;
  const notice = payrollStatusMessage(employee, report);
  if (notice) y = drawNotice(document, notice, y);
  y = drawSectionTitle(document, "الحضور وكشف الراتب المخزن", y);
  return drawNativeTable(document, autoTable, {
    startY: y,
    headers: [{ value: "البند", align: "center" }, { value: "القيمة", align: "center" }],
    rows: employeeOverviewRows(employee),
    widths: [92, 86],
    bodyFontSize: 11.2,
    headerFontSize: 10.6,
    cellPadding: 1.2,
  });
}

function drawEmployeeOverview(document: NativePdf, autoTable: AutoTable, employee: HRPayrollAttendanceReportEmployee, report: HRPayrollAttendanceReport, logoDataUrl: string | null): void {
  document.addPage("a4", "portrait");
  const y = drawBrandHeader(document, report, "ملخص الموظف", employee.name, logoDataUrl);
  drawEmployeeOverviewContents(document, autoTable, employee, report, y);
}

function attendanceRows(employee: HRPayrollAttendanceReportEmployee, report: HRPayrollAttendanceReport): PdfCell[][] {
  if (!employee.attendance.days.length) {
    return [[
      { value: "لا توجد أيام حضور ضمن نتيجة الخادم.", align: "center" },
      { value: "", align: "center" }, { value: "", align: "center" }, { value: "", align: "center" },
      { value: "", align: "center" }, { value: "", align: "center" }, { value: "", align: "center" },
    ]];
  }
  return employee.attendance.days.map((day) => {
    const evidence = dayDeductionEvidence(day);
    const currentMissingCheckoutReview = needsCurrentMissingCheckoutReview(day, evidence);
    const routineZeroEvidence = !currentMissingCheckoutReview && evidence && !needsFinancialAppendix(day, evidence);
    return [
      { value: formatDate(day.date), direction: "ltr", align: "center", noWrap: true },
      // The scheduled and actual columns already identify overnight timing. Keep a
      // routine status short; administrative corrections stay a separate marker.
      { value: `${dayStatusLabel(day, report.period.throughDate)}${correctionBrief(day)}` },
      { value: scheduledTimesLabel(day, evidence), direction: "ltr", align: "center", noWrap: true },
      { value: actualTimesLabel(day, evidence), direction: "ltr", align: "center", noWrap: true },
      { value: `${formatMinutes(day.workedMinutes)} | ${routineZeroEvidence ? `تأخير: ${minutesForEvidence(day.lateMinutes)}` : lateEvidenceLabel(day, evidence)}` },
      // A server can send a zero-value envelope for each ordinary day. Keep its
      // evidence kind visible without making every row two lines high; substantive
      // and unavailable cases retain their complete descriptive labels below.
      { value: currentMissingCheckoutReview ? "مراجعة إدارية مطلوبة" : routineZeroEvidence ? (evidence.verification === "verified_snapshot" ? "موثق صفري" : "تقدير صفري") : evidence ? evidenceLabel(evidence) : "—" },
      { value: routineZeroEvidence && evidence?.currency ? `0 ${evidence.currency}` : dayFinancialAmountLabel(day, evidence), direction: "ltr", align: "right" },
    ];
  });
}

function scheduledTimesLabel(day: HRPayrollAttendanceDay, evidence: DailyDeductionEvidence | null): string {
  return `${compactTime(evidence?.scheduled?.start ?? day.scheduledStartTime)} - ${compactTime(evidence?.scheduled?.end ?? day.scheduledEndTime)}`;
}

function actualTimesLabel(day: HRPayrollAttendanceDay, evidence: DailyDeductionEvidence | null): string {
  const actual = evidence?.actual;
  return `${compactTime(actual?.in ?? day.checkInTime)} - ${compactTime(actual?.out ?? day.checkOutTime)}`;
}

function drawAttendanceDetail(document: NativePdf, autoTable: AutoTable, employee: HRPayrollAttendanceReportEmployee, report: HRPayrollAttendanceReport, logoDataUrl: string | null): void {
  document.addPage("a4", "landscape");
  const start = () => {
    const { width } = pageSize(document);
    drawBrandHeader(document, report, "تفاصيل الأيام", employee.name, logoDataUrl);
    drawRtl(document, `الفترة: ${formatDate(report.period.from)} — ${formatDate(report.period.to)} | الحضور حتى: ${formatDate(report.period.throughDate)}`, width - PDF_MARGIN, 40, 9.3, PDF_RGB.slate);
  };
  start();
  drawNativeTable(document, autoTable, {
    startY: 45,
    headers: [
      { value: "التاريخ", align: "center" },
      { value: "الحالة", align: "center" },
      { value: "الدوام المجدول", align: "center" },
      { value: "البصمة الفعلية", align: "center" },
      { value: "العمل والتأخير", align: "center" },
      { value: "أساس/سبب خصومات الحضور", align: "center" },
      { value: "خصومات الحضور لهذا اليوم", align: "center" },
    ],
    rows: attendanceRows(employee, report),
    widths: [30, 29, 35, 35, 50, 57, 35],
    bodyFontSize: 11,
    headerFontSize: 10,
    continuationTop: 45,
    onNewPage: start,
  });
}

type AppendixEntry = { title: string; meta: string[]; body: string };

function needsFinancialAppendix(day: HRPayrollAttendanceDay, evidence: DailyDeductionEvidence): boolean {
  const componentHasAmount = Object.values(evidence.components).some((amount) => (amount ?? 0) > 0);
  const rawLate = evidence.late?.rawMinutes;
  const chargedLate = evidence.late?.chargeableMinutes;
  const distinctLateEvidence = rawLate !== null && rawLate !== undefined
    && chargedLate !== null && chargedLate !== undefined
    && rawLate !== chargedLate;
  return evidence.verification === "unavailable"
    || (evidence.totalAmount ?? 0) > 0
    || componentHasAmount
    || (evidence.absence?.units ?? 0) > 0
    || distinctLateEvidence
    || (day.lateMinutes ?? 0) > 0
    || (day.earlyLeaveMinutes ?? 0) > 0
    || (day.outsideDuringShiftMinutes ?? 0) > 0
    || day.missingCheckout
    || !!day.administrativeInitialGrace
    || day.status === "absent"
    || day.status === "half_day";
}

function correctionAppendixEntries(employee: HRPayrollAttendanceReportEmployee): AppendixEntry[] {
  const entries: AppendixEntry[] = [];
  for (const day of employee.attendance.days) {
    const correction = day.correction;
    if (correction?.reason) {
      entries.push({
        title: `سبب التصحيح الإداري — ${formatDate(day.date)}`,
        meta: [
          "هذا النص كامل كما ورد من الخادم؛ التصحيح الإداري ليس بصمة متحققة.",
          correction.correctedAt ? `وقت التصحيح: ${formatDateTime(correction.correctedAt)} بتوقيت بغداد` : "وقت التصحيح غير متاح",
          correction.correctedByName ? `أجراه: ${correction.correctedByName}` : "اسم من أجرى التصحيح غير متاح",
        ],
        body: correction.reason,
      });
    }
    const evidence = dayDeductionEvidence(day);
    // Servers may attach a zero-value evidence envelope to every ordinary day.
    // Its compact table row is already sufficient; append only the exceptions that
    // need a durable full explanation, never suppressing unavailable evidence.
    if (!evidence || !needsFinancialAppendix(day, evidence)) continue;
    if (needsCurrentMissingCheckoutReview(day, evidence)) {
      const approvedFullDay = Boolean(day.administrativeFullDayApproval);
      if (day.administrativeInitialGrace) {
        entries.push({
          title: `سماح بداية العمل مع مراجعة انصراف — ${formatDate(day.date)}`,
          meta: [
            `سبب موافقة الإدارة: ${day.administrativeInitialGrace.reason}`,
            `المجدول: ${scheduleLabel(evidence)} | الفعلية: ${actualLabel(day, evidence)}`,
            `تأخير الدخول: ${lateEvidenceLabel(day, evidence)}`,
            "خصومات الحضور معفاة؛ الانصراف والإضافي غير معلومين ولا يرفع ذلك حاجز الاعتماد أو الصرف.",
          ],
          body: evidence.reason,
        });
        continue;
      }
      entries.push({
        title: `${approvedFullDay ? "اعتماد يوم كامل مع مراجعة انصراف" : "مراجعة انصراف غير مسجل"} — ${formatDate(day.date)}`,
        meta: [
          approvedFullDay
            ? "اعتماد يوم كامل وإعفاء التأخير بموافقة إدارية؛ الانصراف غير مسجل ويظل بحاجة إلى معالجة إدارية."
            : "انصراف غير مسجل — يحتاج معالجة إدارية؛ لا يُعامل كغياب أو نصف يوم تلقائياً.",
          `المجدول: ${scheduleLabel(evidence)} | الفعلية: ${actualLabel(day, evidence)}`,
          `تأخير الدخول: ${lateEvidenceLabel(day, evidence)}`,
          approvedFullDay ? "لا يوجد خصم غياب أو تأخير بموجب الاعتماد؛ ولا يثبت ذلك صلاحية اعتماد أو صرف المسير." : missingCheckoutLateAmountLabel(evidence),
          "لا يُعرض أو يُفترض خصم انصراف مبكر أو عمل إضافي لهذه الحالة.",
        ],
        body: approvedFullDay
          ? evidence.reason
          : "استخدم مسار الحضور القائم لاعتماد تصحيح انصراف إداري موثق. هذا التقرير لا يثبت أن المسير صالح للاعتماد أو الصرف؛ يفصل الخادم عند طلب الاعتماد أو الصرف.",
      });
      continue;
    }
    const component = (label: string, amount: number | null) => amount === null || !evidence.currency ? `${label}: غير متاح` : `${label}: ${formatMoney(amount, evidence.currency)}`;
    entries.push({
      title: `شرح اليوم المالي — ${formatDate(day.date)}`,
      meta: [
        `${evidenceLabel(evidence)} | ${evidenceBasisLabel(evidence)}`,
        `المجدول: ${scheduleLabel(evidence)} | الفعلية: ${actualLabel(day, evidence)}`,
        `التأخير: ${lateEvidenceLabel(day, evidence)}`,
        `المكوّنات: ${component("غياب", evidence.components.absence)} | ${component("تأخير", evidence.components.late)} | ${component("مبكر", evidence.components.earlyLeave)} | ${component("الإجمالي", evidence.totalAmount)}`,
        `سبب التأخير: ${evidence.componentReasons.late}`,
        ...(day.missingCheckout
          ? ["الحالة الحالية للحضور: انصراف غير مسجل ويحتاج معالجة إدارية؛ لا يغيّر ذلك هذا الدليل المالي التاريخي المحفوظ."]
          : []),
        evidence.method.monthlyRounding === "component_monthly_rounding" && evidence.method.allocation === "largest_remainder_by_date"
          ? "توزيع التقريب: تقرّب مكوّنات الشهر، ثم توزّع الحصص اليومية حسب الكسر المتبقي ثم ترتيب التاريخ."
          : "توزيع التقريب: منهج التوزيع غير موثق لهذا المبلغ.",
        (evidence.absence?.units ?? 0) > 0 || (evidence.components.earlyLeave ?? 0) > 0
          ? `سبب الغياب/المبكر: ${evidence.absence?.reason || evidence.componentReasons.absence} | ${evidence.componentReasons.earlyLeave}`
          : "لا غياب أو انصراف مبكر محتسب في هذا اليوم.",
      ],
      body: evidence.reason,
    });
  }
  return entries;
}

function drawEmployeeAppendices(document: NativePdf, report: HRPayrollAttendanceReport, employee: HRPayrollAttendanceReportEmployee, logoDataUrl: string | null): void {
  const entries = correctionAppendixEntries(employee);
  if (!entries.length) return;

  document.addPage("a4", "portrait");
  const { width, height } = pageSize(document);
  const writePageHeader = (): number => {
    drawBrandHeader(document, report, "ملحق التفاصيل الكاملة", employee.name, logoDataUrl);
    return 40;
  };
  const usableBottom = height - PDF_BOTTOM - 10;
  let y = writePageHeader();

  for (const entry of entries) {
    const metaLines = entry.meta.flatMap((meta) => rtlLines(document, meta, width - PDF_MARGIN * 2, 11));
    const bodyLines = rtlLines(document, entry.body, width - PDF_MARGIN * 2, 11.5);
    const entryHeight = 8 + metaLines.length * 5.1 + 3 + bodyLines.length * 5.5;
    // Pack ordinary entries on a single appendix page. A long source reason starts
    // on a fresh page and then flows onto continuation pages without truncation.
    if (y > 40 && y + Math.min(entryHeight, usableBottom - 40) > usableBottom) {
      document.addPage("a4", "portrait");
      y = writePageHeader();
    }
    y = drawSectionTitle(document, entry.title, y);
    for (const line of metaLines) {
      if (y > usableBottom) {
        document.addPage("a4", "portrait");
        y = drawSectionTitle(document, entry.title, writePageHeader());
      }
      drawRtl(document, line, width - PDF_MARGIN, y, 11, PDF_RGB.slate);
      y += 5.1;
    }
    y += 3;
    document.setDrawColor(...PDF_RGB.border);
    document.line(PDF_MARGIN, y - 2, width - PDF_MARGIN, y - 2);
    for (const line of bodyLines) {
      if (y > usableBottom) {
        document.addPage("a4", "portrait");
        y = drawSectionTitle(document, entry.title, writePageHeader());
      }
      drawRtl(document, line, width - PDF_MARGIN, y, 11.5);
      y += 5.5;
    }
    y += 4;
  }
}

function documentProperties(report: HRPayrollAttendanceReport): { title: string; subject: string; author: string; keywords: string } {
  return {
    title: `Milon HR ${report.period.year}-${String(report.period.month).padStart(2, "0")}`,
    subject: "Payroll and attendance report",
    author: "Milon",
    keywords: "HR, payroll, attendance",
  };
}

/**
 * Construct an all-native, searchable PDF. The only raster operation is the optional
 * logo image supplied by prepareOriginCleanRasterLogo; all report text, rules, tables,
 * borders, and page numbers remain jsPDF vectors/native text.
 */
export async function buildHRPayrollAttendancePdfDocument(report: HRPayrollAttendanceReport, logoDataUrl: string | null = null): Promise<NativePdf> {
  assertExportableReport(report);
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const document = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  addCairoFont(document);
  document.setProperties(documentProperties(report));
  if (report.employees.length === 1) {
    // A scoped employee report has no cross-employee or cross-currency aggregate to
    // summarize. Start on the document's initial portrait page with the useful salary
    // overview rather than emit a mostly blank report-level cover before it.
    const employee = report.employees[0];
    const y = drawBrandHeader(document, report, "ملخص الموظف", employee.name, logoDataUrl);
    drawEmployeeOverviewContents(document, autoTable as AutoTable, employee, report, y);
    drawAttendanceDetail(document, autoTable as AutoTable, employee, report, logoDataUrl);
    drawEmployeeAppendices(document, report, employee, logoDataUrl);
  } else {
    drawSummaryPage(document, autoTable as AutoTable, report, logoDataUrl);
    report.employees.forEach((employee) => {
    // A dedicated overview is both more legible and prevents a three-row salary
    // continuation page when the summary consumes variable vertical space.
      drawEmployeeOverview(document, autoTable as AutoTable, employee, report, logoDataUrl);
      drawAttendanceDetail(document, autoTable as AutoTable, employee, report, logoDataUrl);
      drawEmployeeAppendices(document, report, employee, logoDataUrl);
    });
  }
  const pages = document.getNumberOfPages();
  if (!pages) throw new HRPayrollAttendanceReportExportError("HR_REPORT_PDF_RENDER_EMPTY");
  for (let page = 1; page <= pages; page += 1) {
    document.setPage(page);
    drawFooter(document, page, pages);
  }
  return document;
}

/** Uses only the endpoint response passed by the caller; it performs no queries and no payroll recalculation. */
export async function downloadHRPayrollAttendancePdf(report: HRPayrollAttendanceReport, employeeId?: string): Promise<void> {
  requireBrowser();
  assertExportableReport(report);
  const scopedReport = scopedReportForExport(report, employeeId);
  const document = await buildHRPayrollAttendancePdfDocument(scopedReport);
  await document.save(filename(scopedReport, "pdf", scopedReport.employees.length === 1 ? scopedReport.employees[0] : undefined));
}

/**
 * Kept as a self-contained, origin-clean HTML preview for existing callers and tests.
 * It is deliberately not used by the PDF download path: native jsPDF output avoids
 * raster capture and therefore preserves readable/searchable text.
 */
export function buildHRPayrollAttendancePdfHtml(report: HRPayrollAttendanceReport, logoDataUrl: string | null = null): string {
  assertExportableReport(report);
  const lockup = logoDataUrl
    ? `<img src="${escapeHtml(logoDataUrl)}" alt="Store logo" />`
    : `<span>شعار غير متاح</span>`;
  const totals = report.totalsByCurrency.map((total) => `<tr><td>${escapeHtml(total.currency)}</td><td>${escapeHtml(formatMoney(total.net, total.currency))}</td><td>${escapeHtml(total.employeeCount ?? "—")}</td></tr>`).join("") || "<tr><td colspan=\"3\">لا توجد إجماليات رواتب مخزنة.</td></tr>";
  const employees = report.employees.map((employee) => {
    const days = employee.attendance.days.map((day) => {
      const evidence = dayDeductionEvidence(day);
      const currentMissingCheckoutReview = needsCurrentMissingCheckoutReview(day, evidence);
      return `<tr><td>${escapeHtml(formatDate(day.date))}</td><td>${escapeHtml(dayStatusLabel(day, report.period.throughDate))}</td><td>${escapeHtml(scheduleLabel(evidence))}</td><td>${escapeHtml(actualLabel(day, evidence))}</td><td>${escapeHtml(lateEvidenceLabel(day, evidence))}</td><td>${escapeHtml(currentMissingCheckoutReview ? "مراجعة إدارية مطلوبة" : evidence ? evidenceLabel(evidence) : "—")}</td><td>${escapeHtml(dayFinancialAmountLabel(day, evidence))}</td></tr>`;
    }).join("");
    const corrections = employee.attendance.days.filter((day) => day.correction?.reason).map((day) => `<article><h3>${escapeHtml(employee.name)} — ${escapeHtml(formatDate(day.date))}</h3><pre>${escapeHtml(day.correction?.reason ?? "")}</pre></article>`).join("");
    const initialGraces = employee.attendance.days.filter(day => !!day.administrativeInitialGrace).map(day => `<article><h3>${escapeHtml(dayStatusLabel(day, report.period.throughDate))} — ${escapeHtml(day.date)}</h3><pre>${escapeHtml(day.administrativeInitialGrace?.reason)}. ${escapeHtml(day.deduction?.reason)}</pre></article>`).join("");
    const overtimePolicy = storedOvertimePolicyLabel(employee);
    const policyNotice = overtimePolicy ? `<p>${escapeHtml(overtimePolicy)}</p>` : "";
    const payroll = employee.payroll;
    const compensation = payroll ? `<dl><dt>الاستحقاق قبل السلف</dt><dd>${escapeHtml(formatMoney(payroll.net + payroll.advances, employee.currency))}</dd><dt>السلف المخزنة</dt><dd>${escapeHtml(formatMoney(payroll.advances, employee.currency))}</dd><dt>الصافي المخزن</dt><dd>${escapeHtml(formatMoney(payroll.net, employee.currency))}</dd></dl><p>استرداد السلفة لا يخفض تكلفة الراتب. الكشف قيم حالية؛ أحداث الصرف والعكس المؤرخة في التقرير المالي.</p>` : "";
    const missingCheckoutNotice = employee.attendance.days.some((day) => day.missingCheckout)
      ? `<p class="review-notice"><strong>انصراف غير مسجل — يحتاج معالجة.</strong> لا يُعامل كغياب أو نصف يوم تلقائياً، ولا يُفترض منه انصراف مبكر أو عمل إضافي. اتبع مسار الحضور القائم لتصحيح الانصراف الإداري. لا يثبت التقرير جاهزية الاعتماد أو الصرف.</p>`
      : "";
    return `<section><h2>${escapeHtml(employee.name)}</h2>${compensation}${policyNotice}${missingCheckoutNotice}<table><thead><tr><th>التاريخ</th><th>الحالة</th><th>الدوام المجدول</th><th>البصمة الفعلية</th><th>العمل والتأخير</th><th>أساس/سبب المبلغ</th><th>المبلغ أو حالة المراجعة</th></tr></thead><tbody>${days}</tbody></table>${corrections}${initialGraces}</section>`;
  }).join("");
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>body{font-family:Cairo,Arial,sans-serif;color:#111827;padding:24px;line-height:1.55}.brand{display:flex;gap:12px;align-items:center;border-bottom:2px solid #112B4F;padding-bottom:12px}.brand img{height:44px;max-width:100px;object-fit:contain}.brand span{display:block;color:#64748b;font-size:12px}.generated-at{margin-top:-10px;color:#475569;font-size:.9em}.review-notice{border:1px solid #f1b7b1;background:#fdf1f0;color:#8c2d25;padding:10px}table{width:100%;border-collapse:collapse;margin:16px 0}th{background:#233F63;color:#fff}th,td{padding:7px;border:1px solid #cbd5e1;text-align:right;vertical-align:top}pre{white-space:pre-wrap;font:inherit}article{border:1px solid #cbd5e1;padding:12px;margin-top:12px}</style></head><body><header class="brand">${lockup}<div><strong>${escapeHtml(report.store.name)}</strong><div>تقرير حضور ورواتب الموظفين</div></div></header><p>الفترة: ${escapeHtml(formatDate(report.period.from))} — ${escapeHtml(formatDate(report.period.to))} | الحضور حتى: ${escapeHtml(report.period.throughDate)}</p><p class="generated-at">أُصدر: <bdi dir="ltr">${escapeHtml(formatDateTime(report.generatedAt))}</bdi> بتوقيت بغداد</p><p>الأرقام أدناه قيم رواتب مخزنة من الخادم؛ لا يجمع التقرير العملات ولا يعيد حساب الأجور.</p><table><thead><tr><th>العملة</th><th>الصافي المخزن</th><th>عدد الموظفين</th></tr></thead><tbody>${totals}</tbody></table>${employees}</body></html>`;
}

function filename(report: HRPayrollAttendanceReport, extension: "pdf" | "xlsx", employee?: HRPayrollAttendanceReportEmployee): string {
  const scope = employee ? `-${employee.id.replaceAll(/[^a-zA-Z0-9_-]/g, "_")}` : "-all";
  return `Milon-HR-Payroll-Attendance-${report.period.year}-${String(report.period.month).padStart(2, "0")}${scope}.${extension}`;
}

function headerRow(sheet: import("exceljs").Worksheet, rowNumber: number, values: string[]) {
  const row = sheet.getRow(rowNumber);
  values.forEach((value, index) => {
    const cell = row.getCell(index + 1);
    cell.value = value;
    cell.font = { name: "Cairo", bold: true, color: { argb: WHITE } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_COLOR } };
    cell.alignment = { horizontal: "right", vertical: "middle", wrapText: true };
    cell.border = { bottom: { style: "thin", color: { argb: BORDER_COLOR } } };
  });
  row.height = 24;
}

function addSheetTitle(sheet: import("exceljs").Worksheet, title: string, subtitle: string, columns: number) {
  sheet.views = [{ rightToLeft: true, showGridLines: false }];
  sheet.mergeCells(1, 1, 1, columns);
  const cell = sheet.getCell(1, 1);
  cell.value = title;
  cell.font = { name: "Cairo", bold: true, size: 15, color: { argb: WHITE } };
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TITLE_COLOR } };
  cell.alignment = { horizontal: "right", vertical: "middle" };
  sheet.getRow(1).height = 28;
  sheet.mergeCells(2, 1, 2, columns);
  sheet.getCell(2, 1).value = subtitle;
  sheet.getCell(2, 1).font = { name: "Cairo", size: 10, color: { argb: "475569" } };
  sheet.getCell(2, 1).alignment = { horizontal: "right", vertical: "middle", wrapText: true };
  sheet.getRow(2).height = 28;
}

function configurePage(sheet: import("exceljs").Worksheet, lastColumn: string, lastRow: number) {
  sheet.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9, margins: { left: 0.35, right: 0.35, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } };
  sheet.headerFooter.oddFooter = "&Rتقرير موارد بشرية ميلون | صفحة &P من &N";
  sheet.pageSetup.printArea = `A1:${lastColumn}${lastRow}`;
}

function dailyExcelFields(day: HRPayrollAttendanceDay): Array<string | number> {
  const evidence = dayDeductionEvidence(day);
  const currentMissingCheckoutReview = needsCurrentMissingCheckoutReview(day, evidence);
  return [
    scheduleLabel(evidence),
    actualLabel(day, evidence),
    evidence?.late?.rawMinutes ?? "",
    evidence?.late?.chargeableMinutes ?? "",
    evidence?.late?.graceMinutes ?? "",
    currentMissingCheckoutReview ? "انصراف غير مسجل — يحتاج معالجة" : evidence ? evidenceLabel(evidence) : "",
    evidence ? evidenceBasisLabel(evidence) : "",
    currentMissingCheckoutReview ? "" : evidence?.components.absence ?? "",
    evidence?.components.late ?? "",
    currentMissingCheckoutReview ? "" : evidence?.components.earlyLeave ?? "",
    currentMissingCheckoutReview ? "مراجعة مطلوبة — لا مبلغ نهائي" : evidence?.totalAmount ?? "",
    evidence?.currency ?? "",
    currentMissingCheckoutReview ? missingCheckoutReviewLabel(day, evidence) : evidence?.reason ?? "",
  ];
}

/** Builds a formatted workbook solely from validated stored fields supplied by the report endpoint. */
export async function downloadHRPayrollAttendanceExcel(report: HRPayrollAttendanceReport, employeeId?: string): Promise<void> {
  assertExportableReport(report);
  const scopedReport = scopedReportForExport(report, employeeId);
  const employees = scopedReport.employees;
  const workbook = await createExcelWorkbook();
  workbook.subject = "Payroll and attendance report";
  workbook.title = `Milon HR ${scopedReport.period.year}-${String(scopedReport.period.month).padStart(2, "0")}`;
  workbook.created = new Date(scopedReport.generatedAt);

  const summary = workbook.addWorksheet("الملخص", { views: [{ rightToLeft: true, showGridLines: false }] });
  addSheetTitle(summary, "تقرير الحضور والرواتب", safeExcelText(`${scopedReport.store.name} | ${scopedReport.period.from} إلى ${scopedReport.period.to} | الحضور حتى ${scopedReport.period.throughDate} | صدر ${formatDateTime(scopedReport.generatedAt)} بتوقيت بغداد | UTC: ${scopedReport.generatedAt}`), 3);
  headerRow(summary, 4, ["العملة", "الصافي المخزن", "عدد الموظفين"]);
  scopedReport.totalsByCurrency.forEach((total, index) => {
    const row = summary.getRow(index + 5);
    row.getCell(1).value = safeExcelText(total.currency);
    row.getCell(2).value = total.net;
    row.getCell(2).numFmt = total.currency === "USD" ? USD_FORMAT : IQD_FORMAT;
    row.getCell(3).value = total.employeeCount ?? "";
  });
  const noteRow = Math.max(6, scopedReport.totalsByCurrency.length + 6);
  summary.mergeCells(noteRow, 1, noteRow, 3);
  summary.getCell(noteRow, 1).value = "الأرقام أعلاه قيم رواتب مخزنة من الخادم. لا يجمع التقرير العملات ولا يعيد حساب الأجور. أيام ما بعد «الحضور حتى» مستقبلية أو غير مكتملة.";
  summary.getCell(noteRow, 1).alignment = { wrapText: true, vertical: "middle", horizontal: "right" };
  summary.getCell(noteRow, 1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF7ED" } };
  summary.getRow(noteRow).height = 32;
  [18, 22, 18].forEach((width, index) => { summary.getColumn(index + 1).width = width; });
  configurePage(summary, "C", noteRow);

  employees.forEach((employee, employeeIndex) => {
    const sheetName = safeExcelText(`${employeeIndex + 1}-${employee.name}`).slice(0, 31);
    const sheet = workbook.addWorksheet(sheetName, { views: [{ rightToLeft: true, showGridLines: false }] });
    addSheetTitle(sheet, safeExcelText(`حضور ورواتب — ${employee.name}`), safeExcelText(`${scopedReport.store.name} | الفترة ${scopedReport.period.from} إلى ${scopedReport.period.to} | الحضور حتى ${scopedReport.period.throughDate} | صدر ${formatDateTime(scopedReport.generatedAt)} بتوقيت بغداد | UTC: ${scopedReport.generatedAt}`), 22);
    const payroll = employee.payroll;
    const payrollRows: Array<[string, string | number]> = payroll ? [
      ["العملة", employee.currency], ["الحالة", statusLabel(payroll.status)], ["الراتب الأساسي", payroll.base], ["الإضافي المخزن", payroll.overtime], ["المكافآت", payroll.bonuses], ["الخصومات", payroll.deductions], ["السلف", payroll.advances], ["الصافي المخزن", payroll.net], ["آخر تحديث كشف", `${formatDateTime(payroll.updatedAt)} بتوقيت بغداد`], ["مقفل", payroll.locked ? "نعم" : "لا"], ["تاريخ الصرف", payroll.paidAt ? `${formatDateTime(payroll.paidAt)} بتوقيت بغداد` : "—"],
      ["الاستحقاق قبل السلف", payroll.net + payroll.advances],
      ["سياسة تكلفة الرواتب", "استرداد السلفة لا يخفض تكلفة الراتب. الكشف قيم حالية؛ أحداث الصرف والعكس المؤرخة في التقرير المالي."],
    ] : [["كشف الراتب", "لا يوجد كشف مخزن لهذه الفترة"]];
    const overtimePolicy = storedOvertimePolicyLabel(employee);
    if (overtimePolicy) payrollRows.push(["دليل سياسة أجر الإضافي المحفوظ", overtimePolicy]);
    if ((employee.attendance.summary.administrativelyExcusedDays ?? 0) > 0) payrollRows.push(["أيام معفاة إدارياً دون بصمة حضور", employee.attendance.summary.administrativelyExcusedDays!]);
    const payrollNotice = payrollStatusMessage(employee, scopedReport);
    const payrollStart = 4;
    payrollRows.forEach(([label, value], index) => {
      const row = sheet.getRow(payrollStart + index);
      row.getCell(1).value = safeExcelText(label);
      row.getCell(2).value = typeof value === "string" ? safeExcelText(value) : value;
      row.getCell(1).font = { name: "Cairo", bold: true };
      if (typeof value === "number") row.getCell(2).numFmt = employee.currency === "USD" ? USD_FORMAT : IQD_FORMAT;
    });
    const summaryStart = payrollStart + payrollRows.length + 1;
    if (payrollNotice) {
      sheet.mergeCells(summaryStart, 1, summaryStart, 22);
      sheet.getCell(summaryStart, 1).value = safeExcelText(payrollNotice);
      sheet.getCell(summaryStart, 1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF7ED" } };
      sheet.getCell(summaryStart, 1).alignment = { wrapText: true, horizontal: "right" };
    }
    const metricsStart = summaryStart + (payrollNotice ? 2 : 1);
    headerRow(sheet, metricsStart, ["حضور", "غياب", "تأخير (د)", "مبكر (د)", "إضافي (د)", "عمل (د)", "انصراف غير مسجل يحتاج معالجة", "الحضور حتى"]);
    const metricRow = sheet.getRow(metricsStart + 1);
    const attendance = employee.attendance.summary;
    [attendance.presentDays, attendance.absentDays, attendance.lateMinutes, attendance.earlyLeaveMinutes, attendance.overtimeMinutes, attendance.workedMinutes, attendance.missingCheckoutDays, scopedReport.period.throughDate].forEach((value, index) => { metricRow.getCell(index + 1).value = value; });
    const daysHeader = metricsStart + 3;
    headerRow(sheet, daysHeader, [
      "التاريخ", "الحالة", "دخول", "خروج", "العمل (د)", "التأخير (د)", "المبكر (د)", "الإضافي (د)", "سبب التصحيح الكامل",
      "الدوام المجدول", "البصمة الفعلية", "تأخير خام (د)", "تأخير محتسب (د)", "سماح (د)", "حالة دليل المبلغ", "أساس الدليل", "مكوّن غياب", "مكوّن تأخير", "مكوّن مبكر", "المبلغ اليومي", "عملة", "سبب/قاعدة المبلغ الكامل",
    ]);
    employee.attendance.days.forEach((day, index) => {
      const row = sheet.getRow(daysHeader + 1 + index);
      const values = [
        day.date, dayStatusLabel(day, scopedReport.period.throughDate), day.checkInTime ?? "", day.checkOutTime ?? "", day.workedMinutes ?? "", day.lateMinutes ?? "", day.earlyLeaveMinutes ?? "", day.overtimeMinutes ?? "", day.correction?.reason ?? "",
        ...dailyExcelFields(day),
      ];
      values.forEach((value, cellIndex) => { row.getCell(cellIndex + 1).value = typeof value === "string" ? safeExcelText(value) : value; });
    });
    [15, 25, 14, 14, 13, 13, 13, 13, 55, 28, 28, 16, 18, 14, 34, 28, 16, 16, 16, 19, 12, 65].forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
    sheet.eachRow((row) => { row.alignment = { vertical: "middle", horizontal: "right", wrapText: true }; row.font = { name: "Cairo", size: 9 }; });
    configurePage(sheet, "V", daysHeader + Math.max(1, employee.attendance.days.length));
  });
  await downloadExcelWorkbook(workbook, filename(scopedReport, "xlsx", employees.length === 1 ? employees[0] : undefined));
}
