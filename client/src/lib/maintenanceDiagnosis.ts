/**
 * Structured diagnosis, estimate and customer-decision rules for the
 * «التشخيص وعرض السعر» workspace.
 *
 * The server stores diagnoses as readable Arabic text (symptomSummary, findings,
 * rootCause, proposedWork, riskNotes) plus a JSON checklist. Technicians now pick
 * from fixed choices; this module turns a selection into that text in one stable
 * format and can read the same format back to start a new version from the last
 * one. No schema or API contract changes are needed.
 *
 * Pure functions only, so they can be unit-tested without React.
 */
import { addBusinessDays, businessDate } from "@shared/businessDate";
import { formatArabicDays } from "@shared/trial";

export type CheckValue = "pass" | "fail" | "not_tested";
export const DEVICE_CHECK_KEYS = ["display", "touch", "cameras", "audio", "charging", "connectivity", "buttons", "biometrics"] as const;
export type DeviceCheckKey = (typeof DEVICE_CHECK_KEYS)[number];
export type DeviceChecks = Record<DeviceCheckKey, CheckValue>;

export const DEVICE_CHECK_LABELS: Record<DeviceCheckKey, string> = {
  display: "الشاشة",
  touch: "اللمس",
  cameras: "الكاميرات",
  audio: "الصوت",
  charging: "الشحن",
  connectivity: "الاتصال",
  buttons: "الأزرار",
  biometrics: "البصمة/الوجه",
};
export const CHECK_VALUE_LABELS: Record<CheckValue, string> = { pass: "سليم", fail: "خلل", not_tested: "لم يُفحص" };

export type Choice = { value: string; label: string; hint?: string };

// Labels must not contain «،» or «.»: they are the separators of the stored text.
export const SYMPTOM_CHOICES: Choice[] = [
  { value: "no_power", label: "لا يشتغل" },
  { value: "restarts", label: "إعادة تشغيل متكررة" },
  { value: "cracked_screen", label: "كسر في الشاشة" },
  { value: "no_display", label: "شاشة سوداء أو بلا صورة" },
  { value: "display_lines", label: "خطوط أو بقع على الشاشة" },
  { value: "touch", label: "اللمس لا يستجيب" },
  { value: "charging", label: "لا يشحن أو شحن متقطع" },
  { value: "battery", label: "البطارية تفرغ بسرعة" },
  { value: "overheating", label: "سخونة زائدة" },
  { value: "signal", label: "لا توجد شبكة أو إشارة ضعيفة" },
  { value: "wireless", label: "واي فاي أو بلوتوث لا يعمل" },
  { value: "audio", label: "مشكلة في الصوت أو المايك" },
  { value: "camera", label: "الكاميرا لا تعمل أو مشوشة" },
  { value: "buttons", label: "الأزرار لا تستجيب" },
  { value: "biometrics", label: "البصمة أو Face ID لا يعمل" },
  { value: "liquid", label: "تعرض لسوائل" },
  { value: "body", label: "كسر أو انحناء في الهيكل" },
  { value: "software", label: "تعليق أو مشكلة في النظام" },
];

export const AFFECTED_PART_CHOICES: Choice[] = [
  { value: "screen", label: "الشاشة" },
  { value: "battery", label: "البطارية" },
  { value: "charging_port", label: "منفذ الشحن" },
  { value: "board", label: "اللوحة الأم" },
  { value: "rear_camera", label: "الكاميرا الخلفية" },
  { value: "front_camera", label: "الكاميرا الأمامية" },
  { value: "speaker", label: "السماعة الخارجية" },
  { value: "earpiece", label: "سماعة المكالمات" },
  { value: "microphone", label: "المايكروفون" },
  { value: "buttons", label: "الأزرار والفليكس" },
  { value: "biometrics", label: "البصمة أو Face ID" },
  { value: "antenna", label: "الهوائي والشبكة" },
  { value: "housing", label: "الهيكل الخلفي والإطار" },
  { value: "software", label: "النظام والبرمجيات" },
];

export type SeverityValue = "minor" | "moderate" | "major";
export const SEVERITY_CHOICES: Array<Choice & { value: SeverityValue }> = [
  { value: "minor", label: "بسيط", hint: "إصلاح سريع دون فتح عميق" },
  { value: "moderate", label: "متوسط", hint: "استبدال قطعة أو فتح الجهاز" },
  { value: "major", label: "جسيم", hint: "لوحة أم أو تلف متعدد" },
];

