import type { SalesEntry } from "@/types/sales";

type Locale = "ar" | "en" | "ckb";
const copy = (locale: Locale, ar: string, en: string, ckb: string) => locale === "ckb" ? ckb : locale === "en" ? en : ar;

/** Presentation only: invoice upfront evidence is never a later account collection. */
export function salePaymentDisplay1221(entry: SalesEntry, locale: Locale = "ar") {
  const t = (ar: string, en: string, ckb: string) => copy(locale, ar, en, ckb);
  const saleTypes: Record<string, string> = {
    cash: t("بيع مسدد بالكامل", "Fully paid sale", "فرۆشتنی بە تەواوی دراو"),
    credit: t("بالأجل", "Credit sale", "فرۆشتن بە قەرز"),
    partial: t("جزئي", "Partial", "بەشەکی"),
    installment: t("أقساط", "Installments", "قیست"),
    delivery: t("توصيل", "Delivery", "گەیاندن"),
  };
  const saleType = saleTypes[entry.saleType || ""] || t("نوع البيع غير محدد", "Sale type not specified", "جۆری فرۆشتن دیاری نەکراوە");
  const validAmount = (value: number | undefined) => typeof value === "number" && Number.isFinite(value) && value >= 0;
  const paid = validAmount(entry.paidNowDinar) ? entry.paidNowDinar! : entry.saleType === "cash" && validAmount(entry.priceDinar) ? entry.priceDinar : entry.saleType === "credit" || entry.saleType === "delivery" ? 0 : undefined;
  const paidUSD = entry.saleType === "cash" && entry.paidNowDinar == null && validAmount(entry.priceUSD) && entry.priceUSD > 0 ? entry.priceUSD : undefined;
  const method = entry.paymentMethod === "cash" ? t("نقدي", "Cash", "نەخت") : entry.paymentMethod === "electronic" ? t("إلكتروني", "Electronic", "ئەلیکترۆنی") : undefined;
  const voided = entry.status === "voided";
  let paymentLabel = t("المقبوض عند البيع غير متاح", "Payment at sale unavailable", "پارەی وەرگیراو لە فرۆشتندا بەردەست نییە");
  if (voided) paymentLabel = t("فاتورة ملغاة — ليس قبضاً قائماً", "Voided invoice — not an active receipt", "پسوڵەی هەڵوەشاوە — وەرگرتنی چالاک نییە");
  else if (paid === 0 && !paidUSD) paymentLabel = t("لا دفعة عند البيع", "No payment at sale", "هیچ پارەیەک لە فرۆشتندا وەرنەگیراوە");
  else if (paid != null || paidUSD) {
    paymentLabel = entry.saleType === "cash"
      ? entry.paymentMethod === "cash" ? t("دفع نقدي كامل", "Full cash payment", "پارەدانی تەواوی نەخت") : entry.paymentMethod === "electronic" ? t("دفع إلكتروني كامل", "Full electronic payment", "پارەدانی تەواوی ئەلیکترۆنی") : t("دفع كامل — الطريقة غير متاحة", "Full payment — method unavailable", "پارەدانی تەواو — شێواز بەردەست نییە")
      : entry.paymentMethod === "cash" ? t("دفعة مقدمة نقدية", "Upfront cash payment", "پێشەکی نەخت") : entry.paymentMethod === "electronic" ? t("دفعة مقدمة إلكترونية", "Upfront electronic payment", "پێشەکی ئەلیکترۆنی") : t("دفعة مقدمة — الطريقة غير متاحة", "Upfront payment — method unavailable", "پێشەکی — شێواز بەردەست نییە");
  }
  const money = (amount: number | undefined) => amount == null ? t("غير متاح", "Unavailable", "بەردەست نییە") : `${amount.toLocaleString("en-US")} IQD`;
  const receivable = entry.saleType === "credit" || entry.saleType === "partial";
  return {
    saleType, paymentLabel,
    // A recorded method without receipt evidence must not imply any money moved.
    recordedMethod: !voided && !paidUSD && (paid == null || paid === 0) && method ? `${t("طريقة مسجلة، وليست إثبات قبض", "Recorded method, not receipt evidence", "شێوازی تۆمارکراو، نەک بەڵگەی وەرگرتنی پارە")}: ${method}` : undefined,
    paidLabel: entry.saleType === "partial" ? t("الدفعة المقدمة عند البيع", "Original upfront payment", "پێشەکی لە کاتی فرۆشتندا") : t("المقبوض عند البيع", "Payment at sale", "پارەی وەرگیراو لە فرۆشتندا"),
    paidText: voided ? "—" : paidUSD ? [paid ? money(paid) : undefined, `$${paidUSD.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`].filter(Boolean).join(" / ") : paid === 0 && entry.priceDinar === 0 && entry.priceUSD > 0 ? "$0.00" : money(paid),
    debtLabel: t("صافي المسجل على حساب الدين", "Net invoice debt charge", "پوختەی تۆمارکراو لە هەژماری قەرز"),
    debtText: receivable ? money(typeof entry.remainingDinar === "number" && Number.isFinite(entry.remainingDinar) ? entry.remainingDinar : undefined) : undefined,
    note: receivable
      ? t("صافي المسجل هو أثر الفاتورة على حساب الدين مع تعديلات الإرجاع والتبديل، وليس رصيد الحساب الحالي بعد التحصيل. التحصيلات اللاحقة في كشف حساب الزبون.", "Net invoice debt charge includes invoice-linked return and exchange adjustments, not the account’s current balance after collections. Later collections appear in the customer account statement.", "پوختەی تۆمارکراو کاریگەری پسوڵەکەیە لە هەژماری قەرز لەگەڵ گۆڕانکاری گەڕاندنەوە و ئاڵوگۆڕ، نەک باڵانسی ئێستای هەژمار دوای وەرگرتنی پارە. وەرگرتنەکانی دواتر لە کشفی هەژماری کڕیار دەردەکەون.")
      : entry.saleType === "delivery" ? t("تحصيل شركة التوصيل منفصل؛ قيمة الفاتورة ليست قبضاً عند البيع.", "Delivery company collections are separate; invoice value is not payment at sale.", "وەرگرتنی پارەی کۆمپانیای گەیاندن جیاوازە؛ بەهای پسوڵە پارەی وەرگیراو لە فرۆشتندا نییە.")
      : entry.saleType === "installment" ? t("الدفعة الأولى غير مثبتة في بيانات هذه الفاتورة إن ظهرت غير متاحة. الأقساط والتحصيلات اللاحقة في كشف الأقساط.", "An unavailable upfront amount is not evidenced in this invoice data. Later installments and collections appear in the installment statement.", "ئەگەر پێشەکی بەردەست نەبێت، لە داتای ئەم پسوڵەیەدا نەسەلمێنراوە. قیست و وەرگرتنی پارەی دواتر لە کشفی قیستەکان دەردەکەون.") : undefined,
  };
}

export function SalePaymentTags1221({ entry, locale }: { entry: SalesEntry; locale?: Locale }) {
  const display = salePaymentDisplay1221(entry, locale);
  return <div data-sale-payment-tags className="pearl-sales-review-tags">
    <span className="pearl-sales-tag">{display.saleType}</span>
    <span className="pearl-sales-tag">{display.paymentLabel}</span>
    {display.recordedMethod && <small>{display.recordedMethod}</small>}
  </div>;
}

export function SalePaymentTotals1221({ entry, locale }: { entry: SalesEntry; locale?: Locale }) {
  const display = salePaymentDisplay1221(entry, locale);
  return <div data-sale-payment-summary>
    <dl className="pearl-sales-review-totals">
      <div><dt>{display.paidLabel}</dt><dd><bdi dir="ltr">{display.paidText}</bdi></dd></div>
      {display.debtText != null && <div><dt>{display.debtLabel}</dt><dd><bdi dir="ltr">{entry.status === "voided" ? "—" : display.debtText}</bdi></dd></div>}
    </dl>
    {display.note && <p className="pearl-sales-review-note">{display.note}</p>}
  </div>;
}
