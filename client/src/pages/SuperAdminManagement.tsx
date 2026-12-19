import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * Super Admin - Unified Store Management
 * Single professional page combining stores, subscriptions, and users
 */
import { useState, useMemo, useRef } from "react";
import { PendingDialog, PendingDialogContent } from "@/components/super-admin/PendingDialog";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { formatAdminDate } from "@/lib/adminDateFormat";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Search,
  Store,
  Users,
  CreditCard,
  Plus,
  Pencil,
  Trash2,
  Key,
  Save,
  ToggleLeft,
  ToggleRight,
  UserPlus,
  User,
  Snowflake,
  PlayCircle,
  CheckCircle2,
  PauseCircle,
  XCircle,
  Clock,
  Calendar,
  Building2,
  CalendarPlus,
  CalendarMinus,
  CalendarClock,
  ShieldAlert,
  ChevronDown,
  Package,
  Truck,
  ShoppingBag,
} from "lucide-react";
import {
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
import { WorkspaceMetric } from "@/components/WorkspaceMetric";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH, newOwnerPasswordSchema } from "@shared/passwordPolicy";

const STATUS_CONFIG: Record<string, any> = {
  active: { label: "نشط", labelEn: "Active", icon: CheckCircle2, color: "text-[var(--milon-success)]", bgColor: "bg-[var(--milon-surface)]", borderColor: "border-[var(--milon-success)]" },
  suspended: { label: "مجمّد", labelEn: "Suspended", icon: PauseCircle, color: "text-[var(--milon-warning)]", bgColor: "bg-[var(--milon-surface)]", borderColor: "border-[var(--milon-warning)]" },
  cancelled: { label: "محذوف", labelEn: "Deleted", icon: XCircle, color: "text-[var(--milon-danger)]", bgColor: "bg-[var(--milon-surface)]", borderColor: "border-[var(--milon-danger)]" },
  expired: { label: "منتهي", labelEn: "Expired", icon: Clock, color: "text-muted-foreground", bgColor: "bg-[var(--milon-surface)]", borderColor: "border-border" },
};

// ===== INTERFACES =====
interface StoreFormData {
  name: string;
  slug: string;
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
  name: "", slug: "", phone: "", email: "",
  address: "", city: "", country: "", currency: "IQD",
  secondaryCurrency: "USD", exchangeRate: "1480", taxNumber: "",
};

const emptyUserForm: UserFormData = {
  username: "", password: "", displayName: "", role: "user",
  storeId: "", email: "", isActive: true,
};