export const ROOT_CAUSE_CHOICES: Choice[] = [
  { value: "impact", label: "صدمة أو سقوط" },
  { value: "liquid", label: "تلف بالسوائل" },
  { value: "wear", label: "استهلاك طبيعي أو عمر القطعة" },
  { value: "manufacturing", label: "عيب مصنعي" },
  { value: "software", label: "خلل برمجي" },
  { value: "previous_repair", label: "قطعة غير أصلية أو إصلاح سابق" },
  { value: "power", label: "شاحن أو كهرباء غير مناسبة" },
  { value: "undetermined", label: "غير محدد بعد ويحتاج فحصاً أعمق" },
];

export const PROPOSED_WORK_CHOICES: Array<Choice & { part?: string }> = [
  { value: "replace_screen", label: "استبدال الشاشة", part: "شاشة" },
  { value: "replace_battery", label: "استبدال البطارية", part: "بطارية" },
  { value: "replace_charging_port", label: "استبدال منفذ الشحن", part: "منفذ شحن" },
  { value: "replace_camera", label: "استبدال الكاميرا", part: "كاميرا" },
  { value: "replace_audio", label: "استبدال السماعة أو المايك", part: "سماعة أو مايكروفون" },
  { value: "replace_buttons", label: "استبدال فليكس الأزرار", part: "فليكس أزرار" },
  { value: "replace_housing", label: "استبدال الهيكل الخلفي", part: "هيكل خلفي" },
  { value: "board_repair", label: "إصلاح اللوحة الأم" },
  { value: "liquid_treatment", label: "تنظيف السوائل ومعالجة الأكسدة" },
  { value: "software", label: "تحديث أو تفليش النظام" },
  { value: "further_check", label: "فحص أعمق قبل التسعير النهائي" },
];

export const NO_RISK_VALUE = "none";
export const RISK_CHOICES: Choice[] = [
  { value: "data_loss", label: "احتمال فقدان البيانات" },
  { value: "biometrics", label: "قد تتوقف البصمة أو Face ID" },
  { value: "non_genuine_notice", label: "قد تظهر رسالة قطعة غير أصلية" },
  { value: "liquid_followup", label: "قد تظهر أعطال لاحقة بسبب السوائل" },
  { value: "water_resistance", label: "قد تتأثر مقاومة الماء" },
  { value: "opened_before", label: "الجهاز مفتوح أو مصلّح سابقاً" },
  { value: NO_RISK_VALUE, label: "لا توجد مخاطر إضافية ظاهرة" },
];

export const DIAGNOSIS_NOTE_MAX = 1000;
const ISSUE_CONTEXT_MAX = 1400;
const LIST_SEPARATOR = "، ";
const LINE = {
  symptoms: "الأعراض: ",
  complaint: "شكوى الزبون عند الاستلام: ",
  severity: "شدة العطل: ",
  parts: "القطع المتأثرة: ",
  checks: "فحوص ما قبل الإصلاح: ",
  note: "ملاحظة الفني: ",
} as const;

export type DiagnosisSelection = {
  symptoms: string[];
  affectedParts: string[];
  severity: SeverityValue | null;
  rootCause: string | null;
  proposedWork: string[];
  risks: string[];
  technicianNote: string;
  beforeChecks: DeviceChecks;
};

export const emptyChecks = (): DeviceChecks => ({
  display: "not_tested", touch: "not_tested", cameras: "not_tested", audio: "not_tested",
  charging: "not_tested", connectivity: "not_tested", buttons: "not_tested", biometrics: "not_tested",
});

export const emptyDiagnosisSelection = (): DiagnosisSelection => ({
  symptoms: [], affectedParts: [], severity: null, rootCause: null, proposedWork: [], risks: [], technicianNote: "", beforeChecks: emptyChecks(),
});

/** Toggle a value in a multi-choice list. «لا توجد مخاطر» is exclusive with real risks. */
export function toggleChoice(values: string[], value: string, exclusiveValue?: string): string[] {
  if (values.includes(value)) return values.filter((item) => item !== value);
  if (exclusiveValue && value === exclusiveValue) return [value];
  return [...values.filter((item) => item !== exclusiveValue), value];
}

