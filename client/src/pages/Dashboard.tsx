import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { usePermissions } from "@/hooks/usePermissions";
import { businessDate, addBusinessDays } from "@shared/businessDate";
import StoreAppLauncher from "./StoreAppLauncher";
import { useDisplayCopy } from "@/lib/displayCopy";
/*
 * DESIGN: Xstate - Premium Enterprise Theme
 * Clean dashboard with charts, analytics, and profit report
 */

import React, { useMemo } from "react";
import { motion } from "framer-motion";
import {
  TrendingUp,
  Users,
  Package,
  DollarSign,
  Banknote,
  ShoppingBag,
  Percent,
  Calendar,
  ArrowUpRight,
  ArrowDownRight,
  CreditCard,
  AlertTriangle,
  Truck,
} from "lucide-react";
import { StatsCard } from "@/components/StatsCard";
import { useSalesStore } from "@/hooks/useSalesStore";
import { trpc } from "@/lib/trpc";
import { salesRegisterCustomerMetrics1218 } from "@shared/salesRegister1218";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
  AreaChart,
  Area,
} from "recharts";

/**
 * Compatibility entry only. /dashboard is the app launcher, not a second
 * financial dashboard. Old lazy imports must resolve to that same permission-
 * filtered entry; Reports owns sales profit and Accounting owns store profit.
 */
export default function Dashboard() {
  return <StoreAppLauncher />;
}