export default function SuperAdminManagement() {
  const uiCopy = useDisplayCopy();
  const { text, isRtl } = useWorkspaceLanguage();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pickerSearch, setPickerSearch] = useState("");
  const [pickerPage, setPickerPage] = useState(1);
  const utils = trpc.useUtils();
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [expandedStoreId, setExpandedStoreId] = useState<string | null>(null);
  const [showCreateStore, setShowCreateStore] = useState(false);
  // Creation-only credentials never enter the shared edit draft or a mutation cache.
  const [ownerUsername, setOwnerUsername] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [createStorePending, setCreateStorePending] = useState(false);
  const createStorePendingRef = useRef(false);
  const [createStoreError, setCreateStoreError] = useState("");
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
  const { data: storesData, isLoading, isError: storesError, refetch } = trpc.superAdmin.listStores.useQuery({
    search: search || undefined,
    status: statusFilter === "all" ? undefined : statusFilter,
    page, limit: 20,
  });

  const picker = trpc.superAdmin.listStorePicker.useQuery({ search: pickerSearch || undefined, page: pickerPage, limit: 20 }, { enabled: showCreateUser || !!editingUser || showCreateSub });
  const selectedSubscriptionStore = trpc.superAdmin.getStoreDetails.useQuery({ storeId: newSubStoreId }, { enabled: showCreateSub && !!newSubStoreId });
  const subscriptionCreationReady = !selectedSubscriptionStore.isError && !selectedSubscriptionStore.isFetching && !!selectedSubscriptionStore.data && ["none", "expired", "cancelled"].includes(selectedSubscriptionStore.data.subscriptionState);
  // Invalidate all matching pages AND the mounted details query after confirmed writes.
  const refreshStores = async () => {
    await Promise.all([utils.superAdmin.listStores.invalidate(), utils.superAdmin.listStorePicker.invalidate(), utils.superAdmin.getStoreDetails.invalidate()]);
  };
  const { data: planCatalog, isLoading: planLoading, isError: planError } = trpc.superAdmin.listSubscriptionPlans.useQuery();
  const approvedPlan = planCatalog?.plans.find((plan) => plan.planKey === "basic" && plan.status === "approved");

  // ===== MUTATIONS =====
  const updateStore = trpc.superAdmin.updateStore.useMutation({
    onSuccess: () => { void refreshStores(); setEditingStore(null); setStoreFormData(emptyStoreForm); toast.success(text("تم تحديث المتجر", "Store updated")); },
    onError: (err) => toast.error(err.message),
  });

  const deleteStore = trpc.superAdmin.deleteStore.useMutation({
    onSuccess: () => { void refreshStores(); setDeleteConfirmId(null); toast.success(text("تم حذف المتجر", "Store deleted")); },
    onError: (err) => toast.error(err.message),
  });

  const bulkDeleteStores = trpc.superAdmin.bulkDeleteStores.useMutation({
    onSuccess: (data) => {
      void refreshStores(); setShowBulkDeleteConfirm(false);
      if (data.failedStoreIds && data.failedStoreIds.length > 0) {
        // Partial failure - keep failed ones selected
        setSelectedStoreIds(data.failedStoreIds);
        toast.warning(text(uiCopy`تم حذف ${data.deletedCount} متجر بنجاح، فشل ${data.failedStoreIds.length} متجر`, `${data.deletedCount} stores deleted; ${data.failedStoreIds.length} failed`));
      } else {
        setSelectedStoreIds([]);
        toast.success(text(uiCopy`تم حذف ${data.deletedCount} متجر بنجاح`, `${data.deletedCount} stores deleted`));
      }
    },
    onError: (err) => toast.error(err.message),
  });

  const toggleStoreStatus = trpc.superAdmin.updateStoreStatus.useMutation({
    onSuccess: () => { void refreshStores(); toast.success(text("تم تحديث حالة المتجر", "Store status updated")); },
    onError: (err) => toast.error(err.message),
  });

  // User mutations
  const createUser = trpc.superAdmin.createUser.useMutation({
    onSuccess: () => { void refreshStores(); setShowCreateUser(false); setUserFormData(emptyUserForm); toast.success(text("تم إنشاء المستخدم", "User created")); },
    onError: (err) => toast.error(err.message),
  });

  const updateUser = trpc.superAdmin.updateUser.useMutation({
    onSuccess: () => { void refreshStores(); setEditingUser(null); setUserFormData(emptyUserForm); toast.success(text("تم تحديث المستخدم", "User updated")); },
    onError: (err) => toast.error(err.message),
  });

  const deactivateUser = trpc.superAdmin.deactivateUser.useMutation({
    onSuccess: () => { void refreshStores(); setDeleteConfirmUser(null); toast.success(text("تم تعطيل المستخدم", "User deactivated")); },
    onError: (err) => toast.error(err.message),
  });

  const permanentDeleteUser = trpc.superAdmin.deleteUser.useMutation({
    onSuccess: () => { void refreshStores(); setDeleteConfirmUser(null); toast.success(text("تم حذف المستخدم نهائياً", "User permanently deleted")); },
    onError: (err) => toast.error(err.message),
  });

  const resetPassword = trpc.superAdmin.resetPassword.useMutation({
    onSuccess: () => { setResetPasswordUser(null); setNewPassword(""); toast.success(text("تم إعادة تعيين كلمة المرور", "Password reset")); },
    onError: (err) => toast.error(err.message),
  });

  const toggleUserStatus = trpc.superAdmin.toggleUserStatus.useMutation({
    onSuccess: () => { void refreshStores(); toast.success(text("تم تحديث حالة المستخدم", "User status updated")); },
    onError: (err) => toast.error(err.message),
  });

  // Subscription mutations
  const createSub = trpc.superAdmin.createSubscription.useMutation({
    onSuccess: () => { void refreshStores(); setShowCreateSub(false); setNewSubStoreId(""); toast.success(text("تم إنشاء الاشتراك", "Subscription created")); },
    onError: (err) => toast.error(err.message),
  });

  const freezeSub = trpc.superAdmin.freezeSubscription.useMutation({
    onSuccess: () => { void refreshStores(); setFreezeDialog(null); setFreezeReason(""); toast.success(text("تم تجميد الاشتراك", "Subscription suspended")); },
    onError: (err) => toast.error(err.message),
  });

  const unfreezeSub = trpc.superAdmin.unfreezeSubscription.useMutation({
    onSuccess: () => { void refreshStores(); toast.success(text("تم إلغاء التجميد", "Subscription resumed")); },
    onError: (err) => toast.error(err.message),
  });

  const deleteSub = trpc.superAdmin.deleteSubscription.useMutation({
    onSuccess: () => { void refreshStores(); toast.success(text("تم حذف الاشتراك", "Subscription deleted")); },
    onError: (err) => toast.error(err.message),
  });

  const adjustDuration = trpc.superAdmin.adjustSubscriptionDuration.useMutation({
    onSuccess: (data) => { void refreshStores(); setDurationDialog(null); setDurationDays(""); setDurationReason(""); toast.success(text(uiCopy`تم تحديث المدة - ينتهي: ${formatAdminDate(data.newEndDate)}`, `Duration updated - ends: ${formatAdminDate(data.newEndDate)}`)); },
    onError: (err) => toast.error(err.message),
  });

  const setEndDate = trpc.superAdmin.setSubscriptionEndDate.useMutation({
    onSuccess: (data) => { void refreshStores(); setDurationDialog(null); setDurationDate(""); setDurationReason(""); toast.success(text(uiCopy`تم تحديد الانتهاء: ${formatAdminDate(data.newEndDate)}`, `End date set: ${formatAdminDate(data.newEndDate)}`)); },
    onError: (err) => toast.error(err.message),
  });

  const pendingOperation = createStorePending || updateStore.isPending || deleteStore.isPending || bulkDeleteStores.isPending || toggleStoreStatus.isPending || createUser.isPending || updateUser.isPending || resetPassword.isPending || deactivateUser.isPending || permanentDeleteUser.isPending || toggleUserStatus.isPending || createSub.isPending || freezeSub.isPending || unfreezeSub.isPending || deleteSub.isPending || adjustDuration.isPending || setEndDate.isPending;
  const storeDraftDirty = ((showCreateStore || !!editingStore) && JSON.stringify(storeFormData) !== JSON.stringify(emptyStoreForm)) || (showCreateStore && !!(ownerUsername || ownerPassword));
  const userDraftDirty = (showCreateUser || !!editingUser) && JSON.stringify(userFormData) !== JSON.stringify(emptyUserForm);
  useWorkspaceLeaveGuard(pendingOperation || storeDraftDirty || userDraftDirty || (!!resetPasswordUser && !!newPassword) || (!!durationDialog && !!(durationDays || durationDate || durationReason)) || (!!freezeDialog && !!freezeReason), text("يوجد نموذج غير محفوظ أو طلب قيد التنفيذ. هل تريد مغادرة الإدارة؟", "There is an unsaved form or a request in progress. Leave management?"), pendingOperation);

  // ===== HELPERS =====
  const isSystemAdmin = (user: any) => user.role === "admin";

  const getRoleBadge = (role: string) => {
    switch (role) {
      case "admin": return { label: text("مدير النظام", "System administrator"), color: "milon-v8-status--danger" };
      case "store_admin": return { label: text("مدير المتجر", "Store administrator"), color: "milon-v8-status--neutral" };
      default: return { label: text("موظف", "Employee"), color: "bg-primary/20 text-primary" };
    }
  };

  const getRemainingDays = (endDate: string | Date | null) => {
    if (!endDate) return null;
    const diff = new Date(endDate).getTime() - Date.now();
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  };

  // ===== COMPUTED =====
  const stores = storesData?.stores || [];
  const visibleSelectedCount = stores.filter((store: any) => selectedStoreIds.includes(store.id)).length;
  const hiddenSelectedCount = selectedStoreIds.length - visibleSelectedCount;
  const allVisibleSelected = stores.length > 0 && stores.every((store: any) => selectedStoreIds.includes(store.id));
  const stats = useMemo(() => ({
    totalStores: storesData?.total || 0,
    activeStores: stores.filter((store: any) => store.isActive).length,
    activeSubs: stores.filter((store: any) => store.subscriptionState === "active").length,
    frozenSubs: stores.filter((store: any) => store.subscriptionState === "suspended").length,
  }), [storesData]);

  const pickerControl = (id: string, value: string, onValueChange: (id: string) => void) => (
    <div className="space-y-2">
      <Input aria-label={text("بحث مستقل لاختيار المتجر", "Independent store picker search")} value={pickerSearch} onChange={(event) => { setPickerSearch(event.target.value); setPickerPage(1); }} />
      {picker.isError ? <p role="alert">{text("تعذر قراءة المتاجر للاختيار", "Could not read store choices")}</p> : null}
      <StoreCombobox id={id} stores={picker.isError ? [] : (picker.data?.stores || []).map(store => ({ ...store, city: store.city ?? undefined, isActive: store.isActive ?? undefined }))} value={value} onValueChange={onValueChange} disabled={picker.isFetching || picker.isError} placeholder={text("اختر المتجر…", "Select a store…")} />
      <div className="flex flex-wrap items-center gap-2" aria-label={text("صفحات اختيار المتجر", "Store picker pages")}>
        <Button variant="ghost" className="counter-action-secondary min-h-11" disabled={pickerPage <= 1 || picker.isFetching} onClick={() => setPickerPage(previous => previous - 1)}>{text("السابق", "Previous")}</Button>
        <bdi>{pickerPage}</bdi>
        <Button variant="ghost" className="counter-action-secondary min-h-11" disabled={!picker.data?.hasMore || picker.isFetching || picker.isError} onClick={() => setPickerPage(previous => previous + 1)}>{text("التالي", "Next")}</Button>
        {picker.isError && <Button onClick={() => picker.refetch()}>{text("إعادة المحاولة", "Retry")}</Button>}
      </div>
      <p role="status" aria-live="polite">{picker.isFetching ? text("جارِ قراءة الاختيارات", "Loading store choices") : text(uiCopy`اختيارات المتاجر: ${picker.data?.total ?? "—"}`, `Store choices: ${picker.data?.total ?? "—"}`)}</p>
      {value && <p className="break-all">{text("المتجر المحدد:", "Selected store:")} <bdi>{value}</bdi></p>}
    </div>
  );

  // ===== HANDLERS =====
  const handleCreateStoreOpenChange = (open: boolean) => {
    if (createStorePendingRef.current) return;
    setOwnerUsername("");
    setOwnerPassword("");
    setCreateStoreError("");
    setStoreFormData(emptyStoreForm);
    setShowCreateStore(open);
  };

  const handleCreateStore = async () => {
    if (createStorePendingRef.current) return;
    const normalizedOwnerUsername = ownerUsername.trim().toLowerCase();
    if (!storeFormData.name || !storeFormData.slug || !normalizedOwnerUsername || !ownerPassword) {
      toast.error(text("يرجى ملء الحقول المطلوبة", "Please complete the required fields")); return;
    }
    if (normalizedOwnerUsername.length < 3 || normalizedOwnerUsername.length > 100 || !/^[a-zA-Z0-9_]+$/.test(normalizedOwnerUsername)) {
      toast.error(text("اسم مستخدم المالك يجب أن يكون من 3 إلى 100 حرف إنجليزي أو رقم أو شرطة سفلية", "Owner username must be 3–100 English letters, digits or underscores")); return;
    }
    if (!newOwnerPasswordSchema.safeParse(ownerPassword).success) {
      toast.error(text("كلمة مرور المالك يجب أن تكون من 8 إلى 128 حرفاً وتحتوي على حرف ورقم", "Owner password must be 8–128 characters and contain a letter and a digit")); return;
    }
    // useMutation retains submitted variables and raw errors in TanStack's cache.
    // Keep this credential-bearing request on the existing authenticated client only.
    createStorePendingRef.current = true;
    setCreateStorePending(true);
    setCreateStoreError("");
    setOwnerPassword("");
    try {
      await utils.client.superAdmin.createStore.mutate({
        name: storeFormData.name, slug: storeFormData.slug, ownerUsername: normalizedOwnerUsername, ownerPassword,
        phone: storeFormData.phone || undefined, email: storeFormData.email || undefined,
        address: storeFormData.address || undefined, city: storeFormData.city || undefined,
        country: storeFormData.country || undefined, currency: storeFormData.currency || undefined,
        secondaryCurrency: storeFormData.secondaryCurrency || undefined,
        exchangeRate: storeFormData.exchangeRate || undefined, taxNumber: storeFormData.taxNumber || undefined,
      });
      void refreshStores();
      setShowCreateStore(false);
      setStoreFormData(emptyStoreForm);
      setOwnerUsername("");
      toast.success(text("تم إنشاء المتجر بنجاح", "Store created successfully"));
    } catch {
      // Raw server errors may echo credentials; never retain or display them here.
      const message = text("تعذر إنشاء المتجر. تحقق من البيانات وأعد إدخال كلمة مرور المالك للمحاولة مجدداً.", "Could not create the store. Check the details and re-enter the owner password to retry.");
      setCreateStoreError(message);
      toast.error(message);
    } finally {
      createStorePendingRef.current = false;
      setCreateStorePending(false);
    }
  };

  const handleEditStore = () => {
    if (updateStore.isPending) return;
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
    setOwnerUsername("");
    setOwnerPassword("");
    setEditingStore(store);
    setStoreFormData({
      name: store.name || "", slug: store.slug || "",
      phone: store.phone || "", email: store.email || "", address: store.address || "",
      city: store.city || "", country: store.country || "", currency: store.currency || "IQD",
      secondaryCurrency: store.secondaryCurrency || "USD", exchangeRate: store.exchangeRate || "1480",
      taxNumber: store.taxNumber || "",
    });
  };

  const handleCreateUser = () => {
    if (createUser.isPending) return;
    if (!userFormData.username || !userFormData.password || !userFormData.storeId) {
      toast.error(text("يرجى ملء الحقول المطلوبة", "Please complete the required fields")); return;
    }
    createUser.mutate({
      username: userFormData.username, password: userFormData.password,
      displayName: userFormData.displayName || undefined, role: userFormData.role,
      storeId: userFormData.storeId, email: userFormData.email || undefined, isActive: userFormData.isActive,
    });
  };

  const handleEditUser = () => {
    if (updateUser.isPending) return;
    if (!editingUser) return;
    updateUser.mutate({
      userId: editingUser.openId,
      username: userFormData.username || undefined, displayName: userFormData.displayName || undefined,
      role: userFormData.role, storeId: userFormData.storeId || undefined,
      email: userFormData.email || undefined, isActive: userFormData.isActive,
    });
  };

  const handleResetPassword = () => {
    if (resetPassword.isPending) return;
    if (!resetPasswordUser || !newPassword) { toast.error(text("يرجى إدخال كلمة المرور الجديدة", "Please enter the new password")); return; }
    if (newPassword.length < MIN_PASSWORD_LENGTH) { toast.error(text("كلمة المرور يجب أن تكون 8 أحرف على الأقل", "Password must contain at least 8 characters")); return; }
    resetPassword.mutate({ userId: resetPasswordUser.openId, newPassword });
  };

  const handleCreateSub = () => {
    if (createSub.isPending) return;
    if (!newSubStoreId || !subscriptionCreationReady) { toast.error(text("يرجى اختيار المتجر", "Please select a store")); return; }
    createSub.mutate({
      storeId: newSubStoreId, plan: "basic", months: 12,
      notes: "اشتراك سنوي وفق الخطة المعتمدة",
    });
  };

  const handleDurationSubmit = () => {
    if (adjustDuration.isPending || setEndDate.isPending) return;
    if (!durationDialog) return;
    if (durationAction === "set") {
      if (!durationDate) { toast.error(text("يرجى تحديد التاريخ", "Please select a date")); return; }
      setEndDate.mutate({ id: durationDialog.subId, endDate: new Date(durationDate).toISOString(), reason: durationReason || undefined });
    } else {
      const days = parseInt(durationDays);
      if (!days || days <= 0) { toast.error(text("يرجى إدخال عدد أيام صحيح", "Please enter a valid number of days")); return; }
      adjustDuration.mutate({ id: durationDialog.subId, days: durationAction === "reduce" ? -days : days, reason: durationReason || undefined });
    }
  };

  return (
    <CounterPage page="super-admin-management" className="milon-v8-page">
      <div data-milon-page="SuperAdminManagement" dir={isRtl ? "rtl" : "ltr"} className="min-w-0 space-y-4">
        <CounterPageHeader
          eyebrow={text("الإدارة المركزية", "Central administration")}
          title={text("إدارة المتاجر", "Store management")}
          subtitle={text("سجل تشغيلي موحّد للمتاجر والاشتراكات والمستخدمين", "Unified operational register for stores, subscriptions and users")}
          icon={Building2}
          actions={
            <>
              <Button
                onClick={() => { setShowCreateSub(true); setNewSubStoreId(""); }}
                className="counter-action-secondary h-11 px-4 text-sm"
              >
                <CreditCard className="w-4 h-4 me-1.5" />
                {text("اشتراك جديد", "New subscription")}</Button>
              <Button
                onClick={() => { setShowCreateUser(true); setUserFormData(emptyUserForm); }}
                className="counter-action-secondary h-11 px-4 text-sm"
              >
                <UserPlus className="w-4 h-4 me-1.5" />
                {text("مستخدم جديد", "New user")}</Button>
              <Button
                onClick={() => handleCreateStoreOpenChange(true)}
                className="counter-action-primary h-12 px-5 text-base"
              >
                <Plus className="w-4 h-4 me-1.5" />
                {text("متجر جديد", "New store")}</Button>
            </>
          }
        />

        <section className="grid grid-cols-1 sm:grid-cols-2 gap-3 lg:grid-cols-4" aria-label={text("ملخص المتاجر والاشتراكات", "Store and subscription summary")}>
          <WorkspaceMetric icon={Store} label={text("المتاجر المطابقة", "Matching stores")} helper={text("إجمالي نتائج البحث من الخادم", "All matching stores from the server")} value={<span className="counter-num">{storesData && !storesError ? Number(stats.totalStores || 0).toLocaleString("en-US") : "—"}</span>} />
          <WorkspaceMetric icon={CheckCircle2} label={text("النشطة ضمن النتائج", "Active in results")} helper={text("ضمن المتاجر المعروضة", "Within displayed stores")} value={<span className="counter-num">{storesData && !storesError ? Number(stats.activeStores || 0).toLocaleString("en-US") : "—"}</span>} tone="green" />
          <WorkspaceMetric icon={CreditCard} label={text("اشتراكات نشطة", "Active subscriptions")} helper={text("الاشتراك الفعلي في هذه الصفحة", "Effective subscription on this page")} value={<span className="counter-num">{storesData && !storesError ? Number(stats.activeSubs || 0).toLocaleString("en-US") : "—"}</span>} />
          <WorkspaceMetric
            icon={PauseCircle}
            label={text("اشتراكات مجمّدة", "Suspended subscriptions")} helper={text("الاشتراك الفعلي في هذه الصفحة", "Effective subscription on this page")}
            value={<span className="counter-num">{storesData && !storesError ? Number(stats.frozenSubs || 0).toLocaleString("en-US") : "—"}</span>}
            tone={Number(stats.frozenSubs || 0) > 0 ? "orange" : "neutral"}
          />
        </section>

        <CounterToolbar label={text("بحث وتصفية المتاجر", "Search and filter stores")} className="justify-between">
          <div className="relative min-w-[min(100%,20rem)] flex-1 lg:max-w-md">
            <Search className="absolute end-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
            <Input
              placeholder={text("بحث عن متجر...", "Search stores…")}
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              aria-label={text("بحث عن متجر", "Search stores")} className="ps-10 bg-card border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>
          <div className="flex min-h-11 flex-wrap items-center border border-border bg-card p-1" role="group" aria-label={text("حالة المتجر", "Store status")}>
            {[{ value: "all" as const, label: text("الكل", "All") }, { value: "active" as const, label: text("نشط", "Active") }, { value: "inactive" as const, label: text("معطل", "Inactive") }].map((f) => (
              <button
                key={f.value}
                type="button"
                aria-pressed={statusFilter === f.value}
                onClick={() => { setStatusFilter(f.value); setPage(1); }}
                className={`min-h-11 rounded-xl border px-3 text-sm font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)] ${
                  statusFilter === f.value
                    ? "border-[var(--milon-action)] bg-[var(--milon-selected)] text-[var(--milon-ink)]"
                    : "border-transparent text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </CounterToolbar>

        <aside className="counter-summary justify-between border-[var(--milon-danger)] bg-[var(--milon-surface)]" aria-label={text("حماية حساب مدير النظام", "System administrator protection")}>
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center border border-[var(--milon-danger)] bg-[var(--milon-surface)] text-[var(--milon-danger)]">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-foreground">{text("حساب مدير النظام محمي", "System administrator account is protected")}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{text("حساب مستقل غير مرتبط بأي متجر ويحتفظ بصلاحيات النظام الكاملة.", "An independent account, not linked to a store, retaining full system permissions.")}</p>
            </div>
          </div>
          <span className="counter-status shrink-0 border border-[var(--milon-danger)] bg-[var(--milon-surface)] text-[var(--milon-danger)]">Super Admin</span>
        </aside>

        {selectedStoreIds.length > 0 && (
          <div className="counter-summary justify-between border-[var(--milon-danger)] bg-[var(--milon-surface)]" role="status">
            <span className="text-sm font-extrabold text-[var(--milon-danger)]">
              {text(uiCopy`تم تحديد ${selectedStoreIds.length} متجر · ${visibleSelectedCount} ضمن النتائج · ${hiddenSelectedCount} خارجها`, `${selectedStoreIds.length} selected · ${visibleSelectedCount} in results · ${hiddenSelectedCount} outside results`)}
            </span>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSelectedStoreIds([])}
                className="counter-action-secondary px-3 text-sm"
              >
                {text("إلغاء التحديد", "Clear selection")}</Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setShowBulkDeleteConfirm(true)}
                className="border border-[var(--milon-danger)] bg-[var(--milon-danger)] px-3 text-sm text-[var(--milon-surface)] hover:opacity-90"
              >
                {text("حذف المحدد (", "Delete selected (")}<span className="counter-num">{selectedStoreIds.length}</span>)
              </Button>
            </div>
          </div>
        )}

        <CounterPanel
          title={text("سجل المتاجر", "Store register")}
          actions={<span className="text-sm font-bold text-muted-foreground">{isLoading ? text("جارِ التحميل", "Loading") : text(uiCopy`${stores.length} متجر`, `${stores.length} stores`)}</span>}
          className="milon-v8-panel min-w-0"
        >
          {isLoading ? (
            <div className="space-y-2" aria-label={text("جارِ تحميل المتاجر", "Loading stores")}>
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-14 border border-[var(--counter-grid)] bg-[var(--counter-bar)] animate-pulse" />
              ))}
            </div>
          ) : storesError ? (
            <div className="milon-v8-state space-y-3" role="alert">
              <p>{text("تعذر تحميل المتاجر. لم تُفسّر النتيجة كقائمة فارغة.", "Could not load stores. This is not an empty list.")}</p>
              <Button className="counter-action-secondary" onClick={() => refetch()}>{text("إعادة المحاولة", "Retry")}</Button>
            </div>
          ) : stores.length === 0 ? (
            <div className="border border-dashed border-[var(--counter-line)] px-4 py-14 text-center">
              <Store className="mx-auto mb-3 h-7 w-7 text-muted-foreground" aria-hidden="true" />
              <p className="text-base font-extrabold text-foreground">{search || statusFilter !== "all" ? text("لا توجد نتائج مطابقة", "No matching results") : text("لا توجد متاجر", "No stores yet")}</p>
              <p className="mt-1 text-sm text-muted-foreground">{search || statusFilter !== "all" ? text("راجع البحث أو حالة المتجر المحددة.", "Review your search or status filter.") : text("قم بإنشاء متجر جديد للبدء.", "Create a store to get started.")}</p>
            </div>
          ) : (
            <div className="counter-table-wrap border-0 rounded-none bg-transparent">
              <div className="min-w-0 divide-y divide-[var(--counter-grid)]">
                <div className="flex items-center gap-4 border-b border-[var(--counter-line)] bg-[var(--counter-bar)] px-4 py-3">
                  <div onClick={(e) => e.stopPropagation()}>
                    <Checkbox
                      aria-label={text("تحديد النتائج المعروضة", "Select displayed results")}
                      checked={allVisibleSelected ? true : visibleSelectedCount > 0 ? "indeterminate" : false}
                      onCheckedChange={(checked) => {
                        if (checked === true) {
                          setSelectedStoreIds(Array.from(new Set([...selectedStoreIds, ...stores.map((s: any) => s.id)])));
                        } else {
                          setSelectedStoreIds(selectedStoreIds.filter((id) => !stores.some((store: any) => store.id === id)));
                        }
                      }}
                      className="border-border data-[state=checked]:bg-primary data-[state=checked]:border-primary"
                    />
                  </div>
                  <span className="text-sm font-extrabold text-foreground">
                    {selectedStoreIds.length > 0 ? <><span className="counter-num">{selectedStoreIds.length}</span> {text("محدد", "selected")}</> : text("تحديد الكل", "Select displayed results")}
                  </span>
                  <div className="ms-auto hidden sm:grid grid-cols-[9rem_5rem_2.75rem] gap-4 text-xs font-extrabold text-muted-foreground">
                    <span>{text("الاشتراك", "Subscription")}</span>
                    <span>{text("المستخدمون", "Users")}</span>
                    <span>{text("تفاصيل", "Details")}</span>
                  </div>
                </div>
                {stores.map((store: any) => {
                  const sub = store.subscription;
                  const remainingDays = sub ? getRemainingDays(sub.endDate) : null;
                  const isExpiringSoon = remainingDays !== null && remainingDays > 0 && remainingDays <= 30;
                  const isExpanded = expandedStoreId === store.id;
                  const isSelected = selectedStoreIds.includes(store.id);

                  return (
                    <div key={store.id}>
                      <div
                        className={`flex min-h-[76px] flex-wrap sm:flex-nowrap items-center gap-3 px-4 py-3 cursor-pointer transition-colors ${
                          isSelected
                            ? "bg-[var(--counter-selected)]"
                            : isExpanded
                              ? "bg-[var(--counter-hover)]"
                              : "hover:bg-[var(--counter-hover)]"
                        }`}
                        onClick={() => setExpandedStoreId(isExpanded ? null : store.id)}
                      >
                        <div onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            aria-label={text(uiCopy`تحديد المتجر ${store.name}`, `Select ${store.name}`)}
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
                        <span className={`flex h-10 w-10 shrink-0 items-center justify-center border ${store.isActive ? "border-[var(--milon-line)] bg-[var(--milon-selected)] text-[var(--milon-ink)]" : "border-[var(--milon-danger)] bg-[var(--milon-surface)] text-[var(--milon-danger)]"}`}>
                          <Store className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p dir="auto" className="break-words text-base font-extrabold text-foreground">{store.name}</p>
                            <span className={`counter-status border ${store.isActive ? "border-[var(--milon-success)] bg-[var(--milon-surface)] text-[var(--milon-success)]" : "border-[var(--milon-danger)] bg-[var(--milon-surface)] text-[var(--milon-danger)]"}`}>
                              {store.isActive ? text("نشط", "Active") : text("معطل", "Inactive")}
                            </span>
                          </div>
                          <p className="mt-1 break-all text-sm text-muted-foreground"><bdi dir="ltr">{store.slug}</bdi>{store.city ? ` • ${store.city}` : ""}</p>
                        </div>
                        <div className="grid w-full grid-cols-[minmax(0,1fr)_5rem_2.75rem] items-center gap-3 sm:w-auto sm:grid-cols-[9rem_5rem_2.75rem] sm:shrink-0">
                          {store.subscriptionState === "unknown" ? (
                            <span className="milon-v8-muted text-sm">{text("تعذر التحقق من الاشتراك", "Subscription unverified")}</span>
                          ) : sub ? (
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                {(() => {
                                  const conf = STATUS_CONFIG[store.subscriptionState] || STATUS_CONFIG.expired;
                                  const Icon = conf.icon;
                                  return <Icon className={`h-3.5 w-3.5 ${conf.color}`} aria-hidden="true" />;
                                })()}
                                <span className={`text-sm font-bold ${isExpiringSoon ? "text-[var(--milon-warning)]" : remainingDays !== null && remainingDays <= 0 ? "text-[var(--milon-danger)]" : "text-foreground"}`}>
                                  {remainingDays !== null ? (remainingDays > 0 ? <><span className="counter-num">{remainingDays}</span> {text("يوم متبقٍ", "days remaining")}</> : text("منتهي", "Expired")) : "—"}
                                </span>
                              </div>
                              <p className="mt-1 text-xs text-muted-foreground"><span className="counter-num">{sub.endDate ? formatAdminDate(sub.endDate) : "—"}</span></p>
                            </div>
                          ) : (
                            <span className="text-sm text-muted-foreground">{text("بدون اشتراك", "No subscription")}</span>
                          )}
                          <span className="flex min-h-10 min-w-[4rem] items-center justify-center gap-1.5 border border-[var(--counter-grid)] bg-[var(--milon-surface)] text-sm font-bold text-foreground">
                            <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                            <span className="counter-num">{store.memberCount || 0}</span>
                          </span>
                          <button type="button" aria-label={text(uiCopy`تفاصيل المتجر ${store.name}`, `Details for ${store.name}`)}
                            aria-expanded={isExpanded} aria-controls={`store-details-${store.id}`}
                            onClick={(event) => { event.stopPropagation(); setExpandedStoreId(isExpanded ? null : store.id); }}
                            className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-muted)] hover:bg-[var(--milon-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]">
                            <ChevronDown className={`h-4 w-4 transition-transform motion-reduce:transition-none ${isExpanded ? "rotate-180" : ""}`} aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div id={`store-details-${store.id}`} role="region" aria-label={text(uiCopy`تفاصيل المتجر ${store.name}`, `Details for ${store.name}`)} className="min-w-0">
                        <StoreExpandedDetails
                          store={store}
                          subscription={sub}
                          subscriptionLoading={false}
                          subscriptionError={store.subscriptionState === "unknown"}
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
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </CounterPanel>

        <nav className="flex flex-wrap items-center gap-3" aria-label={text("صفحات المتاجر", "Store pages")}>
          <Button variant="ghost" className="counter-action-secondary min-h-11" disabled={page <= 1 || isLoading} onClick={() => setPage(previous => previous - 1)}>{text("السابق", "Previous")}</Button>
          <span role="status" aria-live="polite">{text(uiCopy`الصفحة ${page} · ${storesData?.total ?? "—"} نتيجة`, `Page ${page} · ${storesData?.total ?? "—"} results`)}</span>
          <Button variant="ghost" className="counter-action-secondary min-h-11" disabled={!storesData?.hasMore || isLoading || storesError} onClick={() => setPage(previous => previous + 1)}>{text("التالي", "Next")}</Button>
          <Button className="counter-action-secondary min-h-11" onClick={() => void refreshStores()}>{text("تحديث القائمة والتفاصيل", "Refresh list and details")}</Button>
        </nav>

        {/* ===== DIALOGS ===== */}

        {/* Create Store Dialog */}
        <PendingDialog pending={createStorePending} open={showCreateStore} onOpenChange={handleCreateStoreOpenChange}>
          <PendingDialogContent pending={createStorePending} className="bg-card border-border text-foreground rounded-xl max-w-lg max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">{text("إنشاء متجر جديد", "Create a store")}</DialogTitle>
              <DialogDescription>{text("أكمل الحقول المطلوبة ثم أكد الإنشاء. لا تُحفظ البيانات حتى يستجيب الخادم بنجاح.", "Complete required fields, then confirm. Data is not saved until the server confirms success.")}</DialogDescription>
            </DialogHeader>
            <div className="milon-v8-dialog-body min-h-0 overflow-y-auto space-y-4 mt-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="milon-management-field-1" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("اسم المتجر *", "Store name *")}</label>
                  <Input id="milon-management-field-1" aria-required="true" value={storeFormData.name} onChange={(e) => setStoreFormData(f => ({ ...f, name: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
                <div>
                  <label htmlFor="milon-management-field-2" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("المعرف (Slug) *", "Slug *")}</label>
                  <Input id="milon-management-field-2" aria-required="true" dir="ltr" value={storeFormData.slug} onChange={(e) => setStoreFormData(f => ({ ...f, slug: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
              </div>
              <div>
                <label htmlFor="milon-management-field-3" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("اسم مستخدم المالك الجديد *", "New owner username *")}</label>
                <Input id="milon-management-field-3" name="ownerUsername" dir="ltr" required aria-required="true" minLength={3} maxLength={100} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-describedby="milon-management-owner-username-help" value={ownerUsername} onChange={(e) => setOwnerUsername(e.target.value)}
                  className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                <p id="milon-management-owner-username-help" className="text-muted-foreground text-xs mt-1">{text("حساب دخول جديد لمالك المتجر: من 3 إلى 100 حرف إنجليزي أو رقم أو شرطة سفلية. يُحفظ بأحرف صغيرة.", "A new login for the store owner: 3–100 English letters, digits or underscores. Saved in lowercase.")}</p>
              </div>
              <div>
                <label htmlFor="milon-management-owner-password" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("كلمة مرور المالك الجديد *", "New owner password *")}</label>
                <Input id="milon-management-owner-password" name="ownerPassword" type="password" dir="ltr" required aria-required="true" minLength={MIN_PASSWORD_LENGTH} maxLength={MAX_PASSWORD_LENGTH} autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-describedby="milon-management-owner-password-help" value={ownerPassword} onChange={(e) => setOwnerPassword(e.target.value)}
                  className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                <p id="milon-management-owner-password-help" className="text-muted-foreground text-xs mt-1">{text("من 8 إلى 128 حرفاً وتحتوي على حرف ورقم. لن تظهر كلمة المرور بعد الإرسال.", "8–128 characters, including a letter and a digit. The password is cleared after submission.")}</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="milon-management-field-4" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("الهاتف", "Phone")}</label>
                  <Input id="milon-management-field-4" dir="ltr" inputMode="tel" value={storeFormData.phone} onChange={(e) => setStoreFormData(f => ({ ...f, phone: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
                <div>
                  <label htmlFor="milon-management-field-5" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("البريد الإلكتروني", "Email")}</label>
                  <Input id="milon-management-field-5" dir="ltr" inputMode="email" value={storeFormData.email} onChange={(e) => setStoreFormData(f => ({ ...f, email: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="milon-management-field-6" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("المدينة", "City")}</label>
                  <Input id="milon-management-field-6" value={storeFormData.city} onChange={(e) => setStoreFormData(f => ({ ...f, city: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
                <div>
                  <label htmlFor="milon-management-field-7" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("البلد", "Country")}</label>
                  <Input id="milon-management-field-7" value={storeFormData.country} onChange={(e) => setStoreFormData(f => ({ ...f, country: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
              </div>
              <div>
                <label htmlFor="milon-management-field-8" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("العنوان", "Address")}</label>
                <Input id="milon-management-field-8" value={storeFormData.address} onChange={(e) => setStoreFormData(f => ({ ...f, address: e.target.value }))}
                  className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="milon-management-field-9" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("العملة الرئيسية", "Primary currency")}</label>
                  <Input id="milon-management-field-9" dir="ltr" value={storeFormData.currency} onChange={(e) => setStoreFormData(f => ({ ...f, currency: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
                <div>
                  <label htmlFor="milon-management-field-10" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("العملة الثانوية", "Secondary currency")}</label>
                  <Input id="milon-management-field-10" dir="ltr" value={storeFormData.secondaryCurrency} onChange={(e) => setStoreFormData(f => ({ ...f, secondaryCurrency: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
                <div>
                  <label htmlFor="milon-management-field-11" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("سعر الصرف", "Exchange rate")}</label>
                  <Input id="milon-management-field-11" dir="ltr" inputMode="decimal" value={storeFormData.exchangeRate} onChange={(e) => setStoreFormData(f => ({ ...f, exchangeRate: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
              </div>
              <div className="milon-v8-dialog-footer sticky bottom-0 flex flex-wrap gap-3 border-t border-[var(--milon-line)] bg-[var(--milon-surface)] pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                {createStoreError && <p role="alert" className="basis-full text-[var(--milon-danger)]">{createStoreError}</p>}
                <Button onClick={handleCreateStore} disabled={createStorePending}
                  className="counter-action-primary flex-1 h-12 text-base">
                  <Plus className="w-4 h-4 me-1.5" />
                  {createStorePending ? text("جاري الإنشاء...", "Creating…") : text("إنشاء المتجر", "Create store")}
                </Button>
                <Button variant="ghost" onClick={() => handleCreateStoreOpenChange(false)}
                  className="counter-action-secondary h-11 px-4 text-sm">{text("إلغاء", "Cancel")}</Button>
              </div>
            </div>
          </PendingDialogContent>
        </PendingDialog>

        {/* Edit Store Dialog */}
        <PendingDialog pending={updateStore.isPending} open={!!editingStore} onOpenChange={() => setEditingStore(null)}>
          <PendingDialogContent pending={updateStore.isPending} className="bg-card border-border text-foreground rounded-xl max-w-lg max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">{text("تعديل المتجر:", "Edit store:")}{editingStore?.name}</DialogTitle>
              <DialogDescription>{text("تعديل بيانات المتجر المحدد مع الحفاظ على هويته.", "Edit the selected store information while preserving its identity.")}</DialogDescription>
            </DialogHeader>
            <div className="milon-v8-dialog-body min-h-0 overflow-y-auto space-y-4 mt-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="milon-management-field-12" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("اسم المتجر", "Store name")}</label>
                  <Input id="milon-management-field-12" value={storeFormData.name} onChange={(e) => setStoreFormData(f => ({ ...f, name: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
                <div>
                  <label htmlFor="milon-management-field-13" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("المعرف (Slug)", "Slug")}</label>
                  <Input id="milon-management-field-13" dir="ltr" value={storeFormData.slug} onChange={(e) => setStoreFormData(f => ({ ...f, slug: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="milon-management-field-14" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("الهاتف", "Phone")}</label>
                  <Input id="milon-management-field-14" dir="ltr" inputMode="tel" value={storeFormData.phone} onChange={(e) => setStoreFormData(f => ({ ...f, phone: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
                <div>
                  <label htmlFor="milon-management-field-15" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("البريد الإلكتروني", "Email")}</label>
                  <Input id="milon-management-field-15" dir="ltr" inputMode="email" value={storeFormData.email} onChange={(e) => setStoreFormData(f => ({ ...f, email: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="milon-management-field-16" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("المدينة", "City")}</label>
                  <Input id="milon-management-field-16" value={storeFormData.city} onChange={(e) => setStoreFormData(f => ({ ...f, city: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
                <div>
                  <label htmlFor="milon-management-field-17" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("البلد", "Country")}</label>
                  <Input id="milon-management-field-17" value={storeFormData.country} onChange={(e) => setStoreFormData(f => ({ ...f, country: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
              </div>
              <div>
                <label htmlFor="milon-management-field-18" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("العنوان", "Address")}</label>
                <Input id="milon-management-field-18" value={storeFormData.address} onChange={(e) => setStoreFormData(f => ({ ...f, address: e.target.value }))}
                  className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="milon-management-field-19" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("العملة الرئيسية", "Primary currency")}</label>
                  <Input id="milon-management-field-19" dir="ltr" value={storeFormData.currency} onChange={(e) => setStoreFormData(f => ({ ...f, currency: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
                <div>
                  <label htmlFor="milon-management-field-20" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("العملة الثانوية", "Secondary currency")}</label>
                  <Input id="milon-management-field-20" dir="ltr" value={storeFormData.secondaryCurrency} onChange={(e) => setStoreFormData(f => ({ ...f, secondaryCurrency: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
                <div>
                  <label htmlFor="milon-management-field-21" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("سعر الصرف", "Exchange rate")}</label>
                  <Input id="milon-management-field-21" dir="ltr" inputMode="decimal" value={storeFormData.exchangeRate} onChange={(e) => setStoreFormData(f => ({ ...f, exchangeRate: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
              </div>
              <div className="milon-v8-dialog-footer sticky bottom-0 flex flex-wrap gap-3 border-t border-[var(--milon-line)] bg-[var(--milon-surface)] pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                {updateStore.error && <p role="alert" className="basis-full text-[var(--milon-danger)]">{updateStore.error.message}</p>}
                <Button onClick={handleEditStore} disabled={updateStore.isPending}
                  className="counter-action-primary flex-1 h-12 text-base">
                  <Save className="w-4 h-4 me-1.5" />
                  {updateStore.isPending ? text("جاري الحفظ...", "Saving…") : text("حفظ التعديلات", "Save changes")}
                </Button>
                <Button variant="ghost" onClick={() => setEditingStore(null)}
                  className="counter-action-secondary h-11 px-4 text-sm">{text("إلغاء", "Cancel")}</Button>
              </div>
            </div>
          </PendingDialogContent>
        </PendingDialog>

        {/* Delete Store Confirmation */}
        <PendingDialog pending={deleteStore.isPending} open={!!deleteConfirmId} onOpenChange={() => setDeleteConfirmId(null)}>
          <PendingDialogContent pending={deleteStore.isPending} className="bg-card border-border text-foreground rounded-xl max-w-md" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">{text("حذف المتجر", "Delete store")}</DialogTitle>
              <DialogDescription><bdi>{stores.find((store: any) => store.id === deleteConfirmId)?.name || deleteConfirmId}</bdi></DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <div className="border border-[var(--milon-warning)] bg-[var(--milon-surface)] p-4">
                <h3 className="text-[var(--milon-warning)] text-sm font-extrabold mb-1">{text("تعطيل المتجر", "Deactivate store")}</h3>
                <p className="text-muted-foreground text-[0.75rem] mb-3">{text("سيتم تعطيل المتجر مع إمكانية إعادة تفعيله لاحقاً.", "The store will be deactivated and can be reactivated later.")}</p>
                <Button onClick={() => deleteConfirmId && deleteStore.mutate({ storeId: deleteConfirmId, hardDelete: false })} disabled={deleteStore.isPending}
                  className="w-full min-h-11 border border-[var(--milon-warning)] bg-[var(--milon-surface)] text-[var(--milon-warning)] hover:bg-[var(--milon-hover)] text-sm font-bold">
                  {deleteStore.isPending ? text("جاري التعطيل...", "Deactivating…") : text("تعطيل فقط", "Deactivate only")}
                </Button>
              </div>
              <div className="border border-[var(--milon-danger)] bg-[var(--milon-surface)] p-4">
                <h3 className="text-[var(--milon-danger)] text-sm font-extrabold mb-1">{text("حذف نهائي", "Permanent deletion")}</h3>
                <p className="text-muted-foreground text-[0.75rem] mb-3">{text("سيتم حذف المتجر وجميع بياناته نهائياً بدون إمكانية الاسترجاع.", "The store and all its data will be permanently deleted and cannot be recovered.")}</p>
                <Button onClick={() => deleteConfirmId && deleteStore.mutate({ storeId: deleteConfirmId, hardDelete: true })} disabled={deleteStore.isPending}
                  className="w-full min-h-11 border border-[var(--milon-danger)] bg-[var(--milon-surface)] text-[var(--milon-danger)] hover:bg-[var(--milon-danger)] hover:text-[var(--milon-surface)] text-sm font-bold">
                  {deleteStore.isPending ? text("جاري الحذف...", "Deleting…") : text("حذف نهائي", "Permanent deletion")}
                </Button>
              </div>
            </div>
          </PendingDialogContent>
        </PendingDialog>

        {/* Bulk Delete Stores Confirmation */}
        <PendingDialog pending={bulkDeleteStores.isPending} open={showBulkDeleteConfirm} onOpenChange={setShowBulkDeleteConfirm}>
          <PendingDialogContent pending={bulkDeleteStores.isPending} className="bg-card border-border text-foreground rounded-xl max-w-md" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">{text("حذف", "Delete")}{selectedStoreIds.length} {text("متجر", "stores")}</DialogTitle>
              <DialogDescription className="text-muted-foreground text-[0.8125rem]">
                {text("راجع المتاجر المحددة ثم اختر التعطيل القابل لإعادة التفعيل أو الحذف النهائي غير القابل للاسترجاع.", "Review selected stores, then choose reversible deactivation or irreversible permanent deletion.")}
              </DialogDescription>
              <div className="max-h-40 overflow-y-auto milon-v8-scroll rounded-xl border border-[var(--milon-line)] p-3 text-sm">
                <p className="mb-2">{text(uiCopy`${visibleSelectedCount} ضمن النتائج و${hiddenSelectedCount} خارجها؛ يشمل الإجراء كل المحدد.`, `${visibleSelectedCount} in results and ${hiddenSelectedCount} outside them; this action includes all selected stores.`)}</p>
                <ul className="space-y-1">{selectedStoreIds.map((id) => <li key={id} className="break-words"><bdi>{stores.find((store: any) => store.id === id)?.name || id}</bdi></li>)}</ul>
              </div>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <div className="border border-[var(--milon-warning)] bg-[var(--milon-surface)] p-4">
                <h3 className="text-[var(--milon-warning)] text-sm font-extrabold mb-1">{text("تعطيل المتاجر", "Deactivate stores")}</h3>
                <p className="text-muted-foreground text-[0.75rem] mb-3">{text("سيتم تعطيل", "Will deactivate")}{selectedStoreIds.length} {text("متجر مع إمكانية إعادة تفعيلها لاحقاً.", "stores, which can be reactivated later.")}</p>
                <Button
                  onClick={() => bulkDeleteStores.mutate({ storeIds: selectedStoreIds, hardDelete: false })}
                  disabled={bulkDeleteStores.isPending}
                  className="w-full min-h-11 border border-[var(--milon-warning)] bg-[var(--milon-surface)] text-[var(--milon-warning)] hover:bg-[var(--milon-hover)] text-sm font-bold"
                >
                  {bulkDeleteStores.isPending ? text("جاري التعطيل...", "Deactivating…") : text(uiCopy`تعطيل ${selectedStoreIds.length} متجر`, `Deactivate ${selectedStoreIds.length} stores`)}
                </Button>
              </div>
              <div className="border border-[var(--milon-danger)] bg-[var(--milon-surface)] p-4">
                <h3 className="text-[var(--milon-danger)] text-sm font-extrabold mb-1">{text("حذف نهائي", "Permanent deletion")}</h3>
                <p className="text-muted-foreground text-[0.75rem] mb-3">{text("سيتم حذف", "Will delete")}{selectedStoreIds.length} {text("متجر وجميع بياناتها نهائياً بدون إمكانية الاسترجاع.", "stores and all their data permanently, without recovery.")}</p>
                <Button
                  onClick={() => bulkDeleteStores.mutate({ storeIds: selectedStoreIds, hardDelete: true })}
                  disabled={bulkDeleteStores.isPending}
                  className="w-full min-h-11 border border-[var(--milon-danger)] bg-[var(--milon-surface)] text-[var(--milon-danger)] hover:bg-[var(--milon-danger)] hover:text-[var(--milon-surface)] text-sm font-bold"
                >
                  {bulkDeleteStores.isPending ? text("جاري الحذف...", "Deleting…") : text(uiCopy`حذف نهائي (${selectedStoreIds.length})`, `Permanently delete (${selectedStoreIds.length})`)}
                </Button>
              </div>
            </div>
          </PendingDialogContent>
        </PendingDialog>

        {/* Create User Dialog */}
        <PendingDialog pending={createUser.isPending} open={showCreateUser} onOpenChange={setShowCreateUser}>
          <PendingDialogContent pending={createUser.isPending} className="bg-card border-border text-foreground rounded-xl max-w-lg max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">{text("إنشاء مستخدم جديد", "Create a user")}</DialogTitle>
              <DialogDescription>{text("أكمل الحقول المطلوبة ثم أكد الإنشاء. لا تُحفظ البيانات حتى يستجيب الخادم بنجاح.", "Complete required fields, then confirm. Data is not saved until the server confirms success.")}</DialogDescription>
            </DialogHeader>
            <div className="milon-v8-dialog-body min-h-0 overflow-y-auto space-y-4 mt-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="milon-management-field-22" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("اسم المستخدم *", "Username *")}</label>
                  <Input id="milon-management-field-22" aria-required="true" dir="ltr" value={userFormData.username} onChange={(e) => setUserFormData(f => ({ ...f, username: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
                <div>
                  <label htmlFor="milon-management-field-23" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("كلمة المرور *", "Password *")}</label>
                  <Input id="milon-management-field-23" type="password" autoComplete="new-password" aria-required="true" value={userFormData.password} onChange={(e) => setUserFormData(f => ({ ...f, password: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="milon-management-field-24" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("الاسم الكامل", "Full name")}</label>
                  <Input id="milon-management-field-24" value={userFormData.displayName} onChange={(e) => setUserFormData(f => ({ ...f, displayName: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
                <div>
                  <label htmlFor="milon-management-field-25" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("البريد الإلكتروني", "Email")}</label>
                  <Input id="milon-management-field-25" dir="ltr" inputMode="email" value={userFormData.email} onChange={(e) => setUserFormData(f => ({ ...f, email: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
              </div>
              <div>
                <label htmlFor="milon-management-field-26" className="text-muted-foreground text-[0.75rem] mb-2 block">{text("المتجر *", "Store *")}</label>
                {pickerControl("milon-management-field-26", userFormData.storeId, (value) => setUserFormData(form => ({ ...form, storeId: value })))}
              </div>
              <div>
                <label  className="text-muted-foreground text-[0.75rem] mb-2 block">{text("الدور", "Role")}</label>
                <RoleSelector value={userFormData.role} onValueChange={(val) => setUserFormData(f => ({ ...f, role: val as any }))} />
                <p className="text-muted-foreground text-xs">{text("دور «صاحب متجر» (store_admin) يمنح إدارة المتجر ولا ينقل ملكيته.", "“Store owner” (store_admin) is a store administrator role; assigning it does not transfer ownership.")}</p>
              </div>
              <div className="milon-v8-dialog-footer sticky bottom-0 flex flex-wrap gap-3 border-t border-[var(--milon-line)] bg-[var(--milon-surface)] pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                {createUser.error && <p role="alert" className="basis-full text-[var(--milon-danger)]">{createUser.error.message}</p>}
                <Button onClick={handleCreateUser} disabled={createUser.isPending}
                  className="counter-action-primary flex-1 h-12 text-base">
                  <UserPlus className="w-4 h-4 me-1.5" />
                  {createUser.isPending ? text("جاري الإنشاء...", "Creating…") : text("إنشاء المستخدم", "Create user")}
                </Button>
                <Button variant="ghost" onClick={() => setShowCreateUser(false)}
                  className="counter-action-secondary h-11 px-4 text-sm">{text("إلغاء", "Cancel")}</Button>
              </div>
            </div>
          </PendingDialogContent>
        </PendingDialog>

        {/* Edit User Dialog */}
        <PendingDialog pending={updateUser.isPending} open={!!editingUser} onOpenChange={() => setEditingUser(null)}>
          <PendingDialogContent pending={updateUser.isPending} className="bg-card border-border text-foreground rounded-xl max-w-lg max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">{text("تعديل المستخدم:", "Edit user:")}{editingUser?.username || editingUser?.displayName}</DialogTitle>
              <DialogDescription>{text("تعديل بيانات المستخدم المحدد.", "Edit the selected user information.")}</DialogDescription>
            </DialogHeader>
            <div className="milon-v8-dialog-body min-h-0 overflow-y-auto space-y-4 mt-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="milon-management-field-27" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("اسم المستخدم", "Username")}</label>
                  <Input id="milon-management-field-27" dir="ltr" value={userFormData.username} onChange={(e) => setUserFormData(f => ({ ...f, username: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
                <div>
                  <label htmlFor="milon-management-field-28" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("الاسم الكامل", "Full name")}</label>
                  <Input id="milon-management-field-28" value={userFormData.displayName} onChange={(e) => setUserFormData(f => ({ ...f, displayName: e.target.value }))}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
              </div>
              <div>
                <label htmlFor="milon-management-field-29" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("البريد الإلكتروني", "Email")}</label>
                <Input id="milon-management-field-29" dir="ltr" inputMode="email" value={userFormData.email} onChange={(e) => setUserFormData(f => ({ ...f, email: e.target.value }))}
                  className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
              </div>
              <div>
                <label htmlFor="milon-management-field-30" className="text-muted-foreground text-[0.75rem] mb-2 block">{text("المتجر", "Store")}</label>
                {pickerControl("milon-management-field-30", userFormData.storeId, (value) => setUserFormData(form => ({ ...form, storeId: value })))}
              </div>
              <div>
                <label  className="text-muted-foreground text-[0.75rem] mb-2 block">{text("الدور", "Role")}</label>
                <RoleSelector value={userFormData.role} onValueChange={(val) => setUserFormData(f => ({ ...f, role: val as any }))} />
                <p className="text-muted-foreground text-xs">{text("دور «صاحب متجر» (store_admin) يمنح إدارة المتجر ولا ينقل ملكيته.", "“Store owner” (store_admin) is a store administrator role; assigning it does not transfer ownership.")}</p>
              </div>
              <div className="milon-v8-dialog-footer sticky bottom-0 flex flex-wrap gap-3 border-t border-[var(--milon-line)] bg-[var(--milon-surface)] pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                {updateUser.error && <p role="alert" className="basis-full text-[var(--milon-danger)]">{updateUser.error.message}</p>}
                <Button onClick={handleEditUser} disabled={updateUser.isPending}
                  className="counter-action-primary flex-1 h-12 text-base">
                  <Save className="w-4 h-4 me-1.5" />
                  {updateUser.isPending ? text("جاري الحفظ...", "Saving…") : text("حفظ التعديلات", "Save changes")}
                </Button>
                <Button variant="ghost" onClick={() => setEditingUser(null)}
                  className="counter-action-secondary h-11 px-4 text-sm">{text("إلغاء", "Cancel")}</Button>
              </div>
            </div>
          </PendingDialogContent>
        </PendingDialog>

        {/* Reset Password Dialog */}
        <PendingDialog pending={resetPassword.isPending} open={!!resetPasswordUser} onOpenChange={() => setResetPasswordUser(null)}>
          <PendingDialogContent pending={resetPassword.isPending} className="bg-card border-border text-foreground rounded-xl max-w-sm" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">{text("إعادة تعيين كلمة المرور", "Reset password")}</DialogTitle>
              <DialogDescription className="text-muted-foreground text-[0.8125rem]">
                {text("المستخدم:", "User:")}{resetPasswordUser?.username || resetPasswordUser?.displayName}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <div>
                <label htmlFor="milon-management-field-31" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("كلمة المرور الجديدة *", "New password *")}</label>
                <Input id="milon-management-field-31" type="password" autoComplete="new-password" aria-required="true" value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                  className="bg-card border-border text-foreground rounded-xl h-12 text-base" placeholder={text("8 أحرف على الأقل", "At least 8 characters")} />
              </div>
              <div className="flex gap-3">
                <Button onClick={handleResetPassword} disabled={resetPassword.isPending}
                  className="flex-1 h-11 border border-[var(--milon-warning)] bg-[var(--milon-surface)] text-[var(--milon-warning)] hover:bg-[var(--milon-hover)] text-sm font-bold">
                  <Key className="w-4 h-4 me-1.5" />
                  {resetPassword.isPending ? text("جاري التعيين...", "Resetting…") : text("تعيين كلمة المرور", "Reset password")}
                </Button>
                <Button variant="ghost" onClick={() => setResetPasswordUser(null)}
                  className="counter-action-secondary h-11 px-4 text-sm">{text("إلغاء", "Cancel")}</Button>
              </div>
            </div>
          </PendingDialogContent>
        </PendingDialog>

        {/* Delete User Confirmation */}
        <PendingDialog pending={deactivateUser.isPending || permanentDeleteUser.isPending} open={!!deleteConfirmUser} onOpenChange={() => setDeleteConfirmUser(null)}>
          <PendingDialogContent pending={deactivateUser.isPending || permanentDeleteUser.isPending} className="bg-card border-border text-foreground rounded-xl max-w-md" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">{text("حذف المستخدم:", "Delete user:")}{deleteConfirmUser?.username || deleteConfirmUser?.displayName}</DialogTitle>
              <DialogDescription>{text("راجع أثر التعطيل أو الحذف النهائي قبل التأكيد.", "Review the effect of deactivation or permanent deletion before confirming.")}</DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              {isSystemAdmin(deleteConfirmUser || {}) ? (
                <div className="border border-[var(--milon-danger)] bg-[var(--milon-surface)] p-4 text-center">
                  <ShieldAlert className="w-8 h-8 text-[var(--milon-danger)] mx-auto mb-2" />
                  <p className="text-[var(--milon-danger)] text-sm font-extrabold">{text("لا يمكن حذف مدير النظام", "The system administrator cannot be deleted")}</p>
                  <p className="text-muted-foreground text-[0.75rem] mt-1">{text("هذا الحساب محمي ولا يمكن حذفه أو تعطيله", "This account is protected and cannot be deleted or deactivated")}</p>
                </div>
              ) : (
                <>
                  <div className="border border-[var(--milon-warning)] bg-[var(--milon-surface)] p-4">
                    <h3 className="text-[var(--milon-warning)] text-sm font-extrabold mb-1">{text("تعطيل المستخدم", "Deactivate user")}</h3>
                    <p className="text-muted-foreground text-[0.75rem] mb-3">{text("سيتم تعطيل الحساب مع إمكانية إعادة تفعيله.", "The account will be deactivated and can be reactivated.")}</p>
                    <Button onClick={() => deleteConfirmUser && deactivateUser.mutate({ userId: deleteConfirmUser.openId })} disabled={deactivateUser.isPending}
                      className="w-full min-h-11 border border-[var(--milon-warning)] bg-[var(--milon-surface)] text-[var(--milon-warning)] hover:bg-[var(--milon-hover)] text-sm font-bold">
                      {deactivateUser.isPending ? text("جاري التعطيل...", "Deactivating…") : text("تعطيل فقط", "Deactivate only")}
                    </Button>
                  </div>
                  <div className="border border-[var(--milon-danger)] bg-[var(--milon-surface)] p-4">
                    <h3 className="text-[var(--milon-danger)] text-sm font-extrabold mb-1">{text("حذف نهائي", "Permanent deletion")}</h3>
                    <p className="text-muted-foreground text-[0.75rem] mb-3">{text("سيتم حذف المستخدم نهائياً بدون إمكانية الاسترجاع.", "The user will be permanently deleted and cannot be recovered.")}</p>
                    <Button onClick={() => deleteConfirmUser && permanentDeleteUser.mutate({ userId: deleteConfirmUser.openId, confirmDelete: true })} disabled={permanentDeleteUser.isPending}
                      className="w-full min-h-11 border border-[var(--milon-danger)] bg-[var(--milon-surface)] text-[var(--milon-danger)] hover:bg-[var(--milon-danger)] hover:text-[var(--milon-surface)] text-sm font-bold">
                      {permanentDeleteUser.isPending ? text("جاري الحذف...", "Deleting…") : text("حذف نهائي", "Permanent deletion")}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </PendingDialogContent>
        </PendingDialog>

        {/* Create Subscription Dialog */}
        <PendingDialog pending={createSub.isPending} open={showCreateSub} onOpenChange={setShowCreateSub}>
          <PendingDialogContent pending={createSub.isPending} className="bg-card border-border text-foreground rounded-xl max-w-md" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">{text("إنشاء اشتراك جديد", "Create a subscription")}</DialogTitle>
              <DialogDescription className="text-muted-foreground text-[0.8125rem]">
                {approvedPlan ? text(uiCopy`اشتراك سنوي وفق الخطة المعتمدة بقيمة ${Number(approvedPlan.annualAmountIQD).toLocaleString("en-US")} د.ع`, `Annual subscription under the approved plan: ${Number(approvedPlan.annualAmountIQD).toLocaleString("en-US")} IQD`) : planError ? text("تعذر قراءة الخطة المعتمدة", "Approved plan unavailable") : planLoading ? text("جارِ التحقق من الخطة المعتمدة…", "Checking the approved plan…") : text("لا توجد خطة معتمدة ضمن البيانات المحمّلة", "No approved plan in loaded data")}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <div>
                <label htmlFor="milon-management-sub-store" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("المتجر *", "Store *")}</label>
                {pickerControl("milon-management-sub-store", newSubStoreId, setNewSubStoreId)}
                {newSubStoreId && <p role="status">{selectedSubscriptionStore.isError ? text("تعذر التحقق من الاشتراك؛ أعد المحاولة", "Could not verify subscription; retry") : selectedSubscriptionStore.isFetching ? text("جارِ التحقق من الاشتراك", "Checking subscription") : subscriptionCreationReady ? text("تم التحقق من حالة المتجر", "Store state verified") : text("للمتجر اشتراك قائم أو حالة غير محسومة", "Store has an existing subscription or an unverified state")}</p>}
                {selectedSubscriptionStore.isError && <Button onClick={() => selectedSubscriptionStore.refetch()}>{text("إعادة المحاولة", "Retry")}</Button>}

              </div>
              <div className="milon-v8-dialog-footer sticky bottom-0 flex flex-wrap gap-3 border-t border-[var(--milon-line)] bg-[var(--milon-surface)] pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                {createSub.error && <p role="alert" className="basis-full text-[var(--milon-danger)]">{createSub.error.message}</p>}
                <Button onClick={handleCreateSub} disabled={createSub.isPending || !newSubStoreId || !subscriptionCreationReady}
                  className="counter-action-primary flex-1 h-12 text-base">
                  <Plus className="w-4 h-4 me-1.5" />
                  {createSub.isPending ? text("جاري الإنشاء...", "Creating…") : text("إنشاء الاشتراك", "Create subscription")}
                </Button>
                <Button variant="ghost" onClick={() => setShowCreateSub(false)}
                  className="counter-action-secondary h-11 px-4 text-sm">{text("إلغاء", "Cancel")}</Button>
              </div>
            </div>
          </PendingDialogContent>
        </PendingDialog>

        {/* Freeze Subscription Dialog */}
        <PendingDialog pending={freezeSub.isPending} open={!!freezeDialog} onOpenChange={() => setFreezeDialog(null)}>
          <PendingDialogContent pending={freezeSub.isPending} className="bg-card border-border text-foreground rounded-xl max-w-sm" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg">{text("تجميد الاشتراك", "Suspend subscription")}</DialogTitle>
              <DialogDescription className="text-muted-foreground text-[0.8125rem]">
                {text("سيتم تجميد اشتراك \"", "Suspend the subscription for \"")}{freezeDialog?.storeName}"
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <div>
                <label htmlFor="milon-management-field-32" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("سبب التجميد (اختياري)", "Suspension reason (optional)")}</label>
                <Input id="milon-management-field-32" value={freezeReason} onChange={(e) => setFreezeReason(e.target.value)}
                  className="bg-card border-border text-foreground rounded-xl h-12 text-base" placeholder={text("أدخل السبب...", "Enter a reason…")} />
              </div>
              <div className="flex gap-3">
                <Button onClick={() => freezeDialog && freezeSub.mutate({ id: freezeDialog.id, reason: freezeReason || undefined })}
                  disabled={freezeSub.isPending}
                  className="flex-1 h-11 border border-[var(--milon-warning)] bg-[var(--milon-surface)] text-[var(--milon-warning)] hover:bg-[var(--milon-hover)] text-sm font-bold">
                  <Snowflake className="w-4 h-4 me-1.5" />
                  {freezeSub.isPending ? text("جاري التجميد...", "Suspending…") : text("تأكيد التجميد", "Confirm suspension")}
                </Button>
                <Button variant="ghost" onClick={() => setFreezeDialog(null)}
                  className="counter-action-secondary h-11 px-4 text-sm">{text("إلغاء", "Cancel")}</Button>
              </div>
            </div>
          </PendingDialogContent>
        </PendingDialog>

        {/* Duration Management Dialog */}
        <PendingDialog pending={adjustDuration.isPending || setEndDate.isPending} open={!!durationDialog} onOpenChange={() => { setDurationDialog(null); setDurationDays(""); setDurationDate(""); setDurationReason(""); setDurationAction("extend"); }}>
          <PendingDialogContent pending={adjustDuration.isPending || setEndDate.isPending} className="bg-card border-border text-foreground rounded-xl max-w-md" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle className="text-foreground text-lg flex items-center gap-2">
                <CalendarClock className="w-5 h-5 text-primary" />
                {text("تعديل مدة الاشتراك", "Adjust subscription duration")}</DialogTitle>
              <DialogDescription className="text-muted-foreground text-[0.8125rem]">
                {durationDialog?.storeName} {text("• الانتهاء الحالي:", "• Current end date:")}{durationDialog?.currentEnd ? formatAdminDate(durationDialog.currentEnd) : text("غير محدد", "Not specified")}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-3 gap-2">
                <button type="button" aria-pressed={durationAction === "extend"} onClick={() => setDurationAction("extend")}
                  className={`flex min-h-20 flex-col items-center justify-center gap-1.5 border p-3 text-sm font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)] ${
                    durationAction === "extend" ? "border-[var(--milon-action)] bg-[var(--milon-selected)] text-[var(--milon-ink)]" : "border-border bg-card text-muted-foreground hover:bg-muted"
                  }`}>
                  <CalendarPlus className="w-5 h-5" />
                  <span className="text-[0.75rem] font-medium">{text("تمديد", "Extend")}</span>
                </button>
                <button type="button" aria-pressed={durationAction === "reduce"} onClick={() => setDurationAction("reduce")}
                  className={`flex min-h-20 flex-col items-center justify-center gap-1.5 border p-3 text-sm font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)] ${
                    durationAction === "reduce" ? "border-[var(--milon-warning)] bg-[var(--milon-surface)] text-[var(--milon-warning)]" : "border-border bg-card text-muted-foreground hover:bg-muted"
                  }`}>
                  <CalendarMinus className="w-5 h-5" />
                  <span className="text-[0.75rem] font-medium">{text("تقليص", "Reduce")}</span>
                </button>
                <button type="button" aria-pressed={durationAction === "set"} onClick={() => setDurationAction("set")}
                  className={`flex min-h-20 flex-col items-center justify-center gap-1.5 border p-3 text-sm font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)] ${
                    durationAction === "set" ? "border-[var(--milon-action)] bg-[var(--milon-selected)] text-[var(--milon-ink)]" : "border-border bg-card text-muted-foreground hover:bg-muted"
                  }`}>
                  <Calendar className="w-5 h-5" />
                  <span className="text-[0.75rem] font-medium">{text("تحديد تاريخ", "Set date")}</span>
                </button>
              </div>

              {durationAction !== "set" ? (
                <div>
                  <label htmlFor="milon-management-field-33" className="text-muted-foreground text-[0.75rem] mb-1 block">
                    {text("عدد الأيام (", "Number of days (")}{durationAction === "extend" ? text("إضافة", "Add") : text("خصم", "Deduct")})
                  </label>
                  <Input id="milon-management-field-33" type="number" min="1" value={durationDays} onChange={(e) => setDurationDays(e.target.value)}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" placeholder={text("مثال: 30، 90، 365", "Example: 30, 90, 365")} />
                  <div className="flex gap-2 mt-2">
                    {[30, 90, 180, 365].map((d) => (
                      <button key={d} onClick={() => setDurationDays(d.toString())}
                        className="min-h-11 rounded-xl border border-border bg-card px-2.5 text-sm font-bold text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]">
                        {d} {text("يوم", "days")}</button>
                    ))}
                  </div>
                </div>
              ) : (
                <div>
                  <label htmlFor="milon-management-field-34" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("تاريخ الانتهاء الجديد", "New end date")}</label>
                  <Input id="milon-management-field-34" type="date" value={durationDate} onChange={(e) => setDurationDate(e.target.value)}
                    className="bg-card border-border text-foreground rounded-xl h-12 text-base" />
                </div>
              )}

              <div>
                <label htmlFor="milon-management-field-35" className="text-muted-foreground text-[0.75rem] mb-1 block">{text("السبب (اختياري)", "Reason (optional)")}</label>
                <Input id="milon-management-field-35" value={durationReason} onChange={(e) => setDurationReason(e.target.value)}
                  className="bg-card border-border text-foreground rounded-xl h-12 text-base" placeholder={text("سبب التعديل...", "Reason for change…")} />
              </div>

              <div className="milon-v8-dialog-footer sticky bottom-0 flex flex-wrap gap-3 border-t border-[var(--milon-line)] bg-[var(--milon-surface)] pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                {adjustDuration.error && <p role="alert" className="basis-full text-[var(--milon-danger)]">{adjustDuration.error.message}</p>}
                <Button onClick={handleDurationSubmit} disabled={adjustDuration.isPending || setEndDate.isPending}
                  className={`flex-1 h-12 text-base font-bold ${
                    durationAction === "extend" ? "border border-[var(--milon-action)] bg-[var(--milon-selected)] text-[var(--milon-ink)] hover:bg-[var(--milon-hover)]" :
                    durationAction === "reduce" ? "border border-[var(--milon-warning)] bg-[var(--milon-surface)] text-[var(--milon-warning)] hover:bg-[var(--milon-hover)]" :
                    "counter-action-primary"
                  }`}>
                  {adjustDuration.isPending || setEndDate.isPending ? text("جاري التحديث...", "Updating…") :
                    durationAction === "extend" ? text("تمديد الاشتراك", "Extend subscription") :
                    durationAction === "reduce" ? text("تقليص الاشتراك", "Reduce subscription") :
                    text("تحديد التاريخ", "Set date")}
                </Button>
                <Button variant="ghost" onClick={() => setDurationDialog(null)}
                  className="counter-action-secondary h-11 px-4 text-sm">{text("إلغاء", "Cancel")}</Button>
              </div>
            </div>
          </PendingDialogContent>
        </PendingDialog>
      </div>
    </CounterPage>
  );
}

// ===== STORE EXPANDED DETAILS COMPONENT =====
interface StoreExpandedDetailsProps {
  store: any;
  subscription: any;
  subscriptionLoading: boolean;
  subscriptionError: boolean;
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
  store, subscription: listSubscription, subscriptionLoading, subscriptionError, remainingDays: listRemainingDays, isExpiringSoon: listExpiringSoon,
  onEditStore, onDeleteStore, onToggleStatus, onEditDuration,
  onFreezeSub, onUnfreezeSub, onEditUser, onResetPassword,
  onDeleteUser, onToggleUserStatus, onAddUser,
}: StoreExpandedDetailsProps) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl } = useWorkspaceLanguage();
  const { data: storeDetails, isLoading, isError, refetch } = trpc.superAdmin.getStoreDetails.useQuery(
    { storeId: store.id },
    { enabled: !!store.id }
  );

  const isSystemAdmin = (user: any) => user.role === "admin";

  const getRoleBadge = (role: string) => {
    switch (role) {
      case "admin": return { label: text("مدير النظام", "System administrator"), color: "milon-v8-status--danger" };
      case "store_admin": return { label: text("مدير المتجر", "Store administrator"), color: "milon-v8-status--neutral" };
      default: return { label: text("موظف", "Employee"), color: "bg-primary/20 text-primary" };
    }
  };

  if (isLoading) {
    return (
      <div className="border-t border-[var(--counter-line)] bg-[var(--counter-bar)] px-4 py-4 space-y-2" aria-label={text("جارِ تحميل تفاصيل المتجر", "Loading store details")}>
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-12 border border-[var(--counter-grid)] bg-[var(--milon-surface)] animate-pulse" />
        ))}
      </div>
    );
  }

  if (isError || !storeDetails) {
    return <div className="milon-v8-state space-y-3" role="alert">
      <p>{text("تعذر تحميل تفاصيل المتجر؛ المستخدمون والاستخدام غير محسومين.", "Could not load store details; users and usage are unknown.")}</p>
      <Button className="counter-action-secondary" onClick={() => refetch()}>{text("إعادة المحاولة", "Retry")}</Button>
    </div>;
  }

  const subscription = storeDetails.subscription;
  const remainingDays = subscription?.endDate ? Math.ceil((new Date(subscription.endDate).getTime() - Date.now()) / 86_400_000) : null;
  const isExpiringSoon = remainingDays !== null && remainingDays > 0 && remainingDays <= 30;
  const users = storeDetails?.users || [];
  const usage = storeDetails?.usage || { sales: 0, inventory: 0, suppliers: 0 };

  return (
    <div className="border-t border-[var(--counter-line)] bg-[var(--counter-bar)] px-4 py-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="space-y-3" aria-label={text("بيانات وإجراءات المتجر", "Store information and actions")}>
          <div className="grid grid-cols-3 gap-2" aria-label={text("ملخص استخدام المتجر", "Store usage summary")}>
            <div className="border border-[var(--counter-line)] bg-[var(--milon-surface)] p-3 text-center">
              <span className="mx-auto mb-2 flex h-8 w-8 items-center justify-center bg-[var(--milon-selected)] text-[var(--milon-ink)]">
                <ShoppingBag className="h-4 w-4" aria-hidden="true" />
              </span>
              <p className="counter-num text-lg font-extrabold text-foreground">{usage.sales}</p>
              <p className="mt-1 text-xs font-bold text-muted-foreground">{text("مبيعات", "Sales")}</p>
            </div>
            <div className="border border-[var(--counter-line)] bg-[var(--milon-surface)] p-3 text-center">
              <span className="mx-auto mb-2 flex h-8 w-8 items-center justify-center bg-[var(--milon-selected)] text-[var(--milon-ink)]">
                <Package className="h-4 w-4" aria-hidden="true" />
              </span>
              <p className="counter-num text-lg font-extrabold text-foreground">{usage.inventory}</p>
              <p className="mt-1 text-xs font-bold text-muted-foreground">{text("مخزون", "Inventory")}</p>
            </div>
            <div className="border border-[var(--counter-line)] bg-[var(--milon-surface)] p-3 text-center">
              <span className="mx-auto mb-2 flex h-8 w-8 items-center justify-center bg-[var(--milon-selected)] text-[var(--milon-ink)]">
                <Truck className="h-4 w-4" aria-hidden="true" />
              </span>
              <p className="counter-num text-lg font-extrabold text-foreground">{usage.suppliers}</p>
              <p className="mt-1 text-xs font-bold text-muted-foreground">{text("موردون", "Suppliers")}</p>
            </div>
          </div>

          <div className="divide-y divide-[var(--counter-grid)] border border-[var(--counter-line)] bg-[var(--milon-surface)]">
            <div className="flex justify-between gap-3 px-3 py-2 text-sm">
              <span className="text-muted-foreground">{text("الهاتف", "Phone")}</span>
              <span className="font-bold text-foreground"><bdi dir="ltr">{store.phone || "—"}</bdi></span>
            </div>
            <div className="flex justify-between gap-3 px-3 py-2 text-sm">
              <span className="text-muted-foreground">{text("البريد", "Email")}</span>
              <span className="min-w-0 break-all font-bold text-foreground"><bdi dir="ltr">{store.email || "—"}</bdi></span>
            </div>
            <div className="flex justify-between gap-3 px-3 py-2 text-sm">
              <span className="text-muted-foreground">{text("العملة", "Currency")}</span>
              <span className="counter-num font-bold text-foreground">{store.currency || "IQD"} / {store.secondaryCurrency || "USD"}</span>
            </div>
            <div className="flex justify-between gap-3 px-3 py-2 text-sm">
              <span className="text-muted-foreground">{text("سعر الصرف", "Exchange rate")}</span>
              <span className="counter-num font-bold text-foreground">{store.exchangeRate || "—"}</span>
            </div>
            <div className="flex justify-between gap-3 px-3 py-2 text-sm">
              <span className="text-muted-foreground">{text("تاريخ الإنشاء", "Created on")}</span>
              <span className="counter-num font-bold text-foreground">{store.createdAt ? formatAdminDate(store.createdAt) : "—"}</span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" onClick={onEditStore}
              className="counter-action-secondary px-3 text-sm">
              <Pencil className="w-4 h-4 me-1" />
              {text("تعديل", "Edit")}</Button>
            <Button variant="ghost" size="sm" onClick={onToggleStatus}
              className={`min-h-11 border px-3 text-sm font-bold ${store.isActive ? "border-[var(--milon-warning)] bg-[var(--milon-surface)] text-[var(--milon-warning)] hover:bg-[var(--milon-hover)]" : "counter-action-secondary"}`}>
              {store.isActive ? <ToggleLeft className="w-4 h-4 me-1" /> : <ToggleRight className="w-4 h-4 me-1" />}
              {store.isActive ? text("تعطيل", "Deactivate") : text("تفعيل", "Activate")}
            </Button>
            <Button variant="ghost" size="sm" onClick={onDeleteStore}
              className="min-h-11 border border-[var(--milon-danger)] bg-[var(--milon-surface)] px-3 text-sm font-bold text-[var(--milon-danger)] hover:bg-[var(--milon-danger)] hover:text-[var(--milon-surface)]">
              <Trash2 className="w-4 h-4 me-1" />
              {text("حذف", "Delete")}</Button>
          </div>
        </section>

        <section className="space-y-3" aria-label={text("اشتراك المتجر", "Store subscription")}>
          <h4 className="flex items-center gap-2 text-base font-extrabold text-foreground">
            <CreditCard className="h-4 w-4 text-[var(--milon-ink)]" aria-hidden="true" />
            {text("الاشتراك", "Subscription")}</h4>
          {storeDetails.subscriptionState === "unknown" ? (
            <div className="milon-v8-state" role="status">{text("تعذر التحقق من الاشتراك", "Subscription unverified")}</div>
          ) : subscription ? (() => {
            const conf = STATUS_CONFIG[storeDetails.subscriptionState] || STATUS_CONFIG.expired;
            const Icon = conf.icon;
            const progressPercent = subscription.endDate && subscription.startDate ?
              Math.max(0, Math.min(100, ((Date.now() - new Date(subscription.startDate).getTime()) / (new Date(subscription.endDate).getTime() - new Date(subscription.startDate).getTime())) * 100)) : 0;

            return (
              <div className={`border ${conf.borderColor} bg-[var(--milon-surface)] p-4`}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--counter-grid)] pb-3">
                  <span className={`counter-status border ${conf.borderColor} ${conf.bgColor} ${conf.color}`}>
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {text(conf.label, conf.labelEn)}
                  </span>
                  <Button variant="ghost" size="sm"
                    onClick={() => onEditDuration(subscription.id, store.name, subscription.endDate ? new Date(subscription.endDate).toISOString() : null)}
                    className="counter-action-secondary px-3 text-sm">
                    <CalendarClock className="w-4 h-4 me-1" />
                    {text("تعديل المدة", "Adjust duration")}</Button>
                </div>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <p className="text-muted-foreground">{text("البدء", "Start")}</p>
                    <p className="counter-num mt-1 font-bold text-foreground">{subscription.startDate ? formatAdminDate(subscription.startDate) : "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">{text("الانتهاء", "End")}</p>
                    <p className={`counter-num mt-1 font-bold ${isExpiringSoon ? "text-[var(--milon-warning)]" : remainingDays !== null && remainingDays <= 0 ? "text-[var(--milon-danger)]" : "text-foreground"}`}>
                      {subscription.endDate ? formatAdminDate(subscription.endDate) : "—"}
                    </p>
                  </div>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <div className="h-2 flex-1 overflow-hidden bg-[var(--milon-line)]" aria-hidden="true">
                    <div className={`h-full ${isExpiringSoon ? "bg-[var(--milon-warning)]" : "bg-[var(--milon-action)]"}`} style={{ width: `${progressPercent}%` }} />
                  </div>
                  <span className={`text-sm font-bold ${isExpiringSoon ? "text-[var(--milon-warning)]" : remainingDays !== null && remainingDays <= 0 ? "text-[var(--milon-danger)]" : "text-foreground"}`}>
                    {remainingDays !== null ? (remainingDays > 0 ? <><span className="counter-num">{remainingDays}</span> {text("يوم", "days")}</> : text("منتهي", "Expired")) : "—"}
                  </span>
                </div>
                <div className="mt-3 flex gap-2 border-t border-[var(--counter-grid)] pt-3">
                  {subscription.status === "active" && (
                    <Button variant="ghost" size="sm" onClick={() => onFreezeSub(subscription.id, store.name)}
                      className="min-h-11 border border-[var(--milon-warning)] bg-[var(--milon-surface)] px-3 text-sm font-bold text-[var(--milon-warning)] hover:bg-[var(--milon-hover)]">
                      <Snowflake className="w-4 h-4 me-1" />
                      {text("تجميد", "Suspend")}</Button>
                  )}
                  {subscription.status === "suspended" && (
                    <Button variant="ghost" size="sm" onClick={() => onUnfreezeSub(subscription.id)}
                      className="counter-action-primary px-3 text-sm">
                      <PlayCircle className="w-4 h-4 me-1" />
                      {text("إلغاء التجميد", "Resume subscription")}</Button>
                  )}
                </div>
              </div>
            );
          })() : (
            <div className="border border-dashed border-[var(--counter-line)] bg-[var(--milon-surface)] p-6 text-center">
              <CreditCard className="mx-auto mb-2 h-6 w-6 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm font-bold text-muted-foreground">{text("لا يوجد اشتراك", "No subscription")}</p>
            </div>
          )}
        </section>

        <section className="space-y-3" aria-label={text("مستخدمو المتجر", "Store users")}>
          <div className="flex items-center justify-between gap-3">
            <h4 className="flex items-center gap-2 text-base font-extrabold text-foreground">
              <Users className="h-4 w-4 text-[var(--milon-ink)]" aria-hidden="true" />
              {text("المستخدمون (", "Users (")}<span className="counter-num">{users.length}</span>)
            </h4>
            <Button variant="ghost" size="sm" onClick={onAddUser}
              className="counter-action-secondary px-3 text-sm">
              <UserPlus className="w-4 h-4 me-1" />
              {text("إضافة", "Add")}</Button>
          </div>
          {users.length === 0 ? (
            <div className="border border-dashed border-[var(--counter-line)] bg-[var(--milon-surface)] p-6 text-center">
              <Users className="mx-auto mb-2 h-6 w-6 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm font-bold text-muted-foreground">{text("لا يوجد مستخدمون", "No users")}</p>
            </div>
          ) : (
            <div className="max-h-[280px] divide-y divide-[var(--counter-grid)] overflow-y-auto border border-[var(--counter-line)] bg-[var(--milon-surface)]">
              {users.map((user: any) => {
                const isAdmin = isSystemAdmin(user);
                const roleBadge = getRoleBadge(user.role);
                return (
                  <div key={user.id || user.openId} className={`flex flex-wrap items-center justify-between gap-3 px-3 py-3 ${isAdmin ? "bg-[var(--milon-surface)]" : "hover:bg-[var(--counter-hover)]"}`}>
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center ${isAdmin ? "bg-[var(--milon-surface)] text-[var(--milon-danger)]" : "bg-[var(--milon-selected)] text-[var(--milon-ink)]"}`}>
                        <User className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p dir="auto" className="break-words text-sm font-extrabold text-foreground">{user.username || user.displayName || "—"}</p>
                          {isAdmin && (
                            <span className="counter-status shrink-0 border border-[var(--milon-danger)] bg-[var(--milon-surface)] text-[var(--milon-danger)]">
                              <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                              {text("محمي", "Protected")}</span>
                          )}
                        </div>
                        <span className={`counter-status mt-1 ${roleBadge.color}`}>{roleBadge.label}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {!isAdmin && (
                        <>
                          <button type="button" onClick={() => onToggleUserStatus(user.openId, !(user.isActive !== false))}
                            className="flex h-11 w-11 items-center justify-center rounded-xl border border-transparent text-[var(--milon-ink)] hover:border-[var(--milon-line)] hover:bg-[var(--milon-selected)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]" title={user.isActive !== false ? text("تعطيل", "Deactivate") : text("تفعيل", "Activate")} aria-label={user.isActive !== false ? text(uiCopy`تعطيل المستخدم ${user.username || user.displayName || user.openId}`, `Deactivate user ${user.username || user.displayName || user.openId}`) : text(uiCopy`تفعيل المستخدم ${user.username || user.displayName || user.openId}`, `Activate user ${user.username || user.displayName || user.openId}`)}>
                            {user.isActive !== false ? <ToggleRight className="h-4 w-4" /> : <ToggleLeft className="h-4 w-4 text-[var(--milon-danger)]" />}
                          </button>
                          <button type="button" onClick={() => onEditUser(user)} className="flex h-11 w-11 items-center justify-center rounded-xl border border-transparent text-muted-foreground hover:border-[var(--milon-line)] hover:bg-[var(--milon-selected)] hover:text-[var(--milon-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]" title={text("تعديل", "Edit")} aria-label={text(uiCopy`تعديل المستخدم ${user.username || user.displayName || user.openId}`, `Edit user ${user.username || user.displayName || user.openId}`)}>
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button type="button" onClick={() => onResetPassword(user)} className="flex h-11 w-11 items-center justify-center rounded-xl border border-transparent text-muted-foreground hover:border-[var(--milon-warning)] hover:bg-[var(--milon-surface)] hover:text-[var(--milon-warning)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]" title={text("كلمة المرور", "Password")} aria-label={text(uiCopy`إعادة تعيين كلمة مرور المستخدم ${user.username || user.displayName || user.openId}`, `Reset user password ${user.username || user.displayName || user.openId}`)}>
                            <Key className="h-4 w-4" />
                          </button>
                          <button type="button" onClick={() => onDeleteUser(user)} className="flex h-11 w-11 items-center justify-center rounded-xl border border-transparent text-muted-foreground hover:border-[var(--milon-danger)] hover:bg-[var(--milon-surface)] hover:text-[var(--milon-danger)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]" title={text("حذف", "Delete")} aria-label={text(uiCopy`حذف المستخدم ${user.username || user.displayName || user.openId}`, `Delete user ${user.username || user.displayName || user.openId}`)}>
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
