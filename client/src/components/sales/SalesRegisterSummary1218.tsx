import { Banknote, Package, ShoppingBag, Users } from "lucide-react";
import { WorkspaceMetric } from "@/components/WorkspaceMetric";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { salesRegisterCustomerMetrics1218, type SalesRegisterSummary1218 } from "@shared/salesRegister1218";
import "@/styles/sales-summary.css";

/** Read-only server metadata. Never sum a paginated subset or label invoice face value cash revenue. */
export function SalesRegisterSummary1218({ summary }: { summary?: SalesRegisterSummary1218 | null }) {
  const { text, locale, isRtl } = useWorkspaceLanguage();
  const copy = (arabic: string, english: string, kurdish: string) => locale === "ckb" ? kurdish : text(arabic, english);
  if (!summary) return null;
  const customers = salesRegisterCustomerMetrics1218(summary);
  const number = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("en-US") : "—";
  const metric = (key: "totalSales" | "totalDinar" | "uniqueCustomers" | "totalDevicesSold", label: string, icon: typeof ShoppingBag, currency = false) => (
    <WorkspaceMetric key={key} icon={icon} tone="navy" label={label} valueDir="ltr" className="sales-summary-card milon-v8-panel"
      helper={key === "uniqueCustomers" ? <>
        <span className="block" data-guest-invoice-count>{copy("فواتير ضيوف مؤكدة: ", "Confirmed guest invoices: ", "پسوڵەی میوانی پشتڕاستکراو: ")}<bdi dir="ltr">{number(customers.guestInvoiceCount)}</bdi></span>
        <span className="block" data-unlinked-invoice-count>{copy("فواتير غير مرتبطة أخرى: ", "Other unlinked invoices: ", "پسوڵە نەبەستراوەکانی تر: ")}<bdi dir="ltr">{number(customers.unlinkedInvoiceCount)}</bdi></span>
      </> : undefined}
      value={<><span className="sales-summary-number milon-v8-number">{number(key === "uniqueCustomers" ? customers.uniqueCustomers : summary[key])}</span>{currency && <> <span className="sales-summary-unit">IQD</span></>}</>} />
  );
  return (
    <div className="sales-summary" lang={locale} dir={isRtl ? "rtl" : "ltr"}>
      <p className="pearl-sales-metric-scope milon-v8-muted">
        {copy("ملخص جميع الفواتير المطابقة · قيمة الفواتير المسجلة مع تعديلات التبديل وليست التحصيل النقدي أو الصافي بعد الإرجاع · الوحدات المتبقية تستبعد المرتجع والمستبدل",
          "All matching invoices · recorded invoice value including exchange adjustments, not cash collected or net of returns · remaining units exclude returns and exchanged-out items",
          "پوختەی هەموو پسوڵە گونجاوەکان · بەهای تۆمارکراوی پسوڵەکان لەگەڵ گۆڕانکاریی گۆڕین، نە پارەی وەرگیراو یان دوای گەڕاندنەوە · یەکە ماوەکان گەڕاوە و گۆڕاوەکان ناگرنەوە")}
      </p>
      <div className="sales-summary-grid" role="group" aria-label={copy("مؤشرات الفواتير المطابقة", "Matching invoice metrics", "پێوەرەکانی پسوڵە گونجاوەکان")}>
        {metric("totalSales", copy("الفواتير المطابقة", "Matching invoices", "پسوڵە گونجاوەکان"), ShoppingBag)}
        {metric("totalDinar", copy("قيمة الفواتير", "Invoice value", "بەهای پسوڵەکان"), Banknote, true)}
        {metric("uniqueCustomers", copy("الزبائن المرتبطون المطابقون", "Matching linked customers", "کڕیارە بەستراوە گونجاوەکان"), Users)}
        {metric("totalDevicesSold", copy("الوحدات المتبقية", "Remaining units", "یەکە ماوەکان"), Package)}
      </div>
    </div>
  );
}