export function choiceLabel(choices: Choice[], value: string | null | undefined): string {
  return choices.find((choice) => choice.value === value)?.label || "";
}

/** Labels in catalogue order, so the stored text does not depend on click order. */
export function choiceLabels(choices: Choice[], values: string[]): string[] {
  return choices.filter((choice) => values.includes(choice.value)).map((choice) => choice.label);
}

export function summarizeChecks(checks: DeviceChecks) {
  const counts = { pass: 0, fail: 0, not_tested: 0 } as Record<CheckValue, number>;
  for (const key of DEVICE_CHECK_KEYS) counts[checks[key]] += 1;
  return { ...counts, failedLabels: DEVICE_CHECK_KEYS.filter((key) => checks[key] === "fail").map((key) => DEVICE_CHECK_LABELS[key]) };
}

export function isDiagnosisDirty(selection: DiagnosisSelection): boolean {
  const empty = emptyDiagnosisSelection();
  return selection.symptoms.length > 0 || selection.affectedParts.length > 0 || selection.severity !== null || selection.rootCause !== null
    || selection.proposedWork.length > 0 || selection.risks.length > 0 || selection.technicianNote.trim().length > 0
    || DEVICE_CHECK_KEYS.some((key) => selection.beforeChecks[key] !== empty.beforeChecks[key]);
}

/** Missing required choices, in the order they appear on screen. */
export function diagnosisSelectionErrors(selection: DiagnosisSelection): string[] {
  const errors: string[] = [];
  if (selection.symptoms.length === 0) errors.push("اختر عَرَضاً واحداً على الأقل");
  if (!selection.severity) errors.push("حدّد شدة العطل");
  if (!selection.rootCause) errors.push("اختر السبب المرجح");
  if (selection.proposedWork.length === 0) errors.push("اختر العمل المقترح");
  if (selection.technicianNote.trim().length > DIAGNOSIS_NOTE_MAX) errors.push(`ملاحظة الفني أطول من ${DIAGNOSIS_NOTE_MAX} حرف`);
  return errors;
}

const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);

export type DiagnosisPayload = {
  symptomSummary: string;
  findings: string;
  rootCause?: string;
  proposedWork: string;
  riskNotes?: string;
  beforeChecks: DeviceChecks;
};

/** Builds the exact strings sent to externalMaintenance.recordDiagnosis. */
export function composeDiagnosisPayload(selection: DiagnosisSelection, context: { issueDescription?: string | null } = {}): DiagnosisPayload {
  const symptoms = choiceLabels(SYMPTOM_CHOICES, selection.symptoms).join(LIST_SEPARATOR);
  const complaint = (context.issueDescription || "").replace(/\s+/g, " ").trim();
  const symptomLines = [`${LINE.symptoms}${symptoms}.`];
  if (complaint) symptomLines.push(`${LINE.complaint}${clip(complaint, ISSUE_CONTEXT_MAX)}`);

  const checks = summarizeChecks(selection.beforeChecks);
  const checkParts = [
    checks.fail > 0 ? `خلل في ${checks.failedLabels.join(LIST_SEPARATOR)}` : "لا خلل ظاهر",
    `سليم ${checks.pass}`,
    `لم يُفحص ${checks.not_tested}`,
  ];
  const findingLines = [`${LINE.severity}${choiceLabel(SEVERITY_CHOICES, selection.severity)}.`];
  const parts = choiceLabels(AFFECTED_PART_CHOICES, selection.affectedParts);
  if (parts.length) findingLines.push(`${LINE.parts}${parts.join(LIST_SEPARATOR)}.`);
  findingLines.push(`${LINE.checks}${checkParts.join(" · ")}.`);
  const note = selection.technicianNote.replace(/\s+/g, " ").trim();
  if (note) findingLines.push(`${LINE.note}${clip(note, DIAGNOSIS_NOTE_MAX)}`);

  const risks = choiceLabels(RISK_CHOICES, selection.risks);
  const rootCause = choiceLabel(ROOT_CAUSE_CHOICES, selection.rootCause);
  return {
    symptomSummary: symptomLines.join("\n"),
    findings: findingLines.join("\n"),
    rootCause: rootCause || undefined,
    proposedWork: `${choiceLabels(PROPOSED_WORK_CHOICES, selection.proposedWork).join(LIST_SEPARATOR)}.`,
    riskNotes: risks.length ? `${risks.join(LIST_SEPARATOR)}.` : undefined,
    beforeChecks: { ...selection.beforeChecks },
  };
}

