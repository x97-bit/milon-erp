import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import {
  formatCount,
  formatDay,
  formatIQD,
  formatSigned,
  formatUSD,
  type ReportDocument,
  type ReportMetric,
  type ReportTable,
} from "./reportsHubExports";

/**
 * Pure mapping from the read-only `reports.*` router outputs to one
 * ReportDocument per destination. The screen, the PDF and the Excel file all
 * render this same document, so the three never disagree. IQD and USD are
 * never added together or converted.
 */
type Outputs = inferRouterOutputs<AppRouter>["reports"];
export type SalesReport = Outputs["sales"];
export type PurchasesReport = Outputs["purchases"];
export type ReturnsReport = Outputs["returns"];
export type StockReport = Outputs["stock"];
export type ReportKey = ReportDocument["key"];
export type Translate = (arabic: string, english: string) => string;
export type DocumentContext = { text: Translate; storeName: string; periodLabel: string; generatedAt: string };

const PRODUCT_TYPES: Record<string, [string, string]> = {
  phone: ["هاتف", "Phone"],
  tablet: ["تابلت", "Tablet"],
  accessory: ["إكسسوار", "Accessory"],
  spare_part: ["قطعة غيار", "Spare part"],
  other: ["أخرى", "Other"],
};
export function productTypeLabel(type: string, text: Translate) {
  const label = PRODUCT_TYPES[type] ?? PRODUCT_TYPES.other;
  return text(label[0], label[1]);
}
const SALE_TYPES: Record<string, [string, string]> = {
  cash: ["نقدي", "Cash"],
  credit: ["دين", "Credit"],
  partial: ["جزئي", "Partial"],
  installment: ["أقساط", "Installment"],
  delivery: ["توصيل", "Delivery"],
};
const PAYMENT_METHODS: Record<string, [string, string]> = {
  cash: ["نقد", "Cash"],
  card: ["بطاقة", "Card"],
  transfer: ["تحويل", "Transfer"],
  zain_cash: ["زين كاش", "Zain Cash"],
  electronic: ["إلكتروني", "Electronic"],
};
export const REFUND_METHODS: Record<string, [string, string]> = {
  cash: ["نقداً", "Cash"],
  electronic: ["إلكتروني", "Electronic"],
  debt: ["خصم من الدين", "Debt credit"],
  installment: ["خصم من الأقساط", "Installment credit"],
  delivery: ["عبر التوصيل", "Via delivery"],
  other: ["أخرى", "Other"],
};
function pick(map: Record<string, [string, string]>, key: string, text: Translate) {
  const label = map[key];
  return label ? text(label[0], label[1]) : key || "—";
}
export function saleTypeLabel(saleType: string, paymentMethod: string, text: Translate) {
  const type = pick(SALE_TYPES, saleType, text);
  return saleType === "cash" && paymentMethod && paymentMethod !== "cash" ? `${type} · ${pick(PAYMENT_METHODS, paymentMethod, text)}` : type;
}
function truncationNote(truncated: boolean | undefined, text: Translate): string | undefined {
  return truncated ? text("يعرض أحدث 1000 سجل فقط؛ الملخص يشمل كامل الفترة.", "Shows the latest 1,000 rows only; the summary covers the whole period.") : undefined;
}
function base(key: ReportKey, title: string, ctx: DocumentContext, metrics: ReportMetric[], tables: ReportTable[], truncated?: boolean): ReportDocument {
  return { key, title, storeName: ctx.storeName, periodLabel: ctx.periodLabel, generatedAt: ctx.generatedAt, metrics, tables, truncated: Boolean(truncated) };
}