// Retained for historical reference, deliberately private and never mounted.
// Its projection still uses the authoritative report (not available inventory).
function LegacyDashboardAnalytics() {
  const uiCopy = useDisplayCopy();
  const { text, locale } = useWorkspaceLanguage();
  const copy = (arabic: string, english: string, kurdish: string) => locale === "ckb" ? kurdish : text(arabic, english);
  const { entries, totalRevenueDinar, totalRevenueUSD, summary } = useSalesStore({ includeSummary: true });
  const customers = salesRegisterCustomerMetrics1218(summary);
  const { canView } = usePermissions();
  const salesReportQuery = trpc.reports.sales.useQuery({}, { enabled: canView("reports") && canView("sales"), retry: false });
  const authoritativeReport = canView("reports") && canView("sales") && !salesReportQuery.isError ? salesReportQuery.data : undefined;
  const { data: paymentSummary } = trpc.sales.paymentSummary.useQuery();
  const { data: pendingBalances } = trpc.sales.pendingBalances.useQuery();
  const { data: decisionToday } = trpc.accounting.decisionToday.useQuery(undefined, { retry: false });

  // Full-period server aggregates, independent of paginated entries and available
  // inventory. USD revenue is not USD profit: there is no historical USD cost basis.
  const profitData = useMemo(() => {
    const data = authoritativeReport;
    const known = data && data.summary.profitStatus !== "incomplete";
    const salesWithProfit = known ? data.rows.map((sale) => ({
      id: sale.id, item: sale.invoiceNumber, color: "", customerName: sale.customerName,
      saleDate: sale.saleDate, priceDinar: sale.netRevenueDinar, priceUSD: sale.totalUSD,
      purchasePriceDinar: sale.costDinar,
      profitDinar: sale.profitDinar,
      profitMarginDinar: sale.netRevenueDinar > 0 ? sale.profitDinar / sale.netRevenueDinar * 100 : 0,
    })) : [];
    return {
      salesWithProfit,
      totalProfitDinar: known ? data.summary.profitDinar : null,
      totalCostDinar: known ? data.summary.costDinar : null,
      avgProfitMarginDinar: known ? data.summary.marginPercent : null,
      profitByModelArray: known ? data.topItems.map((item) => ({ model: item.label, profitDinar: item.profitDinar, count: item.quantity })) : [],
    };
  }, [authoritativeReport]);

  // Calculate analytics data
  const analytics = useMemo(() => {
    // Sales by seller
    const sellerMap = new Map<string, number>();
    entries.forEach((e) => {
      sellerMap.set(e.sellerName, (sellerMap.get(e.sellerName) || 0) + 1);
    });
    const salesBySeller = Array.from(sellerMap.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    // Sales by item
    const itemMap = new Map<string, number>();
    entries.forEach((e) => {
      itemMap.set(e.item, (itemMap.get(e.item) || 0) + 1);
    });
    const salesByItem = Array.from(itemMap.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    // Sales by color
    const colorMap = new Map<string, number>();
    entries.forEach((e) => {
      if (e.color) {
        colorMap.set(e.color, (colorMap.get(e.color) || 0) + 1);
      }
    });
    const salesByColor = Array.from(colorMap.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);

    // Daily sales trend (last 14 days)
    const dailyMap = new Map<string, { count: number; dinar: number; usd: number; profitDinar: number }>();
    const today = businessDate();
    for (let i = 13; i >= 0; i--) {
      const dateStr = addBusinessDays(today, -i);
      dailyMap.set(dateStr, { count: 0, dinar: 0, usd: 0, profitDinar: 0 });
    }
    profitData.salesWithProfit.forEach((e) => {
      if (dailyMap.has(e.saleDate)) {
        const current = dailyMap.get(e.saleDate)!;
        current.count++;
        current.dinar += e.priceDinar || 0;
        current.usd += e.priceUSD || 0;
        current.profitDinar += e.profitDinar || 0;
      }
    });
    const dailyTrend = Array.from(dailyMap.entries()).map(([date, data]) => ({
      date: new Date(date).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      sales: data.count,
      dinar: data.dinar,
      usd: data.usd,
      profit: data.profitDinar,
    }));

    // Unique counts
    const uniqueSellers = new Set(entries.map((e) => e.sellerName)).size;
    const uniqueItems = new Set(entries.map((e) => e.item)).size;

    // Average sale value
    const avgDinar = entries.length > 0 ? totalRevenueDinar / entries.length : 0;
    const avgUSD = entries.length > 0 ? totalRevenueUSD / entries.length : 0;

    return {
      salesBySeller,
      salesByItem,
      salesByColor,
      dailyTrend,
      uniqueSellers,
      uniqueItems,
      avgDinar,
      avgUSD,
    };
  }, [entries, totalRevenueDinar, totalRevenueUSD, profitData.salesWithProfit]);

  const COLORS = ["#ffffff", "#e5e5e5", "#d4d4d4", "#c0c0c0", "#a3a3a3", "#8a8a8a"];

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-popover rounded-xl shadow-lg p-3 border border-border">
          <p className="text-[0.8125rem] font-semibold text-foreground">{label}</p>
          {payload.map((entry: any, index: number) => (
            <p key={index} className="text-[0.75rem] text-muted-foreground">
              {entry.name}: {typeof entry.value === "number" ? entry.value.toLocaleString("en-US") : entry.value}
            </p>
          ))}
        </div>
      );
    }
    return null;
  };

  return (
    <>
      {/* Page Header */}
      <div className="page-header">
        <h1 className="page-title">{uiCopy("لوحة التحكم")}</h1>
        <p className="page-subtitle">{uiCopy("التحليلات وتقارير الأرباح")}</p>
      </div>

      {/* Main Content */}
      <div>
        {decisionToday && (
          <section className="mb-8 rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between mb-4">
              <div><h2 className="text-[1.25rem] font-semibold text-foreground">{uiCopy("قرار اليوم")}</h2><p className="text-sm text-muted-foreground">{uiCopy("أولويات تشغيلية مباشرة من مصادر البيع والقاصة والذمم والمخزون.")}</p></div>
              <span className="text-xs text-muted-foreground" dir="ltr">{decisionToday.date}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="rounded-xl bg-emerald-50 border border-emerald-100 p-4"><p className="text-xs text-emerald-700">{uiCopy("مبيعات اليوم")}</p><p className="mt-1 text-lg font-bold text-emerald-900">{Number(decisionToday.sales.total).toLocaleString("en-US")}{uiCopy(" د.ع")}</p><p className="mt-1 text-xs text-emerald-700">{decisionToday.sales.count}{uiCopy(" فاتورة")}</p></div>
              <div className={`rounded-xl border p-4 ${decisionToday.cashRegister.readyForTransactions ? "bg-blue-50 border-blue-100" : "bg-amber-50 border-amber-100"}`}>
                <p className={decisionToday.cashRegister.readyForTransactions ? "text-xs text-blue-700" : "text-xs text-amber-700"}>{text("القاصة", "Cash register")}</p>
                <p className="mt-1 text-lg font-bold text-foreground">
                  {decisionToday.cashRegister.state === "stale" ? text("جلسة سابقة — الجرد مطلوب", "Previous session — count required") : decisionToday.cashRegister.isOpen ? text("مفتوحة", "Open") : text("غير مفتوحة", "Closed")}
                </p>
                {decisionToday.cashRegister.state === "stale" && <p className="mt-1 text-xs text-amber-800" role="status">
                  <bdi dir="ltr">{decisionToday.cashRegister.sessionDate}</bdi>{" "}
                  {text("لا تُقبل حركات جديدة قبل جرد الجلسة وفتح قاصة اليوم.", "Count and close the old session, then open today's register before recording new movements.")}
                </p>}
                <p className="mt-1 text-xs text-muted-foreground">{text("متوقع: ", "Expected: ")}{Number(decisionToday.cashRegister.expectedBalance).toLocaleString("en-US")}{text(" د.ع", " IQD")}</p>
              </div>
              <div className="rounded-xl bg-red-50 border border-red-100 p-4"><p className="text-xs text-red-700">{uiCopy("ذمم متأخرة")}</p><p className="mt-1 text-lg font-bold text-red-900">{Number(decisionToday.receivables.overdueTotal).toLocaleString("en-US")}{uiCopy(" د.ع")}</p>{Number(decisionToday.receivables.overdueTotalUSD) > 0 && <p className="text-sm font-semibold text-red-800" dir="ltr">+ ${Number(decisionToday.receivables.overdueTotalUSD).toLocaleString("en-US", { maximumFractionDigits: 2 })}</p>}<p className="mt-1 text-xs text-red-700">{decisionToday.receivables.overdueCount}{uiCopy(" متابعة")}</p></div>
              <div className="rounded-xl bg-violet-50 border border-violet-100 p-4"><p className="text-xs text-violet-700">{uiCopy("لدى التوصيل")}</p><p className="mt-1 text-lg font-bold text-violet-900">{Number(decisionToday.receivables.deliveryPending).toLocaleString("en-US")}{uiCopy(" د.ع")}</p><p className="mt-1 text-xs text-violet-700">{uiCopy("تحصيل قيد الانتظار")}</p></div>
              <div className="rounded-xl bg-orange-50 border border-orange-100 p-4"><p className="text-xs text-orange-700">{uiCopy("تنبيهات تشغيلية")}</p><p className="mt-1 text-lg font-bold text-orange-900">{decisionToday.operations.lowStockCount + decisionToday.operations.readyMaintenanceCount}</p><p className="mt-1 text-xs text-orange-700">{decisionToday.operations.lowStockCount}{uiCopy(" مخزون منخفض · ")}{decisionToday.operations.readyMaintenanceCount}{uiCopy(" صيانة جاهزة")}</p></div>
            </div>
          </section>
        )}
        {/* Profit Stats: server scope is sales only, not store operating profit. */}
        <p className="mb-3 text-sm text-muted-foreground" role="status">
          {text("ربح المبيعات فقط؛ لا يشمل صافي المتجر والصيانة والمصروفات. الدولار إيراد منفصل لا يُعامل كربح. الجداول تعرض الفواتير المحمّلة؛ الملخص يشمل جميع الفواتير.", "Sales profit only; excludes store operating profit, maintenance and expenses. USD revenue is not profit. Tables show loaded invoices; summary covers all invoices.")}
          {!authoritativeReport || authoritativeReport.summary.profitStatus === "incomplete" ? text(" الربح غير متاح: تحقق من الصلاحية أو اكتمال التكلفة أو أعد التحميل.", " Profit unavailable: check permission, cost completeness, or reload.") : ""}
        </p>
        <div className="mb-8">
          <h2 className="text-[1.25rem] font-semibold text-foreground mb-4 flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-primary" />{uiCopy("تقرير الأرباح")}</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <StatsCard
              title={text("ربح المبيعات (دينار)", "Sales profit (IQD)")}
              value={profitData.totalProfitDinar === null ? "—" : `${profitData.totalProfitDinar.toLocaleString("en-US")} IQD`}
              icon={Banknote}
              glow={(profitData.totalProfitDinar ?? 0) >= 0 ? "emerald" : "red"}
              isText
              delay={0.1}
            />
            <StatsCard
              title={text("ربح الدولار غير متاح", "USD profit unavailable")}
              value="—"
              icon={DollarSign}
              glow="gold"
              isText
              delay={0.15}
            />
            <StatsCard
              title={uiCopy("إجمالي التكلفة (دينار)")}
              value={profitData.totalCostDinar === null ? "—" : `${profitData.totalCostDinar.toLocaleString("en-US")} IQD`}
              icon={ShoppingBag}
              glow="gold"
              isText
              delay={0.2}
            />
            <StatsCard
              title={uiCopy("هامش الربح")}
              value={profitData.avgProfitMarginDinar === null ? "—" : `${profitData.avgProfitMarginDinar.toFixed(1)}%`}
              icon={Percent}
              glow={(profitData.avgProfitMarginDinar ?? 0) >= 20 ? "teal" : "gold"}
              isText
              delay={0.25}
            />
          </div>
        </div>

        {/* Sales Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <StatsCard
            title={uiCopy("إجمالي المبيعات")}
            value={entries.length}
            icon={ShoppingBag}
            glow="blue"
            delay={0.3}
          />
          <StatsCard
            title={uiCopy("الإيرادات (دينار)")}
            value={`${totalRevenueDinar.toLocaleString("en-US")} IQD`}
            icon={Banknote}
            glow="gold"
            isText
            delay={0.35}
          />
          <StatsCard
            title={uiCopy("الإيرادات (USD)")}
            value={`$${totalRevenueUSD.toFixed(2)}`}
            icon={DollarSign}
            glow="emerald"
            isText
            delay={0.4}
          />
          <StatsCard
            title={uiCopy("متوسط البيع (USD)")}
            value={`$${analytics.avgUSD.toFixed(2)}`}
            icon={TrendingUp}
            glow="teal"
            isText
            delay={0.45}
          />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
          <StatsCard
            title={uiCopy("البائعين")}
            value={analytics.uniqueSellers}
            icon={Users}
            glow="teal"
            delay={0.5}
          />
          <div>
            <StatsCard
              title={copy("الزبائن المرتبطون · جميع الفواتير النشطة", "Linked customers · all active invoices", "کڕیارە بەستراوەکان · هەموو پسوڵە چالاکەکان")}
              value={customers.uniqueCustomers ?? "—"}
              icon={Users}
              glow="red"
              delay={0.55}
            />
            <p className="mt-2 text-xs text-muted-foreground" data-customer-identity-summary>
              <span className="block" data-guest-invoice-count>{copy("فواتير ضيوف مؤكدة: ", "Confirmed guest invoices: ", "پسوڵەی میوانی پشتڕاستکراو: ")}<bdi dir="ltr">{customers.guestInvoiceCount?.toLocaleString("en-US") ?? "—"}</bdi></span>
              <span className="block" data-unlinked-invoice-count>{copy("فواتير غير مرتبطة أخرى: ", "Other unlinked invoices: ", "پسوڵە نەبەستراوەکانی تر: ")}<bdi dir="ltr">{customers.unlinkedInvoiceCount?.toLocaleString("en-US") ?? "—"}</bdi></span>
            </p>
          </div>
          <StatsCard
            title={uiCopy("الأصناف")}
            value={analytics.uniqueItems}
            icon={Package}
            glow="gold"
            delay={0.6}
          />
          <StatsCard
            title={uiCopy("متوسط البيع (دينار)")}
            value={`${Math.round(analytics.avgDinar).toLocaleString("en-US")} IQD`}
            icon={Calendar}
            glow="blue"
            isText
            delay={0.65}
          />
        </div>

        {/* Payment Summary & Pending Balances */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
          {/* Payment Method Summary */}
          <div className="unified-card p-5">
            <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4 flex items-center gap-2">
              <CreditCard className="w-4 h-4" />{uiCopy("ملخص طرق الدفع")}</h3>
            <p className="text-xs text-muted-foreground mb-3" data-payment-summary-basis>
              {copy("التحصيل عند البيع فقط؛ لا يشمل الدفعات اللاحقة أو صافي المرتجعات. قيم الفواتير ليست نقداً مستلماً.", "Upfront receipts only; excludes later payments and net refunds. Invoice values are not cash received.", "تەنها پارەی وەرگیراو لە کاتی فرۆشتن؛ قسطەکانی دواتر و گەڕاندنەوەی پارە ناگرێتەوە. بەهای پسوڵە پارەی وەرگیراو نییە.")}
            </p>
            <div className="space-y-2">
              <div className="flex items-center justify-between p-2.5 bg-background rounded-lg">
                <span className="text-xs text-muted-foreground">{copy("نقد مستلم عند البيع", "Cash received upfront", "نەقدی وەرگیراو لە کاتی فرۆشتن")}</span>
                <div className="text-left">
                  <span className="text-xs font-bold" dir="ltr">{paymentSummary?.cash.total.toLocaleString("en-US") ?? "—"} IQD</span>
                  <span className="text-[0.75rem] text-muted-foreground mr-1">({paymentSummary?.cash.count ?? "—"})</span>
                </div>
              </div>
              <div className="flex items-center justify-between p-2.5 bg-background rounded-lg">
                <span className="text-xs text-muted-foreground">{copy("إلكتروني مستلم عند البيع", "Non-cash received upfront", "پارەی نانەقدی وەرگیراو لە کاتی فرۆشتن")}</span>
                <div className="text-left">
                  <span className="text-xs font-bold" dir="ltr">{paymentSummary?.electronic.total.toLocaleString("en-US") ?? "—"} IQD</span>
                  <span className="text-[0.75rem] text-muted-foreground mr-1">({paymentSummary?.electronic.count ?? "—"})</span>
                </div>
              </div>
              <div className="flex items-center justify-between p-2.5 bg-background rounded-lg">
                <span className="text-xs text-muted-foreground">{copy("قيمة فواتير الأجل", "Credit invoice value", "بەهای پسوڵەکانی قەرز")}</span>
                <div className="text-left">
                  <span className="text-xs font-bold" dir="ltr">{paymentSummary?.credit.total.toLocaleString("en-US") ?? "—"} IQD</span>
                  <span className="text-[0.75rem] text-muted-foreground mr-1">({paymentSummary?.credit.count ?? "—"})</span>
                </div>
              </div>
              <div className="flex items-center justify-between p-2.5 bg-background rounded-lg">
                <span className="text-xs text-muted-foreground">{copy("قيمة فواتير الأقساط", "Installment invoice value", "بەهای پسوڵەکانی قیست")}</span>
                <div className="text-left">
                  <span className="text-xs font-bold" dir="ltr">{paymentSummary?.installment.total.toLocaleString("en-US") ?? "—"} IQD</span>
                  <span className="text-[0.75rem] text-muted-foreground mr-1">({paymentSummary?.installment.count ?? "—"})</span>
                </div>
              </div>
              <div className="flex items-center justify-between p-2.5 bg-background rounded-lg">
                <span className="text-xs text-muted-foreground">{copy("قيمة فواتير التوصيل", "Delivery invoice value", "بەهای پسوڵەکانی گەیاندن")}</span>
                <div className="text-left">
                  <span className="text-xs font-bold" dir="ltr">{paymentSummary?.delivery.total.toLocaleString("en-US") ?? "—"} IQD</span>
                  <span className="text-[0.75rem] text-muted-foreground mr-1">({paymentSummary?.delivery.count ?? "—"})</span>
                </div>
              </div>
              <div className="flex items-center justify-between p-2.5 bg-background rounded-lg" data-payment-partial-value>
                <span className="text-xs text-muted-foreground">{copy("قيمة فواتير الدفع الجزئي", "Partial-payment invoice value", "بەهای پسوڵەکانی پارەدانی بەشەکی")}</span>
                <span className="text-xs font-bold" dir="ltr">{paymentSummary ? (paymentSummary.partial?.total ?? 0).toLocaleString("en-US") : "—"} IQD</span>
              </div>
              <div className="border-t border-border pt-3 space-y-2 text-xs">
                <div className="flex justify-between gap-2" data-payment-collections>
                  <span>{copy("إجمالي التحصيل عند البيع", "Total upfront receipts", "کۆی پارەی وەرگیراو لە کاتی فرۆشتن")}</span>
                  <bdi dir="ltr">{paymentSummary?.collections?.total.toLocaleString("en-US") ?? "—"} IQD</bdi>
                </div>
                <div className="flex justify-between gap-2" data-payment-revenue>
                  <span>{copy("إيراد الفواتير قبل المرتجعات", "Invoice revenue before returns", "داهاتی پسوڵەکان پێش گەڕاندنەوە")}</span>
                  <bdi dir="ltr">{paymentSummary?.revenue?.total.toLocaleString("en-US") ?? "—"} IQD</bdi>
                </div>
                <div className="flex justify-between gap-2" data-payment-receivables>
                  <span>{copy("ذمم حسابات المتجر الحالية", "Current store account receivables", "قەرزی ئێستای هەژمارەکانی دوکان")}</span>
                  <bdi dir="ltr">{paymentSummary?.receivables?.total.toLocaleString("en-US") ?? "—"} IQD{(paymentSummary?.receivables?.totalUSD ?? 0) > 0 && <span className="block">+ ${paymentSummary?.receivables?.totalUSD.toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>}</bdi>
                </div>
              </div>
            </div>
          </div>

          {/* Pending Balances Report */}
          <div className="unified-card p-5">
            <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-orange-500" />{uiCopy("المبالغ المعلّقة")}</h3>
            <div className="space-y-2">
              <div className="flex items-center justify-between p-2.5 bg-background rounded-lg">
                <div className="flex items-center gap-2">
                  <Truck className="w-3.5 h-3.5 text-blue-500" />
                  <span className="text-xs text-muted-foreground">{uiCopy("شركات التوصيل")}</span>
                </div>
                <span className="text-xs font-bold text-orange-600">{(pendingBalances?.delivery.total || 0).toLocaleString("en-US")} IQD</span>
              </div>
              <div className="flex items-center justify-between p-2.5 bg-background rounded-lg">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-3.5 h-3.5 text-red-500" />
                  <span className="text-xs text-muted-foreground">{uiCopy("الديون (")}{pendingBalances?.debts.count || 0})</span>
                  {(pendingBalances?.debts.overdue || 0) > 0 && (
                    <span className="text-[0.75rem] bg-red-100 text-red-700 px-1 py-0.5 rounded">{pendingBalances?.debts.overdue}{uiCopy(" متأخر")}</span>
                  )}
                </div>
                <span className="text-xs font-bold text-red-600 text-left">{(pendingBalances?.debts.total || 0).toLocaleString("en-US")} IQD{(pendingBalances?.debts.totalUSD || 0) > 0 && <span className="block text-[0.75rem] font-semibold text-emerald-700" dir="ltr">+ ${(pendingBalances?.debts.totalUSD || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>}</span>
              </div>
              <div className="flex items-center justify-between p-2.5 bg-background rounded-lg">
                <div className="flex items-center gap-2">
                  <Calendar className="w-3.5 h-3.5 text-purple-500" />
                  <span className="text-xs text-muted-foreground">{uiCopy("الأقساط (")}{pendingBalances?.installments.count || 0})</span>
                  {(pendingBalances?.installments.overdue || 0) > 0 && (
                    <span className="text-[0.75rem] bg-red-100 text-red-700 px-1 py-0.5 rounded">{pendingBalances?.installments.overdue}{uiCopy(" متأخر")}</span>
                  )}
                </div>
                <span className="text-xs font-bold text-purple-600 text-left">{(pendingBalances?.installments.total || 0).toLocaleString("en-US")} IQD{(pendingBalances?.installments.totalUSD || 0) > 0 && <span className="block text-[0.75rem] font-semibold text-emerald-700" dir="ltr">+ ${(pendingBalances?.installments.totalUSD || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>}</span>
              </div>
              <div className="border-t border-border pt-2 mt-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-foreground">{uiCopy("الإجمالي المعلّق")}</span>
                <span className="text-sm font-bold text-orange-600 text-left">{(pendingBalances?.grandTotal || 0).toLocaleString("en-US")} IQD{(pendingBalances?.grandTotalUSD || 0) > 0 && <span className="block text-[0.75rem] font-semibold text-emerald-700" dir="ltr">+ ${(pendingBalances?.grandTotalUSD || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Profit Table - NEW SECTION */}
        <div className="unified-card p-5 mb-8">
          <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{text("ربح الفواتير المحمّلة — دينار", "Loaded invoice profit — IQD")}</h3>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-right py-3 px-4 text-[0.75rem] font-semibold text-muted-foreground uppercase tracking-wide">{uiCopy("العنصر")}</th>
                  <th className="hidden sm:table-cell text-right py-3 px-4 text-[0.75rem] font-semibold text-muted-foreground uppercase tracking-wide">{uiCopy("الزبون")}</th>
                  <th className="hidden md:table-cell text-right py-3 px-4 text-[0.75rem] font-semibold text-muted-foreground uppercase tracking-wide">{text("التكلفة الصافية (دينار)", "Net cost (IQD)")}</th>
                  <th className="text-right py-3 px-4 text-[0.75rem] font-semibold text-muted-foreground uppercase tracking-wide">{text("صافي إيراد الفاتورة (دينار)", "Net invoice revenue (IQD)")}</th>
                  <th className="text-right py-3 px-4 text-[0.75rem] font-semibold text-muted-foreground uppercase tracking-wide">{text("الربح (دينار)", "Profit (IQD)")}</th>
                  <th className="hidden sm:table-cell text-right py-3 px-4 text-[0.75rem] font-semibold text-muted-foreground uppercase tracking-wide">{uiCopy("الهامش")}</th>
                </tr>
              </thead>
              <tbody>
                {profitData.salesWithProfit.length > 0 ? (
                  profitData.salesWithProfit.slice(0, 10).map((sale, index) => (
                    <tr key={sale.id} className="border-b border-border hover:bg-background/50 transition-colors">
                      <td className="py-3 px-4">
                        <div className="text-[0.875rem] font-medium text-foreground">{sale.item}</div>
                        <div className="text-[0.75rem] text-muted-foreground">{sale.color}</div>
                      </td>
                      <td className="hidden sm:table-cell py-3 px-4 text-[0.875rem] text-foreground">{sale.customerName}</td>
                      <td className="hidden md:table-cell py-3 px-4 text-right text-[0.875rem] text-muted-foreground">
                        {sale.purchasePriceDinar.toLocaleString("en-US")} IQD
                      </td>
                      <td className="py-3 px-4 text-right text-[0.875rem] text-foreground">
                        {sale.priceDinar.toLocaleString("en-US")} IQD
                      </td>
                      <td className="py-3 px-4 text-right">
                        <span
                          className={`inline-flex items-center gap-1 text-[0.875rem] font-medium ${
                            sale.profitDinar >= 0 ? "text-primary" : "text-destructive"
                          }`}
                        >
                          {sale.profitDinar >= 0 ? (
                            <ArrowUpRight className="w-3 h-3" />
                          ) : (
                            <ArrowDownRight className="w-3 h-3" />
                          )}
                          {Math.abs(sale.profitDinar).toLocaleString("en-US")} IQD
                        </span>
                      </td>
                      <td className="hidden sm:table-cell py-3 px-4 text-right">
                        <span
                          className={`inline-block px-2 py-1 rounded-full text-[0.75rem] font-medium ${
                            sale.profitMarginDinar >= 20
                              ? "bg-primary/10 text-primary"
                              : sale.profitMarginDinar >= 0
                              ? "bg-amber-500/10 text-amber-600"
                              : "bg-destructive/10 text-destructive"
                          }`}
                        >
                          {sale.profitMarginDinar.toFixed(1)}%
                        </span>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-[0.875rem] text-muted-foreground">{uiCopy("لا توجد بيانات مبيعات")}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Charts */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-8">
          {/* Daily Profit Trend - NEW CHART */}
          <div className="unified-card p-5">
            <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{text("ربح الفواتير المحمّلة لآخر 14 يوماً — بعد مرتجعاتها الحالية", "Loaded invoices from last 14 days — net of their current returns")}</h3>
            <div className="h-48 sm:h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={analytics.dailyTrend}>
                  <defs>
                    <linearGradient id="colorProfit" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#ffffff" stopOpacity={0.2} />
                      <stop offset="95%" stopColor="#ffffff" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="date" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<CustomTooltip />} />
                  <Area
                    type="monotone"
                    dataKey="profit"
                    name={text("ربح الفاتورة (دينار)", "Invoice profit (IQD)")}
                    stroke="#ffffff"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#colorProfit)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Profit by Model - NEW CHART */}
          <div className="unified-card p-5">
            <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{text("ربح الأكثر مبيعاً (دينار) — صافي أحداث الفترة", "Top-selling item profit (IQD) — net period events")}</h3>
            <div className="h-48 sm:h-64">
              {profitData.profitByModelArray.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={profitData.profitByModelArray} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis type="number" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis
                      dataKey="model"
                      type="category"
                      tick={{ fill: "var(--foreground)", fontSize: 11 }}
                      width={100}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip content={<CustomTooltip />} />
                    <Bar dataKey="profitDinar" name={text("ربح الفاتورة (دينار)", "Invoice profit (IQD)")} fill="#ffffff" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-muted-foreground text-[0.875rem]">{uiCopy("لا توجد بيانات")}</div>
              )}
            </div>
          </div>

          {/* Daily Sales Trend */}
          <div className="unified-card p-5">
            <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{uiCopy("المبيعات اليومية (آخر 14 يوم)")}</h3>
            <div className="h-48 sm:h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={analytics.dailyTrend}>
                  <defs>
                    <linearGradient id="colorSales" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#e5e5e5" stopOpacity={0.2} />
                      <stop offset="95%" stopColor="#e5e5e5" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="date" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<CustomTooltip />} />
                  <Area
                    type="monotone"
                    dataKey="sales"
                    stroke="#e5e5e5"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#colorSales)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Revenue Trend */}
          <div className="unified-card p-5">
            <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{uiCopy("اتجاه الإيرادات (USD)")}</h3>
            <div className="h-48 sm:h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={analytics.dailyTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="date" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<CustomTooltip />} />
                  <Line
                    type="monotone"
                    dataKey="usd"
                    name="الإيرادات (USD)"
                    stroke="#e5e5e5"
                    strokeWidth={2}
                    dot={{ fill: "#e5e5e5", r: 3, strokeWidth: 0 }}
                    activeDot={{ r: 5, strokeWidth: 0 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Top Sellers */}
          <div className="unified-card p-5">
            <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{uiCopy("أفضل البائعين")}</h3>
            <div className="h-48 sm:h-64">
              {analytics.salesBySeller.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.salesBySeller} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis type="number" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis
                      dataKey="name"
                      type="category"
                      tick={{ fill: "var(--foreground)", fontSize: 11 }}
                      width={100}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip content={<CustomTooltip />} />
                    <Bar dataKey="count" name="المبيعات" fill="#e5e5e5" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-muted-foreground text-[0.875rem]">{uiCopy("لا توجد بيانات")}</div>
              )}
            </div>
          </div>

          {/* Top Items */}
          <div className="unified-card p-5">
            <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{uiCopy("أفضل الأصناف")}</h3>
            <div className="h-48 sm:h-64">
              {analytics.salesByItem.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.salesByItem} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis type="number" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis
                      dataKey="name"
                      type="category"
                      tick={{ fill: "var(--foreground)", fontSize: 11 }}
                      width={100}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip content={<CustomTooltip />} />
                    <Bar dataKey="count" name="المبيعات" fill="#d4d4d4" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-muted-foreground text-[0.875rem]">{uiCopy("لا توجد بيانات")}</div>
              )}
            </div>
          </div>

          {/* Color Distribution */}
          <div className="unified-card p-5 lg:col-span-2">
            <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{uiCopy("توزيع الألوان")}</h3>
            <div className="h-48 sm:h-64">
              {analytics.salesByColor.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={analytics.salesByColor}
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={100}
                      paddingAngle={2}
                      dataKey="value"
                      label={({ name, percent }) => `${name} (${(percent * 100).toFixed(0)}%)`}
                    >
                      {analytics.salesByColor.map((_, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip content={<CustomTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-muted-foreground text-[0.875rem]">{uiCopy("لا توجد بيانات")}</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

// No route or production consumer receives the historic component. Keep its
// independent regression assertions executable exclusively inside Vitest.
export const dashboardRegressionFixture = import.meta.env.MODE === 'test' && !import.meta.env.PROD
  ? LegacyDashboardAnalytics : undefined;