export function parseChecks(raw: unknown): DeviceChecks | null {
  if (!raw) return null;
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!value || typeof value !== "object") return null;
    const checks = emptyChecks();
    for (const key of DEVICE_CHECK_KEYS) {
      const item = (value as Record<string, unknown>)[key];
      if (item === "pass" || item === "fail" || item === "not_tested") checks[key] = item;
    }
    return checks;
  } catch {
    return null;
  }
}

const labelsToValues = (choices: Choice[], text: string) => {
  const labels = text.replace(/\.\s*$/, "").split(LIST_SEPARATOR).map((item) => item.trim()).filter(Boolean);
  return choices.filter((choice) => labels.includes(choice.label)).map((choice) => choice.value);
};
const lineValue = (text: string | null | undefined, prefix: string) => (text || "").split("\n").find((line) => line.startsWith(prefix))?.slice(prefix.length).trim() || "";

/**
 * Reads a saved diagnosis back into choices so a new version can start from the
 * last one. Text that is not in the catalogue (older free-text diagnoses) is ignored.
 */
export function parseDiagnosisSelection(diagnosis: {
  symptomSummary?: string | null; findings?: string | null; rootCause?: string | null;
  proposedWork?: string | null; riskNotes?: string | null; beforeChecks?: unknown;
}): DiagnosisSelection {
  const severityLabel = lineValue(diagnosis.findings, LINE.severity).replace(/\.$/, "");
  const rootCause = ROOT_CAUSE_CHOICES.find((choice) => choice.label === (diagnosis.rootCause || "").trim())?.value || null;
  return {
    symptoms: labelsToValues(SYMPTOM_CHOICES, lineValue(diagnosis.symptomSummary, LINE.symptoms)),
    affectedParts: labelsToValues(AFFECTED_PART_CHOICES, lineValue(diagnosis.findings, LINE.parts)),
    severity: (SEVERITY_CHOICES.find((choice) => choice.label === severityLabel)?.value as SeverityValue | undefined) || null,
    rootCause,
    proposedWork: labelsToValues(PROPOSED_WORK_CHOICES, diagnosis.proposedWork || ""),
    risks: labelsToValues(RISK_CHOICES, diagnosis.riskNotes || ""),
    technicianNote: lineValue(diagnosis.findings, LINE.note).replace(/…$/, ""),
    beforeChecks: parseChecks(diagnosis.beforeChecks) || emptyChecks(),
  };
}

// ---------------------------------------------------------------- estimates

export type EstimateItemType = "part" | "labor" | "other";
export const ESTIMATE_ITEM_TYPE_LABELS: Record<EstimateItemType, string> = { part: "قطعة", labor: "أجور عمل", other: "أخرى" };
export type EstimateDraftItem = { key: string; itemType: EstimateItemType; inventoryId?: string; description: string; quantity: number; unitPrice: number };
export type EstimateDraft = { scopeSummary: string; discountAmount: number; validUntil: string; expectedDurationDays: number; items: EstimateDraftItem[] };

/** Same ceiling as server/maintenanceEstimate.ts MAX_MAINTENANCE_ESTIMATE_AMOUNT_IQD. */
export const MAX_ESTIMATE_AMOUNT_IQD = 2_000_000_000;
export const VALIDITY_PRESET_DAYS = [3, 7, 14, 30] as const;
export const DURATION_PRESET_DAYS = [1, 2, 3, 5, 7] as const;

let itemSequence = 0;
export const newItemKey = () => `item-${Date.now().toString(36)}-${(itemSequence += 1)}`;

/** Default validity: 7 Baghdad business days from today (was a UTC date). */
export function defaultValidUntil(today: string = businessDate(), days = 7): string {
  return addBusinessDays(today, days);
}