export function buildSalesDocument(data: SalesReport, ctx: DocumentContext): ReportDocument {
  const { text } = ctx;
  const s = data.summary;
  const doc = base("sales", text("تقرير المبيعات", "Sales report"), ctx, [
    { label: text("عدد المبيعات", "Sales"), value: formatCount(s.salesCount), helper: text(`${formatCount(s.itemsSold)} قطعة مباعة`, `${formatCount(s.itemsSold)} items sold`) },
    { label: text("المبيعات بالدينار", "Sales in IQD"), value: formatIQD(s.totalDinar), helper: s.discountDinar ? text(`خصم ${formatIQD(s.discountDinar)}`, `Discount ${formatIQD(s.discountDinar)}`) : undefined },
    { label: text("المبيعات بالدولار", "Sales in USD"), value: formatUSD(s.totalUSD) },
    { label: text("الربح بالدينار", "Profit in IQD"), value: formatIQD(s.profitDinar), helper: text(`هامش ${s.marginPercent}% · مرتجعات ${formatCount(s.returnsCount)}`, `Margin ${s.marginPercent}% · ${formatCount(s.returnsCount)} returns`) },
  ], [
    {
      title: text("حسب البائع", "By seller"),
      columns: [
        { label: text("البائع", "Seller") },
        { label: text("العدد", "Count"), kind: "number" },
        { label: text("دينار", "IQD"), kind: "iqd" },
        { label: text("دولار", "USD"), kind: "usd" },
        { label: text("الربح", "Profit"), kind: "iqd" },
      ],
      rows: data.bySeller.map((r) => [r.sellerName, r.salesCount, r.totalDinar, r.totalUSD, r.profitDinar]),
    },
    {
      title: text("الأكثر مبيعاً", "Top items"),
      columns: [
        { label: text("الصنف", "Item") },
        { label: text("النوع", "Type") },
        { label: text("الكمية", "Qty"), kind: "number" },
        { label: text("دينار", "IQD"), kind: "iqd" },
        { label: text("دولار", "USD"), kind: "usd" },
        { label: text("الربح", "Profit"), kind: "iqd" },
      ],
      rows: data.topItems.map((r) => [r.label, productTypeLabel(r.productType, text), r.quantity, r.revenueDinar, r.revenueUSD, r.profitDinar]),
    },
    {
      title: text("الفواتير", "Invoices"),
      columns: [
        { label: text("التاريخ", "Date") },
        { label: text("الفاتورة", "Invoice") },
        { label: text("الزبون", "Customer") },
        { label: text("البائع", "Seller") },
        { label: text("النوع", "Type") },
        { label: text("القطع", "Items"), kind: "number" },
        { label: text("دينار", "IQD"), kind: "iqd" },
        { label: text("دولار", "USD"), kind: "usd" },
        { label: text("الربح", "Profit"), kind: "iqd" },
      ],
      rows: data.rows.map((r) => [formatDay(r.saleDate), r.invoiceNumber || "—", r.customerName || "—", r.sellerName || "—", saleTypeLabel(r.saleType, r.paymentMethod, text), r.itemsCount, r.totalDinar, r.totalUSD, r.profitDinar]),
      note: truncationNote(data.truncated, text),
    },
  ], data.truncated);
  if (data.truncated) doc.tables[2].note = text("تعرض الشاشة أحدث 1000 فاتورة؛ PDF وExcel يجلبان كامل الفترة، أو يتوقفان دون ملف جزئي إذا تغيّرت البيانات أو تجاوزت الحد الآمن.", "The screen shows the latest 1,000 invoices; PDF and Excel fetch the whole period, or stop without a partial file if data changes or exceeds the safe limit.");
  if (data.exportPage?.verified && !data.truncated && data.rows.length === data.summary.salesCount && data.rows.length === data.exportPage.rowCount) {
    doc.salesExport1218 = { snapshot: data.exportPage.snapshot, rowCount: data.rows.length };
  }
  return doc;
}

