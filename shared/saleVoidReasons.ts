export const SALE_VOID_CUSTOM_REASON = "__custom__" as const;

export const SALE_VOID_REASON_PRESETS = [
  "تم تسجيل الفاتورة بالخطأ",
  "طلب الزبون إلغاء عملية الشراء",
  "تم تسجيل الفاتورة مرتين",
  "طريقة الدفع أو المبلغ غير صحيح",
  "الصنف أو الكمية المسجلة غير صحيحة",
  "تعذر إتمام أو تسليم الطلب",
] as const;

export type SaleVoidReasonPreset = (typeof SALE_VOID_REASON_PRESETS)[number];