export function emptyEstimateDraft(today: string = businessDate()): EstimateDraft {
  return {
    scopeSummary: "",
    discountAmount: 0,
    validUntil: defaultValidUntil(today),
    expectedDurationDays: 3,
    items: [{ key: newItemKey(), itemType: "labor", description: "أجور الفحص والإصلاح", quantity: 1, unitPrice: 0 }],
  };
}

/** Proposed work from the diagnosis → scope text, one external part line per replaced part, and a labour line. */
export function suggestEstimateFromDiagnosis(selection: Pick<DiagnosisSelection, "proposedWork">, proposedWorkText?: string | null): Pick<EstimateDraft, "scopeSummary" | "items"> {
  const works = PROPOSED_WORK_CHOICES.filter((choice) => selection.proposedWork.includes(choice.value));
  const parts: EstimateDraftItem[] = works.filter((work) => work.part).map((work) => ({ key: newItemKey(), itemType: "part", description: work.part!, quantity: 1, unitPrice: 0 }));
  return {
    scopeSummary: (proposedWorkText || "").trim() || (works.length ? `${works.map((work) => work.label).join(LIST_SEPARATOR)}.` : ""),
    items: [...parts, { key: newItemKey(), itemType: "labor", description: "أجور الفحص والإصلاح", quantity: 1, unitPrice: 0 }],
  };
}

export function estimateTotals(items: Array<Pick<EstimateDraftItem, "itemType" | "quantity" | "unitPrice">>, discountAmount: number) {
  const line = (item: Pick<EstimateDraftItem, "quantity" | "unitPrice">) => Math.max(0, Math.trunc(Number(item.quantity) || 0)) * Math.max(0, Math.trunc(Number(item.unitPrice) || 0));
  const sum = (type: EstimateItemType) => items.filter((item) => item.itemType === type).reduce((total, item) => total + line(item), 0);
  const parts = sum("part");
  const labor = sum("labor");
  const other = sum("other");
  const subtotal = parts + labor + other;
  const discount = Math.max(0, Math.trunc(Number(discountAmount) || 0));
  return { parts, labor, other, subtotal, discount, total: Math.max(0, subtotal - discount), zeroPricedCount: items.filter((item) => line(item) === 0).length };
}

const isYmd = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

/** Mirrors every createEstimate input rule so the server never has to reject a draft. */
export function estimateDraftErrors(draft: EstimateDraft, today: string = businessDate()): string[] {
  const errors: string[] = [];
  if (draft.scopeSummary.trim().length < 3) errors.push("اكتب نطاق العمل (3 أحرف على الأقل)");
  if (draft.scopeSummary.trim().length > 4000) errors.push("نطاق العمل أطول من 4000 حرف");
  if (draft.items.length === 0) errors.push("أضف بنداً واحداً على الأقل");
  draft.items.forEach((item, index) => {
    const n = index + 1;
    if (!item.description.trim()) errors.push(`البند ${n}: الوصف مطلوب`);
    else if (item.description.trim().length > 500) errors.push(`البند ${n}: الوصف أطول من 500 حرف`);
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 1000) errors.push(`البند ${n}: الكمية عدد صحيح من 1 إلى 1000`);
    if (!Number.isInteger(item.unitPrice) || item.unitPrice < 0) errors.push(`البند ${n}: السعر عدد صحيح لا يقل عن صفر`);
  });
  const totals = estimateTotals(draft.items, draft.discountAmount);
  if (totals.subtotal > MAX_ESTIMATE_AMOUNT_IQD) errors.push("إجمالي العرض خارج الحد المسموح");
  if (!Number.isInteger(draft.discountAmount) || draft.discountAmount < 0) errors.push("الخصم عدد صحيح لا يقل عن صفر");
  else if (draft.discountAmount > totals.subtotal) errors.push("الخصم لا يمكن أن يتجاوز إجمالي البنود");
  if (!isYmd(draft.validUntil)) errors.push("حدّد تاريخ صلاحية صحيحاً");
  else if (draft.validUntil < today) errors.push("تاريخ الصلاحية يجب أن يكون اليوم أو بعده (بتوقيت بغداد)");
  if (!Number.isInteger(draft.expectedDurationDays) || draft.expectedDurationDays < 1 || draft.expectedDurationDays > 365) errors.push("المدة المتوقعة من 1 إلى 365 يوماً");
  return errors;
}

