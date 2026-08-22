import { formatDate } from "@/lib/formatDate";
import { useState, useMemo } from "react";
import { motion } from "framer-motion";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Link } from "wouter";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  Banknote,
  Receipt,
  PieChart,
  Calendar,
  Plus,
  Trash2,
  Edit,
  ArrowUpRight,
  ArrowDownRight,
  Wallet,
  ShoppingBag,
  Wrench,
  Headphones,
  BarChart3,
  ExternalLink,
} from "lucide-react";
import { toast } from "sonner";

// Helper to format numbers
const formatDinar = (amount: number) => `${amount.toLocaleString()} IQD`;
const formatUSD = (amount: number) => `$${amount.toFixed(2)}`;

// Period options
const PERIODS = [
  { value: "today", label: "اليوم" },
  { value: "week", label: "هذا الأسبوع" },
  { value: "month", label: "هذا الشهر" },
  { value: "year", label: "هذه السنة" },
] as const;

// Expense category labels
const CATEGORY_LABELS: Record<string, string> = {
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

export default function Accounting() {
  const [period, setPeriod] = useState<"today" | "week" | "month" | "year">("month");
  const [showAddExpense, setShowAddExpense] = useState(false);
  const [editingExpense, setEditingExpense] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<"overview" | "expenses" | "reports">("overview");

  // Date range for custom reports
  const [customStartDate, setCustomStartDate] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return d.toISOString().split("T")[0];
  });
  const [customEndDate, setCustomEndDate] = useState(() => new Date().toISOString().split("T")[0]);

  // Queries
  const overview = trpc.accounting.overview.useQuery({ period });
  const expensesList = trpc.accounting.expenses.list.useQuery({
    startDate: customStartDate,
    endDate: customEndDate,
    limit: 100,
  });
  const periodReport = trpc.accounting.reports.period.useQuery({
    startDate: customStartDate,
    endDate: customEndDate,
  });

  // Mutations
  const utils = trpc.useUtils();
  const createExpense = trpc.accounting.expenses.create.useMutation({
    onSuccess: () => {
      utils.accounting.expenses.list.invalidate();
      utils.accounting.overview.invalidate();
      setShowAddExpense(false);
      toast.success("تم إضافة المصروف بنجاح");
    },
  });
  const updateExpense = trpc.accounting.expenses.update.useMutation({
    onSuccess: () => {
      utils.accounting.expenses.list.invalidate();
      utils.accounting.overview.invalidate();
      setEditingExpense(null);
      toast.success("تم تحديث المصروف بنجاح");
    },
  });
  const deleteExpense = trpc.accounting.expenses.delete.useMutation({
    onSuccess: () => {
      utils.accounting.expenses.list.invalidate();
      utils.accounting.overview.invalidate();
      toast.success("تم حذف المصروف");
    },
  });

  return (
    <>
      {/* Page Header */}
      <div className="mb-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">المصروفات</h1>
            <p className="text-gray-500 text-sm mt-1">إدارة وتتبع المصروفات التشغيلية</p>
          </div>
          <div className="flex items-center gap-3">
            <Select value={period} onValueChange={(v: any) => setPeriod(v)}>
              <SelectTrigger className="w-[140px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PERIODS.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 mt-4 bg-white border border-gray-300 rounded-md p-1 w-fit">
          {[
            { id: "overview", label: "نظرة عامة", icon: BarChart3 },
            { id: "expenses", label: "المصروفات", icon: Receipt },
            { id: "reports", label: "التقارير", icon: PieChart },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${
                activeTab === tab.id
                  ? "bg-gray-100 text-primary"
                  : "text-muted-foreground hover:bg-gray-100"
              }`}
            >
              <tab.icon className="w-4 h-4" />
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        {/* Overview Tab */}
        {activeTab === "overview" && (
          <OverviewTab overview={overview.data} isLoading={overview.isLoading} />
        )}

        {/* Expenses Tab */}
        {activeTab === "expenses" && (
          <ExpensesTab
            expenses={expensesList.data}
            isLoading={expensesList.isLoading}
            startDate={customStartDate}
            endDate={customEndDate}
            onStartDateChange={setCustomStartDate}
            onEndDateChange={setCustomEndDate}
            onAdd={() => setShowAddExpense(true)}
            onEdit={setEditingExpense}
            onDelete={(id) => deleteExpense.mutate({ id })}
          />
        )}

        {/* Reports Tab */}
        {activeTab === "reports" && (
          <ReportsTab
            report={periodReport.data}
            isLoading={periodReport.isLoading}
            startDate={customStartDate}
            endDate={customEndDate}
            onStartDateChange={setCustomStartDate}
            onEndDateChange={setCustomEndDate}
          />
        )}
      </div>

      {/* Add Expense Dialog */}
      <ExpenseDialog
        open={showAddExpense}
        onClose={() => setShowAddExpense(false)}
        onSubmit={(data) => createExpense.mutate(data)}
        isLoading={createExpense.isPending}
      />

      {/* Edit Expense Dialog */}
      {editingExpense && (
        <ExpenseDialog
          open={true}
          onClose={() => setEditingExpense(null)}
          onSubmit={(data) => updateExpense.mutate({ id: editingExpense.id, ...data })}
          isLoading={updateExpense.isPending}
          initialData={editingExpense}
        />
      )}
    </>
  );
}

// ===== Overview Tab =====
function OverviewTab({ overview, isLoading }: { overview: any; isLoading: boolean }) {
  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        {[...Array(8)].map((_, i) => (
          <div key={i} className="bg-card rounded-lg p-5 animate-pulse h-32" />
        ))}
      </div>
    );
  }

  if (!overview) return null;

  const profitColor = overview.profit.net >= 0 ? "text-primary" : "text-primary";
  const profitBg = overview.profit.net >= 0 ? "bg-gray-100" : "bg-gray-500/10";
  const profitIcon = overview.profit.net >= 0 ? TrendingUp : TrendingDown;
  const ProfitIcon = profitIcon;

  // Calculated values
  const totalCOGS = (overview.costs.purchases || 0) + (overview.costs.accessories || 0) + (overview.costs.externalMaintenance || 0);
  const grossProfit = overview.profit.gross || (overview.revenue.total - totalCOGS);
  const operatingExpenses = overview.costs.expenses || 0;
  const netProfit = overview.profit.net || (grossProfit - operatingExpenses);

  return (
    <div className="space-y-6">
      {/* === Section 1: Summary Cards (Clickable → Reports) === */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Revenue */}
        <Link href="/stats?tab=sales">
          <div className="unified-card p-5 border-l-4 border-l-black cursor-pointer hover:shadow-md hover:shadow-lg transition-all group">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-muted-foreground">إجمالي الإيرادات</span>
              <div className="w-8 h-8 bg-gray-100 rounded-lg flex items-center justify-center group-hover:bg-gray-200 transition-colors">
                <ArrowUpRight className="w-4 h-4 text-primary" />
              </div>
            </div>
            <p className="text-2xl font-bold tracking-tight text-foreground">{formatDinar(overview.revenue.total)}</p>
            {overview.revenue.phonesUSD > 0 && (
              <p className="text-xs text-muted-foreground mt-1">{formatUSD(overview.revenue.phonesUSD)}</p>
            )}
            <p className="text-xs text-primary mt-2 opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1">
              <ExternalLink className="w-3 h-3" /> عرض التفاصيل في التقارير
            </p>
          </div>
        </Link>

        {/* Total COGS */}
        <Link href="/stats?tab=purchases">
          <div className="unified-card p-5 border-l-4 border-l-gray-700 cursor-pointer hover:shadow-md hover:shadow-lg transition-all group">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-muted-foreground">تكلفة البضاعة المباعة</span>
              <div className="w-8 h-8 bg-gray-100 rounded-lg flex items-center justify-center group-hover:bg-gray-200 transition-colors">
                <ArrowDownRight className="w-4 h-4 text-gray-700" />
              </div>
            </div>
            <p className="text-2xl font-bold tracking-tight text-foreground">{formatDinar(totalCOGS)}</p>
            <p className="text-xs text-muted-foreground mt-1">
              شراء: {formatDinar(overview.costs.purchases)} | إكسسوارات: {formatDinar(overview.costs.accessories || 0)} | صيانة: {formatDinar(overview.costs.externalMaintenance)}
            </p>
            <p className="text-xs text-gray-700 mt-2 opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1">
              <ExternalLink className="w-3 h-3" /> عرض التفاصيل في التقارير
            </p>
          </div>
        </Link>

        {/* Operating Expenses */}
        <Link href="/stats?tab=expenses">
          <div className="unified-card p-5 border-l-4 border-l-gray-500 cursor-pointer hover:shadow-md hover:shadow-lg transition-all group">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-muted-foreground">المصروفات التشغيلية</span>
              <div className="w-8 h-8 bg-gray-500/10 rounded-lg flex items-center justify-center group-hover:bg-gray-500/20 transition-colors">
                <Receipt className="w-4 h-4 text-primary" />
              </div>
            </div>
            <p className="text-2xl font-bold tracking-tight text-foreground">{formatDinar(operatingExpenses)}</p>
            <p className="text-xs text-muted-foreground mt-1">إيجار، رواتب، كهرباء...</p>
            <p className="text-xs text-primary mt-2 opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1">
              <ExternalLink className="w-3 h-3" /> عرض التفاصيل في التقارير
            </p>
          </div>
        </Link>

        {/* Net Profit */}
        <Link href="/stats?tab=daily">
          <div className={`rounded-lg p-5 shadow-sm border border-border border-r-4 ${netProfit >= 0 ? "border-l-black" : "border-l-gray-500"} ${profitBg} cursor-pointer hover:shadow-md hover:shadow-lg transition-all group`}>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-muted-foreground">صافي الربح</span>
              <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${netProfit >= 0 ? "bg-gray-200" : "bg-gray-500/20"}`}>
                <ProfitIcon className={`w-4 h-4 ${profitColor}`} />
              </div>
            </div>
            <p className={`text-2xl font-bold tracking-tight ${profitColor}`}>{formatDinar(netProfit)}</p>
            <p className="text-xs text-muted-foreground mt-1">هامش الربح: {overview.profit.margin}%</p>
            <p className={`text-xs mt-2 opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1 ${netProfit >= 0 ? "text-primary" : "text-primary"}`}>
              <ExternalLink className="w-3 h-3" /> عرض التقرير اليومي
            </p>
          </div>
        </Link>
      </div>

      {/* === Section 2: Revenue Sources (Clickable) === */}
      <div className="unified-card p-5">
        <div className="flex items-center gap-2 mb-4">
          <div className="w-1 h-5 bg-primary rounded-full"></div>
          <h3 className="text-sm font-semibold text-foreground">مصادر الإيرادات</h3>
          <span className="text-xs text-muted-foreground mr-auto">({overview.counts.phoneSales + overview.counts.accessories + overview.counts.externalMaintenance} عملية)</span>
          {overview.returns && overview.returns.count > 0 && (
            <span className="text-xs text-primary bg-gray-500/10 px-2 py-0.5 rounded-full">مرتجعات: -{formatDinar(overview.returns.totalDinar)} ({overview.returns.count})</span>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Link href="/stats?tab=sales">
            <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl border border-primary/10 cursor-pointer hover:bg-gray-100 transition-colors">
              <div className="w-9 h-9 bg-gray-100 rounded-lg flex items-center justify-center">
                <ShoppingBag className="w-4 h-4 text-primary" />
              </div>
              <div className="flex-1">
                <p className="text-xs text-muted-foreground">موبايل</p>
                <p className="text-sm font-bold text-foreground">{formatDinar(overview.revenue.phones)}</p>
              </div>
              <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-full">{overview.counts.phoneSales}</span>
            </div>
          </Link>

          <Link href="/stats?tab=sales">
            <div className="flex items-center gap-3 p-3 bg-gray-500/5 rounded-xl border border-teal-500/10 cursor-pointer hover:bg-gray-500/10 transition-colors">
              <div className="w-9 h-9 bg-gray-500/15 rounded-lg flex items-center justify-center">
                <Headphones className="w-4 h-4 text-primary" />
              </div>
              <div className="flex-1">
                <p className="text-xs text-muted-foreground">إكسسوارات</p>
                <p className="text-sm font-bold text-foreground">{formatDinar(overview.revenue.accessories)}</p>
              </div>
              <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-full">{overview.counts.accessories}</span>
            </div>
          </Link>

          <Link href="/stats?tab=maintenance">
            <div className="flex items-center gap-3 p-3 bg-amber-500/5 rounded-xl border border-amber-500/10 cursor-pointer hover:bg-gray-100 transition-colors">
              <div className="w-9 h-9 bg-amber-500/15 rounded-lg flex items-center justify-center">
                <Wrench className="w-4 h-4 text-amber-600" />
              </div>
              <div className="flex-1">
                <p className="text-xs text-muted-foreground">صيانة خارجية</p>
                <p className="text-sm font-bold text-foreground">{formatDinar(overview.revenue.externalMaintenance)}</p>
              </div>
              <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-full">{overview.counts.externalMaintenance}</span>
            </div>
          </Link>
        </div>
      </div>

      {/* === Section 3: Profit Equation (Clean Summary) === */}
      <div className="unified-card p-5">
        <div className="flex items-center gap-2 mb-4">
          <div className={`w-1 h-5 rounded-full ${netProfit >= 0 ? "bg-primary" : "bg-red-500"}`}></div>
          <h3 className="text-sm font-semibold text-foreground">معادلة الربح</h3>
        </div>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="text-center flex-1 min-w-[100px] p-3 bg-gray-50 rounded-xl">
            <p className="text-xs text-muted-foreground">الإيرادات</p>
            <p className="text-sm font-bold text-primary">{formatDinar(overview.revenue.total)}</p>
          </div>
          <span className="text-lg text-muted-foreground font-bold">−</span>
          <div className="text-center flex-1 min-w-[100px] p-3 bg-amber-500/5 rounded-xl">
            <p className="text-xs text-muted-foreground">التكاليف</p>
            <p className="text-sm font-bold text-amber-600">{formatDinar(totalCOGS)}</p>
          </div>
          <span className="text-lg text-muted-foreground font-bold">−</span>
          <div className="text-center flex-1 min-w-[100px] p-3 bg-gray-500/5 rounded-xl">
            <p className="text-xs text-muted-foreground">المصروفات</p>
            <p className="text-sm font-bold text-primary">{formatDinar(operatingExpenses)}</p>
          </div>
          <span className="text-lg text-muted-foreground font-bold">=</span>
          <div className={`text-center flex-1 min-w-[100px] p-3 rounded-xl ${netProfit >= 0 ? "bg-gray-50" : "bg-gray-50"}`}>
            <p className="text-xs text-muted-foreground">صافي الربح</p>
            <p className={`text-sm font-bold ${profitColor}`}>{formatDinar(netProfit)}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

// ===== Expenses Tab =====
function ExpensesTab({
  expenses,
  isLoading,
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  onAdd,
  onEdit,
  onDelete,
}: {
  expenses: any;
  isLoading: boolean;
  startDate: string;
  endDate: string;
  onStartDateChange: (d: string) => void;
  onEndDateChange: (d: string) => void;
  onAdd: () => void;
  onEdit: (expense: any) => void;
  onDelete: (id: string) => void;
}) {
  const totalExpenses = useMemo(() => {
    if (!expenses?.items) return 0;
    return expenses.items.reduce((sum: number, e: any) => sum + (e.amountDinar || 0), 0);
  }, [expenses]);

  return (
    <div className="space-y-6">
      {/* Filters and Actions */}
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-muted-foreground" />
          <Input
            type="date"
            value={startDate}
            onChange={(e) => onStartDateChange(e.target.value)}
            className="w-[150px] bg-card"
          />
          <span className="text-muted-foreground">-</span>
          <Input
            type="date"
            value={endDate}
            onChange={(e) => onEndDateChange(e.target.value)}
            className="w-[150px] bg-card"
          />
        </div>
        <div className="ml-auto">
          <Button onClick={onAdd} className="bg-primary hover:bg-primary text-white rounded-xl">
            <Plus className="w-4 h-4 mr-2" />
            إضافة مصروف
          </Button>
        </div>
      </div>

      {/* Total */}
      <div className="unified-card p-5">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm text-muted-foreground">إجمالي المصروفات للفترة</p>
            <p className="text-2xl font-bold tracking-tight text-foreground">{formatDinar(totalExpenses)}</p>
          </div>
          <div className="w-12 h-12 bg-gray-500/10 rounded-xl flex items-center justify-center">
            <Wallet className="w-6 h-6 text-primary" />
          </div>
        </div>
      </div>

      {/* Expenses List */}
      {isLoading ? (
        <div className="space-y-3">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="bg-card rounded-xl p-4 animate-pulse h-20" />
          ))}
        </div>
      ) : expenses?.items?.length === 0 ? (
        <div className="bg-card rounded-lg p-12 text-center shadow-sm border border-border">
          <Receipt className="w-12 h-12 text-muted-foreground mx-auto mb-3" />
          <p className="text-muted-foreground">لا توجد مصروفات في هذه الفترة</p>
        </div>
      ) : (
        <div className="border border-gray-300 rounded-md overflow-hidden">
          {/* Table Header */}
          <div className="bg-gray-100 border-b-2 border-gray-400 flex items-center gap-4 px-5 py-3">
            <div className="w-10"></div>
            <div className="flex-1 text-sm font-bold text-gray-800">التصنيف / الوصف</div>
            <div className="w-28 text-sm font-bold text-gray-800 text-left">التاريخ</div>
            <div className="w-36 text-sm font-bold text-gray-800 text-left">المبلغ (IQD)</div>
            <div className="w-20 text-sm font-bold text-gray-800 text-center">إجراءات</div>
          </div>
          {expenses?.items?.map((expense: any) => (
            <div
              key={expense.id}
              className="bg-white border-b border-gray-200 flex items-center gap-4 px-5 py-4 hover:bg-gray-50 transition-colors"
            >
              <div className="w-10 h-10 bg-gray-100 rounded-md border border-gray-200 flex items-center justify-center">
                <Receipt className="w-5 h-5 text-muted-foreground" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-black text-[15px]">
                    {CATEGORY_LABELS[expense.category] || expense.category}
                  </span>
                  {expense.description && (
                    <span className="text-sm text-gray-500 truncate">— {expense.description}</span>
                  )}
                </div>
              </div>
              <div className="w-28 text-sm text-gray-600">{expense.expenseDate}</div>
              <div className="w-36 text-left">
                <p className="font-bold text-black text-[15px]">{formatDinar(expense.amountDinar)}</p>
              </div>
              <div className="w-20 flex items-center justify-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onEdit(expense)}
                  className="h-8 w-8 p-0 text-muted-foreground hover:text-red-600"
                >
                  <Edit className="w-4 h-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (confirm("هل تريد حذف هذا المصروف؟")) {
                      onDelete(expense.id);
                    }
                  }}
                  className="h-8 w-8 p-0 text-muted-foreground hover:text-red-600"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ===== Reports Tab =====
function ReportsTab({
  report,
  isLoading,
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
}: {
  report: any;
  isLoading: boolean;
  startDate: string;
  endDate: string;
  onStartDateChange: (d: string) => void;
  onEndDateChange: (d: string) => void;
}) {
  if (isLoading) {
    return (
      <div className="space-y-5">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="bg-card rounded-lg p-6 animate-pulse h-40" />
        ))}
      </div>
    );
  }

  if (!report) return null;

  return (
    <div className="space-y-6">
      {/* Date Range */}
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-muted-foreground" />
          <Input
            type="date"
            value={startDate}
            onChange={(e) => onStartDateChange(e.target.value)}
            className="w-[150px] bg-card"
          />
          <span className="text-muted-foreground">-</span>
          <Input
            type="date"
            value={endDate}
            onChange={(e) => onEndDateChange(e.target.value)}
            className="w-[150px] bg-card"
          />
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="unified-card p-5">
          <p className="text-sm text-muted-foreground mb-2">إجمالي الإيرادات</p>
          <p className="text-2xl font-bold tracking-tight text-foreground">{formatDinar(report.revenue.total)}</p>
        </div>
        <div className="unified-card p-5">
          <p className="text-sm text-muted-foreground mb-2">إجمالي التكاليف</p>
          <p className="text-2xl font-bold tracking-tight text-foreground">{formatDinar(report.costs.total)}</p>
        </div>
        <div className={`rounded-lg p-5 shadow-sm border border-border ${report.profit.net >= 0 ? "bg-gray-100" : "bg-gray-500/10"}`}>
          <p className="text-sm text-muted-foreground mb-2">صافي الربح</p>
          <p className={`text-2xl font-bold tracking-tight ${report.profit.net >= 0 ? "text-primary" : "text-primary"}`}>
            {formatDinar(report.profit.net)}
          </p>
          <p className="text-xs text-muted-foreground mt-1">هامش: {report.profit.margin}%</p>
        </div>
      </div>

      {/* Expenses by Category */}
      {report.expensesByCategory && report.expensesByCategory.length > 0 && (
        <div className="unified-card p-5">
          <h3 className="text-lg font-semibold text-foreground mb-4">المصروفات حسب الفئة</h3>
          <div className="space-y-3">
            {report.expensesByCategory.map((cat: any) => {
              const total = Number(cat.totalDinar) || 0;
              const maxExpense = Math.max(
                ...report.expensesByCategory.map((c: any) => Number(c.totalDinar) || 0)
              );
              const percentage = maxExpense > 0 ? (total / maxExpense) * 100 : 0;

              return (
                <div key={cat.category} className="flex items-center gap-4">
                  <span className="text-sm text-muted-foreground w-28 text-right">
                    {CATEGORY_LABELS[cat.category] || cat.category}
                  </span>
                  <div className="flex-1 h-8 bg-muted rounded-lg overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400 rounded-lg flex items-center justify-end px-2"
                      style={{ width: `${Math.max(percentage, 10)}%` }}
                    >
                      <span className="text-xs text-white font-medium">{formatDinar(total)}</span>
                    </div>
                  </div>
                  <span className="text-xs text-muted-foreground w-8">{cat.count}x</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Daily Sales Chart (simplified) */}
      {report.dailySales && report.dailySales.length > 0 && (
        <div className="unified-card p-5">
          <h3 className="text-lg font-semibold text-foreground mb-4">المبيعات اليومية</h3>
          <div className="flex items-end gap-1 h-40">
            {report.dailySales.map((day: any, i: number) => {
              const maxRevenue = Math.max(...report.dailySales.map((d: any) => d.revenue));
              const height = maxRevenue > 0 ? (day.revenue / maxRevenue) * 100 : 0;

              return (
                <div
                  key={i}
                  className="flex-1 flex flex-col items-center justify-end gap-1"
                  title={`${day.date}: ${formatDinar(day.revenue)}`}
                >
                  <div
                    className="w-full bg-gradient-to-t from-emerald-500 to-emerald-300 rounded-t-sm min-h-[2px]"
                    style={{ height: `${Math.max(height, 2)}%` }}
                  />
                  {report.dailySales.length <= 14 && (
                    <span className="text-[9px] text-muted-foreground rotate-[-45deg] origin-top-left whitespace-nowrap">
                      {formatDate(day.date).slice(5)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ===== Expense Dialog =====
function ExpenseDialog({
  open,
  onClose,
  onSubmit,
  isLoading,
  initialData,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (data: any) => void;
  isLoading: boolean;
  initialData?: any;
}) {
  const [category, setCategory] = useState(initialData?.category || "other");
  const [description, setDescription] = useState(initialData?.description || "");
  const [amountDinar, setAmountDinar] = useState(initialData?.amountDinar?.toString() || "");
  const [expenseDate, setExpenseDate] = useState(
    initialData?.expenseDate || new Date().toISOString().split("T")[0]
  );
  const [paymentMethod, setPaymentMethod] = useState(initialData?.paymentMethod || "cash");
  const [notes, setNotes] = useState(initialData?.notes || "");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!amountDinar || Number(amountDinar) <= 0) {
      toast.error("الرجاء إدخال مبلغ صحيح");
      return;
    }
    onSubmit({
      category,
      description: description || undefined,
      amountDinar: Number(amountDinar),
      expenseDate,
      paymentMethod,
      notes: notes || undefined,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{initialData ? "تعديل مصروف" : "إضافة مصروف جديد"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-sm text-muted-foreground mb-1 block">الفئة</label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <label className="text-sm text-muted-foreground mb-1 block">الوصف</label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="وصف المصروف (اختياري)"
            />
          </div>

          <div>
            <label className="text-sm text-muted-foreground mb-1 block">المبلغ (دينار)</label>
            <Input
              type="number"
              value={amountDinar}
              onChange={(e) => setAmountDinar(e.target.value)}
              placeholder="0"
              min="0"
            />
          </div>

          <div>
            <label className="text-sm text-muted-foreground mb-1 block">التاريخ</label>
            <Input
              type="date"
              value={expenseDate}
              onChange={(e) => setExpenseDate(e.target.value)}
            />
          </div>

          <div>
            <label className="text-sm text-muted-foreground mb-1 block">طريقة الدفع</label>
            <Select value={paymentMethod} onValueChange={setPaymentMethod}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cash">نقد</SelectItem>
                <SelectItem value="transfer">تحويل</SelectItem>
                <SelectItem value="card">بطاقة</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <label className="text-sm text-muted-foreground mb-1 block">ملاحظات</label>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="ملاحظات إضافية (اختياري)"
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              إلغاء
            </Button>
            <Button type="submit" disabled={isLoading} className="bg-primary hover:bg-primary text-white">
              {isLoading ? "جاري الحفظ..." : initialData ? "تحديث" : "إضافة"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
