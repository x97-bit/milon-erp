/*
 * Presentation helpers for the general journal (دفتر اليومية).
 * Labels only — they never change amounts, ordering or which entries exist.
 */

const ENTRY_TYPE_LABELS: Record<string, string> = {
  sale: "بيع",
  sale_down_payment: "دفعة مقدمة لفاتورة جزئية",
  sale_return: "مرتجع مبيعات",
  sale_void: "إلغاء فاتورة",
  sale_refund: "رد غير نقدي لعميل",
  exchange_adjustment: "فرق استبدال",
  expense: "مصروف",
  purchase: "شراء",
  supplier_payment: "دفعة مورد",
  debt_collection: "تحصيل دين",
  debt_repayment: "سداد دين علينا",
  installment_collection: "تحصيل قسط",
  deposit: "إيداع",
  withdrawal: "سحب",
  cash_register_open: "فتح القاصة",
  cash_register_close: "إغلاق القاصة",
  delivery_settlement: "تسوية توصيل",
  maintenance: "صيانة",
  maintenance_part_deposit: "عربون قطعة صيانة",
  maintenance_part_deposit_refund: "رد عربون قطعة",
  payroll_payment: "صرف راتب",
  advance_repayment: "سداد قسط سلفة",
  salary: "راتب",
  warranty_refund: "استرداد ضمان",
  return: "مرتجع",
  exchange: "استبدال",
  inventory_opening: "رصيد افتتاحي للمخزون",
  inventory_opening_void: "إلغاء إضافة مخزون موجود",
};

const REFERENCE_LABELS: Record<string, string> = {
  sale: "فاتورة بيع",
  sale_void: "إلغاء فاتورة",
  return: "مرتجع",
  exchange: "استبدال",
  expense: "مصروف",
  purchase: "مشتريات",
  supplier_payment: "دفعة مورد",
  debt_payment: "دفعة دين",
  installment_payment: "دفعة قسط",
  cash_session: "جلسة قاصة",
  cash_transaction: "حركة قاصة",
  delivery_settlement: "تسوية توصيل",
  maintenance: "صيانة داخلية",
  maintenance_archived: "صيانة مؤرشفة",
  maintenance_cancellation: "إلغاء صيانة",
  maintenance_part_request: "طلب قطعة",
  external_maintenance: "صيانة زبون",
  external_maintenance_cancellation: "إلغاء صيانة زبون",
  payroll: "مسير رواتب",
  financial_reversal: "قيد عكسي",
  warranty_claim: "مطالبة ضمان",
  warranty_replacement: "استبدال ضمان",
  stock_count: "جرد",
  inventory_deletion_cleanup: "تسوية حذف مخزون",
  adjustment: "تسوية",
  manual: "يدوي",
  inventory_manual_batch: "إضافة مخزون موجود",
};

export function journalEntryTypeLabel(type: string | null | undefined): string {
  if (!type) return "غير مصنف";
  if (ENTRY_TYPE_LABELS[type]) return ENTRY_TYPE_LABELS[type];
  if (type.endsWith("_reversal")) {
    const base = type.slice(0, -"_reversal".length);
    return `عكس ${ENTRY_TYPE_LABELS[base] ?? base}`;
  }
  return type;
}

export function journalReferenceLabel(type: string | null | undefined): string | null {
  if (!type) return null;
  return REFERENCE_LABELS[type] ?? type;
}

/** Entry types that reverse an earlier entry are shown with a distinct marker. */
export function isReversalEntry(type: string | null | undefined): boolean {
  return Boolean(type && (type.endsWith("_reversal") || type === "sale_void"));
}

export type JournalPeriodPreset = "today" | "last7" | "thisMonth" | "lastMonth" | "all" | "custom";

export const JOURNAL_PERIOD_OPTIONS: { id: Exclude<JournalPeriodPreset, "custom">; label: string }[] = [
  { id: "today", label: "اليوم" },
  { id: "last7", label: "آخر 7 أيام" },
  { id: "thisMonth", label: "هذا الشهر" },
  { id: "lastMonth", label: "الشهر الماضي" },
  { id: "all", label: "كل الفترات" },
];

export function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Inclusive local-calendar range for a preset; empty strings mean "unbounded". */
export function journalPeriodRange(preset: Exclude<JournalPeriodPreset, "custom">, now = new Date()): { from: string; to: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (preset) {
    case "today":
      return { from: toIsoDate(today), to: toIsoDate(today) };
    case "last7": {
      const start = new Date(today);
      start.setDate(start.getDate() - 6);
      return { from: toIsoDate(start), to: toIsoDate(today) };
    }
    case "thisMonth":
      return { from: toIsoDate(new Date(today.getFullYear(), today.getMonth(), 1)), to: toIsoDate(today) };
    case "lastMonth":
      return {
        from: toIsoDate(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
        to: toIsoDate(new Date(today.getFullYear(), today.getMonth(), 0)),
      };
    case "all":
    default:
      return { from: "", to: "" };
  }
}

export function formatIqd(value: number): string {
  return `${Math.round(value).toLocaleString("en-US")} IQD`;
}

export function formatUsd(value: number): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