export function isEstimateDraftDirty(draft: EstimateDraft, baseline: EstimateDraft): boolean {
  const strip = (value: EstimateDraft) => JSON.stringify({ ...value, items: value.items.map(({ key: _key, ...item }) => item) });
  return strip(draft) !== strip(baseline);
}

export type EstimateStatus = "draft" | "sent" | "approved" | "rejected" | "superseded" | "expired";
export const ESTIMATE_STATUS_LABELS: Record<string, string> = {
  draft: "مسودة لم تُرسل",
  sent: "بانتظار قرار الزبون",
  approved: "معتمد",
  rejected: "مرفوض",
  superseded: "إصدار سابق",
  expired: "منتهي الصلاحية",
};
export const ESTIMATE_STATUS_TONES: Record<string, string> = {
  draft: "border-slate-200 bg-slate-50 text-slate-700",
  sent: "border-amber-200 bg-amber-50 text-amber-800",
  approved: "border-emerald-200 bg-emerald-50 text-emerald-800",
  rejected: "border-red-200 bg-red-50 text-red-700",
  superseded: "border-zinc-200 bg-zinc-50 text-zinc-600",
  expired: "border-orange-200 bg-orange-50 text-orange-800",
};

/** A draft or sent quote past its validity date is shown as expired; the server refuses to send or approve it. */
export function effectiveEstimateStatus(estimate: { status: string; validUntil: string }, today: string = businessDate()): string {
  if ((estimate.status === "draft" || estimate.status === "sent") && estimate.validUntil < today) return "expired";
  return estimate.status;
}

export const CLOSED_MAINTENANCE_STATUSES = ["completed", "delivered", "cancelled"];
export const MAINTENANCE_STATUS_LABELS: Record<string, string> = {
  received: "مستلم",
  in_progress: "قيد العمل",
  waiting_for_parts: "بانتظار القطع",
  awaiting_approval: "بانتظار موافقة الزبون",
  qa_pending: "بانتظار QA",
  completed: "مكتمل",
  delivered: "تم التسليم",
  cancelled: "ملغي",
};

/**
 * sendEstimate moves the repair to awaiting_approval, which the external
 * workflow allows only from in_progress. Explain the blocker instead of letting
 * the server answer with a raw transition error.
 */
export function sendBlockReason(maintenanceStatus: string | undefined | null): string | null {
  switch (maintenanceStatus) {
    case "in_progress": return null;
    case "received": return "حالة الجهاز «مستلم». سجّل إصدار تشخيص جديداً أو ابدأ العمل ليصبح «قيد العمل»، ثم أرسل العرض.";
    case "waiting_for_parts": return "الجهاز «بانتظار القطع». أعد حالته إلى «قيد العمل» أولاً ثم أرسل العرض الجديد.";
    case "qa_pending": return "الجهاز في مرحلة QA. أعد حالته إلى «قيد العمل» أولاً ثم أرسل العرض الجديد.";
    case "awaiting_approval": return "يوجد عرض مرسل بانتظار قرار الزبون.";
    case "completed": case "delivered": case "cancelled": return "سجل الصيانة مغلق.";
    default: return "تعذر التحقق من حالة الجهاز الحالية؛ أعد فتح النافذة.";
  }
}

/** The repair status the server sets after a decision (approved with a special-order part waits for parts). */
export function statusAfterDecision(decision: "approved" | "rejected", items: Array<{ itemType: string; inventoryId?: string | null }>): string {
  if (decision === "rejected") return "received";
  return items.some((item) => item.itemType === "part" && !item.inventoryId) ? "waiting_for_parts" : "in_progress";
}

// ---------------------------------------------------------------- customer decision

export const DECISION_CHANNELS: Array<Choice & { phrase: string }> = [
  { value: "in_store", label: "حضورياً في المتجر", phrase: "حضورياً داخل المتجر" },
  { value: "phone", label: "مكالمة هاتفية", phrase: "عبر مكالمة هاتفية" },
  { value: "whatsapp", label: "واتساب", phrase: "عبر رسالة واتساب" },
  { value: "sms", label: "رسالة نصية", phrase: "عبر رسالة نصية" },
];

