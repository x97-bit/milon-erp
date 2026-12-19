import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import { Banknote, Package, ShoppingBag, Users } from "lucide-react";
import { WorkspaceMetric } from "@/components/WorkspaceMetric";
import "@/styles/sales-summary.css";

/** Presentation only: the sales page owns filters, pagination and calculations. */
export interface SalesSummaryValues {
  readonly totalSales: number;
  readonly totalDinar: number;
  readonly uniqueCustomers: number;
  readonly totalDevicesSold: number;
}

export function SalesSummaryCards({
  stats,
  language = "ar",
}: {
  stats: SalesSummaryValues;
  language?: "ar" | "en";
}) {
  const displayLocale = useDisplayLocale();
  const uiCopy = useDisplayCopy();
  const english = language === "en";
  const metric = (
    key: keyof SalesSummaryValues,
    label: string,
    icon: typeof ShoppingBag,
    currency = false
  ) => (
    <WorkspaceMetric
      key={key}
      icon={icon}
      tone="navy"
      label={label}
      valueDir="ltr"
      className="sales-summary-card milon-v8-panel"
      value={
        <>
          <span className="sales-summary-number milon-v8-number">
            {currency ? stats[key].toLocaleString("en-US") : stats[key]}
          </span>
          {currency && (
            <>
              {" "}
              <span className="sales-summary-unit">IQD</span>
            </>
          )}
        </>
      }
    />
  );
  return (
    <div
      className="sales-summary"
      lang={displayLocale ?? language}
      dir={english ? "ltr" : "rtl"}
    >
      <p className="pearl-sales-metric-scope milon-v8-muted">
        {english
          ? "Current page summary only · after page filters"
          : uiCopy("ملخص الصفحة الحالية فقط · بعد فلاتر الصفحة")}
      </p>
      <div
        className="sales-summary-grid"
        role="group"
        aria-label={
          english ? "Current sales page metrics" : uiCopy("مؤشرات صفحة المبيعات")
        }
      >
        {metric(
          "totalSales",
          english ? "Page sales" : "مبيعات الصفحة",
          ShoppingBag
        )}
        {metric(
          "totalDinar",
          english ? "Page revenue" : "إيرادات الصفحة",
          Banknote,
          true
        )}
        {metric(
          "uniqueCustomers",
          english ? "Page customers" : "زبائن الصفحة",
          Users
        )}
        {metric(
          "totalDevicesSold",
          english ? "Page products" : "منتجات الصفحة",
          Package
        )}
      </div>
    </div>
  );
}
