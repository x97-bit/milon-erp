import { afterEach, describe, expect, it, vi } from "vitest";
import {
  arabicDays,
  arabicDaysFromNow,
  arabicItems,
  arabicParts,
  inventoryOptionLabel,
  DEVICE_CHECK_KEYS,
  NO_RISK_VALUE,
  OTHER_REJECTION_VALUE,
  PROPOSED_WORK_CHOICES,
  RISK_CHOICES,
  ROOT_CAUSE_CHOICES,
  SYMPTOM_CHOICES,
  AFFECTED_PART_CHOICES,
  composeDecisionEvidence,
  composeDiagnosisPayload,
  composeRejectionReason,
  decisionErrors,
  defaultValidUntil,
  diagnosisSelectionErrors,
  effectiveEstimateStatus,
  emptyDecisionForm,
  emptyDiagnosisSelection,
  emptyEstimateDraft,
  estimateDraftErrors,
  estimateTotals,
  formatBaghdadDateTime,
  formatYmd,
  inventoryShortages,
  isDecisionDirty,
  isEstimateDraftDirty,
  parseDiagnosisSelection,
  sendBlockReason,
  statusAfterDecision,
  suggestEstimateFromDiagnosis,
  toggleChoice,
  type DiagnosisSelection,
  type EstimateDraft,
  maintenanceWorkflowCue,
} from "../client/src/lib/maintenanceDiagnosis";
import { symptomsFromIntake } from "../client/src/components/maintenance/MaintenanceDiagnosisEstimatePanel";

const filled = (): DiagnosisSelection => ({
  ...emptyDiagnosisSelection(),
  symptoms: ["charging", "cracked_screen"],
  affectedParts: ["screen", "charging_port"],
  severity: "moderate",
  rootCause: "impact",
  proposedWork: ["replace_screen", "replace_charging_port"],
  risks: ["data_loss"],
  technicianNote: "  القطعة   الأصلية غير متوفرة  ",
  beforeChecks: { display: "fail", touch: "pass", cameras: "pass", audio: "pass", charging: "fail", connectivity: "pass", buttons: "pass", biometrics: "not_tested" },
});