/** «من زبون · البائع» for purchases bought from a walk-in customer. */
export function purchaseSourceLabel(row: { supplierName: string; sourceType?: "customer" | "supplier"; sellerName?: string | null }, text: Translate) {
  if (row.sourceType !== "customer") return row.supplierName;
  return `${text("من زبون", "From customer")} · ${row.sellerName || row.supplierName || "—"}`;
}
/** Used only under the explicitly initial-payment section, never a current debt badge. */
export function purchasePaymentLabel(status: "paid" | "partial" | "credit" | null | undefined, text: Translate) {
  if (status === "paid") return text("مدفوع", "Paid");
  if (status === "partial") return text("جزئي", "Partial");
  if (status === "credit") return text("آجل", "Credit");
  return "—";
}
function customerHelper(s: { quantity: number; customerCount?: number; customerIQD?: number; customerUSD?: number }, text: Translate) {
  const units = text(`${formatCount(s.quantity)} قطعة`, `${formatCount(s.quantity)} units`);
  if (!s.customerCount) return units;
  const amounts = [s.customerIQD ? formatIQD(s.customerIQD) : "", s.customerUSD ? formatUSD(s.customerUSD) : ""].filter(Boolean).join(" · ");
  return `${units} · ${text(`${formatCount(s.customerCount)} من زبائن`, `${formatCount(s.customerCount)} from customers`)}${amounts ? ` (${amounts})` : ""}`;
}
// Mixed-currency columns cannot use kind=number for money: the shared PDF/Excel
// number formatter rounds to integers. Format in the row's currency instead.
function purchaseMoney(value: number | null | undefined, currency: "IQD" | "USD" | null | undefined) {
  return value === null || value === undefined || !currency ? "—" : currency === "USD" ? formatUSD(value) : formatIQD(value);
}
function purchaseItem(row: PurchasesReport["rows"][number]) {
  return `${[row.name, row.model].filter(Boolean).join(" ") || "—"} · #${row.id}`;
}
function initialPaymentLabel(row: PurchasesReport["rows"][number], text: Translate) {
  if (!row.paymentStatus || row.paymentBasis === "unknown") return text("غير معروف", "Unknown");
  const label = `${purchasePaymentLabel(row.paymentStatus, text)} · ${text("عند الشراء", "at purchase")}`;
  const legacy = row.paymentBasis === "legacy_initial" ? ` · ${text("سجل قديم", "legacy")}` : "";
  const reversed = row.paymentReversed ? ` · ${text("عُكست دفعة الشراء", "initial payment reversed")}` : "";
  return label + legacy + reversed;
}
export function buildPurchasesDocument(data: PurchasesReport, ctx: DocumentContext): ReportDocument {
  const { text } = ctx;
  const s = data.summary;
  return base("purchases", text("تقرير المشتريات", "Purchases report"), ctx, [
    { label: text("عدد المشتريات", "Purchases"), value: formatCount(s.purchasesCount), helper: customerHelper(s, text) },
    { label: text("المشتريات بالدينار", "Purchased in IQD"), value: formatIQD(s.totalIQD), helper: text(`دفعات موردين غير معكوسة ${formatIQD(s.paidIQD)}`, `Unreversed supplier payments ${formatIQD(s.paidIQD)}`) },
    { label: text("المشتريات بالدولار", "Purchased in USD"), value: formatUSD(s.totalUSD), helper: text(`دفعات موردين غير معكوسة ${formatUSD(s.paidUSD)}`, `Unreversed supplier payments ${formatUSD(s.paidUSD)}`) },
    { label: text("المتبقي للموردين", "Owed to suppliers"), value: `${formatIQD(s.remainingIQD)} · ${formatUSD(s.remainingUSD)}`, helper: text("الرصيد الحالي", "Current balance") },
  ], [
    {
      title: text("حسب المورد", "By supplier"),
      columns: [
        { label: text("المورد", "Supplier") },
        { label: text("العدد", "Count"), kind: "number" },
        { label: text("مشتريات", "Purchased"), kind: "iqd" },
        { label: text("مشتريات", "Purchased"), kind: "usd" },
        { label: text("غير معكوس", "Unreversed paid"), kind: "iqd" },
        { label: text("غير معكوس", "Unreversed paid"), kind: "usd" },
        { label: text("الرصيد الحالي", "Current balance"), kind: "iqd" },
        { label: text("الرصيد الحالي", "Current balance"), kind: "usd" },
      ],
      rows: data.suppliers.map((r) => [r.name, r.purchasesCount, r.purchasedIQD, r.purchasedUSD, r.paidIQD, r.paidUSD, r.balanceIQD, r.balanceUSD]),
      note: text("الدفعات غير المعكوسة بتاريخ الفترة تخص الموردين فقط، وتشمل التسديدات العامة غير الموزعة على المشتريات؛ الأرصدة حالية وليست أرصدة نهاية الفترة.", "Unreversed payments dated in the period are supplier-only and include general settlements not allocated to purchases; balances are current, not period-end balances."),
    },
    {
      title: text("المشتريات", "Purchases"),
      columns: [
        { label: text("التاريخ", "Date") },
        { label: text("المورد", "Supplier") },
        { label: text("الصنف", "Item") },
        { label: text("النوع", "Type") },
        { label: text("الكمية", "Qty"), kind: "number" },
        { label: text("العملة", "Currency") },
        { label: text("السعر", "Unit price"), kind: "number" },
        { label: text("الإجمالي", "Total"), kind: "number" },
        { label: text("الوجهة", "Destination") },
      ],
      rows: data.rows.map((r) => [
        formatDay(r.purchaseDate), purchaseSourceLabel(r, text), purchaseItem(r), productTypeLabel(r.productType, text), r.quantity, r.currency,
        purchaseMoney(r.unitPrice, r.currency), purchaseMoney(r.total, r.currency),
        r.destination === "maintenance" ? text("الصيانة", "Maintenance") : text("المخزن", "Warehouse"),
      ]),
      note: truncationNote(data.truncated, text),
    },
    {
      title: text("شروط الدفع عند الشراء — وليست الذمة الحالية", "Initial purchase payment terms — not current debt"),
      columns: [
        { label: text("التاريخ", "Date") },
        { label: text("الشراء / المرجع", "Purchase / reference"), width: 23 },
        { label: text("العملة", "Currency") },
        { label: text("الإجمالي الأصلي", "Initial total") },
        { label: text("حالة الدفع الأصلية", "Initial payment status"), width: 20 },
        { label: text("المدفوع عند الشراء", "Paid at purchase") },
        { label: text("المتبقي عند الشراء", "Remaining at purchase") },
        { label: text("الاستحقاق الأصلي", "Initial due date") },
      ],
      rows: data.rows.map((r) => [
        formatDay(r.purchaseDate), purchaseItem(r), r.paymentCurrency || "—", purchaseMoney(r.paymentTotal, r.paymentCurrency),
        initialPaymentLabel(r, text), purchaseMoney(r.paidNow, r.paymentCurrency), purchaseMoney(r.remaining, r.paymentCurrency), r.dueDate ? formatDay(r.dueDate) : "—",
      ]),
      note: text("هذه لقطة الدفع والاستحقاق عند تسجيل الشراء؛ قد يكون الآجل أو المتبقي سُدد لاحقاً. تسديدات المورد العامة لا تُوزع على شراء محدد، فلا تمثل الأرقام ديناً حالياً أو متأخراً. عكس دفعة الشراء يُذكر دون تغيير اللقطة الأصلية؛ «غير معروف» لا يعني صفراً.", "These are initial payment and due-date snapshots; credit or remaining amounts may have been settled later. General supplier settlements cannot be allocated to a purchase, so these figures are not current or overdue debt. Initial-payment reversals are flagged without rewriting the snapshot; Unknown does not mean zero."),
    },
  ], data.truncated);
}

