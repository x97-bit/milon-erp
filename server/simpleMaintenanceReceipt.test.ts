import { describe, expect, it } from "vitest";
import { generateDeliveryReceipt, generateGroupedDeliveryReceipt, generateInternalInvoice, generateSimpleMaintenanceReceipt } from "../client/src/utils/maintenanceInvoiceTemplates";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";
const settings: any = {
  storeNameArabic: 'متجر <img src=x onerror="alert(1)">',
  storeNameEnglish: "Lab",
  phone: "",
  address: "",
  storeNumber: "",
  logoUrl: "",
};
const item: any = {
  id: "1fe393da-92df-4e0a-9985-03a0ff9722af",
  customerName: '<script>alert("private")</script>',
  deviceModel: "هاتف اختبار",
  issueDescription: '<img src=x onerror="alert(2)">',
  notes: "<iframe src=https://evil.invalid>",
  chargeAmount: 50000,
  receivedDate: "2026-10-23",
  paymentMethod: "credit",
  workflowTemplateSnapshot: JSON.stringify(createSimpleMaintenanceSnapshot({
    partSource: "manual", partDescription: "شاشة", quantity: 1,
    partCharge: 30000, laborCharge: 20000, chargeAmount: 50000,
    actualPartCost: 18000, actualLaborCost: 7000,
  })),
};
describe("simple maintenance receipt", () => {
  it.each([false, true])("escapes dynamic device, customer and store values (delivery=%s)", (delivery) => {
    const html = generateSimpleMaintenanceReceipt(item, settings, delivery);
    expect(html).not.toContain('<script>alert("private")</script>');
    expect(html).not.toContain("<img src=x onerror=");
    expect(html).not.toContain("<iframe src=https://evil.invalid>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img");
    expect(html).toContain("script-src 'none'");
  });
  it("preserves intake with only the stored service total, part description and intake notes", () => {
    const html = generateSimpleMaintenanceReceipt(item, settings);
    for (const text of ["المبلغ الإجمالي", "50,000", "لم يسجّل تحصيل", "شاشة", "ملاحظات الاستلام"])
      expect(html).toContain(text);
    for (const text of ["سعر القطعة للزبون", "أجرة العمل", "30,000", "20,000", "18,000", "7,000", "QA", "اجتياز"])
      expect(html).not.toContain(text);
  });
  it("prints one saved service total on delivery and excludes prices, part description and free-form work notes from HTML itself", () => {
    const html = generateSimpleMaintenanceReceipt({ ...item, notes: "PRIVATE WORK NOTE: 18,000 IQD" }, settings, true);
    for (const text of ["إيصال تسليم صيانة", "المبلغ الإجمالي", "50,000", "آجل — دين لنا", "تسري مدة ضمان الصيانة وشروطها", "توقيع الزبون", "توقيع المحل", "هاتف اختبار"])
      expect(html).toContain(text);
    for (const text of ["سعر القطعة للزبون", "أجرة العمل", "30,000", "20,000", "18,000", "7,000", "شاشة", "القطعة المطلوبة", "ملاحظات الاستلام", "PRIVATE WORK NOTE", "actualPartCost", "partCharge", "laborCharge", "QA"])
      expect(html).not.toContain(text);
    const financial = html.match(/<section data-receipt-financial[\s\S]*?<\/section>/)?.[0];
    expect(financial?.match(/ IQD/g)).toHaveLength(1);
    expect(financial).not.toContain("<table");
    expect(html).not.toContain("لم يسجّل تحصيل");
  });
  it.each([false, true])("uses neutral amount ink, A4 paper, and English Baghdad dates (delivery=%s)", (delivery) => {
    const html = generateSimpleMaintenanceReceipt({ ...item, receivedDate: "2026-10-22T22:30:00Z", expectedCompletionDate: "2026-10-25" }, settings, delivery);
    expect(html).toContain("23 Oct 2026");
    expect(html).toContain("25 Oct 2026");
    expect(html).toContain("@page { size: A4;");
    expect(html).toContain(">المبلغ الإجمالي</span>");
    expect(html).not.toContain("مقابل الخدمة");
    const financial = html.match(/<section data-receipt-financial[\s\S]*?<\/section>/)?.[0];
    expect(financial).toContain("color:#111;");
    for (const color of ["#b8642f", "#1e40af", "#d97706", "#059669"])
      expect(financial).not.toContain(color);
  });
  it.each([false, true])("prints zero or legacy saved amount without recalculating breakdown and never mutates the record (delivery=%s)", (delivery) => {
    const before = JSON.stringify(item);
    const zero = generateSimpleMaintenanceReceipt({ ...item, chargeAmount: 0 }, settings, delivery);
    expect(zero).toContain(">0 IQD</bdi>");
    expect(zero).not.toContain("50,000");
    const legacy = generateSimpleMaintenanceReceipt({ ...item, chargeAmount: "15000", workflowTemplateSnapshot: null, receivedDate: "invalid" }, settings, delivery);
    expect(legacy).toContain("15,000");
    expect(legacy).not.toContain("تفصيل السعر");
    expect(legacy).not.toContain("NaN");
    expect(JSON.stringify(item)).toBe(before);
  });
  it.each([["cash", "نقدي"], ["card", "بطاقة"], ["credit", "آجل — دين لنا"], ["unknown", "محفوظة في السجل"]])("preserves the saved delivery payment method %s without claiming a paid amount", (paymentMethod, label) => {
    const html = generateSimpleMaintenanceReceipt({ ...item, paymentMethod }, settings, true);
    expect(html).toContain(`طريقة الدفع: ${label}`);
    expect(html).not.toContain("المبلغ المدفوع");
    expect(html).not.toContain("تم التحصيل");
  });
  it("keeps the confidential internal invoice detailed, while legacy customer delivery invoices remain charge-total only", () => {
    const legacy = { ...item, partsCost: 18000, laborCost: 7000, status: "delivered", qaStatus: "overridden" };
    const internal = generateInternalInvoice(legacy, settings);
    for (const text of ["فاتورة داخلية", "سري - للاستخدام الداخلي", "تكلفة قطع الغيار", "أجرة العمل (الفني)", "18,000", "7,000"])
      expect(internal).toContain(text);
    for (const html of [generateDeliveryReceipt(legacy, settings), generateGroupedDeliveryReceipt({ customerName: "زبون اختبار", customerPhone: "", receivedDate: legacy.receivedDate, devices: [legacy] }, settings)]) {
      expect(html).toContain("50,000");
      for (const text of ["تكلفة قطع الغيار", "أجرة العمل (الفني)", "18,000", "7,000", "سعر القطعة للزبون", "QA:", "تجاوز موثق"])
        expect(html).not.toContain(text);
    }
  });
});
