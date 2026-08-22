import { formatDate } from "@/lib/formatDate";
import { useState, useMemo } from "react";
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  Package,
  RotateCcw,
  Calendar,
  Filter,
  ShoppingCart,
  Truck,
  Boxes,
  Wrench,
  BookOpen,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Users,
  CreditCard,
  Receipt,
  BarChart2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
  DropdownMenuGroup,
} from "@/components/ui/dropdown-menu";
import {
  exportComprehensivePDF,
  exportComprehensiveExcel,
  exportSalesPDF,
  exportSellersPDF,
  exportPurchasesPDF,
  exportInventoryPDF,
  exportMaintenancePDF,
  exportExpensesPDF,
  exportInstallmentsPDF,
  exportDebtsPDF,
  exportTurnoverPDF,
  exportDailyPDF,
  exportSalesExcel,
  exportSellersExcel,
  exportExpensesExcel,
  type ExportData,
} from "@/utils/reportExports";
import { trpc } from "@/lib/trpc";
import { Progress } from "@/components/ui/progress";
import { Link, useSearch } from "wouter";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import { CAIRO_FONT_BASE64 } from "@/utils/cairoFont";

const COLORS = ["#0071e3", "#40916c", "#ff9500", "#af52de", "#ff2d55", "#5ac8fa"];

const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  rent: "إيجار",
  electricity: "كهرباء",
  internet: "إنترنت",
  salaries: "رواتب",
  supplies: "مستلزمات",
  marketing: "تسويق",
  maintenance_shop: "صيانة المحل",
  transport: "نقل",
  taxes: "ضرائب",
  other: "أخرى",
};

