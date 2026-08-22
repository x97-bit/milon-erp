import { formatDate } from "@/lib/formatDate";
import { useState, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { TableSkeleton } from "@/components/TableSkeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  BookOpen,
  Plus,
  Trash2,
  Edit,
  Search,
  DollarSign,
  Banknote,
  CheckCircle2,
  Clock,
  CreditCard,
  Phone,
  User,
  FileText,
  Pencil,
  Filter,
  ArrowUpDown,
  Calendar,
  X,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { toast } from "sonner";
import { usePermissions } from "@/hooks/usePermissions";

const formatAmount = (amount: string | number, currency: string) => {
  const num = typeof amount === "string" ? parseFloat(amount) : amount;
  if (currency === "USD") return `$${num.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
  return `${num.toLocaleString()} IQD`;
};

const statusLabels: Record<string, { label: string; color: string; icon: any }> = {
  active: { label: "نشط", color: "bg-amber-500/10 text-amber-600 border-amber-500/20", icon: Clock },
  paid: { label: "مسدد", color: "bg-green-500/10 text-green-600 border-green-500/20", icon: CheckCircle2 },
};

type SortField = "customerName" | "totalAmount" | "remainingAmount" | "createdAt";
type SortDirection = "asc" | "desc";

export default function Debts() {
  const { canManage } = usePermissions();
  const canEdit = canManage("debts");

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [currencyFilter, setCurrencyFilter] = useState<string>("all");
  const [sortField, setSortField] = useState<SortField>("createdAt");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [editingDebt, setEditingDebt] = useState<any>(null);
  const [showPaymentDialog, setShowPaymentDialog] = useState(false);
  const [selectedDebtId, setSelectedDebtId] = useState<string>("");
  const [showPaymentsHistory, setShowPaymentsHistory] = useState(false);
  const [selectedDebtForHistory, setSelectedDebtForHistory] = useState<any>(null);
  const [editingPayment, setEditingPayment] = useState<any>(null);

  // Form state
  const [formData, setFormData] = useState({
    customerName: "",
    customerPhone: "",
    description: "",
    currency: "IQD" as "IQD" | "USD",
    totalAmount: "",
    notes: "",
  });

  // Payment form state
  const [paymentData, setPaymentData] = useState({
    amount: "",
    paymentDate: new Date().toISOString().split("T")[0],
    paymentMethod: "cash",
    notes: "",
  });

  // Queries
  const { data: debts = [], isLoading, refetch } = trpc.debts.list.useQuery();
  const { data: stats } = trpc.debts.stats.useQuery();

  // Mutations
  const createMutation = trpc.debts.create.useMutation({
    onSuccess: () => { refetch(); setShowAddDialog(false); resetForm(); toast.success("تم إضافة السجل بنجاح"); },
    onError: (e: any) => toast.error(e.message),
  });
  const updateMutation = trpc.debts.update.useMutation({
    onSuccess: () => { refetch(); setEditingDebt(null); toast.success("تم تحديث السجل بنجاح"); },
    onError: (e: any) => toast.error(e.message),
  });
  const deleteMutation = trpc.debts.delete.useMutation({
    onSuccess: () => { refetch(); toast.success("تم حذف السجل"); },
    onError: (e: any) => toast.error(e.message),
  });
  const recordPaymentMutation = trpc.debts.recordPayment.useMutation({
    onSuccess: () => { refetch(); setShowPaymentDialog(false); resetPaymentForm(); toast.success("تم تسجيل الدفعة بنجاح"); },
    onError: (e: any) => toast.error(e.message),
  });
  const editPaymentMutation = trpc.debts.editPayment.useMutation({
    onSuccess: () => { refetch(); setEditingPayment(null); toast.success("تم تعديل الدفعة بنجاح"); },
    onError: (e: any) => toast.error(e.message),
  });
  const deletePaymentMutation = trpc.debts.deletePayment.useMutation({
    onSuccess: () => { refetch(); toast.success("تم حذف الدفعة"); },
    onError: (e: any) => toast.error(e.message),
  });

  // Payment history query
  const { data: paymentHistory = [], refetch: refetchPayments } = trpc.debts.getPayments.useQuery(
    selectedDebtForHistory?.id || "",
    { enabled: !!selectedDebtForHistory }
  );

  // Debt detail with transactions
  const { data: debtDetail, refetch: refetchDetail } = trpc.debts.getById.useQuery(
    selectedDebtForHistory?.id || "",
    { enabled: !!selectedDebtForHistory }
  );

  // Add transaction mutation
  const addTransactionMutation = trpc.debts.addTransaction.useMutation({
    onSuccess: () => { refetch(); refetchPayments(); refetchDetail(); toast.success("تم إضافة المبلغ على الدين بنجاح"); setShowAddTransaction(false); setTransactionData({ amount: "", description: "", transactionDate: new Date().toISOString().split("T")[0], notes: "" }); },
  });

  const [showAddTransaction, setShowAddTransaction] = useState(false);
  const [transactionData, setTransactionData] = useState({ amount: "", description: "", transactionDate: new Date().toISOString().split("T")[0], notes: "" });

  const resetForm = () => setFormData({ customerName: "", customerPhone: "", description: "", currency: "IQD", totalAmount: "", notes: "" });
  const resetPaymentForm = () => setPaymentData({ amount: "", paymentDate: new Date().toISOString().split("T")[0], paymentMethod: "cash", notes: "" });

  // Check if any advanced filters are active
  const hasActiveFilters = currencyFilter !== "all" || dateFrom || dateTo || sortField !== "createdAt" || sortDirection !== "desc";

  // Clear all filters
  const clearAllFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setCurrencyFilter("all");
    setSortField("createdAt");
    setSortDirection("desc");
    setDateFrom("");
    setDateTo("");
  };

  // Filtered and sorted debts
  const filteredDebts = useMemo(() => {
    let result = debts.filter((d: any) => {
      // Text search
      const matchesSearch = !searchQuery ||
        d.customerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (d.customerPhone && d.customerPhone.includes(searchQuery)) ||
        (d.description && d.description.toLowerCase().includes(searchQuery.toLowerCase()));
      // Status filter
      const matchesStatus = statusFilter === "all" || d.status === statusFilter;
      // Currency filter
      const matchesCurrency = currencyFilter === "all" || d.currency === currencyFilter;
      // Date range filter
      let matchesDate = true;
      if (dateFrom) {
        const debtDate = d.createdAt ? new Date(d.createdAt).toISOString().split("T")[0] : "";
        matchesDate = matchesDate && debtDate >= dateFrom;
      }
      if (dateTo) {
        const debtDate = d.createdAt ? new Date(d.createdAt).toISOString().split("T")[0] : "";
        matchesDate = matchesDate && debtDate <= dateTo;
      }
      return matchesSearch && matchesStatus && matchesCurrency && matchesDate;
    });

    // Sort
    result.sort((a: any, b: any) => {
      let comparison = 0;
      switch (sortField) {
        case "customerName":
          comparison = (a.customerName || "").localeCompare(b.customerName || "", "ar");
          break;
        case "totalAmount":
          comparison = (parseFloat(a.totalAmount) || 0) - (parseFloat(b.totalAmount) || 0);
          break;
        case "remainingAmount":
          comparison = (parseFloat(a.remainingAmount) || 0) - (parseFloat(b.remainingAmount) || 0);
          break;
        case "createdAt":
          comparison = new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
          break;
      }
      return sortDirection === "asc" ? comparison : -comparison;
    });

    return result;
  }, [debts, searchQuery, statusFilter, currencyFilter, dateFrom, dateTo, sortField, sortDirection]);

  // Summary of filtered results
  const filteredSummary = useMemo(() => {
    let totalIQD = 0;
    let totalUSD = 0;
    let remainingIQD = 0;
    let remainingUSD = 0;
    filteredDebts.forEach((d: any) => {
      const total = parseFloat(d.totalAmount) || 0;
      const remaining = parseFloat(d.remainingAmount) || 0;
      if (d.currency === "USD") {
        totalUSD += total;
        remainingUSD += remaining;
      } else {
        totalIQD += total;
        remainingIQD += remaining;
      }
    });
    return { totalIQD, totalUSD, remainingIQD, remainingUSD, count: filteredDebts.length };
  }, [filteredDebts]);

  const handleSubmit = () => {
    if (!formData.customerName || !formData.totalAmount) {
      toast.error("يرجى ملء الحقول المطلوبة");
      return;
    }
    if (editingDebt) {
      updateMutation.mutate({
        id: editingDebt.id,
        customerName: formData.customerName,
        customerPhone: formData.customerPhone || undefined,
        description: formData.description || undefined,
        currency: formData.currency,
        totalAmount: parseFloat(formData.totalAmount),
        notes: formData.notes || null,
      });
    } else {
      createMutation.mutate({
        customerName: formData.customerName,
        customerPhone: formData.customerPhone || undefined,
        description: formData.description || undefined,
        currency: formData.currency,
        totalAmount: parseFloat(formData.totalAmount),
        notes: formData.notes || undefined,
      });
    }
  };

  const handleRecordPayment = () => {
    if (!paymentData.amount || parseFloat(paymentData.amount) <= 0) {
      toast.error("يرجى إدخال مبلغ صحيح");
      return;
    }
    recordPaymentMutation.mutate({
      debtId: selectedDebtId,
      amount: parseFloat(paymentData.amount),
      paymentDate: paymentData.paymentDate,
      paymentMethod: paymentData.paymentMethod,
      notes: paymentData.notes || undefined,
    });
  };

  const handleEditPayment = () => {
    if (!editingPayment) return;
    if (!paymentData.amount || parseFloat(paymentData.amount) <= 0) {
      toast.error("يرجى إدخال مبلغ صحيح");
      return;
    }
    editPaymentMutation.mutate({
      paymentId: editingPayment.id,
      debtId: selectedDebtForHistory.id,
      amount: parseFloat(paymentData.amount),
      paymentDate: paymentData.paymentDate,
      notes: paymentData.notes || null,
    });
  };

  const handleDeletePayment = (paymentId: string) => {
    if (!confirm("هل أنت متأكد من حذف هذه الدفعة؟")) return;
    deletePaymentMutation.mutate(
      { paymentId, debtId: selectedDebtForHistory.id },
      { onSuccess: () => refetchPayments() }
    );
  };

  const openEdit = (debt: any) => {
    setFormData({
      customerName: debt.customerName,
      customerPhone: debt.customerPhone || "",
      description: debt.description || "",
      currency: debt.currency,
      totalAmount: debt.totalAmount,
      notes: debt.notes || "",
    });
    setEditingDebt(debt);
  };

  const openPayment = (debtId: string) => {
    setSelectedDebtId(debtId);
    resetPaymentForm();
    setShowPaymentDialog(true);
  };

  const openEditPayment = (payment: any) => {
    setPaymentData({
      amount: payment.amount,
      paymentDate: payment.paymentDate,
      paymentMethod: payment.paymentMethod || "cash",
      notes: payment.notes || "",
    });
    setEditingPayment(payment);
  };

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(sortDirection === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortDirection("desc");
    }
  };

  const sortLabels: Record<SortField, string> = {
    customerName: "الاسم",
    totalAmount: "المبلغ الإجمالي",
    remainingAmount: "المبلغ المتبقي",
    createdAt: "تاريخ الإنشاء",
  };

  return (
    <>
      <div className="p-4 md:p-6 space-y-6" dir="rtl">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
              <BookOpen className="w-6 h-6 text-primary" />
              دفتر الديون
            </h1>
            <p className="text-sm text-muted-foreground mt-1">سجل المبالغ المستحقة على العملاء وتتبع الدفعات</p>
          </div>
          {canEdit && (
            <Button
              onClick={() => { resetForm(); setShowAddDialog(true); }}
              className="bg-primary hover:bg-primary/90 text-white"
            >
              <Plus className="w-4 h-4 ml-2" />
              إضافة دين جديد
            </Button>
          )}
        </div>

        {/* Stats Cards */}
        {stats && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                  <BookOpen className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <p className="text-sm opacity-90 font-medium">إجمالي السجلات</p>
              </div>
              <div className="bg-white/10 rounded-lg p-2.5">
                <p className="text-2xl font-bold">{stats.totalDebts}</p>
              </div>
            </div>
            <div className="bg-amber-500 text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                  <Clock className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <p className="text-sm opacity-90 font-medium">نشطة (لم تُسدد)</p>
              </div>
              <div className="bg-white/10 rounded-lg p-2.5">
                <p className="text-2xl font-bold">{stats.activeDebts}</p>
              </div>
            </div>
            <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                  <Banknote className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <p className="text-sm opacity-90 font-medium">المتبقي (IQD)</p>
              </div>
              <div className="bg-white/10 rounded-lg p-2.5">
                <p className="text-lg font-bold">{stats.remainingIQD.toLocaleString()} IQD</p>
              </div>
            </div>
            <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                  <DollarSign className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <p className="text-sm opacity-90 font-medium">المتبقي (USD)</p>
              </div>
              <div className="bg-white/10 rounded-lg p-2.5">
                <p className="text-lg font-bold">${stats.remainingUSD.toLocaleString("en-US", { minimumFractionDigits: 2 })}</p>
              </div>
            </div>
          </div>
        )}

        {/* Search & Filter Section */}
        <div className="bg-card border border-border rounded-xl p-4 space-y-4">
          {/* Main search row */}
          <div className="flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="بحث بالاسم أو الهاتف أو الوصف..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pr-10"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full md:w-[140px]">
                <SelectValue placeholder="الحالة" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">كل الحالات</SelectItem>
                <SelectItem value="active">نشط</SelectItem>
                <SelectItem value="paid">مسدد</SelectItem>
              </SelectContent>
            </Select>
            <Select value={currencyFilter} onValueChange={setCurrencyFilter}>
              <SelectTrigger className="w-full md:w-[140px]">
                <SelectValue placeholder="العملة" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">كل العملات</SelectItem>
                <SelectItem value="IQD">دينار (IQD)</SelectItem>
                <SelectItem value="USD">دولار (USD)</SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
              className={`gap-2 ${hasActiveFilters ? "border-indigo-500 text-primary" : ""}`}
            >
              <Filter className="w-4 h-4" />
              <span className="hidden sm:inline">فلاتر متقدمة</span>
              {showAdvancedFilters ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              {hasActiveFilters && (
                <span className="w-2 h-2 rounded-full bg-primary" />
              )}
            </Button>
          </div>

          {/* Advanced filters (collapsible) */}
          {showAdvancedFilters && (
            <div className="border-t border-border pt-4 space-y-4">
              <div className="flex flex-col md:flex-row gap-3 items-end">
                {/* Date range */}
                <div className="flex-1 space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    من تاريخ
                  </label>
                  <Input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="h-9"
                  />
                </div>
                <div className="flex-1 space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    إلى تاريخ
                  </label>
                  <Input
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="h-9"
                  />
                </div>

                {/* Sort */}
                <div className="flex-1 space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground flex items-center gap-1">
                    <ArrowUpDown className="w-3 h-3" />
                    ترتيب حسب
                  </label>
                  <Select value={sortField} onValueChange={(v) => setSortField(v as SortField)}>
                    <SelectTrigger className="h-9">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="createdAt">تاريخ الإنشاء</SelectItem>
                      <SelectItem value="customerName">اسم العميل</SelectItem>
                      <SelectItem value="totalAmount">المبلغ الإجمالي</SelectItem>
                      <SelectItem value="remainingAmount">المبلغ المتبقي</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* Sort direction */}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSortDirection(sortDirection === "asc" ? "desc" : "asc")}
                  className="h-9 px-3"
                  title={sortDirection === "asc" ? "تصاعدي" : "تنازلي"}
                >
                  <ArrowUpDown className="w-4 h-4" />
                  <span className="text-xs mr-1">{sortDirection === "asc" ? "تصاعدي" : "تنازلي"}</span>
                </Button>

                {/* Clear filters */}
                {(hasActiveFilters || searchQuery || statusFilter !== "all") && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={clearAllFilters}
                    className="h-9 text-red-500 hover:text-red-600 hover:bg-red-500/10"
                  >
                    <X className="w-4 h-4 ml-1" />
                    مسح الكل
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Results summary */}
          {(searchQuery || statusFilter !== "all" || currencyFilter !== "all" || dateFrom || dateTo) && (
            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
              <span className="text-sm text-muted-foreground">
                النتائج: <span className="font-bold text-foreground">{filteredSummary.count}</span> سجل
              </span>
              {filteredSummary.remainingIQD > 0 && (
                <span className="text-xs px-2 py-1 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/20">
                  متبقي: {filteredSummary.remainingIQD.toLocaleString()} IQD
                </span>
              )}
              {filteredSummary.remainingUSD > 0 && (
                <span className="text-xs px-2 py-1 rounded-full bg-green-500/10 text-green-600 border border-green-500/20">
                  متبقي: ${filteredSummary.remainingUSD.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </span>
              )}
              {/* Active filter badges */}
              {statusFilter !== "all" && (
                <span className="text-xs px-2 py-1 rounded-full bg-primary/10 text-primary border border-indigo-500/20 flex items-center gap-1">
                  الحالة: {statusFilter === "active" ? "نشط" : "مسدد"}
                  <button onClick={() => setStatusFilter("all")} className="hover:text-red-500"><X className="w-3 h-3" /></button>
                </span>
              )}
              {currencyFilter !== "all" && (
                <span className="text-xs px-2 py-1 rounded-full bg-primary/10 text-primary border border-indigo-500/20 flex items-center gap-1">
                  العملة: {currencyFilter}
                  <button onClick={() => setCurrencyFilter("all")} className="hover:text-red-500"><X className="w-3 h-3" /></button>
                </span>
              )}
              {(dateFrom || dateTo) && (
                <span className="text-xs px-2 py-1 rounded-full bg-primary/10 text-primary border border-indigo-500/20 flex items-center gap-1">
                  التاريخ: {dateFrom || "..."} → {dateTo || "..."}
                  <button onClick={() => { setDateFrom(""); setDateTo(""); }} className="hover:text-red-500"><X className="w-3 h-3" /></button>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Sort quick buttons (visible when list is shown) */}
        {!isLoading && filteredDebts.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-muted-foreground">ترتيب سريع:</span>
            {(Object.entries(sortLabels) as [SortField, string][]).map(([field, label]) => (
              <button
                key={field}
                onClick={() => toggleSort(field)}
                className={`text-xs px-2.5 py-1 rounded-lg border transition-colors ${
                  sortField === field
                    ? "bg-primary/10 text-primary border-indigo-500/30"
                    : "bg-card text-muted-foreground border-border hover:border-indigo-500/30 hover:text-foreground"
                }`}
              >
                {label}
                {sortField === field && (
                  <span className="mr-1">{sortDirection === "asc" ? "↑" : "↓"}</span>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Debts List */}
        {isLoading ? (
          <TableSkeleton rows={5} columns={4} showStats={4} />
        ) : filteredDebts.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">
            <BookOpen className="w-12 h-12 mx-auto mb-3 opacity-30" />
            <p>{searchQuery || statusFilter !== "all" || currencyFilter !== "all" || dateFrom || dateTo ? "لا توجد نتائج مطابقة للبحث" : "لا توجد سجلات ديون"}</p>
            {(searchQuery || statusFilter !== "all" || currencyFilter !== "all" || dateFrom || dateTo) && (
              <Button variant="ghost" size="sm" onClick={clearAllFilters} className="mt-2 text-primary">
                مسح الفلاتر
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {filteredDebts.map((debt: any) => {
              const statusInfo = statusLabels[debt.status] || statusLabels.active;
              const StatusIcon = statusInfo.icon;
              const remaining = parseFloat(debt.remainingAmount) || 0;
              const total = parseFloat(debt.totalAmount) || 0;
              const paid = parseFloat(debt.paidAmount) || 0;
              const progress = total > 0 ? (paid / total) * 100 : 0;

              return (
                <div key={debt.id} className="bg-card border border-border rounded-xl p-4 hover:border-indigo-500/30 transition-colors">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    {/* Customer Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <User className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                        <span className="font-semibold text-foreground truncate">{debt.customerName}</span>
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border ${statusInfo.color}`}>
                          <StatusIcon className="w-3 h-3" />
                          {statusInfo.label}
                        </span>
                        <span className="text-xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                          {debt.currency}
                        </span>
                      </div>
                      {debt.customerPhone && (
                        <div className="flex items-center gap-1 text-sm text-muted-foreground">
                          <Phone className="w-3 h-3" />
                          {debt.customerPhone}
                        </div>
                      )}
                      {debt.description && (
                        <div className="flex items-center gap-1 text-sm text-muted-foreground mt-0.5">
                          <FileText className="w-3 h-3" />
                          {debt.description}
                        </div>
                      )}
                    </div>

                    {/* Amount Info */}
                    <div className="flex flex-col items-end gap-1 min-w-[180px]">
                      <div className="text-sm text-muted-foreground">
                        الإجمالي: <span className="font-medium text-foreground">{formatAmount(total, debt.currency)}</span>
                      </div>
                      <div className="text-sm">
                        المتبقي: <span className="font-bold text-amber-600">{formatAmount(remaining, debt.currency)}</span>
                      </div>
                      {/* Progress bar */}
                      <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden mt-1">
                        <div
                          className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all"
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                      <div className="text-xs text-muted-foreground">
                        المدفوع: {formatAmount(paid, debt.currency)} ({progress.toFixed(0)}%)
                      </div>
                    </div>

                    {/* Actions */}
                    {canEdit && (
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openPayment(debt.id)}
                          className="text-green-600 border-green-600/30 hover:bg-green-500/10"
                          disabled={debt.status === "paid"}
                        >
                          <CreditCard className="w-3.5 h-3.5 ml-1" />
                          دفعة
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => { setSelectedDebtForHistory(debt); setShowPaymentsHistory(true); }}
                          title="سجل الدفعات"
                        >
                          <FileText className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => openEdit(debt)}
                          title="تعديل"
                        >
                          <Edit className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-500 hover:text-red-600"
                          onClick={() => { if (confirm("هل أنت متأكد من حذف هذا السجل وجميع دفعاته؟")) deleteMutation.mutate(debt.id); }}
                          title="حذف"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Add/Edit Debt Dialog */}
        <Dialog open={showAddDialog || !!editingDebt} onOpenChange={(open) => { if (!open) { setShowAddDialog(false); setEditingDebt(null); } }}>
          <DialogContent className="max-w-md" dir="rtl">
            <DialogHeader>
              <DialogTitle>{editingDebt ? "تعديل السجل" : "إضافة دين جديد"}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div>
                <label className="text-sm font-medium mb-1 block">اسم العميل *</label>
                <Input
                  value={formData.customerName}
                  onChange={(e) => setFormData({ ...formData, customerName: e.target.value })}
                  placeholder="اسم العميل"
                />
              </div>
              <div>
                <label className="text-sm font-medium mb-1 block">رقم الهاتف</label>
                <Input
                  value={formData.customerPhone}
                  onChange={(e) => setFormData({ ...formData, customerPhone: e.target.value })}
                  placeholder="رقم الهاتف"
                />
              </div>
              <div>
                <label className="text-sm font-medium mb-1 block">وصف البضاعة</label>
                <Input
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="مثال: iPhone 15 Pro Max أسود"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium mb-1 block">العملة</label>
                  <Select value={formData.currency} onValueChange={(v: "IQD" | "USD") => setFormData({ ...formData, currency: v })}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="IQD">دينار (IQD)</SelectItem>
                      <SelectItem value="USD">دولار (USD)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="text-sm font-medium mb-1 block">المبلغ الإجمالي *</label>
                  <Input
                    type="number"
                    value={formData.totalAmount}
                    onChange={(e) => setFormData({ ...formData, totalAmount: e.target.value })}
                    placeholder="0"
                  />
                </div>
              </div>
              <div>
                <label className="text-sm font-medium mb-1 block">ملاحظات</label>
                <Input
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  placeholder="ملاحظات إضافية"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => { setShowAddDialog(false); setEditingDebt(null); }}>إلغاء</Button>
              <Button onClick={handleSubmit} className="bg-primary hover:bg-primary/90 text-white">
                {editingDebt ? "تحديث" : "إضافة"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Record Payment Dialog */}
        <Dialog open={showPaymentDialog} onOpenChange={setShowPaymentDialog}>
          <DialogContent className="max-w-sm" dir="rtl">
            <DialogHeader>
              <DialogTitle>تسجيل دفعة</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div>
                <label className="text-sm font-medium mb-1 block">المبلغ *</label>
                <Input
                  type="number"
                  value={paymentData.amount}
                  onChange={(e) => setPaymentData({ ...paymentData, amount: e.target.value })}
                  placeholder="0"
                />
              </div>
              <div>
                <label className="text-sm font-medium mb-1 block">تاريخ الدفع</label>
                <Input
                  type="date"
                  value={paymentData.paymentDate}
                  onChange={(e) => setPaymentData({ ...paymentData, paymentDate: e.target.value })}
                />
              </div>
              <div>
                <label className="text-sm font-medium mb-1 block">طريقة الدفع</label>
                <Select value={paymentData.paymentMethod} onValueChange={(v) => setPaymentData({ ...paymentData, paymentMethod: v })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">نقدي</SelectItem>
                    <SelectItem value="transfer">تحويل</SelectItem>
                    <SelectItem value="card">بطاقة</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium mb-1 block">ملاحظات</label>
                <Input
                  value={paymentData.notes}
                  onChange={(e) => setPaymentData({ ...paymentData, notes: e.target.value })}
                  placeholder="ملاحظات"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowPaymentDialog(false)}>إلغاء</Button>
              <Button onClick={handleRecordPayment} className="bg-green-600 hover:bg-green-700 text-white">
                تسجيل الدفعة
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Payment History Dialog - with Edit/Delete */}
        <Dialog open={showPaymentsHistory} onOpenChange={(open) => { if (!open) { setShowPaymentsHistory(false); setEditingPayment(null); } }}>
          <DialogContent className="max-w-2xl" dir="rtl">
            <DialogHeader>
              <DialogTitle>سجل الحساب - {selectedDebtForHistory?.customerName}</DialogTitle>
              <p className="text-sm text-muted-foreground">
                إجمالي الدين: {formatAmount(selectedDebtForHistory?.totalAmount || "0", selectedDebtForHistory?.currency || "IQD")} | 
                المدفوع: {formatAmount(selectedDebtForHistory?.paidAmount || "0", selectedDebtForHistory?.currency || "IQD")} | 
                المتبقي: <span className="font-bold text-red-600">{formatAmount(selectedDebtForHistory?.remainingAmount || "0", selectedDebtForHistory?.currency || "IQD")}</span>
              </p>
            </DialogHeader>
            <Tabs defaultValue="transactions" className="w-full">
              <TabsList className="grid w-full grid-cols-2 h-11">
                <TabsTrigger value="transactions" className="text-sm">المشتريات بالدين ({debtDetail?.transactions?.length || 0})</TabsTrigger>
                <TabsTrigger value="payments" className="text-sm">الدفعات ({paymentHistory.length})</TabsTrigger>
              </TabsList>

              {/* Transactions (Purchases) Tab */}
              <TabsContent value="transactions" className="mt-3">
                <div className="flex justify-between items-center mb-3">
                  <p className="text-xs text-muted-foreground">سجل المشتريات بالدين — كل مرة أخذ شيء بالدين</p>
                  {canEdit && (
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setShowAddTransaction(true)}>
                      <Plus className="w-3 h-3 ml-1" /> إضافة مبلغ
                    </Button>
                  )}
                </div>
                {showAddTransaction && (
                  <div className="p-3 border border-primary/30 rounded-lg bg-primary/5 mb-3 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-xs text-muted-foreground">المبلغ</label>
                        <Input type="number" value={transactionData.amount} onChange={(e) => setTransactionData({...transactionData, amount: e.target.value})} className="h-8 text-sm" placeholder="المبلغ" />
                      </div>
                      <div>
                        <label className="text-xs text-muted-foreground">التاريخ</label>
                        <Input type="date" value={transactionData.transactionDate} onChange={(e) => setTransactionData({...transactionData, transactionDate: e.target.value})} className="h-8 text-sm" />
                      </div>
                    </div>
                    <div>
                      <label className="text-xs text-muted-foreground">الوصف</label>
                      <Input value={transactionData.description} onChange={(e) => setTransactionData({...transactionData, description: e.target.value})} className="h-8 text-sm" placeholder="مثال: ايفون 15 برو" />
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" className="h-7 text-xs" onClick={() => {
                        if (!transactionData.amount) return toast.error("أدخل المبلغ");
                        addTransactionMutation.mutate({ debtId: selectedDebtForHistory.id, amount: parseFloat(transactionData.amount), description: transactionData.description, transactionDate: transactionData.transactionDate, notes: transactionData.notes });
                      }}>حفظ</Button>
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setShowAddTransaction(false)}>إلغاء</Button>
                    </div>
                  </div>
                )}
                <div className="space-y-2 max-h-[350px] overflow-y-auto">
                  {(!debtDetail?.transactions || debtDetail.transactions.length === 0) ? (
                    <p className="text-center text-muted-foreground py-4 text-sm">لا توجد سجلات مشتريات</p>
                  ) : (
                    (() => {
                      let runningTotal = 0;
                      const sorted = [...debtDetail.transactions].sort((a: any, b: any) => new Date(a.transactionDate).getTime() - new Date(b.transactionDate).getTime());
                      return sorted.map((tx: any) => {
                        runningTotal += parseFloat(tx.amount);
                        return (
                          <div key={tx.id} className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-center justify-between">
                            <div>
                              <div className="font-medium text-sm text-red-700">+{formatAmount(tx.amount, selectedDebtForHistory?.currency || "IQD")}</div>
                              <div className="text-xs text-muted-foreground">{tx.transactionDate}</div>
                              {tx.description && <div className="text-xs text-foreground/70 mt-0.5">{tx.description}</div>}
                            </div>
                            <div className="text-left">
                              <div className="text-xs text-muted-foreground">الرصيد التراكمي</div>
                              <div className="font-bold text-sm">{formatAmount(runningTotal.toString(), selectedDebtForHistory?.currency || "IQD")}</div>
                            </div>
                          </div>
                        );
                      });
                    })()
                  )}
                </div>
              </TabsContent>

              {/* Payments Tab */}
              <TabsContent value="payments" className="mt-3">
                <div className="space-y-2 max-h-[350px] overflow-y-auto">
                  {paymentHistory.length === 0 ? (
                    <p className="text-center text-muted-foreground py-4 text-sm">لا توجد دفعات مسجلة</p>
                  ) : (
                    paymentHistory.map((payment: any) => (
                      <div key={payment.id} className="p-3 bg-green-50 border border-green-200 rounded-lg">
                        {editingPayment?.id === payment.id ? (
                          <div className="space-y-2">
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="text-xs text-muted-foreground">المبلغ</label>
                                <Input type="number" value={paymentData.amount} onChange={(e) => setPaymentData({ ...paymentData, amount: e.target.value })} className="h-8 text-sm" />
                              </div>
                              <div>
                                <label className="text-xs text-muted-foreground">التاريخ</label>
                                <Input type="date" value={paymentData.paymentDate} onChange={(e) => setPaymentData({ ...paymentData, paymentDate: e.target.value })} className="h-8 text-sm" />
                              </div>
                            </div>
                            <div className="flex gap-2">
                              <Button size="sm" onClick={handleEditPayment} className="h-7 text-xs">حفظ</Button>
                              <Button size="sm" variant="outline" onClick={() => setEditingPayment(null)} className="h-7 text-xs">إلغاء</Button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between">
                            <div>
                              <div className="font-medium text-sm text-green-700">-{formatAmount(payment.amount, selectedDebtForHistory?.currency || "IQD")}</div>
                              <div className="text-xs text-muted-foreground">{formatDate(payment.paymentDate)}</div>
                              {payment.notes && <div className="text-xs text-muted-foreground mt-0.5">{payment.notes}</div>}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs px-2 py-0.5 rounded-full bg-green-500/10 text-green-600 border border-green-500/20">
                                {payment.paymentMethod === "cash" ? "نقدي" : payment.paymentMethod === "transfer" ? "تحويل" : "بطاقة"}
                              </span>
                              {canEdit && (
                                <>
                                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => openEditPayment(payment)} title="تعديل"><Pencil className="w-3.5 h-3.5" /></Button>
                                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-red-500" onClick={() => handleDeletePayment(payment.id)} title="حذف"><Trash2 className="w-3.5 h-3.5" /></Button>
                                </>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </TabsContent>
            </Tabs>
          </DialogContent>
        </Dialog>
      </div>
    </>
  );
}
