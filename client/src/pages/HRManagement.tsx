import { formatDate } from "@/lib/formatDate";
import { useState, useMemo } from "react";
import { motion } from "framer-motion";
import { Users, CalendarCheck, CalendarOff, Banknote, HandCoins, Building2, ArrowLeft, Clock, Award, Calendar, TrendingUp, TrendingDown, BarChart3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { trpc } from "@/lib/trpc";
import { HREmployees } from "@/components/hr/HREmployees";
import { HRAttendance } from "@/components/hr/HRAttendance";
import { HRLeaves } from "@/components/hr/HRLeaves";
import { HRAdvances } from "@/components/hr/HRAdvances";
import { HRPayroll } from "@/components/hr/HRPayroll";
import { HRDepartments } from "@/components/hr/HRDepartments";
import { HRShifts } from "@/components/hr/HRShifts";
import { HRRewardsPenalties } from "@/components/hr/HRRewardsPenalties";
import { HRHolidays } from "@/components/hr/HRHolidays";
import { Link, useLocation } from "wouter";
import { PieChart, Pie, Cell, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip as RechartsTooltip, Legend } from "recharts";
import { usePermissions } from "@/hooks/usePermissions";

export default function HRManagement() {
  const { canView } = usePermissions();
  const [activeTab, setActiveTab] = useState("dashboard");
  const { data: stats, isLoading: statsLoading } = trpc.hr.employees.stats.useQuery();

  const statCards = [
    { label: "الموظفين النشطين", value: stats?.totalActive || 0, icon: Users, color: "text-blue-600 bg-blue-50 dark:text-blue-400 dark:bg-blue-950" },
    { label: "الحاضرين اليوم", value: stats?.presentToday || 0, icon: CalendarCheck, color: "text-green-600 bg-green-50 dark:text-green-400 dark:bg-green-950" },
    { label: "طلبات إجازة معلقة", value: stats?.pendingLeaves || 0, icon: CalendarOff, color: "text-amber-600 bg-amber-50 dark:text-amber-400 dark:bg-amber-950" },
    { label: "سلف معلقة", value: stats?.pendingAdvances || 0, icon: HandCoins, color: "text-red-600 bg-red-50 dark:text-red-400 dark:bg-red-950" },
  ];

  return (
    <div className="min-h-screen bg-[#f5f5f7] dark:bg-[#1a1a2e] transition-colors duration-500">
      {/* Header */}
      <motion.header
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="sticky top-0 z-40 bg-white/80 dark:bg-[#1e1e3a]/80 backdrop-blur-xl border-b border-gray-200/50 dark:border-white/10"
      >
        <div className="container mx-auto px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Link href="/dashboard">
                <motion.div
                  whileHover={{ x: -4, scale: 1.1 }}
                  whileTap={{ scale: 0.9 }}
                  transition={{ type: "spring", stiffness: 400, damping: 17 }}
                >
                  <Button variant="ghost" size="icon" className="rounded-xl hover:bg-gray-100 dark:hover:bg-white/10 transition-colors duration-200">
                    <ArrowLeft className="w-5 h-5" />
                  </Button>
                </motion.div>
              </Link>
              <div>
                <h1 className="text-xl font-bold text-gray-900 dark:text-white">إدارة الموظفين</h1>
                <p className="text-sm text-gray-500 dark:text-gray-400">إدارة شؤون الموظفين والرواتب والحضور</p>
              </div>
            </div>
          </div>
        </div>
      </motion.header>

      <main className="container mx-auto px-6 py-6">
        {/* Stats Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          {statCards.map((stat, i) => (
            <motion.div
              key={stat.label}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
              className="bg-white dark:bg-[#252547] rounded-2xl p-4 shadow-sm border border-gray-100 dark:border-white/5"
            >
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${stat.color}`}>
                  <stat.icon className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900 dark:text-white">
                    {statsLoading ? "..." : stat.value}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">{stat.label}</p>
                </div>
              </div>
            </motion.div>
          ))}
        </div>

        {/* Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <TabsList className="w-full justify-start bg-white dark:bg-[#252547] border border-gray-100 dark:border-white/5 rounded-xl p-1 mb-6 overflow-x-auto flex-nowrap">
            <TabsTrigger value="dashboard" className="rounded-lg gap-1.5 text-sm whitespace-nowrap">
              <BarChart3 className="w-4 h-4" />
              لوحة التحكم
            </TabsTrigger>
            {canView("hrEmployees") && (
              <TabsTrigger value="employees" className="rounded-lg gap-1.5 text-sm whitespace-nowrap">
                <Users className="w-4 h-4" />
                الموظفين
              </TabsTrigger>
            )}
            {canView("hrEmployees") && (
              <TabsTrigger value="departments" className="rounded-lg gap-1.5 text-sm whitespace-nowrap">
                <Building2 className="w-4 h-4" />
                الأقسام
              </TabsTrigger>
            )}
            {canView("hrShifts") && (
              <TabsTrigger value="shifts" className="rounded-lg gap-1.5 text-sm whitespace-nowrap">
                <Clock className="w-4 h-4" />
                الشفتات
              </TabsTrigger>
            )}
            {canView("hrAttendance") && (
              <TabsTrigger value="attendance" className="rounded-lg gap-1.5 text-sm whitespace-nowrap">
                <CalendarCheck className="w-4 h-4" />
                الحضور
              </TabsTrigger>
            )}
            {canView("hrLeaves") && (
              <TabsTrigger value="leaves" className="rounded-lg gap-1.5 text-sm whitespace-nowrap">
                <CalendarOff className="w-4 h-4" />
                الإجازات
              </TabsTrigger>
            )}
            {canView("hrRewards") && (
              <TabsTrigger value="rewards" className="rounded-lg gap-1.5 text-sm whitespace-nowrap">
                <Award className="w-4 h-4" />
                المكافآت والعقوبات
              </TabsTrigger>
            )}
            {canView("hrAdvances") && (
              <TabsTrigger value="advances" className="rounded-lg gap-1.5 text-sm whitespace-nowrap">
                <HandCoins className="w-4 h-4" />
                السلف
              </TabsTrigger>
            )}
            {canView("hrPayroll") && (
              <TabsTrigger value="payroll" className="rounded-lg gap-1.5 text-sm whitespace-nowrap">
                <Banknote className="w-4 h-4" />
                الرواتب
              </TabsTrigger>
            )}
            {canView("hrHolidays") && (
              <TabsTrigger value="holidays" className="rounded-lg gap-1.5 text-sm whitespace-nowrap">
                <Calendar className="w-4 h-4" />
                العطلات
              </TabsTrigger>
            )}
          </TabsList>

          <TabsContent value="dashboard" className="mt-0">
            <HRDashboard onNavigate={setActiveTab} />
          </TabsContent>
          {canView("hrEmployees") && (
            <TabsContent value="employees" className="mt-0">
              <HREmployees />
            </TabsContent>
          )}
          {canView("hrEmployees") && (
            <TabsContent value="departments" className="mt-0">
              <HRDepartments />
            </TabsContent>
          )}
          {canView("hrShifts") && (
            <TabsContent value="shifts" className="mt-0">
              <HRShifts />
            </TabsContent>
          )}
          {canView("hrAttendance") && (
            <TabsContent value="attendance" className="mt-0">
              <HRAttendance />
            </TabsContent>
          )}
          {canView("hrLeaves") && (
            <TabsContent value="leaves" className="mt-0">
              <HRLeaves />
            </TabsContent>
          )}
          {canView("hrRewards") && (
            <TabsContent value="rewards" className="mt-0">
              <HRRewardsPenalties />
            </TabsContent>
          )}
          {canView("hrAdvances") && (
            <TabsContent value="advances" className="mt-0">
              <HRAdvances />
            </TabsContent>
          )}
          {canView("hrPayroll") && (
            <TabsContent value="payroll" className="mt-0">
              <HRPayroll />
            </TabsContent>
          )}
          {canView("hrHolidays") && (
            <TabsContent value="holidays" className="mt-0">
              <HRHolidays />
            </TabsContent>
          )}
        </Tabs>
      </main>
    </div>
  );
}

// ─── HR DASHBOARD COMPONENT ──────────────────────────────────────────

function HRDashboard({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const currentMonth = new Date().toLocaleDateString("ar-IQ", { month: "long", year: "numeric" });
  const { data: employees } = trpc.hr.employees.list.useQuery({ status: "active" });
  const { data: holidays } = trpc.hr.holidays.list.useQuery();
  const { data: attendanceOverview, isLoading: attendanceLoading, error: attendanceError } = trpc.hr.attendance.dashboardOverview.useQuery();
  const { data: rewardsOverview, isLoading: rewardsLoading, error: rewardsError } = trpc.hr.rewardsPenalties.dashboardOverview.useQuery();

  const attendanceChartData = useMemo(() => {
    if (!attendanceOverview) return [];
    return [
      { name: "حاضر", value: attendanceOverview.present, color: "#ffffff" },
      { name: "غائب", value: attendanceOverview.absent, color: "#ef4444" },
      { name: "متأخر", value: attendanceOverview.late, color: "#f59e0b" },
      { name: "نصف يوم", value: attendanceOverview.halfDay, color: "#8b5cf6" },
      { name: "عطلة", value: attendanceOverview.holiday, color: "#06b6d4" },
      { name: "يوم إجازة", value: attendanceOverview.dayOff, color: "#6b7280" },
    ].filter(d => d.value > 0);
  }, [attendanceOverview]);

  const rewardsChartData = useMemo(() => {
    if (!rewardsOverview) return [];
    return [
      { name: "المكافآت", amount: rewardsOverview.totalRewards, count: rewardsOverview.rewardCount },
      { name: "العقوبات", amount: rewardsOverview.totalPenalties, count: rewardsOverview.penaltyCount },
    ];
  }, [rewardsOverview]);

  return (
    <div className="space-y-6">
      {/* Monthly Overview Title */}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-gray-900 dark:text-white">نظرة عامة - {currentMonth}</h2>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Attendance Pie Chart */}
        <div className="bg-white dark:bg-[#252547] rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-white/5">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
            <CalendarCheck className="w-5 h-5 text-green-500" />
            توزيع الحضور هذا الشهر
          </h3>
          {attendanceLoading ? (
            <div className="h-[250px] flex items-center justify-center">
              <div className="animate-pulse flex flex-col items-center gap-2">
                <div className="w-[180px] h-[180px] rounded-full bg-gray-200 dark:bg-gray-700" />
                <p className="text-xs text-gray-400">جاري التحميل...</p>
              </div>
            </div>
          ) : attendanceError ? (
            <p className="text-sm text-red-500 text-center py-12">حدث خطأ في تحميل بيانات الحضور</p>
          ) : attendanceChartData.length > 0 ? (
            <div className="h-[250px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={attendanceChartData}
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={90}
                    paddingAngle={3}
                    dataKey="value"
                    label={({ name, value }) => `${name}: ${value}`}
                    labelLine={false}
                  >
                    {attendanceChartData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <RechartsTooltip
                    contentStyle={{ borderRadius: "12px", border: "none", boxShadow: "0 4px 12px rgba(0,0,0,0.1)" }}
                  />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-12">لا توجد بيانات حضور لهذا الشهر</p>
          )}
        </div>

        {/* Rewards vs Penalties Bar Chart */}
        <div className="bg-white dark:bg-[#252547] rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-white/5">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
            <Award className="w-5 h-5 text-purple-500" />
            المكافآت مقابل العقوبات
          </h3>
          {rewardsLoading ? (
            <div className="h-[250px] flex items-center justify-center">
              <div className="animate-pulse flex flex-col items-center gap-3">
                <div className="w-full h-8 bg-gray-200 dark:bg-gray-700 rounded" />
                <div className="w-3/4 h-8 bg-gray-200 dark:bg-gray-700 rounded" />
                <p className="text-xs text-gray-400">جاري التحميل...</p>
              </div>
            </div>
          ) : rewardsError ? (
            <p className="text-sm text-red-500 text-center py-12">حدث خطأ في تحميل بيانات المكافآت</p>
          ) : rewardsOverview && (rewardsOverview.totalRewards > 0 || rewardsOverview.totalPenalties > 0) ? (
            <div className="h-[250px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={rewardsChartData} layout="vertical">
                  <XAxis type="number" tick={{ fontSize: 12 }} />
                  <YAxis type="category" dataKey="name" tick={{ fontSize: 12 }} width={70} />
                  <RechartsTooltip
                    contentStyle={{ borderRadius: "12px", border: "none", boxShadow: "0 4px 12px rgba(0,0,0,0.1)" }}
                    formatter={(value: number) => [`${value.toLocaleString()} د.ع`, "المبلغ"]}
                  />
                  <Bar dataKey="amount" radius={[0, 8, 8, 0]}>
                    <Cell fill="#ffffff" />
                    <Cell fill="#ef4444" />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-12">لا توجد مكافآت أو عقوبات لهذا الشهر</p>
          )}
          {rewardsOverview && (
            <div className="mt-4 flex items-center justify-center gap-6 text-sm">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-green-500" />
                <span className="text-gray-600 dark:text-gray-300">{rewardsOverview.rewardCount} مكافأة</span>
              </div>
              <div className="flex items-center gap-2">
                <TrendingDown className="w-4 h-4 text-red-500" />
                <span className="text-gray-600 dark:text-gray-300">{rewardsOverview.penaltyCount} عقوبة</span>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Employees Overview */}
        <div className="bg-white dark:bg-[#252547] rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-white/5">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-500" />
            الموظفين النشطين
          </h3>
          {employees && employees.length > 0 ? (
            <div className="space-y-2 max-h-[300px] overflow-y-auto">
              {employees.slice(0, 10).map((emp: any) => (
                <div key={emp.id} className="flex items-center justify-between p-2 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800/50">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-full bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center">
                      <span className="text-xs font-bold text-blue-600 dark:text-blue-400">{emp.name?.charAt(0)}</span>
                    </div>
                    <div>
                      <p className="text-sm font-medium text-gray-900 dark:text-white">{emp.name}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">{emp.jobTitle || emp.departmentName || "--"}</p>
                    </div>
                  </div>
                  <span className="text-xs text-gray-500 dark:text-gray-400">{emp.baseSalary?.toLocaleString()} د.ع</span>
                </div>
              ))}
              {employees.length > 10 && (
                <p className="text-xs text-center text-gray-500 dark:text-gray-400 pt-2">و {employees.length - 10} موظف آخر...</p>
              )}
            </div>
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-8">لا يوجد موظفين مسجلين</p>
          )}
        </div>

        {/* Upcoming Holidays */}
        <div className="bg-white dark:bg-[#252547] rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-white/5">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
            <Calendar className="w-5 h-5 text-amber-500" />
            العطلات الرسمية القادمة
          </h3>
          {holidays && holidays.length > 0 ? (
            <div className="space-y-2 max-h-[300px] overflow-y-auto">
              {holidays
                .filter((h: any) => h.date >= new Date().toISOString().split("T")[0])
                .slice(0, 8)
                .map((h: any) => (
                  <div key={h.id} className="flex items-center justify-between p-2 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800/50">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-full bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center">
                        <Calendar className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      </div>
                      <div>
                        <p className="text-sm font-medium text-gray-900 dark:text-white">{h.name}</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">{h.isRecurring ? "سنوي" : "مرة واحدة"}</p>
                      </div>
                    </div>
                    <span className="text-xs text-gray-500 dark:text-gray-400">{formatDate(h.date)}</span>
                  </div>
                ))}
              {holidays.filter((h: any) => h.date >= new Date().toISOString().split("T")[0]).length === 0 && (
                <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-4">لا توجد عطلات قادمة</p>
              )}
            </div>
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-8">لم يتم إضافة عطلات بعد</p>
          )}
        </div>
      </div>

      {/* Quick Actions */}
      <div className="bg-white dark:bg-[#252547] rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-white/5">
        <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4">إجراءات سريعة</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <QuickActionButton icon={CalendarCheck} label="تسجيل حضور اليوم" onClick={() => onNavigate("attendance")} />
          <QuickActionButton icon={Banknote} label="إنشاء كشف رواتب" onClick={() => onNavigate("payroll")} />
          <QuickActionButton icon={Users} label="إضافة موظف جديد" onClick={() => onNavigate("employees")} />
          <QuickActionButton icon={CalendarOff} label="إدارة الإجازات" onClick={() => onNavigate("leaves")} />
        </div>
      </div>
    </div>
  );
}

function QuickActionButton({ icon: Icon, label, onClick }: { icon: any; label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex flex-col items-center gap-2 p-4 rounded-xl bg-gray-50 dark:bg-gray-800/50 hover:bg-gray-100 dark:hover:bg-gray-700/50 transition-colors text-center group"
    >
      <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center group-hover:scale-110 transition-transform">
        <Icon className="w-5 h-5 text-blue-600 dark:text-blue-400" />
      </div>
      <span className="text-xs font-medium text-gray-700 dark:text-gray-300">{label}</span>
    </button>
  );
}