export default function ProfitReport() {
  const searchString = useSearch();
  const initialTab = useMemo(() => {
    const params = new URLSearchParams(searchString);
    return params.get("tab") || "sales";
  }, []);

  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [period, setPeriod] = useState<string>("all");
  const [dailyReportDate, setDailyReportDate] = useState(() => new Date().toISOString().split("T")[0]);

  const storeName = sessionStorage.getItem("authStoreName") || "";

  const { data: salesResponse } = trpc.sales.list.useQuery();
  const sales: any[] = useMemo(() => {
    if (!salesResponse) return [];
    if ('items' in salesResponse) return (salesResponse as any).items;
    return salesResponse as any[];
  }, [salesResponse]);
  const { data: returns = [] } = trpc.returns.list.useQuery();
  const { data: inventoryResponse } = trpc.inventory.list.useQuery();
  const inventory: any[] = useMemo(() => {
    if (!inventoryResponse) return [];
    if ('items' in inventoryResponse) return (inventoryResponse as any).items;
    return inventoryResponse as any[];
  }, [inventoryResponse]);
  const { data: purchasesResponse } = trpc.supplierPurchases.list.useQuery();
  const purchases: any[] = useMemo(() => {
    if (!purchasesResponse) return [];
    if ('items' in purchasesResponse) return (purchasesResponse as any).items;
    return purchasesResponse as any[];
  }, [purchasesResponse]);
  const { data: suppliers = [] } = trpc.suppliers.list.useQuery();

  // Build supplier ID → Name map
  const supplierNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    suppliers.forEach((s: any) => { map[s.id] = s.name; });
    return map;
  }, [suppliers]);
  const { data: maintenanceProfitStats } = trpc.externalMaintenance.profitStats.useQuery();
  const { data: profitStats } = trpc.sales.profitStats.useQuery();

  // New data fetching for charts and new tabs
  const { data: installmentStats } = trpc.installments.stats.useQuery();
  const { data: dailyReport } = trpc.accounting.reports.daily.useQuery({ date: dailyReportDate });

  // Set date range based on period selection
  const getDateRange = () => {
    const today = new Date();
    let from = "";
    let to = today.toISOString().split("T")[0];

    switch (period) {
      case "today":
        from = to;
        break;
      case "week":
        const weekAgo = new Date(today);
        weekAgo.setDate(weekAgo.getDate() - 7);
        from = weekAgo.toISOString().split("T")[0];
        break;
      case "month":
        const monthAgo = new Date(today);
        monthAgo.setMonth(monthAgo.getMonth() - 1);
        from = monthAgo.toISOString().split("T")[0];
        break;
      case "year":
        const yearAgo = new Date(today);
        yearAgo.setFullYear(yearAgo.getFullYear() - 1);
        from = yearAgo.toISOString().split("T")[0];
        break;
      case "custom":
        from = dateFrom;
        to = dateTo || to;
        break;
      default:
        from = "";
        to = "";
    }
    return { from, to };
  };

  const { from: filterFrom, to: filterTo } = getDateRange();

  // Period report for charts (use last 30 days if "all")
  const periodStartDate = useMemo(() => {
    if (filterFrom) return filterFrom;
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().split("T")[0];
  }, [filterFrom]);

  const periodEndDate = useMemo(() => {
    if (filterTo) return filterTo;
    return new Date().toISOString().split("T")[0];
  }, [filterTo]);

  const { data: periodReport } = trpc.accounting.reports.period.useQuery({
    startDate: periodStartDate,
    endDate: periodEndDate,
  });

  const { data: expensesSummary } = trpc.accounting.expenses.summary.useQuery({
    startDate: periodStartDate,
    endDate: periodEndDate,
  });

  // Filter sales by date range
  const filteredSales = useMemo(() => {
    if (!filterFrom && !filterTo) return sales;
    return sales.filter(sale => {
      const saleDate = sale.saleDate;
      if (filterFrom && saleDate < filterFrom) return false;
      if (filterTo && saleDate > filterTo) return false;
      return true;
    });
  }, [sales, filterFrom, filterTo]);

  // Filter returns by date range (only completed)
  const filteredReturns = useMemo(() => {
    const completedReturns = returns.filter(r => r.status === "completed");
    if (!filterFrom && !filterTo) return completedReturns;
    return completedReturns.filter(ret => {
      const returnDate = ret.returnDate;
      if (filterFrom && returnDate < filterFrom) return false;
      if (filterTo && returnDate > filterTo) return false;
      return true;
    });
  }, [returns, filterFrom, filterTo]);

  // Filter purchases by date range
  const filteredPurchases = useMemo(() => {
    if (!filterFrom && !filterTo) return purchases;
    return purchases.filter((p: any) => {
      const purchaseDate = p.purchaseDate;
      if (filterFrom && purchaseDate < filterFrom) return false;
      if (filterTo && purchaseDate > filterTo) return false;
      return true;
    });
  }, [purchases, filterFrom, filterTo]);

  // === SALES CALCULATIONS ===
  const salesCalc = useMemo(() => {
    const totalDinar = filteredSales.reduce((sum, s) => sum + (s.totalPriceDinar || 0), 0);
    const totalUSD = filteredSales.reduce((sum, s) => sum + (s.totalPriceUSD || 0), 0);
    const totalRefundsDinar = filteredReturns.reduce((sum, r) => sum + (r.refundAmountDinar || 0), 0);
    const totalRefundsUSD = filteredReturns.reduce((sum, r) => sum + (r.refundAmountUSD || 0), 0);
    const netDinar = totalDinar - totalRefundsDinar;
    const netUSD = totalUSD - totalRefundsUSD;

    // Group by seller
    const bySeller: Record<string, { dinar: number; usd: number; count: number }> = {};
    filteredSales.forEach(s => {
      const name = s.sellerName || "غير محدد";
      if (!bySeller[name]) bySeller[name] = { dinar: 0, usd: 0, count: 0 };
      bySeller[name].dinar += s.totalPriceDinar || 0;
      bySeller[name].usd += s.totalPriceUSD || 0;
      bySeller[name].count++;
    });

    return {
      totalDinar,
      totalUSD,
      totalRefundsDinar,
      totalRefundsUSD,
      netDinar,
      netUSD,
      count: filteredSales.length,
      itemsCount: filteredSales.flatMap(s => s.items || []).length,
      returnsCount: filteredReturns.length,
      bySeller,
    };
  }, [filteredSales, filteredReturns]);

  // === PURCHASES CALCULATIONS ===
  const purchasesCalc = useMemo(() => {
    let totalDinar = 0;
    let totalUSD = 0;
    let countDinar = 0;
    let countUSD = 0;

    // Group by supplier
    const bySupplier: Record<string, { dinar: number; usd: number; count: number }> = {};

    filteredPurchases.forEach((p: any) => {
      const amount = Number(p.priceOriginal || 0) * (p.quantity || 1);
      const supplierName = supplierNameMap[p.supplierId] || p.supplierName || "غير محدد";

      if (!bySupplier[supplierName]) bySupplier[supplierName] = { dinar: 0, usd: 0, count: 0 };
      bySupplier[supplierName].count += p.quantity || 1;

      if (p.purchaseCurrency === "USD") {
        totalUSD += amount;
        countUSD += p.quantity || 1;
        bySupplier[supplierName].usd += amount;
      } else {
        totalDinar += amount;
        countDinar += p.quantity || 1;
        bySupplier[supplierName].dinar += amount;
      }
    });

    return {
      totalDinar,
      totalUSD,
      countDinar,
      countUSD,
      totalCount: filteredPurchases.length,
      bySupplier,
    };
  }, [filteredPurchases, supplierNameMap]);

  // === INVENTORY CALCULATIONS ===
  const inventoryCalc = useMemo(() => {
    const inStock = inventory.filter((i: any) => i.status === "in_stock");
    const sold = inventory.filter((i: any) => i.status === "sold");
    const inMaintenance = inventory.filter((i: any) => i.status === "in_maintenance");

    let stockValueDinar = 0;
    let stockValueUSD = 0;

    inStock.forEach((item: any) => {
      if (item.purchaseCurrency === "USD") {
        stockValueUSD += Number(item.purchasePriceUSD || 0) * (item.quantity || 1);
      } else {
        stockValueDinar += Number(item.purchasePriceDinar || 0) * (item.quantity || 1);
      }
    });

    // Group by product type
    const byType: Record<string, number> = {};
    inStock.forEach((item: any) => {
      const type = item.productType || "other";
      byType[type] = (byType[type] || 0) + (item.quantity || 1);
    });

    return {
      totalItems: inStock.length,
      totalQuantity: inStock.reduce((sum: number, i: any) => sum + (i.quantity || 1), 0),
      soldCount: sold.length,
      inMaintenanceCount: inMaintenance.length,
      stockValueDinar,
      stockValueUSD,
      byType,
    };
  }, [inventory]);

  // === MAINTENANCE CALCULATIONS ===
  const maintenanceCalc = useMemo(() => {
    // When a date filter is active, use periodReport for consistency with accounting
    if (period !== "all" && periodReport) {
      const revenue = periodReport.revenue.externalMaintenance || 0;
      const cost = periodReport.costs.externalMaintenance || 0;
      return {
        totalRevenue: revenue,
        totalPartsCost: cost, // combined parts + labor from backend
        totalLaborCost: 0,
        totalProfit: revenue - cost,
        completedCount: periodReport.counts.externalMaintenance || 0,
      };
    }
    return {
      totalRevenue: maintenanceProfitStats?.totalRevenue || 0,
      totalPartsCost: maintenanceProfitStats?.totalPartsCost || 0,
      totalLaborCost: maintenanceProfitStats?.totalLaborCost || 0,
      totalProfit: maintenanceProfitStats?.totalProfit || 0,
      completedCount: maintenanceProfitStats?.completedCount || 0,
    };
  }, [maintenanceProfitStats, period, periodReport]);

  // === NET PROFIT (Overall) ===
  const overallProfit = useMemo(() => {
    // Use backend profitStats for "all" period for accuracy
    if (period === "all" && profitStats) {
      return {
        netProfitDinar: profitStats.netProfitDinar + (maintenanceProfitStats?.totalProfit || 0),
        salesProfitDinar: profitStats.netProfitDinar,
        maintenanceProfit: maintenanceProfitStats?.totalProfit || 0,
        profitMargin: profitStats.profitMargin,
      };
    }

    // For filtered periods - use periodReport from backend for consistency with accounting
    if (periodReport) {
      const maintenanceProfit = (periodReport.revenue.externalMaintenance || 0) - (periodReport.costs.externalMaintenance || 0);
      return {
        netProfitDinar: periodReport.profit.net,
        salesProfitDinar: periodReport.profit.net - maintenanceProfit,
        maintenanceProfit,
        profitMargin: Number(periodReport.profit.margin) || 0,
      };
    }

    // Fallback: calculate from frontend data
    const soldInventory = inventory.filter((inv: any) => inv.status === "sold");
    const totalCostDinar = soldInventory.reduce((sum: number, inv: any) => sum + (inv.purchasePriceDinar || 0) + (inv.maintenanceCostDinar || 0), 0);
    const grossProfitDinar = salesCalc.totalDinar - totalCostDinar;
    const netProfitDinar = grossProfitDinar - salesCalc.totalRefundsDinar;
    const profitMargin = salesCalc.totalDinar > 0 ? (netProfitDinar / salesCalc.totalDinar) * 100 : 0;

    return {
      netProfitDinar: netProfitDinar + maintenanceCalc.totalProfit,
      salesProfitDinar: netProfitDinar,
      maintenanceProfit: maintenanceCalc.totalProfit,
      profitMargin,
    };
  }, [period, profitStats, maintenanceProfitStats, salesCalc, inventory, maintenanceCalc, periodReport]);

  const productTypeLabels: Record<string, string> = {
    phone: "هواتف",
    accessory: "إكسسوارات",
    spare_part: "قطع غيار",
    other: "أخرى",
  };

  // === CHART DATA ===
  const dailySalesChartData = useMemo(() => {
    if (!periodReport?.dailySales) return [];
    return periodReport.dailySales.map(d => ({
      date: d.date,
      revenue: d.revenue,
      count: d.count,
    }));
  }, [periodReport]);

  const incomeSourcesData = useMemo(() => {
    if (!periodReport) return [];
    const sources = [
      { name: "مبيعات الهواتف", value: periodReport.revenue.phoneSales },
      { name: "الإكسسوارات", value: periodReport.revenue.accessories },
      { name: "الصيانة الخارجية", value: periodReport.revenue.externalMaintenance },
    ].filter(s => s.value > 0);
    return sources;
  }, [periodReport]);

  const sellerChartData = useMemo(() => {
    return Object.entries(salesCalc.bySeller)
      .map(([name, data]) => ({ name, dinar: data.dinar, count: data.count }))
      .sort((a, b) => b.dinar - a.dinar)
      .slice(0, 8);
  }, [salesCalc.bySeller]);

  const expensesChartData = useMemo(() => {
    if (!expensesSummary) return [];
    return expensesSummary.map((e: any) => ({
      name: EXPENSE_CATEGORY_LABELS[e.category] || e.category,
      value: Number(e.totalDinar) || 0,
      count: Number(e.count) || 0,
    })).filter((e: any) => e.value > 0);
  }, [expensesSummary]);

  // === EXPORT DATA BUILDER ===
  const { data: mainDebtStats } = trpc.debts.stats.useQuery();
  const { data: mainTurnoverData } = trpc.sales.productTurnover.useQuery(
    filterFrom || filterTo ? { dateFrom: filterFrom || undefined, dateTo: filterTo || undefined } : undefined
  );

  const buildExportData = (): ExportData => ({
    storeName,
    periodStartDate,
    periodEndDate,
    salesCalc,
    purchasesCalc,
    inventoryCalc,
    maintenanceCalc,
    overallProfit,
    expensesChartData,
    installmentStats: installmentStats || null,
    debtStats: mainDebtStats || null,
    turnoverData: mainTurnoverData || null,
    dailyReport: dailyReport || null,
    dailyReportDate,
    productTypeLabels,
  });

  // === EXPORT FUNCTIONS ===
  const handleExportComprehensivePDF = () => {
    toast.info("جاري تجهيز التقرير الشامل... اختر 'حفظ كـ PDF' من نافذة الطباعة");
    exportComprehensivePDF(buildExportData());
    toast.success("تم فتح نافذة الطباعة");
  };

  const handleExportComprehensiveExcel = async () => {
    toast.info("جاري تجهيز ملف Excel الشامل...");
    await exportComprehensiveExcel(buildExportData());
    toast.success("تم تصدير التقرير الشامل بنجاح");
  };

  const handleExportIndividualPDF = (type: string) => {
    const d = buildExportData();
    toast.info("جاري تجهيز التقرير...");
    switch (type) {
      case 'sales': exportSalesPDF(d); break;
      case 'sellers': exportSellersPDF(d); break;
      case 'purchases': exportPurchasesPDF(d); break;
      case 'inventory': exportInventoryPDF(d); break;
      case 'maintenance': exportMaintenancePDF(d); break;
      case 'expenses': exportExpensesPDF(d); break;
      case 'installments': exportInstallmentsPDF(d); break;
      case 'debts': exportDebtsPDF(d); break;
      case 'turnover': exportTurnoverPDF(d); break;
      case 'daily': exportDailyPDF(d); break;
    }
  };

  const handleExportIndividualExcel = async (type: string) => {
    const d = buildExportData();
    toast.info("جاري تجهيز ملف Excel...");
    switch (type) {
      case 'sales': await exportSalesExcel(d); break;
      case 'sellers': await exportSellersExcel(d); break;
      case 'expenses': await exportExpensesExcel(d); break;
      default: await exportComprehensiveExcel(d); break;
    }
    toast.success("تم التصدير بنجاح");
  };

  // Custom Tooltip for charts
  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-popover rounded-xl shadow-lg p-3 border border-border">
          <p className="text-[13px] font-semibold text-foreground">{label}</p>
          {payload.map((entry: any, index: number) => (
            <p key={index} className="text-[12px] text-muted-foreground">
              {entry.name}: {typeof entry.value === "number" ? entry.value.toLocaleString() : entry.value}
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
      <div className="page-header flex items-center justify-between">
        <div>
          <h1 className="page-title">الإحصائيات والأرباح {storeName && `- ${storeName}`}</h1>
          <p className="page-subtitle">تقارير شاملة للمبيعات والمشتريات والمخزن والصيانة</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="gap-2">
              <Download className="h-4 w-4" />
              تصدير
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            {/* Comprehensive Reports */}
            <DropdownMenuLabel className="text-xs text-muted-foreground">التقرير الشامل</DropdownMenuLabel>
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={handleExportComprehensivePDF} className="gap-2 cursor-pointer">
                <FileText className="h-4 w-4 text-red-500" />
                تقرير شامل (PDF)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleExportComprehensiveExcel} className="gap-2 cursor-pointer">
                <FileSpreadsheet className="h-4 w-4 text-green-500" />
                تقرير شامل (Excel)
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            {/* Individual Reports - PDF */}
            <DropdownMenuLabel className="text-xs text-muted-foreground">تقارير مفصلة (PDF)</DropdownMenuLabel>
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => handleExportIndividualPDF('sales')} className="gap-2 cursor-pointer text-xs">
                <FileText className="h-3.5 w-3.5 text-primary" />
                المبيعات والأرباح
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportIndividualPDF('sellers')} className="gap-2 cursor-pointer text-xs">
                <FileText className="h-3.5 w-3.5 text-green-500" />
                أداء البائعين
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportIndividualPDF('purchases')} className="gap-2 cursor-pointer text-xs">
                <FileText className="h-3.5 w-3.5 text-primary" />
                المشتريات
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportIndividualPDF('inventory')} className="gap-2 cursor-pointer text-xs">
                <FileText className="h-3.5 w-3.5 text-primary" />
                المخزون
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportIndividualPDF('maintenance')} className="gap-2 cursor-pointer text-xs">
                <FileText className="h-3.5 w-3.5 text-amber-500" />
                الصيانة
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportIndividualPDF('expenses')} className="gap-2 cursor-pointer text-xs">
                <FileText className="h-3.5 w-3.5 text-red-500" />
                المصاريف
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportIndividualPDF('installments')} className="gap-2 cursor-pointer text-xs">
                <FileText className="h-3.5 w-3.5 text-primary" />
                الأقساط
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportIndividualPDF('debts')} className="gap-2 cursor-pointer text-xs">
                <FileText className="h-3.5 w-3.5 text-amber-500" />
                الديون
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportIndividualPDF('turnover')} className="gap-2 cursor-pointer text-xs">
                <FileText className="h-3.5 w-3.5 text-primary" />
                حركة المنتجات
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportIndividualPDF('daily')} className="gap-2 cursor-pointer text-xs">
                <FileText className="h-3.5 w-3.5 text-primary" />
                التقرير اليومي
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            {/* Individual Reports - Excel */}
            <DropdownMenuLabel className="text-xs text-muted-foreground">تقارير مفصلة (Excel)</DropdownMenuLabel>
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => handleExportIndividualExcel('sales')} className="gap-2 cursor-pointer text-xs">
                <FileSpreadsheet className="h-3.5 w-3.5 text-primary" />
                المبيعات والأرباح
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportIndividualExcel('sellers')} className="gap-2 cursor-pointer text-xs">
                <FileSpreadsheet className="h-3.5 w-3.5 text-green-500" />
                أداء البائعين
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExportIndividualExcel('expenses')} className="gap-2 cursor-pointer text-xs">
                <FileSpreadsheet className="h-3.5 w-3.5 text-red-500" />
                المصاريف
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="space-y-6">
        {/* Filters */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Filter className="h-5 w-5" />
              فلترة حسب الفترة
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-4 items-end">
              <div className="space-y-2">
                <Label>الفترة</Label>
                <Select value={period} onValueChange={setPeriod}>
                  <SelectTrigger className="w-[180px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">كل الفترات</SelectItem>
                    <SelectItem value="today">اليوم</SelectItem>
                    <SelectItem value="week">آخر أسبوع</SelectItem>
                    <SelectItem value="month">آخر شهر</SelectItem>
                    <SelectItem value="year">آخر سنة</SelectItem>
                    <SelectItem value="custom">فترة مخصصة</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {period === "custom" && (
                <>
                  <div className="space-y-2">
                    <Label>من تاريخ</Label>
                    <Input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className="w-[180px]"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>إلى تاريخ</Label>
                    <Input
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      className="w-[180px]"
                    />
                  </div>
                </>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Overall Profit Summary */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className={overallProfit.netProfitDinar >= 0 ? "border-primary/30 bg-primary/10" : "border-red-500/30 bg-red-500/10"}>
            <CardContent className="p-4">
              <div className="flex items-center gap-4">
                <div className={`p-3 rounded-xl ${overallProfit.netProfitDinar >= 0 ? "bg-primary/20" : "bg-red-500/20"}`}>
                  {overallProfit.netProfitDinar >= 0 ? (
                    <TrendingUp className="h-6 w-6 text-green-600" />
                  ) : (
                    <TrendingDown className="h-6 w-6 text-red-600" />
                  )}
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">إجمالي الأرباح (دينار)</p>
                  <p className={`text-2xl font-bold ${overallProfit.netProfitDinar >= 0 ? "text-green-600" : "text-red-600"}`}>
                    {overallProfit.netProfitDinar.toLocaleString()} IQD
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-4">
                <div className="p-3 bg-primary/20 rounded-xl">
                  <TrendingUp className="h-6 w-6 text-primary" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">هامش الربح</p>
                  <p className="text-2xl font-bold text-primary">
                    {overallProfit.profitMargin.toFixed(1)}%
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-4">
                <div className="p-3 bg-primary/50/20 rounded-xl">
                  <ShoppingCart className="h-6 w-6 text-primary" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">عدد المبيعات</p>
                  <p className="text-2xl font-bold text-primary">
                    {salesCalc.count} ({salesCalc.itemsCount} قطعة)
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-amber-500/30 bg-amber-500/10">
            <CardContent className="p-4">
              <div className="flex items-center gap-4">
                <div className="p-3 bg-amber-500/20 rounded-xl">
                  <Wrench className="h-6 w-6 text-amber-600" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">أرباح الصيانة</p>
                  <p className="text-2xl font-bold text-amber-600">
                    {maintenanceCalc.totalProfit.toLocaleString()} IQD
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    {maintenanceCalc.completedCount} عملية
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* === CHARTS SECTION === */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Revenue Trend Chart */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <BarChart2 className="h-5 w-5 text-primary" />
                اتجاه الإيرادات اليومية
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-48 sm:h-64">
                {dailySalesChartData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={dailySalesChartData}>
                      <defs>
                        <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0071e3" stopOpacity={0.2} />
                          <stop offset="95%" stopColor="#0071e3" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                      <XAxis dataKey="date" tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} axisLine={false} tickLine={false} />
                      <RechartsTooltip content={<CustomTooltip />} />
                      <Area
                        type="monotone"
                        dataKey="revenue"
                        name="الإيرادات (IQD)"
                        stroke="#0071e3"
                        strokeWidth={2}
                        fillOpacity={1}
                        fill="url(#colorRevenue)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-muted-foreground text-sm">
                    لا توجد بيانات للفترة المحددة
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Income Sources Pie Chart */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <DollarSign className="h-5 w-5 text-green-500" />
                مصادر الدخل
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-48 sm:h-64">
                {incomeSourcesData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={incomeSourcesData}
                        cx="50%"
                        cy="50%"
                        innerRadius={60}
                        outerRadius={100}
                        paddingAngle={2}
                        dataKey="value"
                        label={({ name, percent }) => `${name} (${(percent * 100).toFixed(0)}%)`}
                      >
                        {incomeSourcesData.map((_, index) => (
                          <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                        ))}
                      </Pie>
                      <RechartsTooltip content={<CustomTooltip />} />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-muted-foreground text-sm">
                    لا توجد بيانات للفترة المحددة
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Tabbed Reports */}
        <Tabs defaultValue={initialTab} className="w-full">
          <TabsList className="w-full overflow-x-auto flex justify-start gap-1 h-auto flex-wrap">
            <TabsTrigger value="sales" className="flex items-center gap-1.5">
              <ShoppingCart className="h-4 w-4" />
              <span className="hidden sm:inline">المبيعات</span>
            </TabsTrigger>
            <TabsTrigger value="purchases" className="flex items-center gap-1.5">
              <Truck className="h-4 w-4" />
              <span className="hidden sm:inline">المشتريات</span>
            </TabsTrigger>
            <TabsTrigger value="inventory" className="flex items-center gap-1.5">
              <Boxes className="h-4 w-4" />
              <span className="hidden sm:inline">المخزن</span>
            </TabsTrigger>
            <TabsTrigger value="maintenance" className="flex items-center gap-1.5">
              <Wrench className="h-4 w-4" />
              <span className="hidden sm:inline">الصيانة</span>
            </TabsTrigger>
            <TabsTrigger value="daily" className="flex items-center gap-1.5">
              <Calendar className="h-4 w-4" />
              <span className="hidden sm:inline">التقرير اليومي</span>
            </TabsTrigger>
            <TabsTrigger value="expenses" className="flex items-center gap-1.5">
              <Receipt className="h-4 w-4" />
              <span className="hidden sm:inline">المصاريف</span>
            </TabsTrigger>
            <TabsTrigger value="installments" className="flex items-center gap-1.5">
              <CreditCard className="h-4 w-4" />
              <span className="hidden sm:inline">الأقساط</span>
            </TabsTrigger>
            <TabsTrigger value="sellers" className="flex items-center gap-1.5">
              <Users className="h-4 w-4" />
              <span className="hidden sm:inline">أداء البائعين</span>
            </TabsTrigger>
            <TabsTrigger value="debts" className="flex items-center gap-1.5">
              <BookOpen className="h-4 w-4" />
              <span className="hidden sm:inline">الديون</span>
            </TabsTrigger>
            <TabsTrigger value="turnover" className="flex items-center gap-1.5">
              <RotateCcw className="h-4 w-4" />
              <span className="hidden sm:inline">دوران الأصناف</span>
            </TabsTrigger>
            <TabsTrigger value="pnl" className="flex items-center gap-1.5">
              <TrendingUp className="h-4 w-4" />
              <span className="hidden sm:inline">أرباح وخسائر</span>
            </TabsTrigger>
            <TabsTrigger value="cashflow" className="flex items-center gap-1.5">
              <DollarSign className="h-4 w-4" />
              <span className="hidden sm:inline">التدفق النقدي</span>
            </TabsTrigger>
            <TabsTrigger value="receivables" className="flex items-center gap-1.5">
              <Users className="h-4 w-4" />
              <span className="hidden sm:inline">الذمم المدينة</span>
            </TabsTrigger>
          </TabsList>

          {/* === SALES TAB === */}
          <TabsContent value="sales" className="space-y-6 mt-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Sales in Dinar */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">المبيعات بالدينار العراقي</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex justify-between items-center p-3 bg-primary/10 rounded-lg">
                    <span className="text-muted-foreground">إجمالي المبيعات</span>
                    <span className="font-bold text-primary">{salesCalc.totalDinar.toLocaleString()} IQD</span>
                  </div>
                  <div className="flex justify-between items-center p-3 bg-red-500/10 rounded-lg">
                    <span className="text-muted-foreground flex items-center gap-2">
                      <RotateCcw className="h-4 w-4" />
                      المرتجعات ({salesCalc.returnsCount})
                    </span>
                    <span className="font-bold text-red-600">-{salesCalc.totalRefundsDinar.toLocaleString()} IQD</span>
                  </div>
                  <div className="border-t pt-4">
                    <div className="flex justify-between items-center p-3 bg-primary/15 rounded-lg">
                      <span className="font-medium">صافي المبيعات</span>
                      <span className="font-bold text-lg text-green-600">
                        {salesCalc.netDinar.toLocaleString()} IQD
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Sales in USD */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">المبيعات بالدولار</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex justify-between items-center p-3 bg-green-500/10 rounded-lg">
                    <span className="text-muted-foreground">إجمالي المبيعات</span>
                    <span className="font-bold text-green-600">${salesCalc.totalUSD.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between items-center p-3 bg-red-500/10 rounded-lg">
                    <span className="text-muted-foreground flex items-center gap-2">
                      <RotateCcw className="h-4 w-4" />
                      المرتجعات
                    </span>
                    <span className="font-bold text-red-600">-${salesCalc.totalRefundsUSD.toLocaleString()}</span>
                  </div>
                  <div className="border-t pt-4">
                    <div className="flex justify-between items-center p-3 bg-primary/15 rounded-lg">
                      <span className="font-medium">صافي المبيعات</span>
                      <span className="font-bold text-lg text-green-600">
                        ${salesCalc.netUSD.toLocaleString()}
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Sales by Seller */}
            {Object.keys(salesCalc.bySeller).length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">المبيعات حسب البائع</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse">
                      <thead>
                        <tr className="border-b bg-muted/30">
                          <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">البائع</th>
                          <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">عدد المبيعات</th>
                          <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">المبلغ (دينار)</th>
                          <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">المبلغ (دولار)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(salesCalc.bySeller).map(([name, data]) => (
                          <tr key={name} className="border-b last:border-0 hover:bg-muted/50">
                            <td className="text-right py-3 px-4 font-medium whitespace-nowrap">{name}</td>
                            <td className="text-right py-3 px-4 whitespace-nowrap">{data.count}</td>
                            <td className="text-right py-3 px-4 whitespace-nowrap">{data.dinar.toLocaleString()} IQD</td>
                            <td className="text-right py-3 px-4 whitespace-nowrap">${data.usd.toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          {/* === PURCHASES TAB === */}
          <TabsContent value="purchases" className="space-y-6 mt-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">المشتريات بالدينار العراقي</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex justify-between items-center p-3 bg-amber-500/10 rounded-lg">
                    <span className="text-muted-foreground">إجمالي المشتريات</span>
                    <span className="font-bold text-amber-600">{purchasesCalc.totalDinar.toLocaleString()} IQD</span>
                  </div>
                  <div className="flex justify-between items-center p-3 bg-muted/50 rounded-lg">
                    <span className="text-muted-foreground">عدد القطع</span>
                    <span className="font-bold">{purchasesCalc.countDinar} قطعة</span>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">المشتريات بالدولار</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex justify-between items-center p-3 bg-green-500/10 rounded-lg">
                    <span className="text-muted-foreground">إجمالي المشتريات</span>
                    <span className="font-bold text-green-600">${purchasesCalc.totalUSD.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between items-center p-3 bg-muted/50 rounded-lg">
                    <span className="text-muted-foreground">عدد القطع</span>
                    <span className="font-bold">{purchasesCalc.countUSD} قطعة</span>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Purchases by Supplier */}
            {Object.keys(purchasesCalc.bySupplier).length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">المشتريات حسب المورد</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse">
                      <thead>
                        <tr className="border-b bg-muted/30">
                          <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">المورد</th>
                          <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">عدد القطع</th>
                          <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">المبلغ (دينار)</th>
                          <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">المبلغ (دولار)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(purchasesCalc.bySupplier).map(([name, data]) => (
                          <tr key={name} className="border-b last:border-0 hover:bg-muted/50">
                            <td className="text-right py-3 px-4 font-medium whitespace-nowrap">{name}</td>
                            <td className="text-right py-3 px-4 whitespace-nowrap">{data.count}</td>
                            <td className="text-right py-3 px-4 whitespace-nowrap">{data.dinar.toLocaleString()} IQD</td>
                            <td className="text-right py-3 px-4 whitespace-nowrap">${data.usd.toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Total Purchases Summary */}
            <Card className="border-amber-500/30">
              <CardContent className="p-6">
                <div className="flex items-center gap-4">
                  <div className="p-4 bg-amber-500/20 rounded-2xl">
                    <Truck className="h-8 w-8 text-amber-600" />
                  </div>
                  <div>
                    <p className="text-lg text-muted-foreground font-medium">إجمالي المشتريات</p>
                    <div className="flex gap-6 mt-1">
                      <p className="text-xl font-bold text-amber-600">{purchasesCalc.totalDinar.toLocaleString()} IQD</p>
                      <p className="text-xl font-bold text-green-600">${purchasesCalc.totalUSD.toLocaleString()}</p>
                    </div>
                    <p className="text-sm text-muted-foreground mt-1">{purchasesCalc.totalCount} عملية شراء</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* === INVENTORY TAB === */}
          <TabsContent value="inventory" className="space-y-6 mt-6">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card>
                <CardContent className="p-4 text-center">
                  <Boxes className="h-6 w-6 text-primary mx-auto mb-2" />
                  <p className="text-2xl font-bold text-primary">{inventoryCalc.totalQuantity}</p>
                  <p className="text-xs text-muted-foreground">إجمالي القطع المتوفرة</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4 text-center">
                  <CheckCircle2 className="h-6 w-6 text-primary mx-auto mb-2" />
                  <p className="text-2xl font-bold text-primary">{inventoryCalc.soldCount}</p>
                  <p className="text-xs text-muted-foreground">قطع مباعة</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4 text-center">
                  <Wrench className="h-6 w-6 text-amber-600 mx-auto mb-2" />
                  <p className="text-2xl font-bold text-amber-600">{inventoryCalc.inMaintenanceCount}</p>
                  <p className="text-xs text-muted-foreground">في الصيانة</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4 text-center">
                  <Package className="h-6 w-6 text-primary mx-auto mb-2" />
                  <p className="text-2xl font-bold text-primary">{inventoryCalc.totalItems}</p>
                  <p className="text-xs text-muted-foreground">أصناف متوفرة</p>
                </CardContent>
              </Card>
            </div>

            {/* Stock Value */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">قيمة المخزون بالدينار</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex justify-between items-center p-4 bg-primary/10 rounded-lg">
                    <span className="text-muted-foreground">إجمالي قيمة المخزون</span>
                    <span className="font-bold text-xl text-primary">{inventoryCalc.stockValueDinar.toLocaleString()} IQD</span>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">قيمة المخزون بالدولار</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex justify-between items-center p-4 bg-green-500/10 rounded-lg">
                    <span className="text-muted-foreground">إجمالي قيمة المخزون</span>
                    <span className="font-bold text-xl text-green-600">${inventoryCalc.stockValueUSD.toLocaleString()}</span>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* By Product Type */}
            {Object.keys(inventoryCalc.byType).length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">المخزون حسب النوع</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    {Object.entries(inventoryCalc.byType).map(([type, count]) => (
                      <div key={type} className="p-4 bg-muted/50 rounded-xl text-center">
                        <p className="text-2xl font-bold">{count}</p>
                        <p className="text-xs text-muted-foreground">{productTypeLabels[type] || type}</p>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          {/* === MAINTENANCE TAB === */}
          <TabsContent value="maintenance" className="space-y-6 mt-6">
            <MaintenanceMonthlyReport maintenanceCalc={maintenanceCalc} />
          </TabsContent>

          {/* === DAILY REPORT TAB === */}
          <TabsContent value="daily" className="space-y-6 mt-6">
            <DailyReportSection date={dailyReportDate} onDateChange={setDailyReportDate} report={dailyReport} />
          </TabsContent>

          {/* === EXPENSES TAB === */}
          <TabsContent value="expenses" className="space-y-6 mt-6">
            <ExpensesSummarySection data={expensesChartData} periodReport={periodReport} />
          </TabsContent>

          {/* === INSTALLMENTS TAB === */}
          <TabsContent value="installments" className="space-y-6 mt-6">
            <InstallmentsSummarySection stats={installmentStats} />
          </TabsContent>

          {/* === SELLERS TAB === */}
          <TabsContent value="sellers" className="space-y-6 mt-6">
            <SellerPerformanceSection bySeller={salesCalc.bySeller} chartData={sellerChartData} />
          </TabsContent>

          {/* === DEBTS & INSTALLMENTS TAB === */}
          <TabsContent value="debts" className="space-y-6 mt-6">
            <DebtInstallmentSummary />
          </TabsContent>

          {/* === TURNOVER TAB === */}
          <TabsContent value="turnover" className="space-y-6 mt-6">
            <ProductTurnoverSection dateFrom={filterFrom || ""} dateTo={filterTo || ""} />
          </TabsContent>

          {/* === P&L TAB === */}
          <TabsContent value="pnl" className="space-y-6 mt-6">
            <ProfitAndLossSection dateFrom={filterFrom || ""} dateTo={filterTo || ""} />
          </TabsContent>

          {/* === CASH FLOW TAB === */}
          <TabsContent value="cashflow" className="space-y-6 mt-6">
            <CashFlowSection dateFrom={filterFrom || ""} dateTo={filterTo || ""} />
          </TabsContent>

          {/* === RECEIVABLES TAB === */}
          <TabsContent value="receivables" className="space-y-6 mt-6">
            <ReceivablesSection />
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}

/** Daily Report Sub-component */
function DailyReportSection({ date, onDateChange, report }: { date: string; onDateChange: (d: string) => void; report: any }) {
  return (
    <div className="space-y-6">
      {/* Date Picker */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center gap-4">
            <Calendar className="h-5 w-5 text-primary" />
            <Label className="font-medium">اختر التاريخ:</Label>
            <Input
              type="date"
              value={date}
              onChange={(e) => onDateChange(e.target.value)}
              className="w-[200px]"
            />
          </div>
        </CardContent>
      </Card>

      {report ? (
        <>
          {/* Revenue Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="border-primary/30 bg-primary/5">
              <CardContent className="p-4 text-center">
                <p className="text-sm text-muted-foreground mb-1">إيرادات الهواتف</p>
                <p className="text-xl font-bold text-primary">{report.revenue.phoneSales.toLocaleString()} IQD</p>
                <p className="text-xs text-muted-foreground mt-1">{report.counts.phoneSales} عملية</p>
              </CardContent>
            </Card>
            <Card className="border-teal-500/30 bg-primary/50/5">
              <CardContent className="p-4 text-center">
                <p className="text-sm text-muted-foreground mb-1">إيرادات الإكسسوارات</p>
                <p className="text-xl font-bold text-primary">{report.revenue.accessories.toLocaleString()} IQD</p>
                <p className="text-xs text-muted-foreground mt-1">{report.counts.accessories} عملية</p>
              </CardContent>
            </Card>
            <Card className="border-amber-500/30 bg-amber-500/5">
              <CardContent className="p-4 text-center">
                <p className="text-sm text-muted-foreground mb-1">إيرادات الصيانة</p>
                <p className="text-xl font-bold text-amber-600">{report.revenue.externalMaintenance.toLocaleString()} IQD</p>
                <p className="text-xs text-muted-foreground mt-1">{report.counts.externalMaintenance} عملية</p>
              </CardContent>
            </Card>
            <Card className="border-primary/30 bg-primary/5">
              <CardContent className="p-4 text-center">
                <p className="text-sm text-muted-foreground mb-1">إجمالي الإيرادات</p>
                <p className="text-xl font-bold text-primary">{report.revenue.total.toLocaleString()} IQD</p>
              </CardContent>
            </Card>
          </div>

          {/* Costs & Profit */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">التكاليف والأرباح ليوم {date}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex justify-between items-center p-3 bg-primary/10 rounded-lg">
                <span className="text-muted-foreground">إجمالي الإيرادات</span>
                <span className="font-bold text-primary">+{report.revenue.total.toLocaleString()} IQD</span>
              </div>
              {report.revenue.returns > 0 && (
                <div className="flex justify-between items-center p-3 bg-red-500/10 rounded-lg">
                  <span className="text-muted-foreground">المرتجعات ({report.counts.returns})</span>
                  <span className="font-bold text-red-600">-{report.revenue.returns.toLocaleString()} IQD</span>
                </div>
              )}
              <div className="flex justify-between items-center p-3 bg-red-500/10 rounded-lg">
                <span className="text-muted-foreground">تكلفة شراء الهواتف</span>
                <span className="font-bold text-red-600">-{report.costs.phonePurchase.toLocaleString()} IQD</span>
              </div>
              {report.costs.accessories > 0 && (
                <div className="flex justify-between items-center p-3 bg-red-500/10 rounded-lg">
                  <span className="text-muted-foreground">تكلفة الإكسسوارات</span>
                  <span className="font-bold text-red-600">-{report.costs.accessories.toLocaleString()} IQD</span>
                </div>
              )}
              {report.costs.externalMaintenance > 0 && (
                <div className="flex justify-between items-center p-3 bg-red-500/10 rounded-lg">
                  <span className="text-muted-foreground">تكلفة الصيانة</span>
                  <span className="font-bold text-red-600">-{report.costs.externalMaintenance.toLocaleString()} IQD</span>
                </div>
              )}
              {report.costs.expenses > 0 && (
                <div className="flex justify-between items-center p-3 bg-amber-500/10 rounded-lg">
                  <span className="text-muted-foreground">المصاريف</span>
                  <span className="font-bold text-amber-600">-{report.costs.expenses.toLocaleString()} IQD</span>
                </div>
              )}
              <div className="border-t pt-4 space-y-3">
                <div className="flex justify-between items-center p-3 bg-primary/10 rounded-lg">
                  <span className="font-medium">إجمالي الربح</span>
                  <span className={`font-bold text-lg ${report.profit.gross >= 0 ? "text-green-600" : "text-red-600"}`}>
                    {report.profit.gross.toLocaleString()} IQD
                  </span>
                </div>
                <div className="flex justify-between items-center p-3 bg-primary/15 rounded-lg">
                  <span className="font-medium">صافي الربح</span>
                  <span className={`font-bold text-xl ${report.profit.net >= 0 ? "text-green-600" : "text-red-600"}`}>
                    {report.profit.net.toLocaleString()} IQD
                  </span>
                </div>
                <div className="flex justify-between items-center p-3 bg-muted/50 rounded-lg">
                  <span className="text-muted-foreground">هامش الربح</span>
                  <span className="font-bold">{report.profit.margin}%</span>
                </div>
              </div>
            </CardContent>
          </Card>
        </>
      ) : (
        <Card>
          <CardContent className="p-8 text-center">
            <Calendar className="h-12 w-12 text-muted-foreground mx-auto mb-3" />
            <p className="text-muted-foreground">جاري تحميل تقرير اليوم...</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Expenses Summary Sub-component */
function ExpensesSummarySection({ data, periodReport }: { data: any[]; periodReport: any }) {
  const totalExpenses = data.reduce((sum, e) => sum + e.value, 0);

  return (
    <div className="space-y-6">
      {/* Total Expenses Card */}
      <Card className="border-red-500/30 bg-red-500/5">
        <CardContent className="p-6">
          <div className="flex items-center gap-4">
            <div className="p-4 bg-red-500/20 rounded-2xl">
              <Receipt className="h-8 w-8 text-red-600" />
            </div>
            <div>
              <p className="text-lg text-muted-foreground font-medium">إجمالي المصاريف للفترة</p>
              <p className="text-2xl font-bold text-red-600">{totalExpenses.toLocaleString()} IQD</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {data.length > 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Expenses Bar Chart */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">المصاريف حسب الفئة</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis type="number" tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis
                      dataKey="name"
                      type="category"
                      tick={{ fill: "hsl(var(--foreground))", fontSize: 11 }}
                      width={100}
                      axisLine={false}
                      tickLine={false}
                    />
                    <RechartsTooltip
                      content={({ active, payload, label }: any) => {
                        if (active && payload && payload.length) {
                          return (
                            <div className="bg-popover rounded-xl shadow-lg p-3 border border-border">
                              <p className="text-[13px] font-semibold text-foreground">{label}</p>
                              <p className="text-[12px] text-muted-foreground">
                                المبلغ: {payload[0].value.toLocaleString()} IQD
                              </p>
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <Bar dataKey="value" name="المبلغ (IQD)" fill="#ff2d55" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          {/* Expenses Table */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">تفاصيل المصاريف</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {data.map((expense, index) => (
                  <div key={index} className="flex items-center justify-between p-3 bg-muted/30 rounded-lg">
                    <div className="flex items-center gap-3">
                      <div className="w-3 h-3 rounded-full" style={{ backgroundColor: COLORS[index % COLORS.length] }} />
                      <span className="font-medium text-sm">{expense.name}</span>
                    </div>
                    <div className="text-left">
                      <p className="font-bold text-sm">{expense.value.toLocaleString()} IQD</p>
                      <p className="text-xs text-muted-foreground">{expense.count} عملية</p>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      ) : (
        <Card>
          <CardContent className="p-8 text-center">
            <Receipt className="h-12 w-12 text-muted-foreground mx-auto mb-3" />
            <p className="text-muted-foreground">لا توجد مصاريف مسجلة للفترة المحددة</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Installments Summary Sub-component */
function InstallmentsSummarySection({ stats }: { stats: any }) {
  if (!stats) {
    return (
      <div className="space-y-3 py-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="h-8 bg-muted/50 rounded-lg animate-pulse" />
        ))}
      </div>
    );
  }

  const collectionRate = stats.totalCollected + stats.totalRemaining > 0
    ? (stats.totalCollected / (stats.totalCollected + stats.totalRemaining)) * 100
    : 0;

  return (
    <div className="space-y-6">
      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4 text-center">
            <CreditCard className="h-5 w-5 text-primary mx-auto mb-2" />
            <p className="text-2xl font-bold text-primary">{stats.totalContracts}</p>
            <p className="text-xs text-muted-foreground">إجمالي العقود</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <Clock className="h-5 w-5 text-sky-600 mx-auto mb-2" />
            <p className="text-2xl font-bold text-sky-600">{stats.activeContracts}</p>
            <p className="text-xs text-muted-foreground">عقود نشطة</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <CheckCircle2 className="h-5 w-5 text-primary mx-auto mb-2" />
            <p className="text-2xl font-bold text-primary">{stats.completedContracts}</p>
            <p className="text-xs text-muted-foreground">مكتملة</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <AlertTriangle className="h-5 w-5 text-red-600 mx-auto mb-2" />
            <p className="text-2xl font-bold text-red-600">{stats.overdueContracts}</p>
            <p className="text-xs text-muted-foreground">متأخرة</p>
          </CardContent>
        </Card>
      </div>

      {/* Collection Progress */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-primary" />
            نسبة التحصيل
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">المحصّل</span>
              <span className="font-medium">{stats.totalCollected.toLocaleString()} IQD</span>
            </div>
            <Progress value={collectionRate} className="h-3" />
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>المتبقي: {stats.totalRemaining.toLocaleString()} IQD</span>
              <span>نسبة التحصيل: {collectionRate.toFixed(1)}%</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Summary */}
      {stats.totalRemaining > 0 && (
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="p-6">
            <div className="flex items-center gap-4">
              <div className="p-4 bg-amber-500/20 rounded-2xl">
                <AlertTriangle className="h-8 w-8 text-amber-600" />
              </div>
              <div>
                <p className="text-lg text-muted-foreground font-medium">إجمالي المبالغ المتبقية</p>
                <p className="text-2xl font-bold text-amber-600">{stats.totalRemaining.toLocaleString()} IQD</p>
                <Link href="/installments">
                  <Button variant="ghost" size="sm" className="text-xs mt-2">عرض تفاصيل الأقساط</Button>
                </Link>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Seller Performance Sub-component */
function SellerPerformanceSection({ bySeller, chartData }: { bySeller: Record<string, { dinar: number; usd: number; count: number }>; chartData: any[] }) {
  const sellers = Object.entries(bySeller).sort((a, b) => b[1].dinar - a[1].dinar);
  const totalSales = sellers.reduce((sum, [, data]) => sum + data.count, 0);

  return (
    <div className="space-y-6">
      {sellers.length > 0 ? (
        <>
          {/* Seller Bar Chart */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Users className="h-5 w-5 text-primary" />
                مقارنة أداء البائعين
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="name" tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <RechartsTooltip
                      content={({ active, payload, label }: any) => {
                        if (active && payload && payload.length) {
                          return (
                            <div className="bg-popover rounded-xl shadow-lg p-3 border border-border">
                              <p className="text-[13px] font-semibold text-foreground">{label}</p>
                              {payload.map((entry: any, index: number) => (
                                <p key={index} className="text-[12px] text-muted-foreground">
                                  {entry.name}: {entry.value.toLocaleString()}
                                </p>
                              ))}
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <Legend />
                    <Bar dataKey="dinar" name="المبيعات (IQD)" fill="#0071e3" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="count" name="عدد المبيعات" fill="#40916c" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          {/* Seller Details Table */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">تفاصيل أداء البائعين</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse min-w-[600px]">
                  <thead>
                    <tr className="border-b bg-muted/30">
                      <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">#</th>
                      <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">البائع</th>
                      <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">عدد المبيعات</th>
                      <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">النسبة</th>
                      <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">المبلغ (دينار)</th>
                      <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">المبلغ (دولار)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sellers.map(([name, data], index) => (
                      <tr key={name} className="border-b last:border-0 hover:bg-muted/50">
                        <td className="text-right py-3 px-4 font-medium whitespace-nowrap">{index + 1}</td>
                        <td className="text-right py-3 px-4 font-medium whitespace-nowrap">{name}</td>
                        <td className="text-right py-3 px-4 whitespace-nowrap">{data.count}</td>
                        <td className="text-right py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <Progress value={totalSales > 0 ? (data.count / totalSales) * 100 : 0} className="h-2 w-16" />
                            <span className="text-xs text-muted-foreground">
                              {totalSales > 0 ? ((data.count / totalSales) * 100).toFixed(0) : 0}%
                            </span>
                          </div>
                        </td>
                        <td className="text-right py-3 px-4 whitespace-nowrap">{data.dinar.toLocaleString()} IQD</td>
                        <td className="text-right py-3 px-4 whitespace-nowrap">${data.usd.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      ) : (
        <Card>
          <CardContent className="p-8 text-center">
            <Users className="h-12 w-12 text-muted-foreground mx-auto mb-3" />
            <p className="text-muted-foreground">لا توجد بيانات مبيعات لعرض أداء البائعين</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Credit Ledger (دفتر الديون) Summary Sub-component */
function DebtInstallmentSummary() {
  const { data: debtStats, isLoading: debtLoading } = trpc.debts.stats.useQuery();

  if (debtLoading) {
    return (
      <div className="space-y-3 py-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="h-8 bg-muted/50 rounded-lg animate-pulse" />
        ))}
      </div>
    );
  }

  const debtCollectionRateIQD = debtStats && debtStats.totalIQD > 0
    ? (debtStats.paidIQD / debtStats.totalIQD) * 100
    : 0;
  const debtCollectionRateUSD = debtStats && debtStats.totalUSD > 0
    ? (debtStats.paidUSD / debtStats.totalUSD) * 100
    : 0;

  return (
    <div className="space-y-6">
      {/* Summary Stats Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4 text-center">
            <BookOpen className="h-5 w-5 text-sky-600 mx-auto mb-2" />
            <p className="text-2xl font-bold text-sky-600">{debtStats?.totalDebts || 0}</p>
            <p className="text-xs text-muted-foreground">إجمالي السجلات</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <Clock className="h-5 w-5 text-primary mx-auto mb-2" />
            <p className="text-2xl font-bold text-primary">{debtStats?.activeDebts || 0}</p>
            <p className="text-xs text-muted-foreground">نشطة</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <AlertTriangle className="h-5 w-5 text-amber-600 mx-auto mb-2" />
            <p className="text-2xl font-bold text-amber-600">{debtStats?.overdueDebts || 0}</p>
            <p className="text-xs text-muted-foreground">متأخرة السداد</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <CheckCircle2 className="h-5 w-5 text-primary mx-auto mb-2" />
            <p className="text-2xl font-bold text-primary">{debtStats?.paidDebts || 0}</p>
            <p className="text-xs text-muted-foreground">مكتملة السداد</p>
          </CardContent>
        </Card>
      </div>

      {/* Debts Detail */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-sky-600" />
              دفتر الديون
            </CardTitle>
            <Link href="/debts">
              <Button variant="ghost" size="sm" className="text-xs">عرض الكل</Button>
            </Link>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* IQD amounts */}
          {(debtStats?.totalIQD || 0) > 0 && (
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">دينار عراقي</span>
                <span className="font-medium">{debtStats?.paidIQD.toLocaleString()} / {debtStats?.totalIQD.toLocaleString()} IQD</span>
              </div>
              <Progress value={debtCollectionRateIQD} className="h-2" />
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>المتبقي: {debtStats?.remainingIQD.toLocaleString()} IQD</span>
                <span>نسبة التحصيل: {debtCollectionRateIQD.toFixed(1)}%</span>
              </div>
            </div>
          )}

          {/* USD amounts */}
          {(debtStats?.totalUSD || 0) > 0 && (
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">دولار أمريكي</span>
                <span className="font-medium">${debtStats?.paidUSD.toLocaleString()} / ${debtStats?.totalUSD.toLocaleString()}</span>
              </div>
              <Progress value={debtCollectionRateUSD} className="h-2" />
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>المتبقي: ${debtStats?.remainingUSD.toLocaleString()}</span>
                <span>نسبة التحصيل: {debtCollectionRateUSD.toFixed(1)}%</span>
              </div>
            </div>
          )}

          {(debtStats?.totalIQD || 0) === 0 && (debtStats?.totalUSD || 0) === 0 && (
            <p className="text-sm text-muted-foreground text-center py-4">لا توجد سجلات ديون</p>
          )}
        </CardContent>
      </Card>

      {/* Total Outstanding Summary */}
      {((debtStats?.remainingIQD || 0) > 0 || (debtStats?.remainingUSD || 0) > 0) && (
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="p-6">
            <h4 className="font-semibold text-amber-700 mb-3 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" />
              إجمالي المبالغ المستحقة (غير المسددة)
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(debtStats?.remainingIQD || 0) > 0 && (
                <div className="flex justify-between items-center p-3 bg-card rounded-lg border">
                  <span className="text-sm text-muted-foreground">دينار عراقي</span>
                  <span className="font-bold text-amber-700">
                    {(debtStats?.remainingIQD || 0).toLocaleString()} IQD
                  </span>
                </div>
              )}
              {(debtStats?.remainingUSD || 0) > 0 && (
                <div className="flex justify-between items-center p-3 bg-card rounded-lg border">
                  <span className="text-sm text-muted-foreground">دولار أمريكي</span>
                  <span className="font-bold text-amber-700">
                    ${(debtStats?.remainingUSD || 0).toLocaleString()}
                  </span>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Product Turnover Analysis (معدل دوران الأصناف) Sub-component */
function ProductTurnoverSection({ dateFrom, dateTo }: { dateFrom: string; dateTo: string }) {
  const { data: turnoverData, isLoading } = trpc.sales.productTurnover.useQuery(
    dateFrom || dateTo ? { dateFrom: dateFrom || undefined, dateTo: dateTo || undefined } : undefined
  );

  if (isLoading) {
    return (
      <div className="space-y-3 py-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="h-8 bg-muted/50 rounded-lg animate-pulse" />
        ))}
      </div>
    );
  }

  const topSellers = turnoverData?.topSellers || [];
  const topProfit = turnoverData?.topProfit || [];
  const stats = turnoverData?.stats || { uniqueProducts: 0, totalUnitsSold: 0, totalRevenueDinar: 0, totalProfitDinar: 0 };

  return (
    <div className="space-y-6">
      {/* Summary Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4 text-center">
            <Package className="h-5 w-5 text-primary mx-auto mb-2" />
            <p className="text-2xl font-bold text-primary">{Number(stats.uniqueProducts || 0)}</p>
            <p className="text-xs text-muted-foreground">أصناف مباعة</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <ShoppingCart className="h-5 w-5 text-primary mx-auto mb-2" />
            <p className="text-2xl font-bold text-primary">{Number(stats.totalUnitsSold || 0)}</p>
            <p className="text-xs text-muted-foreground">وحدة مباعة</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <DollarSign className="h-5 w-5 text-sky-600 mx-auto mb-2" />
            <p className="text-2xl font-bold text-sky-600">{Number(stats.totalRevenueDinar || 0).toLocaleString()}</p>
            <p className="text-xs text-muted-foreground">إجمالي الإيرادات (IQD)</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <TrendingUp className="h-5 w-5 text-green-600 mx-auto mb-2" />
            <p className="text-2xl font-bold text-green-600">{Number(stats.totalProfitDinar || 0).toLocaleString()}</p>
            <p className="text-xs text-muted-foreground">إجمالي الأرباح (IQD)</p>
          </CardContent>
        </Card>
      </div>

      {/* Top Sellers Table */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-primary" />
            أكثر الأصناف مبيعاً (حسب الكمية)
          </CardTitle>
        </CardHeader>
        <CardContent>
          {topSellers.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4">لا توجد بيانات مبيعات</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse min-w-[600px]">
                <thead>
                  <tr className="border-b bg-muted/30">
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">#</th>
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">المنتج</th>
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">النوع</th>
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">الكمية المباعة</th>
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">عدد المعاملات</th>
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">الإيرادات (IQD)</th>
                  </tr>
                </thead>
                <tbody>
                  {topSellers.map((item: any, index: number) => (
                    <tr key={index} className="border-b last:border-0 hover:bg-muted/50">
                      <td className="text-right py-3 px-4 font-medium whitespace-nowrap">{index + 1}</td>
                      <td className="text-right py-3 px-4 font-medium whitespace-nowrap">{item.productName}</td>
                      <td className="text-right py-3 px-4 whitespace-nowrap">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                          item.productType === 'phone' ? 'bg-primary/10 text-primary' :
                          item.productType === 'accessory' ? 'bg-primary/10 text-primary' :
                          item.productType === 'spare_part' ? 'bg-amber-100 text-amber-700' :
                          'bg-gray-100 text-gray-700'
                        }`}>
                          {item.productType === 'phone' ? 'هاتف' :
                           item.productType === 'accessory' ? 'إكسسوار' :
                           item.productType === 'spare_part' ? 'قطعة غيار' : item.productType}
                        </span>
                      </td>
                      <td className="text-right py-3 px-4 font-bold text-primary whitespace-nowrap">{Number(item.totalQuantitySold).toLocaleString()}</td>
                      <td className="text-right py-3 px-4 whitespace-nowrap">{Number(item.totalTransactions)}</td>
                      <td className="text-right py-3 px-4 whitespace-nowrap">{Number(item.totalRevenueDinar || 0).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Top Profit Table */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <DollarSign className="h-4 w-4 text-green-600" />
            أكثر الأصناف ربحاً (حسب هامش الربح)
          </CardTitle>
        </CardHeader>
        <CardContent>
          {topProfit.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4">لا توجد بيانات أرباح</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse min-w-[800px]">
                <thead>
                  <tr className="border-b bg-muted/30">
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">#</th>
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">المنتج</th>
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">النوع</th>
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">الكمية</th>
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">الإيرادات (IQD)</th>
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">التكلفة (IQD)</th>
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">الربح (IQD)</th>
                    <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">هامش الربح %</th>
                  </tr>
                </thead>
                <tbody>
                  {topProfit.map((item: any, index: number) => (
                    <tr key={index} className="border-b last:border-0 hover:bg-muted/50">
                      <td className="text-right py-3 px-4 font-medium whitespace-nowrap">{index + 1}</td>
                      <td className="text-right py-3 px-4 font-medium whitespace-nowrap">{item.productName}</td>
                      <td className="text-right py-3 px-4 whitespace-nowrap">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                          item.productType === 'phone' ? 'bg-primary/10 text-primary' :
                          item.productType === 'accessory' ? 'bg-primary/10 text-primary' :
                          item.productType === 'spare_part' ? 'bg-amber-100 text-amber-700' :
                          'bg-gray-100 text-gray-700'
                        }`}>
                          {item.productType === 'phone' ? 'هاتف' :
                           item.productType === 'accessory' ? 'إكسسوار' :
                           item.productType === 'spare_part' ? 'قطعة غيار' : item.productType}
                        </span>
                      </td>
                      <td className="text-right py-3 px-4 whitespace-nowrap">{Number(item.totalQuantitySold).toLocaleString()}</td>
                      <td className="text-right py-3 px-4 whitespace-nowrap">{Number(item.totalRevenueDinar || 0).toLocaleString()}</td>
                      <td className="text-right py-3 px-4 text-red-600 whitespace-nowrap">{Number(item.totalCostDinar || 0).toLocaleString()}</td>
                      <td className="text-right py-3 px-4 font-bold text-green-600 whitespace-nowrap">{Number(item.totalProfitDinar || 0).toLocaleString()}</td>
                      <td className="text-right py-3 px-4 whitespace-nowrap">
                        <span className={`font-medium ${Number(item.profitMarginPercent) >= 20 ? 'text-green-600' : Number(item.profitMarginPercent) >= 10 ? 'text-amber-600' : 'text-red-600'}`}>
                          {Number(item.profitMarginPercent || 0).toFixed(1)}%
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** Monthly Maintenance Profit Report with Technician Breakdown */
function MaintenanceMonthlyReport({ maintenanceCalc }: { maintenanceCalc: any }) {
  const [selectedMonth, setSelectedMonth] = useState<string>("");
  const { data: monthlyReport, isLoading } = trpc.externalMaintenance.monthlyProfitReport.useQuery({ month: selectedMonth || undefined });

  return (
    <div className="space-y-6">
      {/* Month Selector */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <Calendar className="h-5 w-5 text-muted-foreground" />
              <span className="font-medium text-sm">الفترة:</span>
            </div>
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="px-3 py-2 rounded-lg border border-border bg-background text-sm min-w-[160px]"
            >
              <option value="">الكل</option>
              {monthlyReport?.availableMonths?.map((m: string) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            {selectedMonth && (
              <Button variant="ghost" size="sm" onClick={() => setSelectedMonth("")} className="text-xs">
                عرض الكل
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="space-y-3 py-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-8 bg-muted/50 rounded-lg animate-pulse" />
          ))}
        </div>
      ) : monthlyReport ? (
        <>
          {/* Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            <Card>
              <CardContent className="p-4 text-center">
                <Wrench className="h-5 w-5 text-primary mx-auto mb-2" />
                <p className="text-2xl font-bold text-primary">{monthlyReport.totalDevices}</p>
                <p className="text-xs text-muted-foreground">عدد الأجهزة</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 text-center">
                <DollarSign className="h-5 w-5 text-sky-600 mx-auto mb-2" />
                <p className="text-xl font-bold text-sky-600">{monthlyReport.totalRevenue.toLocaleString()}</p>
                <p className="text-xs text-muted-foreground">الإيرادات (IQD)</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 text-center">
                <Package className="h-5 w-5 text-red-600 mx-auto mb-2" />
                <p className="text-xl font-bold text-red-600">{monthlyReport.totalPartsCost.toLocaleString()}</p>
                <p className="text-xs text-muted-foreground">تكلفة القطع (IQD)</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 text-center">
                <Wrench className="h-5 w-5 text-amber-600 mx-auto mb-2" />
                <p className="text-xl font-bold text-amber-600">{monthlyReport.totalLaborCost.toLocaleString()}</p>
                <p className="text-xs text-muted-foreground">أجرة العمل (IQD)</p>
              </CardContent>
            </Card>
            <Card className="border-primary/30 bg-primary/5">
              <CardContent className="p-4 text-center">
                <TrendingUp className="h-5 w-5 text-primary mx-auto mb-2" />
                <p className="text-xl font-bold text-primary">{monthlyReport.totalProfit.toLocaleString()}</p>
                <p className="text-xs text-muted-foreground">صافي الربح (IQD)</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 text-center">
                <TrendingUp className="h-5 w-5 text-primary mx-auto mb-2" />
                <p className="text-2xl font-bold text-primary">{monthlyReport.profitMargin}%</p>
                <p className="text-xs text-muted-foreground">هامش الربح</p>
              </CardContent>
            </Card>
          </div>

          {/* Profit Summary */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">ملخص الأرباح {selectedMonth ? `- ${selectedMonth}` : '- الكل'}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex justify-between items-center p-3 bg-primary/10 rounded-lg">
                <span className="text-muted-foreground">إيرادات الصيانة</span>
                <span className="font-bold text-primary">+{monthlyReport.totalRevenue.toLocaleString()} IQD</span>
              </div>
              <div className="flex justify-between items-center p-3 bg-red-500/10 rounded-lg">
                <span className="text-muted-foreground">تكلفة قطع الغيار</span>
                <span className="font-bold text-red-600">-{monthlyReport.totalPartsCost.toLocaleString()} IQD</span>
              </div>
              <div className="flex justify-between items-center p-3 bg-amber-500/10 rounded-lg">
                <span className="text-muted-foreground">أجرة العمل</span>
                <span className="font-bold text-amber-600">-{monthlyReport.totalLaborCost.toLocaleString()} IQD</span>
              </div>
              <div className="border-t pt-4">
                <div className="flex justify-between items-center p-3 bg-primary/15 rounded-lg">
                  <span className="font-medium">صافي ربح الصيانة</span>
                  <span className="font-bold text-lg text-green-600">
                    {monthlyReport.totalProfit.toLocaleString()} IQD
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Technician Breakdown */}
          {monthlyReport.byTechnician.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Users className="h-5 w-5 text-primary" />
                  تفصيل حسب الفني
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse min-w-[700px]">
                    <thead>
                      <tr className="border-b bg-muted/30">
                        <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">#</th>
                        <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">الفني</th>
                        <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">عدد الأجهزة</th>
                        <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">الإيرادات</th>
                        <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">تكلفة القطع</th>
                        <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">أجرة العمل</th>
                        <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">صافي الربح</th>
                        <th className="text-right py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">النسبة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {monthlyReport.byTechnician.map((tech: any, index: number) => (
                        <tr key={tech.name} className="border-b last:border-0 hover:bg-muted/50">
                          <td className="text-right py-3 px-4 font-medium">{index + 1}</td>
                          <td className="text-right py-3 px-4 font-medium">{tech.name}</td>
                          <td className="text-right py-3 px-4">{tech.count}</td>
                          <td className="text-right py-3 px-4 text-primary">{tech.revenue.toLocaleString()} IQD</td>
                          <td className="text-right py-3 px-4 text-red-600">{tech.partsCost.toLocaleString()} IQD</td>
                          <td className="text-right py-3 px-4 text-amber-600">{tech.laborCost.toLocaleString()} IQD</td>
                          <td className={`text-right py-3 px-4 font-bold ${tech.profit >= 0 ? 'text-primary' : 'text-red-600'}`}>
                            {tech.profit.toLocaleString()} IQD
                          </td>
                          <td className="text-right py-3 px-4">
                            <div className="flex items-center gap-2">
                              <Progress value={monthlyReport.totalProfit > 0 ? (tech.profit / monthlyReport.totalProfit) * 100 : 0} className="h-2 w-16" />
                              <span className="text-xs text-muted-foreground">
                                {monthlyReport.totalProfit > 0 ? ((tech.profit / monthlyReport.totalProfit) * 100).toFixed(0) : 0}%
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 bg-muted/50 font-bold">
                        <td className="text-right py-3 px-4" colSpan={2}>المجموع</td>
                        <td className="text-right py-3 px-4">{monthlyReport.totalDevices}</td>
                        <td className="text-right py-3 px-4 text-primary">{monthlyReport.totalRevenue.toLocaleString()} IQD</td>
                        <td className="text-right py-3 px-4 text-red-600">{monthlyReport.totalPartsCost.toLocaleString()} IQD</td>
                        <td className="text-right py-3 px-4 text-amber-600">{monthlyReport.totalLaborCost.toLocaleString()} IQD</td>
                        <td className="text-right py-3 px-4 text-primary">{monthlyReport.totalProfit.toLocaleString()} IQD</td>
                        <td className="text-right py-3 px-4">100%</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          {monthlyReport.byTechnician.length === 0 && (
            <Card>
              <CardContent className="p-8 text-center">
                <Users className="h-12 w-12 text-muted-foreground mx-auto mb-3" />
                <p className="text-muted-foreground">لا توجد بيانات صيانة مكتملة {selectedMonth ? `في ${selectedMonth}` : ''}</p>
              </CardContent>
            </Card>
          )}
        </>
      ) : null}
    </div>
  );
}

// ===== P&L SECTION =====
function ProfitAndLossSection({ dateFrom, dateTo }: { dateFrom: string; dateTo: string }) {
  const { data, isLoading } = trpc.accounting.profitAndLoss.useQuery(
    dateFrom && dateTo ? { dateFrom, dateTo } : undefined
  );
  const catLabels: Record<string, string> = { rent: "إيجار", electricity: "كهرباء", internet: "إنترنت", salaries: "رواتب", supplies: "مستلزمات", marketing: "تسويق", maintenance_shop: "صيانة المحل", transport: "نقل", taxes: "ضرائب", other: "أخرى" };

  if (isLoading) return <div className="text-center py-8 text-muted-foreground">جاري التحميل...</div>;
  if (!data) return null;

  return (
    <div className="space-y-4">
      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <Card><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">الإيرادات</p><p className="text-xl font-bold text-primary">{data.revenue.total.toLocaleString()}</p></CardContent></Card>
        <Card><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">تكلفة المبيعات</p><p className="text-xl font-bold text-red-600">{data.cost.total.toLocaleString()}</p></CardContent></Card>
        <Card><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">الربح الإجمالي</p><p className="text-xl font-bold">{data.grossProfit.toLocaleString()}</p></CardContent></Card>
        <Card><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">المصروفات</p><p className="text-xl font-bold text-orange-600">{data.expenses.total.toLocaleString()}</p></CardContent></Card>
        <Card className={data.netProfit >= 0 ? "border-primary/20 bg-primary/5" : "border-red-200 bg-red-50"}><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">صافي الربح</p><p className={`text-xl font-bold ${data.netProfit >= 0 ? "text-primary" : "text-red-700"}`}>{data.netProfit.toLocaleString()} IQD</p></CardContent></Card>
      </div>

      {/* Revenue Breakdown */}
      <Card>
        <CardHeader><CardTitle className="text-base">تفصيل الإيرادات</CardTitle></CardHeader>
        <CardContent>
          <div className="space-y-2">
            <div className="flex justify-between p-2 bg-muted/30 rounded"><span>المبيعات ({data.revenue.salesCount} فاتورة)</span><span className="font-semibold">{data.revenue.sales.toLocaleString()} IQD</span></div>
            {(data.revenue.accessories > 0 || data.revenue.accessoriesCount > 0) && (
              <div className="flex justify-between p-2 bg-muted/30 rounded"><span>الإكسسوارات ({data.revenue.accessoriesCount})</span><span className="font-semibold">{data.revenue.accessories.toLocaleString()} IQD</span></div>
            )}
            <div className="flex justify-between p-2 bg-muted/30 rounded"><span>الصيانة الخارجية ({data.revenue.maintenanceCount})</span><span className="font-semibold">{data.revenue.maintenance.toLocaleString()} IQD</span></div>
            {data.revenue.returns > 0 && (
              <div className="flex justify-between p-2 bg-red-50 rounded"><span>المرتجعات ({data.revenue.returnsCount})</span><span className="font-semibold text-red-600">-{data.revenue.returns.toLocaleString()} IQD</span></div>
            )}
            <div className="flex justify-between p-2 bg-primary/10 rounded border-t"><span className="font-medium">إجمالي الإيرادات</span><span className="font-bold text-primary">{data.revenue.total.toLocaleString()} IQD</span></div>
          </div>
        </CardContent>
      </Card>

      {/* Cost Breakdown */}
      <Card>
        <CardHeader><CardTitle className="text-base">تفصيل التكاليف</CardTitle></CardHeader>
        <CardContent>
          <div className="space-y-2">
            <div className="flex justify-between p-2 bg-muted/30 rounded"><span>تكلفة الهواتف المباعة</span><span className="font-semibold">{data.cost.phones.toLocaleString()} IQD</span></div>
            {data.cost.accessories > 0 && (
              <div className="flex justify-between p-2 bg-muted/30 rounded"><span>تكلفة الإكسسوارات</span><span className="font-semibold">{data.cost.accessories.toLocaleString()} IQD</span></div>
            )}
            {data.cost.maintenance > 0 && (
              <div className="flex justify-between p-2 bg-muted/30 rounded"><span>تكلفة الصيانة</span><span className="font-semibold">{data.cost.maintenance.toLocaleString()} IQD</span></div>
            )}
            <div className="flex justify-between p-2 bg-red-50 rounded border-t"><span className="font-medium">إجمالي التكاليف</span><span className="font-bold text-red-600">{data.cost.total.toLocaleString()} IQD</span></div>
          </div>
        </CardContent>
      </Card>

      {/* Expenses Breakdown */}
      <Card>
        <CardHeader><CardTitle className="text-base">تفصيل المصروفات</CardTitle></CardHeader>
        <CardContent>
          <div className="space-y-2">
            {data.expenses.byCategory.map((e) => (
              <div key={e.category} className="flex justify-between p-2 bg-muted/30 rounded">
                <span>{catLabels[e.category] || e.category}</span>
                <span className="font-semibold">{e.total.toLocaleString()} IQD</span>
              </div>
            ))}
            {data.expenses.byCategory.length === 0 && <p className="text-center text-muted-foreground py-4">لا توجد مصروفات</p>}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ===== CASH FLOW SECTION =====
function CashFlowSection({ dateFrom, dateTo }: { dateFrom: string; dateTo: string }) {
  const { data, isLoading } = trpc.accounting.cashFlow.useQuery(
    dateFrom && dateTo ? { dateFrom, dateTo } : undefined
  );
  const typeLabels: Record<string, string> = { sale: "مبيعات", accessories_sale: "مبيعات إكسسوارات", maintenance: "صيانة خارجية", expense: "مصروفات", supplier_payment: "دفعات موردين", debt_collection: "تحصيل ديون", installment_collection: "تحصيل أقساط", delivery_settlement: "تسويات توصيل", return_refund: "مرتجعات", deposit: "إيداع", withdrawal: "سحب", cash_register_open: "فتح قاصة", cash_register_close: "إغلاق قاصة" };

  if (isLoading) return <div className="text-center py-8 text-muted-foreground">جاري التحميل...</div>;
  if (!data) return null;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-4">
        <Card><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">إجمالي الداخل</p><p className="text-xl font-bold text-primary">{data.totalIn.toLocaleString()} IQD</p></CardContent></Card>
        <Card><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">إجمالي الخارج</p><p className="text-xl font-bold text-red-600">{data.totalOut.toLocaleString()} IQD</p></CardContent></Card>
        <Card className={data.netFlow >= 0 ? "border-primary/20 bg-primary/5" : "border-red-200 bg-red-50"}><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">صافي التدفق</p><p className={`text-xl font-bold ${data.netFlow >= 0 ? "text-primary" : "text-red-700"}`}>{data.netFlow.toLocaleString()} IQD</p></CardContent></Card>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-base text-primary">التدفقات الداخلة</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data.inflows.map((i) => (
                <div key={i.type} className="flex justify-between p-2 bg-primary/5 rounded">
                  <span>{typeLabels[i.type] || i.type} ({i.count})</span>
                  <span className="font-semibold text-primary">{i.total.toLocaleString()} IQD</span>
                </div>
              ))}
              {data.inflows.length === 0 && <p className="text-center text-muted-foreground py-4">لا توجد تدفقات داخلة</p>}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base text-red-700">التدفقات الخارجة</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data.outflows.map((o) => (
                <div key={o.type} className="flex justify-between p-2 bg-red-50 rounded">
                  <span>{typeLabels[o.type] || o.type} ({o.count})</span>
                  <span className="font-semibold text-red-700">{o.total.toLocaleString()} IQD</span>
                </div>
              ))}
              {data.outflows.length === 0 && <p className="text-center text-muted-foreground py-4">لا توجد تدفقات خارجة</p>}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ===== RECEIVABLES SECTION =====
function ReceivablesSection() {
  const { data, isLoading } = trpc.accounting.receivables.useQuery();

  if (isLoading) return <div className="text-center py-8 text-muted-foreground">جاري التحميل...</div>;
  if (!data) return null;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">ديون العملاء</p><p className="text-xl font-bold text-red-600">{data.debts.total.toLocaleString()} IQD</p></CardContent></Card>
        <Card><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">أقساط متبقية</p><p className="text-xl font-bold text-orange-600">{data.installments.total.toLocaleString()} IQD</p></CardContent></Card>
        <Card><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">رصيد التوصيل</p><p className="text-xl font-bold text-blue-600">{data.delivery.total.toLocaleString()} IQD</p></CardContent></Card>
        <Card className="border-amber-200 bg-amber-50"><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">إجمالي المستحقات</p><p className="text-xl font-bold text-amber-700">{data.grandTotal.toLocaleString()} IQD</p></CardContent></Card>
      </div>

      {/* Debts */}
      {data.debts.items.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">ديون العملاء</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data.debts.items.map((d) => (
                <div key={d.id} className="flex justify-between p-2 bg-muted/30 rounded">
                  <div><span className="font-medium">{d.customer}</span> <span className="text-xs text-muted-foreground">({d.currency})</span></div>
                  <div className="text-left"><p className="font-semibold text-red-600">{d.remaining.toLocaleString()}</p>{d.dueDate && <p className="text-xs text-muted-foreground">استحقاق: {d.dueDate}</p>}</div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Installments */}
      {data.installments.items.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">أقساط نشطة</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data.installments.items.map((i) => (
                <div key={i.id} className="flex justify-between p-2 bg-muted/30 rounded">
                  <div><span className="font-medium">{i.customer}</span> <span className="text-xs text-muted-foreground">({i.paidMonths}/{i.totalMonths} شهر)</span></div>
                  <div className="text-left"><p className="font-semibold text-orange-600">{i.remaining.toLocaleString()} IQD</p>{i.nextPayment && <p className="text-xs text-muted-foreground">القادم: {i.nextPayment}</p>}</div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Delivery */}
      {data.delivery.items.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">أرصدة شركات التوصيل</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data.delivery.items.map((d) => (
                <div key={d.id} className="flex justify-between p-2 bg-muted/30 rounded">
                  <span className="font-medium">{d.name}</span>
                  <span className="font-semibold text-blue-600">{d.pending.toLocaleString()} IQD</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {data.grandTotal === 0 && (
        <Card><CardContent className="p-8 text-center text-muted-foreground">لا توجد ذمم مدينة حالياً</CardContent></Card>
      )}
    </div>
  );
}
