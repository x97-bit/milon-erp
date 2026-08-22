import { formatDate } from "@/lib/formatDate";
/**
 * Installments Page (الأقساط)
 * Professional installment sales management with contract tracking and payment recording
 */
import { useState, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { TableSkeleton } from "@/components/TableSkeleton";
import { Button } from "@/components/ui/button";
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
  CreditCard,
  Plus,
  Trash2,
  Search,
  DollarSign,
  Banknote,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Phone,
  User,
  FileText,
  Calendar,
  X,
  ChevronDown,
  ChevronUp,
  Receipt,
  Ban,
  Eye,
} from "lucide-react";
import { toast } from "sonner";
import { motion, AnimatePresence } from "framer-motion";

const formatAmount = (amount: string | number, currency: string) => {
  const num = typeof amount === "string" ? parseFloat(amount) : amount;
  if (currency === "USD") return `$${num.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
  return `${num.toLocaleString()} IQD`;
};

const statusConfig: Record<string, { label: string; color: string; icon: any; bg: string }> = {
  active: { label: "نشط", color: "text-blue-600", icon: Clock, bg: "bg-primary/10 border-primary/20" },
  completed: { label: "مكتمل", color: "text-green-600", icon: CheckCircle2, bg: "bg-green-500/10 border-green-500/20" },
  overdue: { label: "متأخر", color: "text-red-600", icon: AlertTriangle, bg: "bg-red-500/10 border-red-500/20" },
  cancelled: { label: "ملغي", color: "text-gray-500", icon: Ban, bg: "bg-gray-500/10 border-gray-500/20" },
};

export default function Installments() {
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [showPaymentDialog, setShowPaymentDialog] = useState(false);
  const [showDetailsDialog, setShowDetailsDialog] = useState(false);
  const [selectedInstallmentId, setSelectedInstallmentId] = useState<string>("");
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Form state
  const [formData, setFormData] = useState({
    customerName: "",
    customerPhone: "",
    itemDescription: "",
    currency: "IQD" as "IQD" | "USD",
    totalPrice: "",
    downPayment: "",
    numberOfMonths: "",
    startDate: new Date().toISOString().split("T")[0],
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
  const { data: listData, isLoading, refetch } = trpc.installments.list.useQuery({
    status: statusFilter === "all" ? "all" : statusFilter as any,
    search: searchQuery || undefined,
  });
  const { data: stats } = trpc.installments.stats.useQuery();
  const { data: detailsData, refetch: refetchDetails } = trpc.installments.getById.useQuery(
    { id: selectedInstallmentId },
    { enabled: !!selectedInstallmentId && (showDetailsDialog || showPaymentDialog) }
  );

  // Mutations
  const createMutation = trpc.installments.create.useMutation({
    onSuccess: () => {
      refetch();
      setShowAddDialog(false);
      resetForm();
      toast.success("تم إنشاء عقد التقسيط بنجاح");
    },
    onError: (e: any) => toast.error(e.message),
  });

  const addPaymentMutation = trpc.installments.addPayment.useMutation({
    onSuccess: (result) => {
      refetch();
      refetchDetails();
      setShowPaymentDialog(false);
      resetPaymentForm();
      if (result.newStatus === "completed") {
        toast.success("تم تسجيل الدفعة - العقد مكتمل! 🎉");
      } else {
        toast.success("تم تسجيل الدفعة بنجاح");
      }
    },
    onError: (e: any) => toast.error(e.message),
  });

  const updateStatusMutation = trpc.installments.updateStatus.useMutation({
    onSuccess: () => {
      refetch();
      toast.success("تم تحديث الحالة");
    },
    onError: (e: any) => toast.error(e.message),
  });

  const deleteMutation = trpc.installments.delete.useMutation({
    onSuccess: () => {
      refetch();
      setDeleteConfirmId(null);
      toast.success("تم حذف العقد");
    },
    onError: (e: any) => toast.error(e.message),
  });

  const resetForm = () => setFormData({
    customerName: "", customerPhone: "", itemDescription: "",
    currency: "IQD", totalPrice: "", downPayment: "",
    numberOfMonths: "", startDate: new Date().toISOString().split("T")[0], notes: "",
  });

  const resetPaymentForm = () => setPaymentData({
    amount: "", paymentDate: new Date().toISOString().split("T")[0],
    paymentMethod: "cash", notes: "",
  });

  const handleCreateSubmit = () => {
    if (!formData.customerName || !formData.itemDescription || !formData.totalPrice || !formData.numberOfMonths) {
      toast.error("يرجى ملء جميع الحقول المطلوبة");
      return;
    }
    const totalPrice = parseFloat(formData.totalPrice);
    const downPayment = parseFloat(formData.downPayment || "0");
    if (downPayment >= totalPrice) {
      toast.error("الدفعة الأولى يجب أن تكون أقل من المبلغ الإجمالي");
      return;
    }
    createMutation.mutate({
      customerName: formData.customerName,
      customerPhone: formData.customerPhone || undefined,
      itemDescription: formData.itemDescription,
      currency: formData.currency,
      totalPrice,
      downPayment,
      numberOfMonths: parseInt(formData.numberOfMonths),
      startDate: formData.startDate,
      notes: formData.notes || undefined,
    });
  };

  const handlePaymentSubmit = () => {
    if (!paymentData.amount || parseFloat(paymentData.amount) <= 0) {
      toast.error("يرجى إدخال مبلغ صحيح");
      return;
    }
    addPaymentMutation.mutate({
      installmentId: selectedInstallmentId,
      amount: parseFloat(paymentData.amount),
      paymentDate: paymentData.paymentDate,
      paymentMethod: paymentData.paymentMethod,
      notes: paymentData.notes || undefined,
    });
  };

  // Calculate monthly payment preview
  const monthlyPreview = useMemo(() => {
    const total = parseFloat(formData.totalPrice || "0");
    const down = parseFloat(formData.downPayment || "0");
    const months = parseInt(formData.numberOfMonths || "0");
    if (total > 0 && months > 0 && total > down) {
      return Math.ceil((total - down) / months);
    }
    return 0;
  }, [formData.totalPrice, formData.downPayment, formData.numberOfMonths]);

  const installments = listData?.items || [];

  return (
    <>
      <div className="p-4 md:p-6 max-w-7xl mx-auto">
        {/* Page Header */}
        <div className="mb-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-foreground">الأقساط</h1>
              <p className="text-muted-foreground text-sm mt-1">إدارة عقود البيع بالتقسيط وتتبع الدفعات</p>
            </div>
            <Button
              onClick={() => setShowAddDialog(true)}
              className="btn-primary rounded-xl px-5 h-10 text-[13px] font-semibold shadow-lg"
            >
              <Plus className="w-4 h-4 ml-1.5" />
              عقد جديد
            </Button>
          </div>
        </div>

        {/* Stats Cards */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
          <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                <CreditCard className="w-5 h-5" strokeWidth={1.75} />
              </div>
              <p className="text-sm opacity-90 font-medium">إجمالي العقود</p>
            </div>
            <div className="bg-white/10 rounded-lg p-2.5">
              <p className="text-2xl font-bold">{stats?.totalContracts || 0}</p>
            </div>
          </div>

          <div className="bg-amber-500 text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                <Clock className="w-5 h-5" strokeWidth={1.75} />
              </div>
              <p className="text-sm opacity-90 font-medium">نشطة</p>
            </div>
            <div className="bg-white/10 rounded-lg p-2.5">
              <p className="text-2xl font-bold">{stats?.activeContracts || 0}</p>
            </div>
          </div>

          <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5" strokeWidth={1.75} />
              </div>
              <p className="text-sm opacity-90 font-medium">مكتملة</p>
            </div>
            <div className="bg-white/10 rounded-lg p-2.5">
              <p className="text-2xl font-bold">{stats?.completedContracts || 0}</p>
            </div>
          </div>

          <div className="bg-gradient-to-br from-amber-700 to-amber-900 text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                <AlertTriangle className="w-5 h-5" strokeWidth={1.75} />
              </div>
              <p className="text-sm opacity-90 font-medium">متأخرة</p>
            </div>
            <div className="bg-white/10 rounded-lg p-2.5">
              <p className="text-2xl font-bold">{stats?.overdueContracts || 0}</p>
            </div>
          </div>

          <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                <Banknote className="w-5 h-5" strokeWidth={1.75} />
              </div>
              <p className="text-sm opacity-90 font-medium">المحصّل</p>
            </div>
            <div className="bg-white/10 rounded-lg p-2.5">
              <p className="text-lg font-bold">{(stats?.totalCollected || 0).toLocaleString()}</p>
            </div>
          </div>

          <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                <DollarSign className="w-5 h-5" strokeWidth={1.75} />
              </div>
              <p className="text-sm opacity-90 font-medium">المتبقي</p>
            </div>
            <div className="bg-white/10 rounded-lg p-2.5">
              <p className="text-lg font-bold">{(stats?.totalRemaining || 0).toLocaleString()}</p>
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 mb-6">
          <div className="relative flex-1">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder="بحث بالاسم أو المنتج أو الهاتف..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pr-10 bg-card/80 border-border/50 text-foreground placeholder:text-muted-foreground rounded-xl h-10"
            />
          </div>
          <div className="flex items-center gap-1 bg-card/80 border border-border/50 rounded-xl p-1">
            {[
              { value: "all", label: "الكل" },
              { value: "active", label: "نشط" },
              { value: "overdue", label: "متأخر" },
              { value: "completed", label: "مكتمل" },
              { value: "cancelled", label: "ملغي" },
            ].map((s) => (
              <button
                key={s.value}
                onClick={() => setStatusFilter(s.value)}
                className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all ${
                  statusFilter === s.value
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Installments List */}
        {isLoading ? (
          <TableSkeleton rows={5} columns={5} showStats={6} />
        ) : installments.length === 0 ? (
          <div className="text-center py-20 bg-card/50 rounded-2xl border border-border/30">
            <CreditCard className="w-12 h-12 text-muted-foreground/40 mx-auto mb-3" />
            <p className="text-muted-foreground text-sm">لا توجد عقود أقساط</p>
            <Button onClick={() => setShowAddDialog(true)} variant="outline" className="mt-4 rounded-xl">
              <Plus className="w-4 h-4 ml-1" />
              إنشاء عقد جديد
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <AnimatePresence>
              {installments.map((item: any, index: number) => {
                const status = statusConfig[item.status] || statusConfig.active;
                const StatusIcon = status.icon;
                const progress = item.totalPrice && parseFloat(item.totalPrice) > 0
                  ? ((parseFloat(item.paidAmount || "0") / parseFloat(item.totalPrice)) * 100)
                  : 0;

                return (
                  <div
                    key={item.id}
                    className="bg-card/80 backdrop-blur-sm border border-border/50 rounded-xl p-4 hover:border-border transition-all"
                  >
                    <div className="flex flex-col md:flex-row md:items-center gap-4">
                      {/* Customer Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <User className="w-4 h-4 text-muted-foreground" />
                          <span className="font-semibold text-foreground text-sm truncate">{item.customerName}</span>
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${status.bg} ${status.color}`}>
                            <StatusIcon className="w-3 h-3" />
                            {status.label}
                          </span>
                        </div>
                        <p className="text-muted-foreground text-xs truncate">{item.itemDescription}</p>
                        {item.customerPhone && (
                          <div className="flex items-center gap-1 mt-1">
                            <Phone className="w-3 h-3 text-muted-foreground" />
                            <span className="text-muted-foreground text-[11px]">{item.customerPhone}</span>
                          </div>
                        )}
                      </div>

                      {/* Financial Info */}
                      <div className="flex items-center gap-6">
                        <div className="text-center">
                          <p className="text-[10px] text-muted-foreground">الإجمالي</p>
                          <p className="text-sm font-bold text-foreground">
                            {formatAmount(item.totalPrice, item.currency)}
                          </p>
                        </div>
                        <div className="text-center">
                          <p className="text-[10px] text-muted-foreground">المدفوع</p>
                          <p className="text-sm font-bold text-green-600">
                            {formatAmount(item.paidAmount || "0", item.currency)}
                          </p>
                        </div>
                        <div className="text-center">
                          <p className="text-[10px] text-muted-foreground">المتبقي</p>
                          <p className="text-sm font-bold text-amber-600">
                            {formatAmount(item.remainingAmount || "0", item.currency)}
                          </p>
                        </div>
                        <div className="text-center">
                          <p className="text-[10px] text-muted-foreground">القسط الشهري</p>
                          <p className="text-sm font-bold text-foreground">
                            {formatAmount(item.monthlyPayment || "0", item.currency)}
                          </p>
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="rounded-lg h-8 text-[11px]"
                          onClick={() => {
                            setSelectedInstallmentId(item.id);
                            setShowDetailsDialog(true);
                          }}
                        >
                          <Eye className="w-3.5 h-3.5 ml-1" />
                          التفاصيل
                        </Button>
                        {item.status === "active" || item.status === "overdue" ? (
                          <Button
                            size="sm"
                            className="rounded-lg h-8 text-[11px] bg-green-600 hover:bg-green-700 text-white"
                            onClick={() => {
                              setSelectedInstallmentId(item.id);
                              setPaymentData(prev => ({
                                ...prev,
                                amount: item.monthlyPayment || "",
                              }));
                              setShowPaymentDialog(true);
                            }}
                          >
                            <Receipt className="w-3.5 h-3.5 ml-1" />
                            تسجيل دفعة
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="rounded-lg h-8 w-8 p-0 text-red-500 hover:text-red-600 hover:bg-red-500/10"
                          onClick={() => setDeleteConfirmId(item.id)}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="mt-3">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] text-muted-foreground">
                          {item.paidMonths || 0} من {item.numberOfMonths} شهر
                        </span>
                        <span className="text-[10px] text-muted-foreground">{Math.round(progress)}%</span>
                      </div>
                      <div className="w-full h-1.5 bg-muted/50 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            progress >= 100 ? "bg-green-500" : progress > 50 ? "bg-primary" : "bg-amber-500"
                          }`}
                          style={{ width: `${Math.min(progress, 100)}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </AnimatePresence>
          </div>
        )}

        {/* Create Contract Dialog */}
        <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
          <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="text-right">عقد تقسيط جديد</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[12px] text-muted-foreground mb-1 block">اسم العميل *</label>
                  <Input
                    value={formData.customerName}
                    onChange={(e) => setFormData(prev => ({ ...prev, customerName: e.target.value }))}
                    placeholder="اسم العميل"
                    className="h-9 text-sm"
                  />
                </div>
                <div>
                  <label className="text-[12px] text-muted-foreground mb-1 block">رقم الهاتف</label>
                  <Input
                    value={formData.customerPhone}
                    onChange={(e) => setFormData(prev => ({ ...prev, customerPhone: e.target.value }))}
                    placeholder="07xxxxxxxxx"
                    className="h-9 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="text-[12px] text-muted-foreground mb-1 block">وصف المنتج/الخدمة *</label>
                <Input
                  value={formData.itemDescription}
                  onChange={(e) => setFormData(prev => ({ ...prev, itemDescription: e.target.value }))}
                  placeholder="مثال: iPhone 15 Pro Max 256GB"
                  className="h-9 text-sm"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-[12px] text-muted-foreground mb-1 block">العملة</label>
                  <Select value={formData.currency} onValueChange={(v: any) => setFormData(prev => ({ ...prev, currency: v }))}>
                    <SelectTrigger className="h-9 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="IQD">دينار عراقي</SelectItem>
                      <SelectItem value="USD">دولار أمريكي</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="text-[12px] text-muted-foreground mb-1 block">المبلغ الإجمالي *</label>
                  <Input
                    type="number"
                    value={formData.totalPrice}
                    onChange={(e) => setFormData(prev => ({ ...prev, totalPrice: e.target.value }))}
                    placeholder="0"
                    className="h-9 text-sm"
                  />
                </div>
                <div>
                  <label className="text-[12px] text-muted-foreground mb-1 block">الدفعة الأولى</label>
                  <Input
                    type="number"
                    value={formData.downPayment}
                    onChange={(e) => setFormData(prev => ({ ...prev, downPayment: e.target.value }))}
                    placeholder="0"
                    className="h-9 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[12px] text-muted-foreground mb-1 block">عدد الأشهر *</label>
                  <Input
                    type="number"
                    value={formData.numberOfMonths}
                    onChange={(e) => setFormData(prev => ({ ...prev, numberOfMonths: e.target.value }))}
                    placeholder="12"
                    min="1"
                    className="h-9 text-sm"
                  />
                </div>
                <div>
                  <label className="text-[12px] text-muted-foreground mb-1 block">تاريخ البدء</label>
                  <Input
                    type="date"
                    value={formData.startDate}
                    onChange={(e) => setFormData(prev => ({ ...prev, startDate: e.target.value }))}
                    className="h-9 text-sm"
                  />
                </div>
              </div>

              {/* Monthly Payment Preview */}
              {monthlyPreview > 0 && (
                <div className="bg-primary/5 border border-primary/20 rounded-xl p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">القسط الشهري المتوقع:</span>
                    <span className="text-lg font-bold text-primary">
                      {formatAmount(monthlyPreview, formData.currency)}
                    </span>
                  </div>
                </div>
              )}

              <div>
                <label className="text-[12px] text-muted-foreground mb-1 block">ملاحظات</label>
                <Input
                  value={formData.notes}
                  onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
                  placeholder="ملاحظات إضافية..."
                  className="h-9 text-sm"
                />
              </div>
            </div>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setShowAddDialog(false)} className="rounded-xl">
                إلغاء
              </Button>
              <Button
                onClick={handleCreateSubmit}
                disabled={createMutation.isPending}
                className="rounded-xl bg-primary hover:bg-primary/90"
              >
                {createMutation.isPending ? "جاري الإنشاء..." : "إنشاء العقد"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Record Payment Dialog */}
        <Dialog open={showPaymentDialog} onOpenChange={setShowPaymentDialog}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle className="text-right">تسجيل دفعة</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              {detailsData?.installment && (
                <div className="bg-muted/30 rounded-xl p-3 text-sm">
                  <p className="font-medium text-foreground">{detailsData.installment.customerName}</p>
                  <p className="text-muted-foreground text-xs mt-1">
                    المتبقي: {formatAmount(detailsData.installment.remainingAmount || "0", detailsData.installment.currency)}
                  </p>
                </div>
              )}
              <div>
                <label className="text-[12px] text-muted-foreground mb-1 block">المبلغ *</label>
                <Input
                  type="number"
                  value={paymentData.amount}
                  onChange={(e) => setPaymentData(prev => ({ ...prev, amount: e.target.value }))}
                  placeholder="0"
                  className="h-9 text-sm"
                />
              </div>
              <div>
                <label className="text-[12px] text-muted-foreground mb-1 block">تاريخ الدفع</label>
                <Input
                  type="date"
                  value={paymentData.paymentDate}
                  onChange={(e) => setPaymentData(prev => ({ ...prev, paymentDate: e.target.value }))}
                  className="h-9 text-sm"
                />
              </div>
              <div>
                <label className="text-[12px] text-muted-foreground mb-1 block">طريقة الدفع</label>
                <Select value={paymentData.paymentMethod} onValueChange={(v) => setPaymentData(prev => ({ ...prev, paymentMethod: v }))}>
                  <SelectTrigger className="h-9 text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">نقداً</SelectItem>
                    <SelectItem value="transfer">تحويل</SelectItem>
                    <SelectItem value="card">بطاقة</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-[12px] text-muted-foreground mb-1 block">ملاحظات</label>
                <Input
                  value={paymentData.notes}
                  onChange={(e) => setPaymentData(prev => ({ ...prev, notes: e.target.value }))}
                  placeholder="ملاحظات..."
                  className="h-9 text-sm"
                />
              </div>
            </div>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setShowPaymentDialog(false)} className="rounded-xl">
                إلغاء
              </Button>
              <Button
                onClick={handlePaymentSubmit}
                disabled={addPaymentMutation.isPending}
                className="rounded-xl bg-green-600 hover:bg-green-700 text-white"
              >
                {addPaymentMutation.isPending ? "جاري التسجيل..." : "تسجيل الدفعة"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Contract Details Dialog */}
        <Dialog open={showDetailsDialog} onOpenChange={setShowDetailsDialog}>
          <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="text-right">تفاصيل العقد</DialogTitle>
            </DialogHeader>
            {detailsData?.installment && (
              <div className="space-y-4 py-2">
                {/* Contract Summary */}
                <div className="bg-muted/30 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">العميل</span>
                    <span className="font-semibold text-foreground">{detailsData.installment.customerName}</span>
                  </div>
                  {detailsData.installment.customerPhone && (
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">الهاتف</span>
                      <span className="text-foreground">{detailsData.installment.customerPhone}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">المنتج</span>
                    <span className="text-foreground">{detailsData.installment.itemDescription}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">تاريخ البدء</span>
                    <span className="text-foreground">{detailsData.installment.startDate}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">القسط التالي</span>
                    <span className="text-foreground">{detailsData.installment.nextPaymentDate || "—"}</span>
                  </div>
                  <hr className="border-border/50" />
                  <div className="grid grid-cols-2 gap-3">
                    <div className="text-center p-2 bg-background/50 rounded-lg">
                      <p className="text-[10px] text-muted-foreground">الإجمالي</p>
                      <p className="font-bold text-foreground">{formatAmount(detailsData.installment.totalPrice, detailsData.installment.currency)}</p>
                    </div>
                    <div className="text-center p-2 bg-background/50 rounded-lg">
                      <p className="text-[10px] text-muted-foreground">الدفعة الأولى</p>
                      <p className="font-bold text-foreground">{formatAmount(detailsData.installment.downPayment || "0", detailsData.installment.currency)}</p>
                    </div>
                    <div className="text-center p-2 bg-green-500/10 rounded-lg">
                      <p className="text-[10px] text-muted-foreground">المدفوع</p>
                      <p className="font-bold text-green-600">{formatAmount(detailsData.installment.paidAmount || "0", detailsData.installment.currency)}</p>
                    </div>
                    <div className="text-center p-2 bg-amber-500/10 rounded-lg">
                      <p className="text-[10px] text-muted-foreground">المتبقي</p>
                      <p className="font-bold text-amber-600">{formatAmount(detailsData.installment.remainingAmount || "0", detailsData.installment.currency)}</p>
                    </div>
                  </div>
                </div>

                {/* Status Actions */}
                {(detailsData.installment.status === "active") && (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="rounded-lg text-[11px] text-red-600 border-red-200 hover:bg-red-50"
                      onClick={() => {
                        updateStatusMutation.mutate({ id: detailsData.installment.id, status: "overdue" });
                      }}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 ml-1" />
                      تحديد كمتأخر
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="rounded-lg text-[11px] text-gray-600 border-gray-200 hover:bg-gray-50"
                      onClick={() => {
                        updateStatusMutation.mutate({ id: detailsData.installment.id, status: "cancelled" });
                      }}
                    >
                      <Ban className="w-3.5 h-3.5 ml-1" />
                      إلغاء العقد
                    </Button>
                  </div>
                )}

                {/* Payments History */}
                <div>
                  <h3 className="text-sm font-semibold text-foreground mb-3">سجل الدفعات</h3>
                  {detailsData.payments && detailsData.payments.length > 0 ? (
                    <div className="space-y-2">
                      {detailsData.payments.map((payment: any, idx: number) => (
                        <div key={payment.id} className="flex items-center justify-between p-2.5 bg-background/50 border border-border/30 rounded-lg">
                          <div className="flex items-center gap-2">
                            <div className="w-6 h-6 rounded-full bg-green-500/10 flex items-center justify-center">
                              <CheckCircle2 className="w-3.5 h-3.5 text-green-600" />
                            </div>
                            <div>
                              <p className="text-xs font-medium text-foreground">
                                {payment.monthNumber === 0 ? "دفعة أولى" : `الشهر ${payment.monthNumber}`}
                              </p>
                              <p className="text-[10px] text-muted-foreground">{formatDate(payment.paymentDate)}</p>
                            </div>
                          </div>
                          <span className="text-sm font-bold text-green-600">
                            {formatAmount(payment.amount, detailsData.installment.currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-center text-muted-foreground text-xs py-4">لا توجد دفعات مسجلة</p>
                  )}
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Delete Confirmation Dialog */}
        <Dialog open={!!deleteConfirmId} onOpenChange={() => setDeleteConfirmId(null)}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle className="text-right text-red-600">تأكيد الحذف</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground text-right py-2">
              هل أنت متأكد من حذف هذا العقد؟ سيتم حذف جميع الدفعات المرتبطة به.
            </p>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setDeleteConfirmId(null)} className="rounded-xl">
                إلغاء
              </Button>
              <Button
                onClick={() => deleteConfirmId && deleteMutation.mutate({ id: deleteConfirmId })}
                disabled={deleteMutation.isPending}
                className="rounded-xl bg-red-600 hover:bg-red-700 text-white"
              >
                {deleteMutation.isPending ? "جاري الحذف..." : "حذف"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </>
  );
}