export const OTHER_REJECTION_VALUE = "other";
export const REJECTION_REASON_CHOICES: Choice[] = [
  { value: "price", label: "السعر مرتفع" },
  { value: "elsewhere", label: "سيصلح الجهاز في مكان آخر" },
  { value: "duration", label: "مدة الإصلاح طويلة" },
  { value: "not_now", label: "لا يرغب بالإصلاح حالياً" },
  { value: "replace_device", label: "سيشتري جهازاً جديداً" },
  { value: "think", label: "يحتاج وقتاً للتفكير" },
  { value: OTHER_REJECTION_VALUE, label: "سبب آخر" },
];

export type DecisionForm = {
  decision: "approved" | "rejected" | null;
  customerName: string;
  channel: string;
  reference: string;
  rejectionReason: string | null;
  rejectionNote: string;
};

/** No decision is preselected: approving reserves stock, so it must be an explicit choice. */
export const emptyDecisionForm = (customerName = ""): DecisionForm => ({
  decision: null, customerName: customerName.trim(), channel: "in_store", reference: "", rejectionReason: null, rejectionNote: "",
});

export function isDecisionDirty(form: DecisionForm, customerName = ""): boolean {
  return form.decision !== null || form.reference.trim() !== "" || form.rejectionReason !== null || form.rejectionNote.trim() !== ""
    || form.channel !== "in_store" || form.customerName.trim() !== customerName.trim();
}

export function composeDecisionEvidence(form: Pick<DecisionForm, "decision" | "channel" | "reference">): string {
  const phrase = DECISION_CHANNELS.find((channel) => channel.value === form.channel)?.phrase || "حضورياً داخل المتجر";
  const reference = form.reference.replace(/\s+/g, " ").trim();
  return `${form.decision === "approved" ? "موافقة" : "رفض"} الزبون ${phrase}${reference ? ` · المرجع: ${clip(reference, 300)}` : ""}`;
}

export function composeRejectionReason(form: Pick<DecisionForm, "rejectionReason" | "rejectionNote">): string {
  const note = form.rejectionNote.replace(/\s+/g, " ").trim();
  if (form.rejectionReason === OTHER_REJECTION_VALUE) return clip(note, 1000);
  const label = choiceLabel(REJECTION_REASON_CHOICES, form.rejectionReason);
  return clip(note ? `${label} · ${note}` : label, 1000);
}

/** Mirrors decideEstimate input limits (customerName 2..255, evidence 5..2000, reason 3..1000). */
export function decisionErrors(form: DecisionForm): string[] {
  const errors: string[] = [];
  if (!form.decision) errors.push("اختر قرار الزبون: موافقة أو رفض");
  const name = form.customerName.trim();
  if (name.length < 2) errors.push("اكتب اسم صاحب القرار");
  else if (name.length > 255) errors.push("اسم صاحب القرار طويل جداً");
  if (!DECISION_CHANNELS.some((channel) => channel.value === form.channel)) errors.push("اختر قناة توثيق القرار");
  if (form.reference.trim().length > 300) errors.push("مرجع الإثبات أطول من 300 حرف");
  if (form.decision === "rejected") {
    if (!form.rejectionReason) errors.push("اختر سبب الرفض");
    else if (form.rejectionReason === OTHER_REJECTION_VALUE && form.rejectionNote.trim().length < 3) errors.push("اكتب السبب الآخر للرفض");
  }
  return errors;
}

// ---------------------------------------------------------------- formatting

export const formatIqd = (value: number | null | undefined) => `${Number(value || 0).toLocaleString("en-US")} د.ع`;

/** "2026-10-24" → "24/10/2026" */
export function formatYmd(value: string | null | undefined): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value || "—";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