export function buildReturnsDocument(data: ReturnsReport, ctx: DocumentContext): ReportDocument {
  const { text } = ctx;
  const s = data.summary;
  const methods = Object.entries(data.byMethod).filter(([, v]) => v.count > 0);
  return base("returns", text("تقرير المرتجعات", "Returns report"), ctx, [
    { label: text("عدد المرتجعات", "Returns"), value: formatCount(s.returnsCount), helper: text(`${formatCount(s.returnedQuantity)} قطعة`, `${formatCount(s.returnedQuantity)} units`) },
    { label: text("المسترد بالدينار", "Refunded IQD"), value: formatIQD(s.refundDinar), helper: text(`نقداً ${formatIQD(s.cashRefundDinar)}`, `Cash ${formatIQD(s.cashRefundDinar)}`) },
    { label: text("المسترد بالدولار", "Refunded USD"), value: formatUSD(s.refundUSD) },
    { label: text("الاستبدالات", "Exchanges"), value: formatCount(s.exchangesCount), helper: text(`فرق ${formatSigned(s.exchangeDifferenceDinar)} د.ع`, `Difference ${formatSigned(s.exchangeDifferenceDinar)} IQD`) },
  ], [
    {
      title: text("حسب طريقة الاسترداد", "By refund method"),
      columns: [{ label: text("الطريقة", "Method") }, { label: text("العدد", "Count"), kind: "number" }, { label: text("المبلغ", "Amount"), kind: "iqd" }],
      rows: methods.map(([key, v]) => [pick(REFUND_METHODS, key, text), v.count, v.refundDinar]),
    },
    {
      title: text("المرتجعات", "Returns"),
      columns: [
        { label: text("التاريخ", "Date") },
        { label: text("الصنف", "Item") },
        { label: text("الفاتورة الأصلية", "Original invoice") },
        { label: text("الزبون", "Customer") },
        { label: text("الكمية", "Qty"), kind: "number" },
        { label: text("المسترد", "Refund"), kind: "iqd" },
        { label: text("المسترد", "Refund"), kind: "usd" },
        { label: text("الطريقة", "Method") },
        { label: text("السبب", "Reason") },
      ],
      rows: data.returns.map((r) => [
        formatDay(r.returnDate), r.itemName, r.invoiceNumber ? `${r.invoiceNumber} · ${formatDay(r.saleDate)}` : "—", r.customerName || "—", r.quantity,
        r.refundDinar, r.refundUSD, pick(REFUND_METHODS, r.refundMethod, text), r.reason || "—",
      ]),
      note: truncationNote(data.truncated, text),
    },
    {
      title: text("الاستبدالات", "Exchanges"),
      columns: [
        { label: text("التاريخ", "Date") },
        { label: text("الفاتورة", "Invoice") },
        { label: text("الزبون", "Customer") },
        { label: text("الصنف القديم", "Returned item") },
        { label: text("الصنف الجديد", "New item") },
        { label: text("الفرق", "Difference"), kind: "signed" },
        { label: text("الفرق $", "Difference $"), kind: "usd" },
        { label: text("السبب", "Reason") },
      ],
      rows: data.exchanges.map((r) => [formatDay(r.exchangeDate), r.invoiceNumber || "—", r.customerName || "—", r.originalItem, r.newItem, r.differenceDinar, r.differenceUSD, r.reason || "—"]),
    },
  ], data.truncated);
}