describe("structured diagnosis payload (server text contract)", () => {
  it("requires symptoms, severity, cause and proposed work before saving", () => {
    expect(diagnosisSelectionErrors(emptyDiagnosisSelection())).toEqual([
      "اختر عَرَضاً واحداً على الأقل",
      "حدّد شدة العطل",
      "اختر السبب المرجح",
      "اختر العمل المقترح",
    ]);
    expect(diagnosisSelectionErrors(filled())).toEqual([]);
    expect(diagnosisSelectionErrors({ ...filled(), technicianNote: "x".repeat(1001) })).toHaveLength(1);
  });

  it("composes readable Arabic text that satisfies recordDiagnosis length rules", () => {
    const payload = composeDiagnosisPayload(filled(), { issueDescription: "  الشاشة   مكسورة\nولا يشحن " });
    // Catalogue order, not click order.
    expect(payload.symptomSummary).toBe("الأعراض: كسر في الشاشة، لا يشحن أو شحن متقطع.\nشكوى الزبون عند الاستلام: الشاشة مكسورة ولا يشحن");
    expect(payload.findings).toBe([
      "شدة العطل: متوسط.",
      "القطع المتأثرة: الشاشة، منفذ الشحن.",
      "فحوص ما قبل الإصلاح: خلل في الشاشة، الشحن · سليم 5 · لم يُفحص 1.",
      "ملاحظة الفني: القطعة الأصلية غير متوفرة",
    ].join("\n"));
    expect(payload.rootCause).toBe("صدمة أو سقوط");
    expect(payload.proposedWork).toBe("استبدال الشاشة، استبدال منفذ الشحن.");
    expect(payload.riskNotes).toBe("احتمال فقدان البيانات.");
    expect(Object.keys(payload.beforeChecks).sort()).toEqual([...DEVICE_CHECK_KEYS].sort());
    expect(payload.symptomSummary.length).toBeGreaterThanOrEqual(3);
    expect(payload.symptomSummary.length).toBeLessThanOrEqual(2000);
    expect(payload.findings.length).toBeLessThanOrEqual(4000);
  });

  it("keeps symptom text within 2000 characters even with a very long intake complaint", () => {
    const payload = composeDiagnosisPayload({ ...filled(), symptoms: SYMPTOM_CHOICES.map((choice) => choice.value) }, { issueDescription: "ع".repeat(5000) });
    expect(payload.symptomSummary.length).toBeLessThanOrEqual(2000);
    expect(payload.symptomSummary.endsWith("…")).toBe(true);
  });

  it("stays within limits when every choice and a full note are selected", () => {
    const payload = composeDiagnosisPayload({
      ...filled(),
      symptoms: SYMPTOM_CHOICES.map((choice) => choice.value),
      affectedParts: AFFECTED_PART_CHOICES.map((choice) => choice.value),
      proposedWork: PROPOSED_WORK_CHOICES.map((choice) => choice.value),
      risks: RISK_CHOICES.filter((choice) => choice.value !== NO_RISK_VALUE).map((choice) => choice.value),
      technicianNote: "م".repeat(1000),
    }, { issueDescription: "ش".repeat(1400) });
    expect(payload.symptomSummary.length).toBeLessThanOrEqual(2000);
    expect(payload.findings.length).toBeLessThanOrEqual(4000);
    expect(payload.proposedWork.length).toBeLessThanOrEqual(4000);
    expect((payload.riskNotes || "").length).toBeLessThanOrEqual(2000);
  });

  it("omits optional rootCause/riskNotes when not chosen and never invents a fault", () => {
    const payload = composeDiagnosisPayload({ ...filled(), rootCause: null, risks: [], beforeChecks: { ...filled().beforeChecks, display: "pass", charging: "pass" } });
    expect(payload.rootCause).toBeUndefined();
    expect(payload.riskNotes).toBeUndefined();
    expect(payload.findings).toContain("لا خلل ظاهر");
  });

  it("catalogue labels never contain the separators used in the stored text", () => {
    for (const choice of [...SYMPTOM_CHOICES, ...AFFECTED_PART_CHOICES, ...ROOT_CAUSE_CHOICES, ...PROPOSED_WORK_CHOICES, ...RISK_CHOICES]) {
      expect(choice.label).not.toMatch(/[،.]/);
      expect(choice.label).not.toContain("\n");
    }
  });

  it("reads a saved structured diagnosis back into the same choices", () => {
    const selection = filled();
    const payload = composeDiagnosisPayload(selection, { issueDescription: "لا يشحن" });
    const parsed = parseDiagnosisSelection({ ...payload, beforeChecks: JSON.stringify(payload.beforeChecks) });
    expect(parsed.symptoms.sort()).toEqual([...selection.symptoms].sort());
    expect(parsed.affectedParts.sort()).toEqual([...selection.affectedParts].sort());
    expect(parsed.severity).toBe("moderate");
    expect(parsed.rootCause).toBe("impact");
    expect(parsed.proposedWork.sort()).toEqual([...selection.proposedWork].sort());
    expect(parsed.risks).toEqual(["data_loss"]);
    expect(parsed.technicianNote).toBe("القطعة الأصلية غير متوفرة");
    expect(parsed.beforeChecks).toEqual(selection.beforeChecks);
  });

  it("ignores older free-text diagnoses instead of guessing choices", () => {
    const parsed = parseDiagnosisSelection({ symptomSummary: "الجهاز يطفي", findings: "تلف بالبورد", rootCause: "ماء", proposedWork: "تبديل", beforeChecks: "not json" });
    expect(parsed).toEqual({ ...emptyDiagnosisSelection() });
  });

  it("makes «no extra risks» exclusive with real risks", () => {
    expect(toggleChoice(["data_loss"], NO_RISK_VALUE, NO_RISK_VALUE)).toEqual([NO_RISK_VALUE]);
    expect(toggleChoice([NO_RISK_VALUE], "data_loss", NO_RISK_VALUE)).toEqual(["data_loss"]);
    expect(toggleChoice(["data_loss"], "data_loss", NO_RISK_VALUE)).toEqual([]);
  });

  it("preselects only intake facts that are real symptoms", () => {
    expect(symptomsFromIntake({ powersOn: false, screenCondition: "cracked", liquidDamage: true, bodyCondition: "dented" })).toEqual(["no_power", "cracked_screen", "liquid", "body"]);
    expect(symptomsFromIntake({ powersOn: true, screenCondition: "scratched", liquidDamage: false, bodyCondition: "good" })).toEqual([]);
    expect(symptomsFromIntake(undefined)).toEqual([]);
  });
});

const draft = (patch: Partial<EstimateDraft> = {}): EstimateDraft => ({
  scopeSummary: "استبدال الشاشة",
  discountAmount: 0,
  validUntil: "2026-10-24",
  expectedDurationDays: 3,
  items: [
    { key: "a", itemType: "part", inventoryId: "inv-1", description: "شاشة", quantity: 1, unitPrice: 90_000 },
    { key: "b", itemType: "labor", description: "أجور", quantity: 1, unitPrice: 15_000 },
  ],
  ...patch,
});

