/**
 * Super Admin - Unified Store Management
 * Single professional page combining stores, subscriptions, and users
 */
import { useState, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { motion, AnimatePresence } from "framer-motion";
import {
  Search,
  Store,
  Users,
  CreditCard,
  Plus,
  Pencil,
  Trash2,
  Eye,
  Key,
  Save,
  X,
  ToggleLeft,
  ToggleRight,
  UserPlus,
  Shield,
  ShieldCheck,
  User,
  Snowflake,
  PlayCircle,
  CheckCircle2,
  PauseCircle,
  XCircle,
  Clock,
  Calendar,
  AlertTriangle,
  Crown,
  Building2,
  CalendarPlus,
  CalendarMinus,
  CalendarClock,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Package,
  Truck,
  BarChart3,
  ShoppingBag,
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
import { Checkbox } from "@/components/ui/checkbox";
import { StoreCombobox } from "@/components/StoreCombobox";
import { RoleSelector } from "@/components/RoleSelector";

// ===== CONSTANTS =====
const PLAN_PRICE = "50,000";
const PLAN_CURRENCY = "IQD";
const PLAN_DURATION = "سنة واحدة";

const STATUS_CONFIG: Record<string, any> = {
  active: { label: "نشط", icon: CheckCircle2, color: "text-primary", bgColor: "bg-primary/10", borderColor: "border-primary/20" },
  suspended: { label: "مجمّد", icon: PauseCircle, color: "text-amber-500", bgColor: "bg-amber-500/10", borderColor: "border-amber-500/20" },
  cancelled: { label: "محذوف", icon: XCircle, color: "text-red-500", bgColor: "bg-red-500/10", borderColor: "border-red-500/20" },
  expired: { label: "منتهي", icon: Clock, color: "text-muted-foreground", bgColor: "bg-muted/50", borderColor: "border-border" },
};

// ===== INTERFACES =====
interface StoreFormData {
  name: string;
  slug: string;
  ownerOpenId: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  country: string;
  currency: string;
  secondaryCurrency: string;
  exchangeRate: string;
  taxNumber: string;
}

interface UserFormData {
  username: string;
  password: string;
  displayName: string;
  role: "admin" | "store_admin" | "user";
  storeId: string;
  email: string;
  isActive: boolean;
}

const emptyStoreForm: StoreFormData = {
  name: "", slug: "", ownerOpenId: "", phone: "", email: "",
  address: "", city: "", country: "", currency: "IQD",
  secondaryCurrency: "USD", exchangeRate: "1480", taxNumber: "",
};

const emptyUserForm: UserFormData = {
  username: "", password: "", displayName: "", role: "user",
  storeId: "", email: "", isActive: true,
};

export default function SuperAdminManagement() {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [expandedStoreId, setExpandedStoreId] = useState<string | null>(null);
  const [showCreateStore, setShowCreateStore] = useState(false);
  const [editingStore, setEditingStore] = useState<any | null>(null);
  const [storeFormData, setStoreFormData] = useState<StoreFormData>(emptyStoreForm);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  // Bulk selection
  const [selectedStoreIds, setSelectedStoreIds] = useState<string[]>([]);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  // User management
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [editingUser, setEditingUser] = useState<any | null>(null);
  const [userFormData, setUserFormData] = useState<UserFormData>(emptyUserForm);
  const [resetPasswordUser, setResetPasswordUser] = useState<any | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [deleteConfirmUser, setDeleteConfirmUser] = useState<any | null>(null);
  // Subscription duration
  const [durationDialog, setDurationDialog] = useState<{ subId: string; storeName: string; currentEnd: string | null } | null>(null);
  const [durationDays, setDurationDays] = useState("");
  const [durationAction, setDurationAction] = useState<"extend" | "reduce" | "set">("extend");
  const [durationDate, setDurationDate] = useState("");
  const [durationReason, setDurationReason] = useState("");
  // Subscription actions
  const [freezeDialog, setFreezeDialog] = useState<{ id: string; storeName: string } | null>(null);
  const [freezeReason, setFreezeReason] = useState("");
  const [showCreateSub, setShowCreateSub] = useState(false);
  const [newSubStoreId, setNewSubStoreId] = useState("");

  // ===== QUERIES =====
  const { data: storesData, isLoading, refetch } = trpc.superAdmin.listStores.useQuery({
    search: search || undefined,
    status: statusFilter === "all" ? undefined : statusFilter,
    limit: 100,
  });

  const { data: subsData, refetch: refetchSubs } = trpc.superAdmin.listSubscriptions.useQuery({ limit: 200 });

  // ===== MUTATIONS =====
  const createStore = trpc.superAdmin.createStore.useMutation({
    onSuccess: () => { refetch(); setShowCreateStore(false); setStoreFormData(emptyStoreForm); toast.success("تم إنشاء المتجر بنجاح"); },
    onError: (err) => toast.error(err.message),
  });

  const updateStore = trpc.superAdmin.updateStore.useMutation({
    onSuccess: () => { refetch(); setEditingStore(null); setStoreFormData(emptyStoreForm); toast.success("تم تحديث المتجر"); },
    onError: (err) => toast.error(err.message),
  });

  const deleteStore = trpc.superAdmin.deleteStore.useMutation({
    onSuccess: () => { refetch(); refetchSubs(); setDeleteConfirmId(null); toast.success("تم حذف المتجر"); },
    onError: (err) => toast.error(err.message),
  });

  const bulkDeleteStores = trpc.superAdmin.bulkDeleteStores.useMutation({
    onSuccess: (data) => {
      refetch(); refetchSubs(); setShowBulkDeleteConfirm(false);
      if (data.failedStoreIds && data.failedStoreIds.length > 0) {
        // Partial failure - keep failed ones selected
        setSelectedStoreIds(data.failedStoreIds);
        toast.warning(`تم حذف ${data.deletedCount} متجر بنجاح، فشل ${data.failedStoreIds.length} متجر`);
      } else {
        setSelectedStoreIds([]);
        toast.success(`تم حذف ${data.deletedCount} متجر بنجاح`);
      }
    },
    onError: (err) => toast.error(err.message),
  });

  const toggleStoreStatus = trpc.superAdmin.updateStoreStatus.useMutation({
    onSuccess: () => { refetch(); toast.success("تم تحديث حالة المتجر"); },
    onError: (err) => toast.error(err.message),
  });

  // User mutations
  const createUser = trpc.superAdmin.createUser.useMutation({
    onSuccess: () => { refetch(); setShowCreateUser(false); setUserFormData(emptyUserForm); toast.success("تم إنشاء المستخدم"); },
    onError: (err) => toast.error(err.message),
  });

  const updateUser = trpc.superAdmin.updateUser.useMutation({
    onSuccess: () => { refetch(); setEditingUser(null); setUserFormData(emptyUserForm); toast.success("تم تحديث المستخدم"); },
    onError: (err) => toast.error(err.message),
  });

  const deactivateUser = trpc.superAdmin.deactivateUser.useMutation({
    onSuccess: () => { refetch(); setDeleteConfirmUser(null); toast.success("تم تعطيل المستخدم"); },
    onError: (err) => toast.error(err.message),
  });

  const permanentDeleteUser = trpc.superAdmin.deleteUser.useMutation({
    onSuccess: () => { refetch(); setDeleteConfirmUser(null); toast.success("تم حذف المستخدم نهائياً"); },
    onError: (err) => toast.error(err.message),
  });

  const resetPassword = trpc.superAdmin.resetPassword.useMutation({
    onSuccess: () => { setResetPasswordUser(null); setNewPassword(""); toast.success("تم إعادة تعيين كلمة المرور"); },
    onError: (err) => toast.error(err.message),
  });

  const toggleUserStatus = trpc.superAdmin.toggleUserStatus.useMutation({
    onSuccess: () => { refetch(); toast.success("تم تحديث حالة المستخدم"); },
    onError: (err) => toast.error(err.message),
  });

  // Subscription mutations
  const createSub = trpc.superAdmin.createSubscription.useMutation({
    onSuccess: () => { refetch(); refetchSubs(); setShowCreateSub(false); setNewSubStoreId(""); toast.success("تم إنشاء الاشتراك"); },
    onError: (err) => toast.error(err.message),
  });

  const freezeSub = trpc.superAdmin.freezeSubscription.useMutation({
    onSuccess: () => { refetch(); refetchSubs(); setFreezeDialog(null); setFreezeReason(""); toast.success("تم تجميد الاشتراك"); },
    onError: (err) => toast.error(err.message),
  });

  const unfreezeSub = trpc.superAdmin.unfreezeSubscription.useMutation({
    onSuccess: () => { refetch(); refetchSubs(); toast.success("تم إلغاء التجميد"); },
    onError: (err) => toast.error(err.message),
  });

  const deleteSub = trpc.superAdmin.deleteSubscription.useMutation({
    onSuccess: () => { refetch(); refetchSubs(); toast.success("تم حذف الاشتراك"); },
    onError: (err) => toast.error(err.message),
  });

  const adjustDuration = trpc.superAdmin.adjustSubscriptionDuration.useMutation({
    onSuccess: (data) => { refetch(); refetchSubs(); setDurationDialog(null); setDurationDays(""); setDurationReason(""); toast.success(`تم تحديث المدة - ينتهي: ${new Date(data.newEndDate).toLocaleDateString("ar-IQ")}`); },
    onError: (err) => toast.error(err.message),
  });

  const setEndDate = trpc.superAdmin.setSubscriptionEndDate.useMutation({
    onSuccess: (data) => { refetch(); refetchSubs(); setDurationDialog(null); setDurationDate(""); setDurationReason(""); toast.success(`تم تحديد الانتهاء: ${new Date(data.newEndDate).toLocaleDateString("ar-IQ")}`); },
    onError: (err) => toast.error(err.message),
  });

  // ===== HELPERS =====
  const getStoreSubscription = (storeId: string) => {
    return subsData?.subscriptions?.find((s: any) => s.storeId === storeId && (s.status === "active" || s.status === "suspended"));
  };

  const isSystemAdmin = (user: any) => user.role === "admin";

  const getRoleBadge = (role: string) => {
    switch (role) {
      case "admin": return { label: "مدير النظام", color: "bg-red-500/20 text-red-400" };
      case "store_admin": return { label: "صاحب متجر", color: "bg-primary/50/20 text-teal-400" };
      default: return { label: "موظف", color: "bg-primary/20 text-primary" };
    }
  };

  const getRemainingDays = (endDate: string | Date | null) => {
    if (!endDate) return null;
    const diff = new Date(endDate).getTime() - Date.now();
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  };

  // ===== COMPUTED =====
  const stores = storesData?.stores || [];
  const stats = useMemo(() => {
    const allSubs = subsData?.subscriptions || [];
    return {
      totalStores: stores.length,
      activeStores: stores.filter((s: any) => s.isActive).length,
      activeSubs: allSubs.filter((s: any) => s.status === "active").length,
      frozenSubs: allSubs.filter((s: any) => s.status === "suspended").length,
    };
  }, [stores, subsData]);

  const availableStoresForSub = useMemo(() => {
    if (!subsData?.subscriptions) return stores;
    const activeSubStoreIds = new Set(
      subsData.subscriptions.filter((s: any) => s.status === "active" || s.status === "suspended").map((s: any) => s.storeId)
    );
    return stores.filter((store: any) => !activeSubStoreIds.has(store.id));
  }, [stores, subsData]);

  // ===== HANDLERS =====
  const handleCreateStore = () => {
    if (!storeFormData.name || !storeFormData.slug || !storeFormData.ownerOpenId) {
      toast.error("يرجى ملء الحقول المطلوبة"); return;
    }
    createStore.mutate({
      name: storeFormData.name, slug: storeFormData.slug, ownerOpenId: storeFormData.ownerOpenId,
      phone: storeFormData.phone || undefined, email: storeFormData.email || undefined,
      address: storeFormData.address || undefined, city: storeFormData.city || undefined,
      country: storeFormData.country || undefined, currency: storeFormData.currency || undefined,
      secondaryCurrency: storeFormData.secondaryCurrency || undefined,
      exchangeRate: storeFormData.exchangeRate || undefined, taxNumber: storeFormData.taxNumber || undefined,
    });
  };

  const handleEditStore = () => {
    if (!editingStore) return;
    updateStore.mutate({
      storeId: editingStore.id, name: storeFormData.name || undefined, slug: storeFormData.slug || undefined,
      phone: storeFormData.phone || undefined, email: storeFormData.email || undefined,
      address: storeFormData.address || undefined, city: storeFormData.city || undefined,
      country: storeFormData.country || undefined, currency: storeFormData.currency || undefined,
      secondaryCurrency: storeFormData.secondaryCurrency || undefined,
      exchangeRate: storeFormData.exchangeRate || undefined, taxNumber: storeFormData.taxNumber || undefined,
    });
  };

  const openEditStore = (store: any) => {
    setEditingStore(store);
    setStoreFormData({
      name: store.name || "", slug: store.slug || "", ownerOpenId: store.ownerOpenId || "",
      phone: store.phone || "", email: store.email || "", address: store.address || "",
      city: store.city || "", country: store.country || "", currency: store.currency || "IQD",
      secondaryCurrency: store.secondaryCurrency || "USD", exchangeRate: store.exchangeRate || "1480",
      taxNumber: store.taxNumber || "",
    });
  };

  const handleCreateUser = () => {
    if (!userFormData.username || !userFormData.password || !userFormData.storeId) {
      toast.error("يرجى ملء الحقول المطلوبة"); return;
    }
    createUser.mutate({
      username: userFormData.username, password: userFormData.password,
      displayName: userFormData.displayName || undefined, role: userFormData.role,
      storeId: userFormData.storeId, email: userFormData.email || undefined, isActive: userFormData.isActive,
    });
  };

  const handleEditUser = () => {
    if (!editingUser) return;
    updateUser.mutate({
      userId: editingUser.openId,
      username: userFormData.username || undefined, displayName: userFormData.displayName || undefined,
      role: userFormData.role, storeId: userFormData.storeId || undefined,
      email: userFormData.email || undefined, isActive: userFormData.isActive,
    });
  };

  const handleResetPassword = () => {
    if (!resetPasswordUser || !newPassword) { toast.error("يرجى إدخال كلمة المرور الجديدة"); return; }
    if (newPassword.length < 4) { toast.error("كلمة المرور يجب أن تكون 4 أحرف على الأقل"); return; }
    resetPassword.mutate({ userId: resetPasswordUser.openId, newPassword });
  };

  const handleCreateSub = () => {
    if (!newSubStoreId) { toast.error("يرجى اختيار المتجر"); return; }
    const oneYearLater = new Date();
    oneYearLater.setFullYear(oneYearLater.getFullYear() + 1);
    createSub.mutate({
      storeId: newSubStoreId, plan: "pro", status: "active", amount: "50000",
      currency: "IQD", endDate: oneYearLater.toISOString(),
      notes: `اشتراك سنوي - ${PLAN_PRICE} ${PLAN_CURRENCY}`,
    });
  };

  const handleDurationSubmit = () => {
    if (!durationDialog) return;
    if (durationAction === "set") {
      if (!durationDate) { toast.error("يرجى تحديد التاريخ"); return; }
      setEndDate.mutate({ id: durationDialog.subId, endDate: new Date(durationDate).toISOString(), reason: durationReason || undefined });
    } else {
      const days = parseInt(durationDays);
      if (!days || days <= 0) { toast.error("يرجى إدخال عدد أيام صحيح"); return; }
      adjustDuration.mutate({ id: durationDialog.subId, days: durationAction === "reduce" ? -days : days, reason: durationReason || undefined });
    }
  };

  return (
    <>
      <div dir="rtl">
        {/* Page Header - Premium */}
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="flex items-center justify-between mb-8"
        >
          <div className="flex items-center gap-3">
            <div className="relative">
              <div className="absolute inset-0 bg-primary/20 rounded-xl blur-md opacity-50" />
              <div className="relative w-11 h-11 rounded-xl bg-gradient-to-br from-primary/15 to-primary/5 border border-primary/15 flex items-center justify-center">
                <Building2 className="w-5.5 h-5.5 text-primary" />
              </div>
            </div>
            <div>
              <h1 className="text-foreground text-2xl font-bold tracking-tight">إدارة المتاجر</h1>
              <p className="text-muted-foreground text-[13px] mt-0.5">
                إدارة شاملة للمتاجر والاشتراكات والمستخدمين
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <Button onClick={() => { setShowCreateSub(true); setNewSubStoreId(""); }}
              className="bg-primary/10 hover:bg-primary/15 text-primary dark:text-primary border border-primary/20 hover:border-primary/30 rounded-xl px-4 h-10 text-[13px] font-semibold transition-all duration-200 hover:shadow-[0_4px_12px_-4px] hover:shadow-emerald-500/20">
              <CreditCard className="w-4 h-4 ml-1.5" />
              اشتراك جديد
            </Button>
            <Button onClick={() => { setShowCreateUser(true); setUserFormData(emptyUserForm); }}
              className="bg-primary/10 hover:bg-primary/15 text-blue-600 dark:text-primary border border-primary/20 hover:border-primary/30 rounded-xl px-4 h-10 text-[13px] font-semibold transition-all duration-200 hover:shadow-[0_4px_12px_-4px] hover:shadow-blue-500/20">
              <UserPlus className="w-4 h-4 ml-1.5" />
              مستخدم جديد
            </Button>
            <Button onClick={() => { setShowCreateStore(true); setStoreFormData(emptyStoreForm); }}
              className="btn-primary rounded-xl px-5 h-10 text-[13px] font-semibold shadow-[0_4px_14px_-4px] shadow-primary/30 hover:shadow-[0_6px_20px_-4px] hover:shadow-primary/40 transition-all duration-200">
              <Plus className="w-4 h-4 ml-1.5" />
              متجر جديد
            </Button>
          </div>
        </motion.div>

        {/* Stats Row - Gradient Cards like External Maintenance */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-7">
          {[
            { icon: Store, value: stats.totalStores, label: "إجمالي المتاجر", gradient: "bg-primary" },
            { icon: CheckCircle2, value: stats.activeStores, label: "متاجر نشطة", gradient: "bg-primary" },
            { icon: CreditCard, value: stats.activeSubs, label: "اشتراكات نشطة", gradient: "bg-primary" },
            { icon: PauseCircle, value: stats.frozenSubs, label: "مجمّدة", gradient: "bg-amber-500" },
          ].map((stat, i) => (
            <motion.div
              key={stat.label}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05, duration: 0.25 }}
              className={`${stat.gradient} text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all`}
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                  <stat.icon className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <div>
                  <p className="text-sm opacity-90 font-medium">{stat.label}</p>
                </div>
              </div>
              <div className="bg-white/10 rounded-lg p-2.5 mt-3">
                <p className="text-2xl font-bold">{stat.value}</p>
              </div>
            </motion.div>
          ))}
        </div>

        {/* Search & Filter - Premium */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2, duration: 0.25 }}
          className="flex items-center gap-3 mb-6"
        >
          <div className="relative flex-1 max-w-md">
            <Search className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground/60" />
            <Input
              placeholder="بحث عن متجر..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pr-10 bg-card/80 border-border/40 text-foreground placeholder:text-muted-foreground/50 rounded-xl h-11 focus:border-primary/30 focus:shadow-[0_0_0_3px] focus:shadow-primary/5 transition-all duration-200"
            />
          </div>
          <div className="flex items-center gap-0.5 bg-card/80 border border-border/40 rounded-xl p-1">
            {[{ value: "all" as const, label: "الكل" }, { value: "active" as const, label: "نشط" }, { value: "inactive" as const, label: "معطل" }].map((f) => (
              <button
                key={f.value}
                onClick={() => setStatusFilter(f.value)}
                className={`px-4 py-2 rounded-lg text-[12px] font-medium transition-all duration-200 ${
                  statusFilter === f.value
                    ? "bg-primary/10 text-primary shadow-sm"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </motion.div>

        {/* System Admin Card - Premium */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.25, duration: 0.25 }}
          className="mb-6 relative overflow-hidden bg-gradient-to-l from-red-500/[0.03] via-card/90 to-card/90 backdrop-blur-sm border border-red-500/15 rounded-2xl p-5 flex items-center justify-between"
        >
          <div className="absolute top-0 left-0 w-32 h-32 bg-red-500/5 rounded-full blur-3xl" />
          <div className="relative flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-red-500/15 to-red-500/5 ring-1 ring-red-500/15 flex items-center justify-center">
              <ShieldAlert className="w-5.5 h-5.5 text-red-400" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <p className="text-foreground text-[15px] font-semibold">مدير النظام</p>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-red-500/10 text-red-400 border border-red-500/15">
                  <ShieldAlert className="w-2.5 h-2.5" />
                  محمي
                </span>
              </div>
              <p className="text-muted-foreground text-[12px] mt-1">حساب مستقل غير مرتبط بأي متجر • صلاحيات كاملة على النظام</p>
            </div>
          </div>
          <div className="relative flex items-center gap-2">
            <span className="px-3.5 py-2 rounded-xl bg-red-500/8 border border-red-500/10 text-red-400 text-[11px] font-semibold">Super Admin</span>
          </div>
        </motion.div>

        {/* Bulk Action Bar */}
        {selectedStoreIds.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-4 p-4 bg-destructive/5 border border-destructive/20 rounded-2xl flex items-center justify-between"
          >
            <span className="text-sm text-destructive font-medium">
              تم تحديد {selectedStoreIds.length} متجر
            </span>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSelectedStoreIds([])}
                className="text-muted-foreground hover:text-foreground"
              >
                إلغاء التحديد
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setShowBulkDeleteConfirm(true)}
              >
                حذف المحدد ({selectedStoreIds.length})
              </Button>
            </div>
          </motion.div>
        )}

        {/* Stores Table - Premium */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3, duration: 0.3 }}
          className="bg-card/90 backdrop-blur-sm border border-border/40 rounded-2xl overflow-hidden shadow-[0_2px_12px_-4px] shadow-black/[0.03]"
        >
          {isLoading ? (
            <div className="p-6 space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-[68px] bg-muted/50 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : stores.length === 0 ? (
            <div className="text-center py-20">
              <div className="w-16 h-16 rounded-2xl bg-muted/50 flex items-center justify-center mx-auto mb-4">
                <Store className="w-7 h-7 text-muted-foreground/40" />
              </div>
              <p className="text-muted-foreground text-[14px] font-medium">لا توجد متاجر</p>
              <p className="text-muted-foreground/60 text-[12px] mt-1">قم بإنشاء متجر جديد للبدء</p>
            </div>
          ) : (
            <div className="divide-y divide-border/20">
              {/* Select All Header */}
              <div className="flex items-center gap-4 px-6 py-3 bg-muted/20 border-b border-border/30">
                <div onClick={(e) => e.stopPropagation()}>
                  <Checkbox
                    checked={stores.length > 0 && selectedStoreIds.length === stores.length}
                    onCheckedChange={(checked) => {
                      if (checked) {
                        setSelectedStoreIds(stores.map((s: any) => s.id));
                      } else {
                        setSelectedStoreIds([]);
                      }
                    }}
                    className="border-border data-[state=checked]:bg-primary data-[state=checked]:border-primary"
                  />
                </div>
                <span className="text-[12px] text-muted-foreground font-medium">
                  {selectedStoreIds.length > 0 ? `${selectedStoreIds.length} محدد` : "تحديد الكل"}
                </span>
              </div>
              {stores.map((store: any) => {
                const sub = getStoreSubscription(store.id);
                const remainingDays = sub ? getRemainingDays(sub.endDate) : null;
                const isExpiringSoon = remainingDays !== null && remainingDays > 0 && remainingDays <= 30;
                const isExpanded = expandedStoreId === store.id;
                const isSelected = selectedStoreIds.includes(store.id);

                return (
                  <div key={store.id} className="group/row">
                    {/* Store Row */}
                    <div
                      className={`flex items-center gap-4 px-6 py-4 cursor-pointer transition-all duration-200 ${
                        isSelected
                          ? "bg-primary/[0.06]"
                          : isExpanded
                            ? "bg-primary/[0.03]"
                            : "hover:bg-muted/30"
                      }`}
                      onClick={() => setExpandedStoreId(isExpanded ? null : store.id)}
                    >
                      {/* Checkbox */}
                      <div onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              setSelectedStoreIds([...selectedStoreIds, store.id]);
                            } else {
                              setSelectedStoreIds(selectedStoreIds.filter((id: string) => id !== store.id));
                            }
                          }}
                          className="border-border data-[state=checked]:bg-primary data-[state=checked]:border-primary"
                        />
                      </div>
                      {/* Store Icon */}
                      <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-all duration-300 group-hover/row:scale-105 ${
                        store.isActive
                          ? "bg-gradient-to-br from-primary/12 to-primary/4 ring-1 ring-primary/15 shadow-[0_2px_8px_-2px] shadow-primary/10"
                          : "bg-muted/80 ring-1 ring-border/40"
                      }`}>
                        <Store className={`w-5 h-5 ${
                          store.isActive ? "text-primary" : "text-muted-foreground"
                        }`} strokeWidth={1.75} />
                      </div>

                      {/* Store Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-foreground text-[14px] font-semibold truncate">{store.name}</p>
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                            store.isActive
                              ? "bg-primary/10 text-primary dark:text-primary border-primary/15"
                              : "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/15"
                          }`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${
                              store.isActive ? "bg-primary animate-pulse" : "bg-red-500"
                            }`} />
                            {store.isActive ? "نشط" : "معطل"}
                          </span>
                        </div>
                        <p className="text-muted-foreground text-[12px] mt-0.5">{store.city || "—"} • {store.slug}</p>
                      </div>

                      {/* Subscription Status */}
                      <div className="flex items-center gap-6 shrink-0">
                        {sub ? (
                          <div className="text-left min-w-[140px]">
                            <div className="flex items-center gap-1.5">
                              {(() => {
                                const conf = STATUS_CONFIG[sub.status] || STATUS_CONFIG.expired;
                                const Icon = conf.icon;
                                return <Icon className={`w-3.5 h-3.5 ${conf.color}`} />;
                              })()}
                              <span className={`text-[12px] font-medium ${
                                isExpiringSoon ? "text-amber-500" : remainingDays !== null && remainingDays <= 0 ? "text-red-500" : "text-foreground"
                              }`}>
                                {remainingDays !== null ? (remainingDays > 0 ? `${remainingDays} يوم متبقي` : "منتهي") : "—"}
                              </span>
                            </div>
                            <p className="text-muted-foreground text-[11px] mt-0.5">
                              {sub.endDate ? new Date(sub.endDate).toLocaleDateString("ar-IQ") : "—"}
                            </p>
                          </div>
                        ) : (
                          <div className="text-left min-w-[140px]">
                            <span className="text-muted-foreground/50 text-[12px] italic">بدون اشتراك</span>
                          </div>
                        )}

                        {/* Users Count */}
                        <div className="flex items-center gap-1.5 min-w-[60px] px-2.5 py-1.5 rounded-lg bg-muted/30">
                          <Users className="w-3.5 h-3.5 text-muted-foreground" />
                          <span className="text-foreground text-[13px] font-medium">{store.memberCount || 0}</span>
                        </div>

                        {/* Expand Arrow */}
                        <motion.div
                          animate={{ rotate: isExpanded ? 180 : 0 }}
                          transition={{ duration: 0.2 }}
                          className="w-7 h-7 rounded-lg flex items-center justify-center bg-muted/30 group-hover/row:bg-muted/60 transition-colors"
                        >
                          <ChevronDown className="w-4 h-4 text-muted-foreground" />
                        </motion.div>
                      </div>
                    </div>

                    {/* Expanded Details */}
                    <AnimatePresence>
                      {isExpanded && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2 }}
                          className="overflow-hidden"
                        >
                          <StoreExpandedDetails
                            store={store}
                            subscription={sub}
                            remainingDays={remainingDays}
                            isExpiringSoon={isExpiringSoon}
                            onEditStore={() => openEditStore(store)}
                            onDeleteStore={() => setDeleteConfirmId(store.id)}
                            onToggleStatus={() => toggleStoreStatus.mutate({ storeId: store.id, isActive: !store.isActive })}
                            onEditDuration={(subId, storeName, currentEnd) => setDurationDialog({ subId, storeName, currentEnd })}
                            onFreezeSub={(id, name) => setFreezeDialog({ id, storeName: name })}
                            onUnfreezeSub={(id) => unfreezeSub.mutate({ id })}
                            onEditUser={(user) => { setEditingUser(user); setUserFormData({ username: user.username || "", password: "", displayName: user.displayName || "", role: user.role || "user", storeId: user.storeId || store.id, email: user.email || "", isActive: user.isActive !== false }); }}
                            onResetPassword={(user) => { setResetPasswordUser(user); setNewPassword(""); }}
                            onDeleteUser={(user) => setDeleteConfirmUser(user)}
                            onToggleUserStatus={(userId, isActive) => toggleUserStatus.mutate({ userId, isActive })}
                            onAddUser={() => { setShowCreateUser(true); setUserFormData({ ...emptyUserForm, storeId: store.id }); }}
                          />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          )}
        </motion.div>

        {/* ===== DIALOGS ===== */}

        {/* Create Store Dialog */}
        <Dialog open={showCreateStore} onOpenChange={setShowCreateStore}>
          <DialogContent className="bg-card border-border/50 text-foreground max-w-lg max-h-[85vh] overflow-y-auto" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">إنشاء متجر جديد</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">اسم المتجر *</label>
                  <Input value={storeFormData.name} onChange={(e) => setStoreFormData(f => ({ ...f, name: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">المعرف (Slug) *</label>
                  <Input value={storeFormData.slug} onChange={(e) => setStoreFormData(f => ({ ...f, slug: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">معرف المالك (OpenID) *</label>
                <Input value={storeFormData.ownerOpenId} onChange={(e) => setStoreFormData(f => ({ ...f, ownerOpenId: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">الهاتف</label>
                  <Input value={storeFormData.phone} onChange={(e) => setStoreFormData(f => ({ ...f, phone: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">البريد الإلكتروني</label>
                  <Input value={storeFormData.email} onChange={(e) => setStoreFormData(f => ({ ...f, email: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">المدينة</label>
                  <Input value={storeFormData.city} onChange={(e) => setStoreFormData(f => ({ ...f, city: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">البلد</label>
                  <Input value={storeFormData.country} onChange={(e) => setStoreFormData(f => ({ ...f, country: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">العنوان</label>
                <Input value={storeFormData.address} onChange={(e) => setStoreFormData(f => ({ ...f, address: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">العملة الرئيسية</label>
                  <Input value={storeFormData.currency} onChange={(e) => setStoreFormData(f => ({ ...f, currency: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">العملة الثانوية</label>
                  <Input value={storeFormData.secondaryCurrency} onChange={(e) => setStoreFormData(f => ({ ...f, secondaryCurrency: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">سعر الصرف</label>
                  <Input value={storeFormData.exchangeRate} onChange={(e) => setStoreFormData(f => ({ ...f, exchangeRate: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
              </div>
              <div className="flex gap-3 pt-2">
                <Button onClick={handleCreateStore} disabled={createStore.isPending}
                  className="flex-1 btn-primary rounded-xl h-10 text-[13px] font-semibold">
                  <Plus className="w-4 h-4 ml-1.5" />
                  {createStore.isPending ? "جاري الإنشاء..." : "إنشاء المتجر"}
                </Button>
                <Button variant="ghost" onClick={() => setShowCreateStore(false)}
                  className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]">إلغاء</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Edit Store Dialog */}
        <Dialog open={!!editingStore} onOpenChange={() => setEditingStore(null)}>
          <DialogContent className="bg-card border-border/50 text-foreground max-w-lg max-h-[85vh] overflow-y-auto" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">تعديل المتجر: {editingStore?.name}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">اسم المتجر</label>
                  <Input value={storeFormData.name} onChange={(e) => setStoreFormData(f => ({ ...f, name: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">المعرف (Slug)</label>
                  <Input value={storeFormData.slug} onChange={(e) => setStoreFormData(f => ({ ...f, slug: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">الهاتف</label>
                  <Input value={storeFormData.phone} onChange={(e) => setStoreFormData(f => ({ ...f, phone: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">البريد الإلكتروني</label>
                  <Input value={storeFormData.email} onChange={(e) => setStoreFormData(f => ({ ...f, email: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">المدينة</label>
                  <Input value={storeFormData.city} onChange={(e) => setStoreFormData(f => ({ ...f, city: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">البلد</label>
                  <Input value={storeFormData.country} onChange={(e) => setStoreFormData(f => ({ ...f, country: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">العنوان</label>
                <Input value={storeFormData.address} onChange={(e) => setStoreFormData(f => ({ ...f, address: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">العملة الرئيسية</label>
                  <Input value={storeFormData.currency} onChange={(e) => setStoreFormData(f => ({ ...f, currency: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">العملة الثانوية</label>
                  <Input value={storeFormData.secondaryCurrency} onChange={(e) => setStoreFormData(f => ({ ...f, secondaryCurrency: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">سعر الصرف</label>
                  <Input value={storeFormData.exchangeRate} onChange={(e) => setStoreFormData(f => ({ ...f, exchangeRate: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
              </div>
              <div className="flex gap-3 pt-2">
                <Button onClick={handleEditStore} disabled={updateStore.isPending}
                  className="flex-1 btn-primary rounded-xl h-10 text-[13px] font-semibold">
                  <Save className="w-4 h-4 ml-1.5" />
                  {updateStore.isPending ? "جاري الحفظ..." : "حفظ التعديلات"}
                </Button>
                <Button variant="ghost" onClick={() => setEditingStore(null)}
                  className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]">إلغاء</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Delete Store Confirmation */}
        <Dialog open={!!deleteConfirmId} onOpenChange={() => setDeleteConfirmId(null)}>
          <DialogContent className="bg-card border-border/50 text-foreground max-w-md" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">حذف المتجر</DialogTitle>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/5">
                <h3 className="text-amber-400 text-[14px] font-semibold mb-1">تعطيل المتجر</h3>
                <p className="text-muted-foreground text-[12px] mb-3">سيتم تعطيل المتجر مع إمكانية إعادة تفعيله لاحقاً.</p>
                <Button onClick={() => deleteConfirmId && deleteStore.mutate({ storeId: deleteConfirmId, hardDelete: false })} disabled={deleteStore.isPending}
                  className="w-full bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 border border-amber-500/30 rounded-xl h-9 text-[13px] font-semibold">
                  {deleteStore.isPending ? "جاري التعطيل..." : "تعطيل فقط"}
                </Button>
              </div>
              <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/5">
                <h3 className="text-red-400 text-[14px] font-semibold mb-1">حذف نهائي</h3>
                <p className="text-muted-foreground text-[12px] mb-3">سيتم حذف المتجر وجميع بياناته نهائياً بدون إمكانية الاسترجاع.</p>
                <Button onClick={() => deleteConfirmId && deleteStore.mutate({ storeId: deleteConfirmId, hardDelete: true })} disabled={deleteStore.isPending}
                  className="w-full bg-red-500/20 hover:bg-red-500/30 text-red-400 border border-red-500/30 rounded-xl h-9 text-[13px] font-semibold">
                  {deleteStore.isPending ? "جاري الحذف..." : "حذف نهائي"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Bulk Delete Stores Confirmation */}
        <Dialog open={showBulkDeleteConfirm} onOpenChange={setShowBulkDeleteConfirm}>
          <DialogContent className="bg-card border-border/50 text-foreground max-w-md" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">حذف {selectedStoreIds.length} متجر</DialogTitle>
              <DialogDescription className="text-muted-foreground text-[13px]">
                هل أنت متأكد من حذف المتاجر المحددة؟ هذا الإجراء لا يمكن التراجع عنه.
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/5">
                <h3 className="text-amber-400 text-[14px] font-semibold mb-1">تعطيل المتاجر</h3>
                <p className="text-muted-foreground text-[12px] mb-3">سيتم تعطيل {selectedStoreIds.length} متجر مع إمكانية إعادة تفعيلها لاحقاً.</p>
                <Button
                  onClick={() => bulkDeleteStores.mutate({ storeIds: selectedStoreIds, hardDelete: false })}
                  disabled={bulkDeleteStores.isPending}
                  className="w-full bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 border border-amber-500/30 rounded-xl h-9 text-[13px] font-semibold"
                >
                  {bulkDeleteStores.isPending ? "جاري التعطيل..." : `تعطيل ${selectedStoreIds.length} متجر`}
                </Button>
              </div>
              <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/5">
                <h3 className="text-red-400 text-[14px] font-semibold mb-1">حذف نهائي</h3>
                <p className="text-muted-foreground text-[12px] mb-3">سيتم حذف {selectedStoreIds.length} متجر وجميع بياناتها نهائياً بدون إمكانية الاسترجاع.</p>
                <Button
                  onClick={() => bulkDeleteStores.mutate({ storeIds: selectedStoreIds, hardDelete: true })}
                  disabled={bulkDeleteStores.isPending}
                  className="w-full bg-red-500/20 hover:bg-red-500/30 text-red-400 border border-red-500/30 rounded-xl h-9 text-[13px] font-semibold"
                >
                  {bulkDeleteStores.isPending ? "جاري الحذف..." : `حذف نهائي (${selectedStoreIds.length})`}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Create User Dialog */}
        <Dialog open={showCreateUser} onOpenChange={setShowCreateUser}>
          <DialogContent className="bg-card border-border/50 text-foreground max-w-lg max-h-[85vh] overflow-y-auto" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">إنشاء مستخدم جديد</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">اسم المستخدم *</label>
                  <Input value={userFormData.username} onChange={(e) => setUserFormData(f => ({ ...f, username: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">كلمة المرور *</label>
                  <Input type="password" value={userFormData.password} onChange={(e) => setUserFormData(f => ({ ...f, password: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">الاسم الكامل</label>
                  <Input value={userFormData.displayName} onChange={(e) => setUserFormData(f => ({ ...f, displayName: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">البريد الإلكتروني</label>
                  <Input value={userFormData.email} onChange={(e) => setUserFormData(f => ({ ...f, email: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-2 block">المتجر *</label>
                <StoreCombobox
                  stores={(stores || []).map((s: any) => ({ id: s.id, name: s.name, city: s.city || undefined, isActive: s.isActive, userCount: s.userCount, memberCount: s.memberCount }))}
                  value={userFormData.storeId}
                  onValueChange={(val) => setUserFormData(f => ({ ...f, storeId: val }))}
                  placeholder="اختر المتجر..."
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-2 block">الدور</label>
                <RoleSelector value={userFormData.role} onValueChange={(val) => setUserFormData(f => ({ ...f, role: val as any }))} />
              </div>
              <div className="flex gap-3 pt-2">
                <Button onClick={handleCreateUser} disabled={createUser.isPending}
                  className="flex-1 btn-primary rounded-xl h-10 text-[13px] font-semibold">
                  <UserPlus className="w-4 h-4 ml-1.5" />
                  {createUser.isPending ? "جاري الإنشاء..." : "إنشاء المستخدم"}
                </Button>
                <Button variant="ghost" onClick={() => setShowCreateUser(false)}
                  className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]">إلغاء</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Edit User Dialog */}
        <Dialog open={!!editingUser} onOpenChange={() => setEditingUser(null)}>
          <DialogContent className="bg-card border-border/50 text-foreground max-w-lg max-h-[85vh] overflow-y-auto" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">تعديل المستخدم: {editingUser?.username || editingUser?.displayName}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">اسم المستخدم</label>
                  <Input value={userFormData.username} onChange={(e) => setUserFormData(f => ({ ...f, username: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">الاسم الكامل</label>
                  <Input value={userFormData.displayName} onChange={(e) => setUserFormData(f => ({ ...f, displayName: e.target.value }))}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">البريد الإلكتروني</label>
                <Input value={userFormData.email} onChange={(e) => setUserFormData(f => ({ ...f, email: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-2 block">المتجر</label>
                <StoreCombobox
                  stores={(stores || []).map((s: any) => ({ id: s.id, name: s.name, city: s.city || undefined, isActive: s.isActive, userCount: s.userCount, memberCount: s.memberCount }))}
                  value={userFormData.storeId}
                  onValueChange={(val) => setUserFormData(f => ({ ...f, storeId: val }))}
                  placeholder="اختر المتجر..."
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-2 block">الدور</label>
                <RoleSelector value={userFormData.role} onValueChange={(val) => setUserFormData(f => ({ ...f, role: val as any }))} />
              </div>
              <div className="flex gap-3 pt-2">
                <Button onClick={handleEditUser} disabled={updateUser.isPending}
                  className="flex-1 btn-primary rounded-xl h-10 text-[13px] font-semibold">
                  <Save className="w-4 h-4 ml-1.5" />
                  {updateUser.isPending ? "جاري الحفظ..." : "حفظ التعديلات"}
                </Button>
                <Button variant="ghost" onClick={() => setEditingUser(null)}
                  className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]">إلغاء</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Reset Password Dialog */}
        <Dialog open={!!resetPasswordUser} onOpenChange={() => setResetPasswordUser(null)}>
          <DialogContent className="bg-card border-border/50 text-foreground max-w-sm" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">إعادة تعيين كلمة المرور</DialogTitle>
              <DialogDescription className="text-muted-foreground text-[13px]">
                المستخدم: {resetPasswordUser?.username || resetPasswordUser?.displayName}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">كلمة المرور الجديدة *</label>
                <Input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" placeholder="4 أحرف على الأقل" />
              </div>
              <div className="flex gap-3">
                <Button onClick={handleResetPassword} disabled={resetPassword.isPending}
                  className="flex-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 border border-amber-500/30 rounded-xl h-10 text-[13px] font-semibold">
                  <Key className="w-4 h-4 ml-1.5" />
                  {resetPassword.isPending ? "جاري التعيين..." : "تعيين كلمة المرور"}
                </Button>
                <Button variant="ghost" onClick={() => setResetPasswordUser(null)}
                  className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]">إلغاء</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Delete User Confirmation */}
        <Dialog open={!!deleteConfirmUser} onOpenChange={() => setDeleteConfirmUser(null)}>
          <DialogContent className="bg-card border-border/50 text-foreground max-w-md" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">حذف المستخدم: {deleteConfirmUser?.username || deleteConfirmUser?.displayName}</DialogTitle>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              {isSystemAdmin(deleteConfirmUser || {}) ? (
                <div className="p-4 rounded-xl border border-red-500/30 bg-red-500/5 text-center">
                  <ShieldAlert className="w-8 h-8 text-red-400 mx-auto mb-2" />
                  <p className="text-red-400 text-[14px] font-semibold">لا يمكن حذف مدير النظام</p>
                  <p className="text-muted-foreground text-[12px] mt-1">هذا الحساب محمي ولا يمكن حذفه أو تعطيله</p>
                </div>
              ) : (
                <>
                  <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/5">
                    <h3 className="text-amber-400 text-[14px] font-semibold mb-1">تعطيل المستخدم</h3>
                    <p className="text-muted-foreground text-[12px] mb-3">سيتم تعطيل الحساب مع إمكانية إعادة تفعيله.</p>
                    <Button onClick={() => deleteConfirmUser && deactivateUser.mutate({ userId: deleteConfirmUser.openId })} disabled={deactivateUser.isPending}
                      className="w-full bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 border border-amber-500/30 rounded-xl h-9 text-[13px] font-semibold">
                      {deactivateUser.isPending ? "جاري التعطيل..." : "تعطيل فقط"}
                    </Button>
                  </div>
                  <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/5">
                    <h3 className="text-red-400 text-[14px] font-semibold mb-1">حذف نهائي</h3>
                    <p className="text-muted-foreground text-[12px] mb-3">سيتم حذف المستخدم نهائياً بدون إمكانية الاسترجاع.</p>
                    <Button onClick={() => deleteConfirmUser && permanentDeleteUser.mutate({ userId: deleteConfirmUser.openId, confirmDelete: true })} disabled={permanentDeleteUser.isPending}
                      className="w-full bg-red-500/20 hover:bg-red-500/30 text-red-400 border border-red-500/30 rounded-xl h-9 text-[13px] font-semibold">
                      {permanentDeleteUser.isPending ? "جاري الحذف..." : "حذف نهائي"}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </DialogContent>
        </Dialog>

        {/* Create Subscription Dialog */}
        <Dialog open={showCreateSub} onOpenChange={setShowCreateSub}>
          <DialogContent className="bg-card border-border/50 text-foreground max-w-md" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">إنشاء اشتراك جديد</DialogTitle>
              <DialogDescription className="text-muted-foreground text-[13px]">
                اشتراك سنوي بقيمة {PLAN_PRICE} {PLAN_CURRENCY} لمدة {PLAN_DURATION}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">المتجر *</label>
                <Select value={newSubStoreId} onValueChange={setNewSubStoreId}>
                  <SelectTrigger className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]">
                    <SelectValue placeholder="اختر المتجر" />
                  </SelectTrigger>
                  <SelectContent className="bg-card border-border/50">
                    {availableStoresForSub.map((store: any) => (
                      <SelectItem key={store.id} value={store.id} className="text-foreground">{store.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {availableStoresForSub.length === 0 && (
                  <p className="text-amber-500 text-[11px] mt-1">جميع المتاجر لديها اشتراكات نشطة</p>
                )}
              </div>
              <div className="flex gap-3 pt-2">
                <Button onClick={handleCreateSub} disabled={createSub.isPending || !newSubStoreId}
                  className="flex-1 btn-primary rounded-xl h-10 text-[13px] font-semibold">
                  <Plus className="w-4 h-4 ml-1.5" />
                  {createSub.isPending ? "جاري الإنشاء..." : "إنشاء الاشتراك"}
                </Button>
                <Button variant="ghost" onClick={() => setShowCreateSub(false)}
                  className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]">إلغاء</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Freeze Subscription Dialog */}
        <Dialog open={!!freezeDialog} onOpenChange={() => setFreezeDialog(null)}>
          <DialogContent className="bg-card border-border/50 text-foreground max-w-sm" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">تجميد الاشتراك</DialogTitle>
              <DialogDescription className="text-muted-foreground text-[13px]">
                سيتم تجميد اشتراك "{freezeDialog?.storeName}"
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">سبب التجميد (اختياري)</label>
                <Input value={freezeReason} onChange={(e) => setFreezeReason(e.target.value)}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" placeholder="أدخل السبب..." />
              </div>
              <div className="flex gap-3">
                <Button onClick={() => freezeDialog && freezeSub.mutate({ id: freezeDialog.id, reason: freezeReason || undefined })}
                  disabled={freezeSub.isPending}
                  className="flex-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 border border-amber-500/30 rounded-xl h-10 text-[13px] font-semibold">
                  <Snowflake className="w-4 h-4 ml-1.5" />
                  {freezeSub.isPending ? "جاري التجميد..." : "تأكيد التجميد"}
                </Button>
                <Button variant="ghost" onClick={() => setFreezeDialog(null)}
                  className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]">إلغاء</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Duration Management Dialog */}
        <Dialog open={!!durationDialog} onOpenChange={() => { setDurationDialog(null); setDurationDays(""); setDurationDate(""); setDurationReason(""); setDurationAction("extend"); }}>
          <DialogContent className="bg-card border-border/50 text-foreground max-w-md" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg flex items-center gap-2">
                <CalendarClock className="w-5 h-5 text-primary" />
                تعديل مدة الاشتراك
              </DialogTitle>
              <DialogDescription className="text-muted-foreground text-[13px]">
                {durationDialog?.storeName} • الانتهاء الحالي: {durationDialog?.currentEnd ? new Date(durationDialog.currentEnd).toLocaleDateString("ar-IQ") : "غير محدد"}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-3 gap-2">
                <button onClick={() => setDurationAction("extend")}
                  className={`flex flex-col items-center gap-1.5 p-3 rounded-xl border transition-all ${
                    durationAction === "extend" ? "border-primary/50 bg-primary/10 text-primary" : "border-border/50 text-muted-foreground hover:border-border"
                  }`}>
                  <CalendarPlus className="w-5 h-5" />
                  <span className="text-[12px] font-medium">تمديد</span>
                </button>
                <button onClick={() => setDurationAction("reduce")}
                  className={`flex flex-col items-center gap-1.5 p-3 rounded-xl border transition-all ${
                    durationAction === "reduce" ? "border-amber-500/50 bg-amber-500/10 text-amber-500" : "border-border/50 text-muted-foreground hover:border-border"
                  }`}>
                  <CalendarMinus className="w-5 h-5" />
                  <span className="text-[12px] font-medium">تقليص</span>
                </button>
                <button onClick={() => setDurationAction("set")}
                  className={`flex flex-col items-center gap-1.5 p-3 rounded-xl border transition-all ${
                    durationAction === "set" ? "border-primary/50 bg-primary/10 text-primary" : "border-border/50 text-muted-foreground hover:border-border"
                  }`}>
                  <Calendar className="w-5 h-5" />
                  <span className="text-[12px] font-medium">تحديد تاريخ</span>
                </button>
              </div>

              {durationAction !== "set" ? (
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">
                    عدد الأيام ({durationAction === "extend" ? "إضافة" : "خصم"})
                  </label>
                  <Input type="number" min="1" value={durationDays} onChange={(e) => setDurationDays(e.target.value)}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" placeholder="مثال: 30، 90، 365" />
                  <div className="flex gap-2 mt-2">
                    {[30, 90, 180, 365].map((d) => (
                      <button key={d} onClick={() => setDurationDays(d.toString())}
                        className="px-2.5 py-1 rounded-lg bg-muted/60 border border-border/50 text-muted-foreground text-[11px] hover:bg-accent/50 hover:text-foreground transition-all">
                        {d} يوم
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div>
                  <label className="text-muted-foreground text-[12px] mb-1 block">تاريخ الانتهاء الجديد</label>
                  <Input type="date" value={durationDate} onChange={(e) => setDurationDate(e.target.value)}
                    className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" />
                </div>
              )}

              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">السبب (اختياري)</label>
                <Input value={durationReason} onChange={(e) => setDurationReason(e.target.value)}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]" placeholder="سبب التعديل..." />
              </div>

              <div className="flex gap-3 pt-2">
                <Button onClick={handleDurationSubmit} disabled={adjustDuration.isPending || setEndDate.isPending}
                  className={`flex-1 rounded-xl h-10 text-[13px] font-semibold ${
                    durationAction === "extend" ? "bg-primary/20 hover:bg-primary/30 text-primary border border-primary/30" :
                    durationAction === "reduce" ? "bg-amber-500/20 hover:bg-amber-500/30 text-amber-500 border border-amber-500/30" :
                    "btn-primary"
                  }`}>
                  {adjustDuration.isPending || setEndDate.isPending ? "جاري التحديث..." :
                    durationAction === "extend" ? "تمديد الاشتراك" :
                    durationAction === "reduce" ? "تقليص الاشتراك" :
                    "تحديد التاريخ"}
                </Button>
                <Button variant="ghost" onClick={() => setDurationDialog(null)}
                  className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]">إلغاء</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </>
  );
}

// ===== STORE EXPANDED DETAILS COMPONENT =====
interface StoreExpandedDetailsProps {
  store: any;
  subscription: any;
  remainingDays: number | null;
  isExpiringSoon: boolean;
  onEditStore: () => void;
  onDeleteStore: () => void;
  onToggleStatus: () => void;
  onEditDuration: (subId: string, storeName: string, currentEnd: string | null) => void;
  onFreezeSub: (id: string, name: string) => void;
  onUnfreezeSub: (id: string) => void;
  onEditUser: (user: any) => void;
  onResetPassword: (user: any) => void;
  onDeleteUser: (user: any) => void;
  onToggleUserStatus: (userId: string, isActive: boolean) => void;
  onAddUser: () => void;
}

function StoreExpandedDetails({
  store, subscription, remainingDays, isExpiringSoon,
  onEditStore, onDeleteStore, onToggleStatus, onEditDuration,
  onFreezeSub, onUnfreezeSub, onEditUser, onResetPassword,
  onDeleteUser, onToggleUserStatus, onAddUser,
}: StoreExpandedDetailsProps) {
  const { data: storeDetails, isLoading } = trpc.superAdmin.getStoreDetails.useQuery(
    { storeId: store.id },
    { enabled: !!store.id }
  );

  const isSystemAdmin = (user: any) => user.role === "admin";

  const getRoleBadge = (role: string) => {
    switch (role) {
      case "admin": return { label: "مدير النظام", color: "bg-red-500/20 text-red-400" };
      case "store_admin": return { label: "صاحب متجر", color: "bg-primary/50/20 text-teal-400" };
      default: return { label: "موظف", color: "bg-primary/20 text-primary" };
    }
  };

  if (isLoading) {
    return (
      <div className="px-5 pb-5 space-y-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-12 bg-muted rounded-xl animate-pulse" />
        ))}
      </div>
    );
  }

  const users = storeDetails?.users || [];
  const usage = storeDetails?.usage || { sales: 0, inventory: 0, suppliers: 0 };

  return (
    <div className="px-5 pb-5 border-t border-border/20 bg-accent/5">
      <div className="pt-4 grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Left Column - Store Info & Actions */}
        <div className="space-y-4">
          {/* Quick Stats - Gradient Cards */}
          <div className="grid grid-cols-3 gap-2">
            <div className="bg-primary text-white rounded-xl p-3 text-center hover:scale-[1.02] transition-all">
              <div className="w-7 h-7 rounded-lg bg-white/20 flex items-center justify-center mx-auto mb-1.5">
                <ShoppingBag className="w-3.5 h-3.5" />
              </div>
              <p className="text-lg font-bold">{usage.sales}</p>
              <p className="text-[10px] opacity-80">مبيعات</p>
            </div>
            <div className="bg-primary text-white rounded-xl p-3 text-center hover:scale-[1.02] transition-all">
              <div className="w-7 h-7 rounded-lg bg-white/20 flex items-center justify-center mx-auto mb-1.5">
                <Package className="w-3.5 h-3.5" />
              </div>
              <p className="text-lg font-bold">{usage.inventory}</p>
              <p className="text-[10px] opacity-80">مخزون</p>
            </div>
            <div className="bg-primary text-white rounded-xl p-3 text-center hover:scale-[1.02] transition-all">
              <div className="w-7 h-7 rounded-lg bg-white/20 flex items-center justify-center mx-auto mb-1.5">
                <Truck className="w-3.5 h-3.5" />
              </div>
              <p className="text-lg font-bold">{usage.suppliers}</p>
              <p className="text-[10px] opacity-80">موردون</p>
            </div>
          </div>

          {/* Store Details */}
          <div className="bg-card/60 border border-border/30 rounded-xl p-3 space-y-2">
            <div className="flex justify-between text-[12px]">
              <span className="text-muted-foreground">الهاتف</span>
              <span className="text-foreground font-medium">{store.phone || "—"}</span>
            </div>
            <div className="flex justify-between text-[12px]">
              <span className="text-muted-foreground">البريد</span>
              <span className="text-foreground font-medium">{store.email || "—"}</span>
            </div>
            <div className="flex justify-between text-[12px]">
              <span className="text-muted-foreground">العملة</span>
              <span className="text-foreground font-medium">{store.currency || "IQD"} / {store.secondaryCurrency || "USD"}</span>
            </div>
            <div className="flex justify-between text-[12px]">
              <span className="text-muted-foreground">سعر الصرف</span>
              <span className="text-foreground font-medium">{store.exchangeRate || "—"}</span>
            </div>
            <div className="flex justify-between text-[12px]">
              <span className="text-muted-foreground">تاريخ الإنشاء</span>
              <span className="text-foreground font-medium">{store.createdAt ? new Date(store.createdAt).toLocaleDateString("ar-IQ") : "—"}</span>
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" onClick={onEditStore}
              className="text-primary hover:bg-primary/10 h-8 px-3 rounded-lg text-[12px]">
              <Pencil className="w-3.5 h-3.5 ml-1" />
              تعديل
            </Button>
            <Button variant="ghost" size="sm" onClick={onToggleStatus}
              className={`h-8 px-3 rounded-lg text-[12px] ${store.isActive ? "text-amber-500 hover:bg-amber-500/10" : "text-primary hover:bg-primary/10"}`}>
              {store.isActive ? <ToggleLeft className="w-3.5 h-3.5 ml-1" /> : <ToggleRight className="w-3.5 h-3.5 ml-1" />}
              {store.isActive ? "تعطيل" : "تفعيل"}
            </Button>
            <Button variant="ghost" size="sm" onClick={onDeleteStore}
              className="text-red-400 hover:bg-red-500/10 h-8 px-3 rounded-lg text-[12px]">
              <Trash2 className="w-3.5 h-3.5 ml-1" />
              حذف
            </Button>
          </div>
        </div>

        {/* Middle Column - Subscription */}
        <div className="space-y-4">
          <h4 className="text-foreground text-[13px] font-semibold flex items-center gap-1.5">
            <CreditCard className="w-4 h-4 text-primary" />
            الاشتراك
          </h4>
          {subscription ? (() => {
            const conf = STATUS_CONFIG[subscription.status] || STATUS_CONFIG.expired;
            const Icon = conf.icon;
            const progressPercent = subscription.endDate && subscription.startDate ?
              Math.max(0, Math.min(100, ((Date.now() - new Date(subscription.startDate).getTime()) / (new Date(subscription.endDate).getTime() - new Date(subscription.startDate).getTime())) * 100)) : 0;

            return (
              <div className={`border ${conf.borderColor} rounded-xl p-3.5 ${conf.bgColor.replace('/10', '/5')}`}>
                <div className="flex items-center justify-between mb-2.5">
                  <div className="flex items-center gap-1.5">
                    <Icon className={`w-4 h-4 ${conf.color}`} />
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${conf.bgColor} ${conf.color}`}>{conf.label}</span>
                  </div>
                  <Button variant="ghost" size="sm"
                    onClick={() => onEditDuration(subscription.id, store.name, subscription.endDate ? new Date(subscription.endDate).toISOString() : null)}
                    className="text-primary hover:bg-primary/10 h-7 px-2 rounded-lg text-[11px]">
                    <CalendarClock className="w-3 h-3 ml-1" />
                    تعديل المدة
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-2 mb-2.5 text-[11px]">
                  <div>
                    <p className="text-muted-foreground">البدء</p>
                    <p className="text-foreground font-medium mt-0.5">{subscription.startDate ? new Date(subscription.startDate).toLocaleDateString("ar-IQ") : "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">الانتهاء</p>
                    <p className={`font-medium mt-0.5 ${isExpiringSoon ? "text-amber-500" : remainingDays !== null && remainingDays <= 0 ? "text-red-500" : "text-foreground"}`}>
                      {subscription.endDate ? new Date(subscription.endDate).toLocaleDateString("ar-IQ") : "—"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 mb-2">
                  <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                    <div className={`h-full rounded-full ${isExpiringSoon ? "bg-amber-500" : "bg-primary"}`} style={{ width: `${progressPercent}%` }} />
                  </div>
                  <span className={`text-[11px] font-medium ${isExpiringSoon ? "text-amber-500" : remainingDays !== null && remainingDays <= 0 ? "text-red-500" : "text-foreground"}`}>
                    {remainingDays !== null ? (remainingDays > 0 ? `${remainingDays} يوم` : "منتهي") : "—"}
                  </span>
                </div>
                <div className="flex gap-1.5 pt-1">
                  {subscription.status === "active" && (
                    <Button variant="ghost" size="sm" onClick={() => onFreezeSub(subscription.id, store.name)}
                      className="text-amber-500 hover:bg-amber-500/10 h-7 px-2 rounded-lg text-[11px]">
                      <Snowflake className="w-3 h-3 ml-1" />
                      تجميد
                    </Button>
                  )}
                  {subscription.status === "suspended" && (
                    <Button variant="ghost" size="sm" onClick={() => onUnfreezeSub(subscription.id)}
                      className="text-primary hover:bg-primary/10 h-7 px-2 rounded-lg text-[11px]">
                      <PlayCircle className="w-3 h-3 ml-1" />
                      إلغاء التجميد
                    </Button>
                  )}
                </div>
              </div>
            );
          })() : (
            <div className="border border-border/30 rounded-xl p-4 bg-muted/20 text-center">
              <CreditCard className="w-6 h-6 text-muted-foreground/40 mx-auto mb-1.5" />
              <p className="text-muted-foreground text-[12px]">لا يوجد اشتراك</p>
            </div>
          )}
        </div>

        {/* Right Column - Users */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-foreground text-[13px] font-semibold flex items-center gap-1.5">
              <Users className="w-4 h-4 text-primary" />
              المستخدمون ({users.length})
            </h4>
            <Button variant="ghost" size="sm" onClick={onAddUser}
              className="text-primary hover:bg-primary/10 h-7 px-2 rounded-lg text-[11px]">
              <UserPlus className="w-3 h-3 ml-1" />
              إضافة
            </Button>
          </div>
          {users.length === 0 ? (
            <div className="border border-border/30 rounded-xl p-4 bg-muted/20 text-center">
              <Users className="w-6 h-6 text-muted-foreground/40 mx-auto mb-1.5" />
              <p className="text-muted-foreground text-[12px]">لا يوجد مستخدمون</p>
            </div>
          ) : (
            <div className="space-y-2 max-h-[250px] overflow-y-auto">
              {users.map((user: any) => {
                const isAdmin = isSystemAdmin(user);
                const roleBadge = getRoleBadge(user.role);
                return (
                  <div key={user.id || user.openId} className={`flex items-center justify-between p-2.5 rounded-xl border transition-colors ${
                    isAdmin ? "border-red-500/20 bg-red-500/3" : "border-border/30 bg-card/40 hover:bg-accent/20"
                  }`}>
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        isAdmin ? "bg-red-500/10" : "bg-primary/8"
                      }`}>
                        <User className={`w-3.5 h-3.5 ${isAdmin ? "text-red-400" : "text-primary"}`} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-foreground text-[12px] font-medium truncate">{user.username || user.displayName || "—"}</p>
                          {isAdmin && (
                            <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-red-500/15 text-red-400 text-[8px] font-bold shrink-0">
                              <ShieldAlert className="w-2 h-2" />
                              محمي
                            </span>
                          )}
                        </div>
                        <span className={`inline-flex px-1.5 py-0.5 rounded-full text-[9px] font-medium ${roleBadge.color}`}>{roleBadge.label}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {!isAdmin && (
                        <>
                          <button onClick={() => onToggleUserStatus(user.openId, !(user.isActive !== false))}
                            className="p-1 rounded hover:bg-accent/30" title={user.isActive !== false ? "تعطيل" : "تفعيل"}>
                            {user.isActive !== false ? <ToggleRight className="w-4 h-4 text-primary" /> : <ToggleLeft className="w-4 h-4 text-red-400" />}
                          </button>
                          <button onClick={() => onEditUser(user)} className="p-1 rounded hover:bg-accent/30" title="تعديل">
                            <Pencil className="w-3.5 h-3.5 text-muted-foreground hover:text-primary" />
                          </button>
                          <button onClick={() => onResetPassword(user)} className="p-1 rounded hover:bg-accent/30" title="كلمة المرور">
                            <Key className="w-3.5 h-3.5 text-muted-foreground hover:text-amber-400" />
                          </button>
                          <button onClick={() => onDeleteUser(user)} className="p-1 rounded hover:bg-accent/30" title="حذف">
                            <Trash2 className="w-3.5 h-3.5 text-muted-foreground hover:text-red-400" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
