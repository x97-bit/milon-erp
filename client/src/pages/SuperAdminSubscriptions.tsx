/**
 * Super Admin - Subscriptions Management
 * Single plan: 50,000 IQD/year
 * Features: Create, Freeze, Unfreeze, Delete subscriptions
 */
import { useState, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { motion, AnimatePresence } from "framer-motion";
import {
  CreditCard,
  Plus,
  Search,
  Snowflake,
  Trash2,
  PlayCircle,
  Calendar,
  Clock,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  PauseCircle,
  Crown,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";

const PLAN_PRICE = "50,000";
const PLAN_CURRENCY = "IQD";
const PLAN_DURATION = "سنة واحدة";

const STATUS_CONFIG = {
  active: {
    label: "نشط",
    icon: CheckCircle2,
    color: "text-primary",
    bgColor: "bg-primary/10",
    borderColor: "border-primary/20",
  },
  suspended: {
    label: "مجمّد",
    icon: PauseCircle,
    color: "text-amber-500",
    bgColor: "bg-amber-500/10",
    borderColor: "border-amber-500/20",
  },
  cancelled: {
    label: "محذوف",
    icon: XCircle,
    color: "text-red-500",
    bgColor: "bg-red-500/10",
    borderColor: "border-red-500/20",
  },
  expired: {
    label: "منتهي",
    icon: Clock,
    color: "text-muted-foreground",
    bgColor: "bg-muted/50",
    borderColor: "border-border",
  },
};

export default function SuperAdminSubscriptions() {
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [freezeDialog, setFreezeDialog] = useState<{ id: string; storeName: string } | null>(null);
  const [deleteDialog, setDeleteDialog] = useState<{ id: string; storeName: string } | null>(null);
  const [freezeReason, setFreezeReason] = useState("");
  const [deleteReason, setDeleteReason] = useState("");
  const [formStoreId, setFormStoreId] = useState("");

  const { data, isLoading, refetch } = trpc.superAdmin.listSubscriptions.useQuery({
    status: statusFilter || undefined,
    page: 1,
    limit: 100,
  });

  const { data: storesData } = trpc.superAdmin.listStores.useQuery({ limit: 100 });

  const createSub = trpc.superAdmin.createSubscription.useMutation({
    onSuccess: () => {
      refetch();
      setShowCreate(false);
      setFormStoreId("");
      toast.success("تم إنشاء الاشتراك بنجاح");
    },
    onError: (err) => toast.error(err.message),
  });

  const freezeSub = trpc.superAdmin.freezeSubscription.useMutation({
    onSuccess: () => {
      refetch();
      setFreezeDialog(null);
      setFreezeReason("");
      toast.success("تم تجميد الاشتراك");
    },
    onError: (err) => toast.error(err.message),
  });

  const unfreezeSub = trpc.superAdmin.unfreezeSubscription.useMutation({
    onSuccess: () => {
      refetch();
      toast.success("تم إلغاء تجميد الاشتراك");
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteSub = trpc.superAdmin.deleteSubscription.useMutation({
    onSuccess: () => {
      refetch();
      setDeleteDialog(null);
      setDeleteReason("");
      toast.success("تم حذف الاشتراك");
    },
    onError: (err) => toast.error(err.message),
  });

  const handleCreate = () => {
    if (!formStoreId) {
      toast.error("يرجى اختيار المتجر");
      return;
    }
    const oneYearLater = new Date();
    oneYearLater.setFullYear(oneYearLater.getFullYear() + 1);
    createSub.mutate({
      storeId: formStoreId,
      plan: "pro",
      status: "active",
      amount: "50000",
      currency: "IQD",
      endDate: oneYearLater.toISOString(),
      notes: `اشتراك سنوي - ${PLAN_PRICE} ${PLAN_CURRENCY}`,
    });
  };

  // Filter subscriptions by search
  const filteredSubscriptions = useMemo(() => {
    if (!data?.subscriptions) return [];
    if (!searchQuery) return data.subscriptions;
    const q = searchQuery.toLowerCase();
    return data.subscriptions.filter(
      (sub: any) =>
        sub.storeName?.toLowerCase().includes(q) ||
        sub.storeId?.toLowerCase().includes(q)
    );
  }, [data?.subscriptions, searchQuery]);

  // Stats
  const stats = useMemo(() => {
    const all = data?.subscriptions || [];
    return {
      total: all.length,
      active: all.filter((s: any) => s.status === "active").length,
      frozen: all.filter((s: any) => s.status === "suspended").length,
      cancelled: all.filter((s: any) => s.status === "cancelled").length,
    };
  }, [data?.subscriptions]);

  const getRemainingDays = (endDate: string | null) => {
    if (!endDate) return null;
    const end = new Date(endDate);
    const now = new Date();
    const diff = end.getTime() - now.getTime();
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  };

  // Get stores that don't have active subscriptions
  const availableStores = useMemo(() => {
    if (!storesData?.stores || !data?.subscriptions) return storesData?.stores || [];
    const activeSubStoreIds = new Set(
      data.subscriptions
        .filter((s: any) => s.status === "active" || s.status === "suspended")
        .map((s: any) => s.storeId)
    );
    return storesData.stores.filter((store: any) => !activeSubStoreIds.has(store.id));
  }, [storesData?.stores, data?.subscriptions]);

  return (
    <>
      {/* Header */}
      <div className="flex items-center justify-between mb-8" dir="rtl">
        <div>
          <h1 className="text-foreground text-2xl font-bold flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-400 flex items-center justify-center shadow-lg shadow-amber-500/20">
              <Crown className="w-5 h-5 text-white" />
            </div>
            إدارة الاشتراكات
          </h1>
          <p className="text-muted-foreground text-sm mt-2">
            خطة واحدة: {PLAN_PRICE} {PLAN_CURRENCY} / {PLAN_DURATION}
          </p>
        </div>
        <Button
          onClick={() => setShowCreate(true)}
          className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white rounded-xl h-11 px-5 text-sm font-medium shadow-lg shadow-amber-500/20 transition-all hover:shadow-amber-500/30"
        >
          <Plus className="w-4 h-4 ml-2" />
          اشتراك جديد
        </Button>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8" dir="rtl">
        <div className="bg-card border border-border/50 rounded-2xl p-4 hover:border-primary/30 transition-colors">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center">
              <CreditCard className="w-4 h-4 text-primary" />
            </div>
            <div>
              <p className="text-2xl font-bold text-foreground">{stats.total}</p>
              <p className="text-xs text-muted-foreground">إجمالي</p>
            </div>
          </div>
        </div>

        <div className="bg-card border border-border/50 rounded-2xl p-4 hover:border-primary/30 transition-colors">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4 text-primary" />
            </div>
            <div>
              <p className="text-2xl font-bold text-foreground">{stats.active}</p>
              <p className="text-xs text-muted-foreground">نشط</p>
            </div>
          </div>
        </div>

        <div className="bg-card border border-border/50 rounded-2xl p-4 hover:border-amber-500/30 transition-colors">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-amber-500/10 flex items-center justify-center">
              <Snowflake className="w-4 h-4 text-amber-500" />
            </div>
            <div>
              <p className="text-2xl font-bold text-foreground">{stats.frozen}</p>
              <p className="text-xs text-muted-foreground">مجمّد</p>
            </div>
          </div>
        </div>

        <div className="bg-card border border-border/50 rounded-2xl p-4 hover:border-red-500/30 transition-colors">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-red-500/10 flex items-center justify-center">
              <XCircle className="w-4 h-4 text-red-500" />
            </div>
            <div>
              <p className="text-2xl font-bold text-foreground">{stats.cancelled}</p>
              <p className="text-xs text-muted-foreground">محذوف</p>
            </div>
          </div>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="flex items-center gap-3 mb-6" dir="rtl">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث بالمتجر..."
            className="pr-10 bg-card border-border/50 rounded-xl h-10 text-foreground placeholder:text-muted-foreground"
          />
        </div>
        <Select value={statusFilter || "all"} onValueChange={(v) => setStatusFilter(v === "all" ? "" : v)}>
          <SelectTrigger className="w-40 bg-card border-border/50 text-foreground rounded-xl h-10">
            <SelectValue placeholder="كل الحالات" />
          </SelectTrigger>
          <SelectContent className="bg-card border-border/50">
            <SelectItem value="all" className="text-foreground">كل الحالات</SelectItem>
            <SelectItem value="active" className="text-foreground">نشط</SelectItem>
            <SelectItem value="suspended" className="text-foreground">مجمّد</SelectItem>
            <SelectItem value="cancelled" className="text-foreground">محذوف</SelectItem>
            <SelectItem value="expired" className="text-foreground">منتهي</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Subscriptions List */}
      <div className="space-y-3" dir="rtl">
        {isLoading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="bg-card border border-border/50 rounded-2xl p-5 animate-pulse">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-xl bg-muted" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 bg-muted rounded w-1/3" />
                  <div className="h-3 bg-muted rounded w-1/4" />
                </div>
              </div>
            </div>
          ))
        ) : filteredSubscriptions.length === 0 ? (
          <div className="text-center py-16">
            <CreditCard className="w-12 h-12 mx-auto mb-3 text-muted-foreground/30" />
            <p className="text-muted-foreground text-sm">لا توجد اشتراكات</p>
          </div>
        ) : (
          <>
            {filteredSubscriptions.map((sub: any, index: number) => {
              const statusConf = STATUS_CONFIG[sub.status as keyof typeof STATUS_CONFIG] || STATUS_CONFIG.active;
              const StatusIcon = statusConf.icon;
              const remainingDays = getRemainingDays(sub.endDate);
              const isExpiringSoon = remainingDays !== null && remainingDays <= 30 && remainingDays > 0;
              const isExpired = remainingDays !== null && remainingDays <= 0;

              return (
                <div
                  key={sub.id}
                  className={`bg-card border ${statusConf.borderColor} rounded-2xl p-5 hover:shadow-md transition-all group`}
                >
                  <div className="flex items-center justify-between">
                    {/* Store Info */}
                    <div className="flex items-center gap-4">
                      <div className={`w-12 h-12 rounded-xl ${statusConf.bgColor} flex items-center justify-center`}>
                        <StatusIcon className={`w-6 h-6 ${statusConf.color}`} />
                      </div>
                      <div>
                        <h3 className="text-foreground font-semibold text-[15px]">{sub.storeName}</h3>
                        <div className="flex items-center gap-3 mt-1">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${statusConf.bgColor} ${statusConf.color}`}>
                            <StatusIcon className="w-3 h-3" />
                            {statusConf.label}
                          </span>
                          <span className="text-muted-foreground text-[12px]">
                            {PLAN_PRICE} {PLAN_CURRENCY} / سنة
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Dates & Actions */}
                    <div className="flex items-center gap-6">
                      {/* Date Info */}
                      <div className="text-left hidden md:block">
                        <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
                          <Calendar className="w-3.5 h-3.5" />
                          <span>
                            {sub.startDate
                              ? new Date(sub.startDate).toLocaleDateString("ar-IQ")
                              : "—"}
                          </span>
                          <span className="text-muted-foreground/50">→</span>
                          <span>
                            {sub.endDate
                              ? new Date(sub.endDate).toLocaleDateString("ar-IQ")
                              : "غير محدد"}
                          </span>
                        </div>
                        {remainingDays !== null && sub.status === "active" && (
                          <div className={`flex items-center gap-1.5 mt-1 text-[11px] ${
                            isExpired ? "text-red-500" : isExpiringSoon ? "text-amber-500" : "text-primary"
                          }`}>
                            <Clock className="w-3 h-3" />
                            {isExpired ? (
                              <span>منتهي منذ {Math.abs(remainingDays)} يوم</span>
                            ) : (
                              <span>متبقي {remainingDays} يوم</span>
                            )}
                            {isExpiringSoon && <AlertTriangle className="w-3 h-3" />}
                          </div>
                        )}
                      </div>

                      {/* Action Buttons */}
                      <div className="flex items-center gap-2 opacity-70 group-hover:opacity-100 transition-opacity">
                        {sub.status === "active" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setFreezeDialog({ id: sub.id, storeName: sub.storeName })}
                            className="text-amber-500 hover:text-amber-600 hover:bg-amber-500/10 h-9 w-9 p-0 rounded-xl"
                            title="تجميد"
                          >
                            <Snowflake className="w-4 h-4" />
                          </Button>
                        )}
                        {sub.status === "suspended" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => unfreezeSub.mutate({ id: sub.id })}
                            className="text-primary hover:text-primary hover:bg-primary/10 h-9 w-9 p-0 rounded-xl"
                            title="إلغاء التجميد"
                          >
                            <PlayCircle className="w-4 h-4" />
                          </Button>
                        )}
                        {sub.status !== "cancelled" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteDialog({ id: sub.id, storeName: sub.storeName })}
                            className="text-red-500 hover:text-red-600 hover:bg-red-500/10 h-9 w-9 p-0 rounded-xl"
                            title="حذف"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Notes */}
                  {sub.notes && sub.status !== "active" && (
                    <div className="mt-3 pt-3 border-t border-border/30">
                      <p className="text-muted-foreground text-[12px]">
                        <span className="font-medium">ملاحظة:</span> {sub.notes}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}
      </div>

      {/* Create Subscription Dialog */}
      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="bg-card border-border/50 text-foreground max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-foreground text-lg">إنشاء اشتراك جديد</DialogTitle>
            <DialogDescription className="text-muted-foreground text-sm">
              خطة سنوية: {PLAN_PRICE} {PLAN_CURRENCY} / {PLAN_DURATION}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-5 pt-3">
            {/* Plan Summary */}
            <div className="bg-gradient-to-br from-amber-500/10 to-orange-500/10 border border-amber-500/20 rounded-xl p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-amber-500 to-orange-400 flex items-center justify-center">
                  <Crown className="w-5 h-5 text-white" />
                </div>
                <div>
                  <p className="text-foreground font-semibold">الخطة السنوية</p>
                  <p className="text-muted-foreground text-sm">{PLAN_PRICE} {PLAN_CURRENCY} - صلاحية سنة كاملة</p>
                </div>
              </div>
            </div>

            {/* Store Selection */}
            <div>
              <p className="text-muted-foreground text-[13px] mb-2 font-medium">اختر المتجر</p>
              <Select value={formStoreId} onValueChange={setFormStoreId}>
                <SelectTrigger className="bg-muted/50 border-border/50 text-foreground rounded-xl h-11">
                  <SelectValue placeholder="اختر المتجر..." />
                </SelectTrigger>
                <SelectContent className="bg-card border-border/50 max-h-60">
                  {availableStores?.length === 0 ? (
                    <div className="px-3 py-2 text-muted-foreground text-sm">جميع المتاجر لديها اشتراكات فعالة</div>
                  ) : (
                    availableStores?.map((store: any) => (
                      <SelectItem key={store.id} value={store.id} className="text-foreground">
                        {store.name}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>

            <Button
              onClick={handleCreate}
              disabled={createSub.isPending || !formStoreId}
              className="w-full bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white rounded-xl h-11 font-medium"
            >
              {createSub.isPending ? "جاري الإنشاء..." : "إنشاء الاشتراك"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Freeze Dialog */}
      <Dialog open={!!freezeDialog} onOpenChange={() => setFreezeDialog(null)}>
        <DialogContent className="bg-card border-border/50 text-foreground max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-foreground text-lg flex items-center gap-2">
              <Snowflake className="w-5 h-5 text-amber-500" />
              تجميد الاشتراك
            </DialogTitle>
            <DialogDescription className="text-muted-foreground text-sm">
              سيتم تجميد اشتراك <span className="text-foreground font-medium">{freezeDialog?.storeName}</span> وإيقاف وصولهم للنظام
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-3">
            <div>
              <p className="text-muted-foreground text-[13px] mb-2 font-medium">سبب التجميد (اختياري)</p>
              <Input
                value={freezeReason}
                onChange={(e) => setFreezeReason(e.target.value)}
                placeholder="مثال: عدم دفع الاشتراك..."
                className="bg-muted/50 border-border/50 text-foreground rounded-xl h-11"
              />
            </div>
            <div className="flex gap-3">
              <Button
                onClick={() => setFreezeDialog(null)}
                variant="outline"
                className="flex-1 rounded-xl h-11 border-border/50"
              >
                إلغاء
              </Button>
              <Button
                onClick={() => {
                  if (freezeDialog) {
                    freezeSub.mutate({ id: freezeDialog.id, reason: freezeReason || undefined });
                  }
                }}
                disabled={freezeSub.isPending}
                className="flex-1 bg-amber-500 hover:bg-amber-600 text-white rounded-xl h-11"
              >
                {freezeSub.isPending ? "جاري التجميد..." : "تأكيد التجميد"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Dialog */}
      <Dialog open={!!deleteDialog} onOpenChange={() => setDeleteDialog(null)}>
        <DialogContent className="bg-card border-border/50 text-foreground max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-foreground text-lg flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-500" />
              حذف الاشتراك
            </DialogTitle>
            <DialogDescription className="text-muted-foreground text-sm">
              سيتم حذف اشتراك <span className="text-foreground font-medium">{deleteDialog?.storeName}</span> نهائياً وإيقاف وصولهم للنظام
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-3">
            <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3">
              <p className="text-red-500 text-[13px] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                هذا الإجراء لا يمكن التراجع عنه
              </p>
            </div>
            <div>
              <p className="text-muted-foreground text-[13px] mb-2 font-medium">سبب الحذف (اختياري)</p>
              <Input
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="مثال: طلب إلغاء من العميل..."
                className="bg-muted/50 border-border/50 text-foreground rounded-xl h-11"
              />
            </div>
            <div className="flex gap-3">
              <Button
                onClick={() => setDeleteDialog(null)}
                variant="outline"
                className="flex-1 rounded-xl h-11 border-border/50"
              >
                إلغاء
              </Button>
              <Button
                onClick={() => {
                  if (deleteDialog) {
                    deleteSub.mutate({ id: deleteDialog.id, reason: deleteReason || undefined });
                  }
                }}
                disabled={deleteSub.isPending}
                className="flex-1 bg-red-500 hover:bg-red-600 text-white rounded-xl h-11"
              >
                {deleteSub.isPending ? "جاري الحذف..." : "تأكيد الحذف"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
