import { describe, it, expect } from "vitest";
import { generateMaintenancePaymentReceipt } from "../client/src/utils/maintenanceInvoiceTemplates";
const settings: any = { storeNameArabic: "متجر اختبار", storeNameEnglish: "Test", phone: "", address: "", storeNumber: "", logoUrl: "" };
const item = { id: "repair-test-1", customerName: "<b>عميل</b>", deviceModel: "phone", laborCost: 15000, partsCost: 20000 };
describe("rem24 repair customer documented receipts", () => {
  it("prints exact 45000/30000 rather than calling 75000 collected", () => {
    const html = generateMaintenancePaymentReceipt(item, { id: "event1", eventType: "delivered", amount: 45000, depositApplied: 30000, originalChargeAmount: 75000, paymentMethod: "cash" }, settings);
    for (const s of ["45,000", "30,000", "75,000", "المقبوض عند التسليم", "الوديعة المطبقة سابقاً", "&lt;b&gt;عميل&lt;/b&gt;"]) expect(html).toContain(s);
    for (const s of ["15,000", "20,000", "<b>عميل</b>"]) expect(html).not.toContain(s);
  });
  it("prints credit and mixed settlement separately from collected", () => {
    const html = generateMaintenancePaymentReceipt(item, { id: "event1", eventType: "delivered", amount: 15000, amountCollected: 15000, depositApplied: 30000, originalChargeAmount: 75000, paymentMethod: "credit", creditAmount: 30000, allocations: [{ paymentMethod: "cash", amountIqd: 10000 }, { paymentMethod: "card", amountIqd: 5000 }] }, settings);
    for (const s of ["المحول إلى ذمة", "15,000", "30,000", "10,000", "5,000", "نقدي", "بطاقة"]) expect(html).toContain(s);
    expect(() => generateMaintenancePaymentReceipt(item, { eventType: "delivered", amount: 75000, originalChargeAmount: 75000, depositApplied: 30000, paymentMethod: "cash" }, settings)).toThrow("متصالحة");
  });
  it("prints a deposit receipt and a cancelled custody release without repair revenue", () => {
    expect(generateMaintenancePaymentReceipt(item, { id: "deposit1", eventType: "service_deposit", amountIqd: 30000, paymentMethod: "cash", journalEntryId: "j1", cashTransactionId: "c1" }, settings)).toContain("إيصال عربون خدمة");
    const html = generateMaintenancePaymentReceipt(item, { id: "release1", eventType: "custody_released", recipientName: "عميل", confirmationReference: "signed-paper-1", outcome: "unrepairable" }, settings);
    expect(html).toContain("محضر رد جهاز غير مصلح"); expect(html).toContain("signed-paper-1"); expect(html).toContain("0 IQD"); expect(html).not.toContain("15,000");
  });
});