/** Chip order for the stock report type filter; `all` is the full count sheet. */
export const STOCK_FILTER_LABELS: Record<string, [string, string]> = {
  all: ["الكل", "All"],
  phone: ["هواتف", "Phones"],
  accessory: ["إكسسوارات", "Accessories"],
  spare_part: ["قطع غيار", "Spare parts"],
  other: ["أخرى", "Other"],
};
export const STOCK_SOURCE_LABELS: Record<string, [string, string]> = {
  all: ["كل المصادر", "All sources"],
  manual: ["إضافة يدوية", "Manual entry"],
  regular: ["شراء / عادي", "Purchased / regular"],
};
type StockItemRow = StockReport["items"][number];
function stockItemRows(items: StockItemRow[], text: Translate) {
  return items.map((r) => [
    r.name,
    productTypeLabel(r.productType, text),
    [r.color, r.storage].filter(Boolean).join(" · ") || "—",
    r.imei || r.barcode || "—",
    r.quantity,
    r.reservedQuantity,
    r.valueIQD,
    r.valueUSD,
    r.salePriceDinar,
    r.manualSource ? text("إضافة يدوية", "Manual entry") : "—",
  ]);
}
function stockItemColumns(text: Translate): ReportTable["columns"] {
  return [
    { label: text("الصنف", "Item"), width: 20 },
    { label: text("النوع", "Type") },
    { label: text("اللون / السعة", "Color / storage") },
    { label: text("IMEI / باركود", "IMEI / barcode"), width: 16 },
    { label: text("الكمية", "Qty"), kind: "number" },
    { label: text("محجوز", "Reserved"), kind: "number" },
    { label: text("قيمة الشراء", "Cost value"), kind: "iqd" },
    { label: text("قيمة الشراء", "Cost value"), kind: "usd" },
    { label: text("سعر البيع", "Sale price"), kind: "iqd" },
    { label: text("المصدر", "Source") },
  ];
}
export function buildStockDocument(data: StockReport, ctx: DocumentContext): ReportDocument {
  const { text } = ctx;
  const s = data.summary;
  const filter = data.productType && data.productType !== "all" ? STOCK_FILTER_LABELS[data.productType] : undefined;
  const sourceFilter = data.source && data.source !== "all" ? STOCK_SOURCE_LABELS[data.source] : undefined;
  const title = text("تقرير المخزن والجرد", "Stock and counts report") + (filter ? ` — ${text(filter[0], filter[1])}` : "") + (sourceFilter ? ` — ${text(sourceFilter[0], sourceFilter[1])}` : "");
  return base("stock", title, ctx, [
    { label: text("الأصناف المتاحة", "Items in stock"), value: formatCount(s.itemsCount), helper: text(`${formatCount(s.quantity)} قطعة · ${formatCount(s.lowStockCount)} منخفض`, `${formatCount(s.quantity)} units · ${formatCount(s.lowStockCount)} low`) },
    { label: text("قيمة الشراء", "Cost value"), value: `${formatIQD(s.valueIQD)} · ${formatUSD(s.valueUSD)}`, helper: text(`بسعر البيع ${formatIQD(s.saleValueIQD)}`, `At sale price ${formatIQD(s.saleValueIQD)}`) },
    { label: text("بطيء الحركة", "Slow moving"), value: formatCount(s.slowCount), helper: text(`بلا حركة ${data.slowDays} يوماً فأكثر`, `No movement for ${data.slowDays}+ days`) },
    { label: text("عمليات الجرد", "Stock counts"), value: formatCount(s.countsCount), helper: text(`نقص ${formatSigned(s.countShortage)} · زيادة ${formatSigned(s.countSurplus)}`, `Short ${formatSigned(s.countShortage)} · Over ${formatSigned(s.countSurplus)}`) },
  ], [
    {
      title: text("حسب النوع", "By type"),
      columns: [
        { label: text("النوع", "Type") },
        { label: text("الأصناف", "Items"), kind: "number" },
        { label: text("الكمية", "Qty"), kind: "number" },
        { label: text("القيمة", "Value"), kind: "iqd" },
        { label: text("القيمة", "Value"), kind: "usd" },
      ],
      rows: data.byType.map((r) => [productTypeLabel(r.productType, text), r.itemsCount, r.quantity, r.valueIQD, r.valueUSD]),
    },
    {
      title: text("قائمة الجرد — كل الأصناف المتاحة الآن", "Count sheet — every item in stock now"),
      columns: stockItemColumns(text),
      rows: stockItemRows(data.items, text),
      note: data.itemsTruncated
        ? text("القائمة تجاوزت 10,000 سجل ولم تُعرض كاملة؛ ضيّق الفلتر بنوع الصنف.", "The list exceeded 10,000 rows and is not complete; narrow it with the type filter.")
        : text("القائمة كاملة: كل صنف متاح بكمية أكبر من صفر، حسب الوضع الحالي لا الفترة.", "Complete list: every available item with quantity above zero, as of now (not the period)."),
    },
    ...(data.maintenanceItems.length ? [{
      title: text("أجهزة وقطع في الصيانة الآن", "Items in maintenance now"),
      columns: stockItemColumns(text),
      rows: stockItemRows(data.maintenanceItems, text),
      note: data.maintenanceTruncated
        ? text("تعرض أول 1000 سجل فقط.", "Shows the first 1,000 rows only.")
        : text("موجودة في المتجر لكنها غير قابلة للبيع؛ لا تدخل في قيمة المخزن أعلاه.", "In the store but not sellable; excluded from the stock value above."),
    }] : []),
    {
      title: text("بطيء الحركة", "Slow moving"),
      columns: [
        { label: text("الصنف", "Item") },
        { label: text("النوع", "Type") },
        { label: text("الكمية", "Qty"), kind: "number" },
        { label: text("العملة", "Currency") },
        { label: text("القيمة", "Value"), kind: "iqd" },
        { label: text("القيمة", "Value"), kind: "usd" },
        { label: text("آخر حركة", "Last activity") },
        { label: text("أيام بلا حركة", "Idle days"), kind: "number" },
      ],
      rows: data.slowItems.map((r) => [r.name, productTypeLabel(r.productType, text), r.quantity, r.currency, r.currency === "USD" ? null : r.value, r.currency === "USD" ? r.value : null, formatDay(r.lastActivity), r.idleDays]),
    },
    {
      title: text("سجل الجرد", "Count history"),
      columns: [
        { label: text("التاريخ", "Date") },
        { label: text("الصنف", "Item") },
        { label: text("المسجل", "Recorded"), kind: "number" },
        { label: text("الفعلي", "Counted"), kind: "number" },
        { label: text("الفرق", "Difference"), kind: "signed" },
        { label: text("بواسطة", "By") },
        { label: text("ملاحظة", "Note") },
      ],
      rows: data.counts.map((r) => [formatDay(r.countDate), r.productName, r.recordedQuantity, r.physicalQuantity, r.difference, r.performedBy, r.note || "—"]),
      note: truncationNote(data.truncated, text),
    },
  ], data.truncated);
}