describe("estimate draft rules", () => {
  afterEach(() => vi.useRealTimers());

  it("uses the Baghdad business date (+7) for the default validity, not UTC", () => {
    vi.useFakeTimers();
    // 22:30 UTC on 16 Oct = 01:30 on 17 Oct in Baghdad.
    vi.setSystemTime(new Date("2026-10-16T22:30:00Z"));
    expect(defaultValidUntil()).toBe("2026-10-24");
    expect(emptyEstimateDraft().validUntil).toBe("2026-10-24");
    expect(defaultValidUntil("2026-12-28")).toBe("2027-01-04");
  });

  it("computes totals like the server and blocks a discount above the subtotal", () => {
    expect(estimateTotals(draft().items, 5_000)).toMatchObject({ parts: 90_000, labor: 15_000, other: 0, subtotal: 105_000, discount: 5_000, total: 100_000 });
    expect(estimateDraftErrors(draft({ discountAmount: 105_000 }), "2026-10-17")).toEqual([]);
    expect(estimateDraftErrors(draft({ discountAmount: 105_001 }), "2026-10-17")).toContain("الخصم لا يمكن أن يتجاوز إجمالي البنود");
  });

  it("mirrors createEstimate input validation", () => {
    const today = "2026-10-17";
    expect(estimateDraftErrors(draft(), today)).toEqual([]);
    expect(estimateDraftErrors(draft({ scopeSummary: " ab " }), today)).toContain("اكتب نطاق العمل (3 أحرف على الأقل)");
    expect(estimateDraftErrors(draft({ items: [] }), today)).toContain("أضف بنداً واحداً على الأقل");
    expect(estimateDraftErrors(draft({ items: [{ key: "x", itemType: "labor", description: "  ", quantity: 0, unitPrice: -1 }] }), today)).toEqual(expect.arrayContaining([
      "البند 1: الوصف مطلوب",
      "البند 1: الكمية عدد صحيح من 1 إلى 1000",
      "البند 1: السعر عدد صحيح لا يقل عن صفر",
    ]));
    expect(estimateDraftErrors(draft({ items: [{ key: "x", itemType: "labor", description: "أجور", quantity: 1.5, unitPrice: 10.5 }] }), today)).toHaveLength(2);
    expect(estimateDraftErrors(draft({ validUntil: "2026-10-16" }), today)).toContain("تاريخ الصلاحية يجب أن يكون اليوم أو بعده (بتوقيت بغداد)");
    expect(estimateDraftErrors(draft({ validUntil: "2026-10-17" }), today)).toEqual([]);
    expect(estimateDraftErrors(draft({ validUntil: "" }), today)).toContain("حدّد تاريخ صلاحية صحيحاً");
    expect(estimateDraftErrors(draft({ expectedDurationDays: 0 }), today)).toContain("المدة المتوقعة من 1 إلى 365 يوماً");
    expect(estimateDraftErrors(draft({ expectedDurationDays: 366 }), today)).toContain("المدة المتوقعة من 1 إلى 365 يوماً");
  });

  it("suggests part lines and scope from the diagnosis proposed work", () => {
    const suggestion = suggestEstimateFromDiagnosis({ proposedWork: ["replace_screen", "software"] }, "استبدال الشاشة، تحديث أو تفليش النظام.");
    expect(suggestion.scopeSummary).toBe("استبدال الشاشة، تحديث أو تفليش النظام.");
    expect(suggestion.items.map((item) => [item.itemType, item.description])).toEqual([["part", "شاشة"], ["labor", "أجور الفحص والإصلاح"]]);
  });

  it("ignores row keys when deciding if a draft changed", () => {
    const base = draft();
    expect(isEstimateDraftDirty({ ...base, items: base.items.map((item) => ({ ...item, key: `${item.key}-new` })) }, base)).toBe(false);
    expect(isEstimateDraftDirty({ ...base, discountAmount: 1 }, base)).toBe(true);
  });

  it("warns when quoted stock exceeds unreserved quantity, summing repeated lines", () => {
    const items = [...draft().items, { key: "c", itemType: "part" as const, inventoryId: "inv-1", description: "شاشة", quantity: 1, unitPrice: 0 }];
    expect(inventoryShortages(items, [{ id: "inv-1", name: "شاشة A", quantity: 1 }])).toEqual([{ inventoryId: "inv-1", name: "شاشة A", requested: 2, available: 1 }]);
    expect(inventoryShortages(items, [{ id: "inv-1", name: "شاشة A", quantity: 2 }])).toEqual([]);
    expect(inventoryShortages(items, [])).toEqual([{ inventoryId: "inv-1", name: "صنف غير متاح", requested: 2, available: 0 }]);
  });
});

