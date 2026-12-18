import { describe, expect, it } from "vitest";
import {
  generateIntakeReceipt,
  generateMaintenanceEstimateDocument,
  generateMaintenanceLifecycleDocument,
  generateMaintenanceQaDocument,
  generateWarrantyResolutionDocument,
} from "../client/src/utils/maintenanceInvoiceTemplates";

const settings = { storeNameArabic: "متجر الاختبار", storeNameEnglish: "Test Store", phone: "0770" } as any;
const bundle = {
  record: { id: "repair-12345678", status: "completed", customerName: "عميل <script>", customerPhone: "0770", deviceModel: "iPhone 15", deviceImei: "IMEI-1", receivedDate: "2026-09-01", issueDescription: "شاشة", assignedTechnicianName: "فني", intakeScreenCondition: "مخدوشة", intakeBodyCondition: "جيد", intakePowersOn: true, privacyAcknowledged: true, backupConfirmed: true, simRemovedConfirmed: true, repairModeConfirmed: true, intakeAccessories: '["غطاء"]', chargeAmount: 30_000, completedDate: "2026-09-03", qaStatus: "passed" },
  diagnoses: [{ id: "diag-1", version: 1, findings: "خلل الشاشة", proposedWork: "تبديل الشاشة" }],
  estimates: [{ id: "est-1", diagnosisId: "diag-1", version: 1, status: "approved", scopeSummary: "تبديل الشاشة", validUntil: "2026-09-10", expectedDurationDays: 2, partsTotal: 20_000, laborTotal: 10_000, otherTotal: 0, discountAmount: 0, totalAmount: 30_000, decisionCustomerName: "الزبون", decisionEvidence: "موافقة خطية", items: [{ itemType: "part", description: "شاشة", quantity: 1, unitPrice: 20_000, lineTotal: 20_000 }, { itemType: "labor", description: "تركيب", quantity: 1, unitPrice: 10_000, lineTotal: 10_000 }] }],
  usedParts: [{ partName: "شاشة", quantity: 1 }],
  partRequests: [{ depositAmount: 7_000, depositRefundAmount: 2_000 }],
  qaInspections: [{ result: "passed", checklist: JSON.stringify({ repairedIssue: "pass", displayAndTouch: "pass", connectivity: "not_applicable" }), createdAt: "2026-09-03T10:00:00.000Z" }],
  claim: { claimNumber: "CL-1", problemDescription: "شاشة", decision: "approved", resolution: "replaced", resolutionNotes: "استبدال", resolutionEvidence: "إقرار", costDinar: 500_000, refundAmount: 0, resolutionInventoryId: "device-2", resolvedDate: "2026-09-03" },
};

describe("maintenance professional documents", () => {
  it("renders approved estimate scope, totals, validity and sanitized customer data", () => {
    const html = generateMaintenanceEstimateDocument(bundle, settings);
    expect(html).toContain("عرض سعر صيانة");
    expect(html).toContain("30,000 IQD");
    expect(html).toContain("2026-09-10");
    expect(html).toContain("عميل &lt;script&gt;");
    expect(html).not.toContain("عميل <script>");
  });

  it("renders QA checklist and the comprehensive delivery dossier", () => {
    const qa = generateMaintenanceQaDocument(bundle, settings);
    const lifecycle = generateMaintenanceLifecycleDocument(bundle, settings);
    expect(qa).toContain("محضر فحص الجودة");
    expect(qa).toContain("الشاشة واللمس");
    expect(lifecycle).toContain("إقرارات الخصوصية");
    expect(lifecycle).toContain("5,000 IQD");
    expect(lifecycle).toContain("خلل الشاشة");
  });

  it("renders warranty trace references and avoids a fabricated fixed warranty period", () => {
    const warranty = generateWarrantyResolutionDocument(bundle, settings);
    const intake = generateIntakeReceipt(bundle.record, settings);
    expect(warranty).toContain("محضر حل مطالبة ضمان");
    expect(warranty).toContain("device-2");
    expect(intake).toContain("إقرار الخصوصية");
    expect(intake).not.toContain("ضمان الصيانة: 7 أيام");
  });
});