export function formatBaghdadDateTime(value: Date | string | number | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-GB", { timeZone: "Asia/Baghdad", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

/**
 * estimateInventoryOptions returns stock minus reservations. Approval reserves
 * the quoted parts and fails when that is not enough, so warn before saving.
 */
export function inventoryShortages(
  items: Array<Pick<EstimateDraftItem, "itemType" | "inventoryId" | "quantity">>,
  options: Array<{ id: string; name: string; quantity: number | null }>,
): Array<{ inventoryId: string; name: string; requested: number; available: number }> {
  const requested = new Map<string, number>();
  for (const item of items) {
    if (item.itemType === "part" && item.inventoryId) requested.set(item.inventoryId, (requested.get(item.inventoryId) || 0) + Math.max(0, Math.trunc(item.quantity || 0)));
  }
  const shortages: Array<{ inventoryId: string; name: string; requested: number; available: number }> = [];
  requested.forEach((count, inventoryId) => {
    const option = options.find((candidate) => candidate.id === inventoryId);
    const available = Math.max(0, Number(option?.quantity || 0));
    if (count > available) shortages.push({ inventoryId, name: option?.name || "صنف غير متاح", requested: count, available });
  });
  return shortages;
}

export const INTAKE_SCREEN_LABELS: Record<string, string> = { good: "سليمة", scratched: "خدوش", cracked: "مكسورة", unknown: "غير مفحوصة" };
export const INTAKE_BODY_LABELS: Record<string, string> = { good: "سليم", scratched: "خدوش", dented: "انبعاج", damaged: "متضرر", unknown: "غير مفحوص" };

/**
 * Queue cue for a repair row: the next diagnosis/quote step in plain words. Uses only what the
 * queue list carries (repair status + newest quote summary), so it never needs extra queries.
 */
export type WorkflowCueTone = "primary" | "attention" | "danger" | "neutral";
export function maintenanceWorkflowCue(
  status: string,
  currentEstimate: { status: string; validUntil: string; version?: number } | null | undefined,
  today: string = businessDate(),
): { label: string; tone: WorkflowCueTone } {
  if (CLOSED_MAINTENANCE_STATUSES.includes(status)) return { label: "سجل التشخيص والعرض", tone: "neutral" };
  const estimateStatus = currentEstimate ? effectiveEstimateStatus(currentEstimate, today) : null;
  if (estimateStatus === "expired") return { label: "العرض منتهٍ · إصدار جديد", tone: "danger" };
  if (estimateStatus === "sent") return { label: "توثيق قرار الزبون", tone: "attention" };
  if (estimateStatus === "draft") return { label: "مراجعة العرض وإرساله", tone: "primary" };
  if (estimateStatus === "rejected") return { label: "العرض مرفوض · إصدار جديد", tone: "neutral" };
  if (estimateStatus === "approved") return { label: "التشخيص والعرض المعتمد", tone: "neutral" };
  if (status === "received") return { label: "تشخيص الجهاز", tone: "primary" };
  return { label: "التشخيص وعرض السعر", tone: "primary" };
}

// ---------------------------------------------------------------- Arabic wording

/** "يوم واحد", "يومان", "3 أيام", "14 يوماً" — correct Arabic number agreement with Latin digits. */
export function arabicDays(count: number): string {
  return formatArabicDays(Math.max(0, Math.trunc(count)));
}

/** Time until a date, for "ينتهي …": "اليوم", "بعد يوم واحد", "بعد يومين", "بعد 7 أيام", "بعد 14 يوماً". */
export function arabicDaysFromNow(count: number): string {
  const days = Math.max(0, Math.trunc(count));
  if (days === 0) return "اليوم";
  if (days === 2) return "بعد يومين";
  return `بعد ${formatArabicDays(days)}`;
}

/** "بند واحد", "بندان", "3 بنود", "12 بنداً". */
export function arabicItems(count: number): string {
  if (count === 1) return "بند واحد";
  if (count === 2) return "بندان";
  if (count >= 3 && count <= 10) return `${count} بنود`;
  return `${count} بنداً`;
}

/** "قطعة واحدة", "قطعتان", "3 قطع", "12 قطعة". */
export function arabicParts(count: number): string {
  if (count === 1) return "قطعة واحدة";
  if (count === 2) return "قطعتان";
  if (count >= 3 && count <= 10) return `${count} قطع`;
  return `${count} قطعة`;
}

/**
 * Inventory item label for quotes. Many items carry the model inside the name
 * ("شاحن أصلي 20W" / model "شاحن أصلي 20W"), so the model is only appended when it adds information.
 */
export function inventoryOptionLabel(option: { name?: string | null; model?: string | null }): string {
  const name = (option.name || "").trim();
  const model = (option.model || "").trim();
  if (!model) return name;
  if (!name) return model;
  const normalize = (value: string) => value.toLocaleLowerCase("ar").replace(/\s+/g, " ");
  return normalize(name).includes(normalize(model)) ? name : `${name} - ${model}`;
}
