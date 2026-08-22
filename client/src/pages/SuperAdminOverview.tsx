/*
 * Super Admin Overview Dashboard
 * Cards styled like ExternalMaintenanceTab - gradient backgrounds with white text
 */
import { trpc } from "@/lib/trpc";
import { motion } from "framer-motion";
import { Card, CardContent } from "@/components/ui/card";
import {
  Store,
  Users,
  ShoppingBag,
  DollarSign,
  CreditCard,
  Package,
  TrendingUp,
  Activity,
  Sparkles,
  BarChart3,
} from "lucide-react";
import {
  LineChart,
  Line,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import { useMemo } from "react";

function SalesTrendCharts() {
  const { data: trend, isLoading } = trpc.superAdmin.salesTrend.useQuery();

  const chartData = useMemo(() => {
    if (!trend?.dailySales) return [];
    return trend.dailySales.map((d) => ({
      date: d.date,
      "عدد المبيعات": d.count,
      "الإيراد (دينار)": d.totalDinar,
      "الإيراد ($)": d.totalUSD,
    }));
  }, [trend]);

  const storeData = useMemo(() => {
    if (!trend?.newStores) return [];
    return trend.newStores.map((s) => ({
      date: s.date,
      "متاجر جديدة": s.count,
    }));
  }, [trend]);

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-8">
        <div className="h-[300px] bg-muted/60 rounded-2xl animate-pulse" />
        <div className="h-[300px] bg-muted/60 rounded-2xl animate-pulse" />
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.42, duration: 0.3 }}
      className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-8"
    >
      {/* Sales Count & Revenue Chart */}
      <Card className="border-0 shadow-md">
        <CardContent className="p-5">
          <div className="flex items-center gap-2 mb-4">
            <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
              <TrendingUp className="w-4 h-4 text-primary" />
            </div>
            <h3 className="font-semibold text-sm text-foreground">اتجاه المبيعات (30 يوم)</h3>
          </div>
          {chartData.length === 0 ? (
            <div className="h-[220px] flex items-center justify-center text-muted-foreground text-sm">
              لا توجد بيانات مبيعات في هذه الفترة
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={chartData}>
                <defs>
                  <linearGradient id="colorSales" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#f59e0b" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 10 }}
                  tickFormatter={(v) => v.slice(5)}
                />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip
                  contentStyle={{ borderRadius: 12, fontSize: 12 }}
                  labelFormatter={(v) => `التاريخ: ${v}`}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Area
                  type="monotone"
                  dataKey="عدد المبيعات"
                  stroke="#10b981"
                  fill="url(#colorSales)"
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="الإيراد ($)"
                  stroke="#f59e0b"
                  fill="url(#colorRevenue)"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </CardContent>
      </Card>

      {/* New Stores Chart */}
      <Card className="border-0 shadow-md">
        <CardContent className="p-5">
          <div className="flex items-center gap-2 mb-4">
            <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center">
              <BarChart3 className="w-4 h-4 text-blue-600" />
            </div>
            <h3 className="font-semibold text-sm text-foreground">المتاجر الجديدة (30 يوم)</h3>
          </div>
          {storeData.length === 0 ? (
            <div className="h-[220px] flex items-center justify-center text-muted-foreground text-sm">
              لا توجد متاجر جديدة في هذه الفترة
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={storeData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 10 }}
                  tickFormatter={(v) => v.slice(5)}
                />
                <YAxis tick={{ fontSize: 10 }} allowDecimals={false} />
                <Tooltip
                  contentStyle={{ borderRadius: 12, fontSize: 12 }}
                  labelFormatter={(v) => `التاريخ: ${v}`}
                />
                <Bar
                  dataKey="متاجر جديدة"
                  fill="#3b82f6"
                  radius={[6, 6, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </CardContent>
      </Card>
    </motion.div>
  );
}

function KPICard({
  title,
  value,
  subtitle,
  icon: Icon,
  gradient,
  delay = 0,
}: {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: any;
  gradient: string;
  delay?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay, duration: 0.3, ease: [0.25, 0.1, 0.25, 1] }}
    >
      <Card className={`${gradient} text-white border-0 hover:shadow-lg hover:scale-[1.02] transition-all`}>
        <CardContent className="p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
              <Icon className="w-5 h-5" />
            </div>
            <div className="flex-1">
              <p className="text-sm opacity-90 font-medium">{title}</p>
              {subtitle && <p className="text-xs opacity-70">{subtitle}</p>}
            </div>
          </div>
          <div className="bg-white/10 rounded-lg p-3">
            <p className="text-2xl font-bold">{value}</p>
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}

export default function SuperAdminOverview() {
  const { data: overview, isLoading, error, refetch } = trpc.superAdmin.overview.useQuery();

  if (error) {
    return (
      <>
        <div className="flex flex-col items-center justify-center py-20" dir="rtl">
          <div className="w-16 h-16 rounded-full bg-destructive/10 flex items-center justify-center mb-4">
            <Activity className="w-8 h-8 text-destructive" />
          </div>
          <h2 className="text-lg font-bold text-foreground mb-2">خطأ في تحميل البيانات</h2>
          <p className="text-muted-foreground text-sm mb-4">{error.message}</p>
          <button
            onClick={() => refetch()}
            className="px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
          >
            إعادة المحاولة
          </button>
        </div>
      </>
    );
  }

  if (isLoading) {
    return (
      <>
        <div className="animate-pulse space-y-6" dir="rtl">
          <div className="space-y-2">
            <div className="h-8 bg-muted rounded-lg w-48" />
            <div className="h-4 bg-muted rounded-lg w-72" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-[140px] bg-muted/60 rounded-2xl" />
            ))}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div dir="rtl">
        {/* Page Header */}
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="mb-8"
        >
          <div className="flex items-center gap-3 mb-1">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-primary/15 to-primary/5 border border-primary/10 flex items-center justify-center">
              <Sparkles className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h1 className="text-foreground text-2xl font-bold tracking-tight">نظرة عامة على النظام</h1>
              <p className="text-muted-foreground text-[13px] mt-0.5">
                مراقبة شاملة لجميع المتاجر والمستخدمين والاشتراكات
              </p>
            </div>
          </div>
        </motion.div>

        {/* KPI Grid - Gradient Cards like External Maintenance */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          <KPICard
            title="إجمالي المتاجر"
            value={overview?.totalStores || 0}
            subtitle={`${overview?.activeStores || 0} متجر نشط`}
            icon={Store}
            gradient="bg-primary"
            delay={0.05}
          />
          <KPICard
            title="إجمالي المستخدمين"
            value={overview?.totalUsers || 0}
            icon={Users}
            gradient="bg-primary"
            delay={0.1}
          />
          <KPICard
            title="إجمالي المبيعات"
            value={overview?.totalSales || 0}
            subtitle={`${overview?.recentSalesWeek || 0} هذا الأسبوع`}
            icon={ShoppingBag}
            gradient="bg-primary"
            delay={0.15}
          />
          <KPICard
            title="الإيرادات (دينار)"
            value={Number(overview?.totalRevenueDinar || 0).toLocaleString()}
            subtitle="IQD"
            icon={DollarSign}
            gradient="bg-amber-500"
            delay={0.2}
          />
          <KPICard
            title="الإيرادات (دولار)"
            value={`$${Number(overview?.totalRevenueUSD || 0).toLocaleString()}`}
            icon={TrendingUp}
            gradient="bg-primary"
            delay={0.25}
          />
          <KPICard
            title="الاشتراكات النشطة"
            value={overview?.activeSubscriptions || 0}
            icon={CreditCard}
            gradient="bg-amber-600"
            delay={0.3}
          />
          <KPICard
            title="إجمالي المخزون"
            value={overview?.totalInventory || 0}
            subtitle="منتج"
            icon={Package}
            gradient="bg-gradient-to-br from-emerald-700 to-emerald-900"
            delay={0.35}
          />
          <KPICard
            title="النشاط الأسبوعي"
            value={overview?.recentSalesWeek || 0}
            subtitle="عملية بيع (7 أيام)"
            icon={Activity}
            gradient="bg-primary"
            delay={0.4}
          />
        </div>

        {/* Sales Trend Charts */}
        <SalesTrendCharts />

        {/* Quick Stats Summary - Gradient Card */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.45, duration: 0.3 }}
        >
          <Card className="bg-slate-700 text-white border-0">
            <CardContent className="p-6">
              <div className="flex items-center gap-2 mb-5">
                <div className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <h2 className="font-semibold text-[15px]">ملخص سريع</h2>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="bg-white/10 rounded-lg p-3">
                  <p className="text-xs opacity-80">معدل المتاجر النشطة</p>
                  <p className="text-xl font-bold mt-1">
                    {overview?.totalStores
                      ? Math.round(((overview?.activeStores || 0) / overview.totalStores) * 100)
                      : 0}%
                  </p>
                </div>
                <div className="bg-white/10 rounded-lg p-3">
                  <p className="text-xs opacity-80">متوسط المبيعات/متجر</p>
                  <p className="text-xl font-bold mt-1">
                    {overview?.totalStores
                      ? Math.round((overview?.totalSales || 0) / overview.totalStores)
                      : 0}
                  </p>
                </div>
                <div className="bg-white/10 rounded-lg p-3">
                  <p className="text-xs opacity-80">متوسط المستخدمين/متجر</p>
                  <p className="text-xl font-bold mt-1">
                    {overview?.totalStores
                      ? Math.round((overview?.totalUsers || 0) / overview.totalStores)
                      : 0}
                  </p>
                </div>
                <div className="bg-white/10 rounded-lg p-3">
                  <p className="text-xs opacity-80">نسبة الاشتراكات</p>
                  <p className="text-xl font-bold mt-1">
                    {overview?.totalStores
                      ? Math.round(((overview?.activeSubscriptions || 0) / overview.totalStores) * 100)
                      : 0}%
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </>
  );
}