describe("estimate lifecycle and workflow guards", () => {
  it("derives expiry by Baghdad date for draft/sent only", () => {
    expect(effectiveEstimateStatus({ status: "sent", validUntil: "2026-10-16" }, "2026-10-17")).toBe("expired");
    expect(effectiveEstimateStatus({ status: "draft", validUntil: "2026-10-16" }, "2026-10-17")).toBe("expired");
    expect(effectiveEstimateStatus({ status: "sent", validUntil: "2026-10-17" }, "2026-10-17")).toBe("sent");
    expect(effectiveEstimateStatus({ status: "approved", validUntil: "2026-01-01" }, "2026-10-17")).toBe("approved");
    expect(effectiveEstimateStatus({ status: "rejected", validUntil: "2026-01-01" }, "2026-10-17")).toBe("rejected");
  });

  it("allows sending only from in_progress (the only transition to awaiting_approval)", () => {
    expect(sendBlockReason("in_progress")).toBeNull();
    for (const status of ["received", "waiting_for_parts", "qa_pending", "awaiting_approval", "completed", "delivered", "cancelled", "", undefined]) {
      expect(sendBlockReason(status)).toBeTruthy();
    }
  });

  it("predicts the server status after a decision", () => {
    expect(statusAfterDecision("rejected", [])).toBe("received");
    expect(statusAfterDecision("approved", [{ itemType: "part", inventoryId: "inv-1" }, { itemType: "labor" }])).toBe("in_progress");
    expect(statusAfterDecision("approved", [{ itemType: "part", inventoryId: null }])).toBe("waiting_for_parts");
  });
});

describe("customer decision", () => {
  it("starts with no decision, the customer's name and the in-store channel", () => {
    const form = emptyDecisionForm("  علي حسن ");
    expect(form).toEqual({ decision: null, customerName: "علي حسن", channel: "in_store", reference: "", rejectionReason: null, rejectionNote: "" });
    expect(isDecisionDirty(form, "علي حسن")).toBe(false);
    expect(isDecisionDirty({ ...form, decision: "approved" }, "علي حسن")).toBe(true);
    expect(decisionErrors(form)).toContain("اختر قرار الزبون: موافقة أو رفض");
  });

  it("builds evidence matching the chosen decision and channel within server limits", () => {
    const approved = composeDecisionEvidence({ decision: "approved", channel: "whatsapp", reference: "  محادثة  10:30 " });
    expect(approved).toBe("موافقة الزبون عبر رسالة واتساب · المرجع: محادثة 10:30");
    const rejected = composeDecisionEvidence({ decision: "rejected", channel: "phone", reference: "" });
    expect(rejected).toBe("رفض الزبون عبر مكالمة هاتفية");
    expect(rejected.length).toBeGreaterThanOrEqual(5);
    expect(composeDecisionEvidence({ decision: "approved", channel: "in_store", reference: "ر".repeat(2000) }).length).toBeLessThanOrEqual(2000);
  });

  it("requires a rejection reason, with free text only for «other»", () => {
    const base = { ...emptyDecisionForm("علي"), decision: "rejected" as const };
    expect(decisionErrors(base)).toEqual(["اختر سبب الرفض"]);
    expect(decisionErrors({ ...base, rejectionReason: "price" })).toEqual([]);
    expect(composeRejectionReason({ rejectionReason: "price", rejectionNote: "" })).toBe("السعر مرتفع");
    expect(composeRejectionReason({ rejectionReason: "price", rejectionNote: " يريد خصماً " })).toBe("السعر مرتفع · يريد خصماً");
    expect(decisionErrors({ ...base, rejectionReason: OTHER_REJECTION_VALUE, rejectionNote: "لا" })).toEqual(["اكتب السبب الآخر للرفض"]);
    expect(composeRejectionReason({ rejectionReason: OTHER_REJECTION_VALUE, rejectionNote: "سافر خارج البلد" })).toBe("سافر خارج البلد");
    expect(composeRejectionReason({ rejectionReason: OTHER_REJECTION_VALUE, rejectionNote: "س".repeat(1500) }).length).toBeLessThanOrEqual(1000);
  });

  it("validates the decision maker name length like decideEstimate", () => {
    const base = { ...emptyDecisionForm(""), decision: "approved" as const };
    expect(decisionErrors(base)).toEqual(["اكتب اسم صاحب القرار"]);
    expect(decisionErrors({ ...base, customerName: "ع" })).toEqual(["اكتب اسم صاحب القرار"]);
    expect(decisionErrors({ ...base, customerName: "علي" })).toEqual([]);
    expect(decisionErrors({ ...base, customerName: "ع".repeat(256) })).toEqual(["اسم صاحب القرار طويل جداً"]);
  });
});

describe("formatting", () => {
  it("formats dates as DD/MM/YYYY and times in Baghdad", () => {
    expect(formatYmd("2026-10-24")).toBe("24/10/2026");
    expect(formatYmd(null)).toBe("—");
    expect(formatBaghdadDateTime("2026-10-16T22:30:00Z")).toBe("17/10/2026, 01:30");
    expect(formatBaghdadDateTime("garbage")).toBe("—");
  });
});

describe("queue workflow cue", () => {
  const today = "2026-10-17";
  it("names the next diagnosis/quote step from the row status and newest quote", () => {
    expect(maintenanceWorkflowCue("received", null, today)).toEqual({ label: "تشخيص الجهاز", tone: "primary" });
    expect(maintenanceWorkflowCue("in_progress", null, today).label).toBe("التشخيص وعرض السعر");
    expect(maintenanceWorkflowCue("in_progress", { status: "draft", validUntil: "2026-10-20" }, today)).toEqual({ label: "مراجعة العرض وإرساله", tone: "primary" });
    expect(maintenanceWorkflowCue("awaiting_approval", { status: "sent", validUntil: "2026-10-17" }, today)).toEqual({ label: "توثيق قرار الزبون", tone: "attention" });
    expect(maintenanceWorkflowCue("in_progress", { status: "approved", validUntil: "2026-10-01" }, today).tone).toBe("neutral");
    expect(maintenanceWorkflowCue("in_progress", { status: "rejected", validUntil: "2026-10-20" }, today).label).toBe("العرض مرفوض · إصدار جديد");
  });

  it("flags a sent or draft quote that passed its Baghdad validity date", () => {
    expect(maintenanceWorkflowCue("awaiting_approval", { status: "sent", validUntil: "2026-10-16" }, today)).toEqual({ label: "العرض منتهٍ · إصدار جديد", tone: "danger" });
    expect(maintenanceWorkflowCue("in_progress", { status: "draft", validUntil: "2026-10-16" }, today).tone).toBe("danger");
  });

  it("only offers review on closed repairs", () => {
    for (const status of ["completed", "delivered", "cancelled"]) {
      expect(maintenanceWorkflowCue(status, { status: "sent", validUntil: "2026-10-01" }, today)).toEqual({ label: "سجل التشخيص والعرض", tone: "neutral" });
    }
  });
});

describe("Arabic counts and inventory labels in the quote dialog", () => {
  it("uses correct Arabic number agreement for days, items and parts", () => {
    expect([1, 2, 3, 7, 10, 11, 14, 30].map(arabicDays)).toEqual(["يوم واحد", "يومان", "3 أيام", "7 أيام", "10 أيام", "11 يوماً", "14 يوماً", "30 يوماً"]);
    expect([0, 1, 2, 7, 14].map(arabicDaysFromNow)).toEqual(["اليوم", "بعد يوم واحد", "بعد يومين", "بعد 7 أيام", "بعد 14 يوماً"]);
    expect([1, 2, 5, 12].map(arabicItems)).toEqual(["بند واحد", "بندان", "5 بنود", "12 بنداً"]);
    expect([1, 2, 4, 15].map(arabicParts)).toEqual(["قطعة واحدة", "قطعتان", "4 قطع", "15 قطعة"]);
    expect(arabicDays(-3)).toBe(arabicDays(0));
  });

  it("does not repeat the model when the item name already contains it", () => {
    expect(inventoryOptionLabel({ name: "شاحن أصلي 20W", model: "شاحن أصلي 20W" })).toBe("شاحن أصلي 20W");
    expect(inventoryOptionLabel({ name: "شاشة iPhone 13", model: "iphone 13" })).toBe("شاشة iPhone 13");
    expect(inventoryOptionLabel({ name: "بطارية", model: "iPhone 12" })).toBe("بطارية - iPhone 12");
    expect(inventoryOptionLabel({ name: "  كاميرا خلفية ", model: null })).toBe("كاميرا خلفية");
    expect(inventoryOptionLabel({ name: "", model: "A2403" })).toBe("A2403");
  });
});
