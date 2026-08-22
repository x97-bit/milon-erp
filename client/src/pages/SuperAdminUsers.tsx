/**
 * Super Admin - Users Management (Full CRUD)
 * Create, edit, delete, reset password, toggle status
 */
import { useState, useEffect, useRef } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Search,
  UserPlus,
  Pencil,
  Trash2,
  Key,
  ToggleLeft,
  ToggleRight,
  Save,
  Shield,
  ShieldCheck,
  ShieldAlert,
  User,
  UserCog,
  CheckCircle2,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { StoreCombobox } from "@/components/StoreCombobox";
import { RoleSelector } from "@/components/RoleSelector";

interface UserFormData {
  username: string;
  password: string;
  displayName: string;
  role: "admin" | "store_admin" | "user";
  storeId: string;
  email: string;
  isActive: boolean;
}

const emptyUserForm: UserFormData = {
  username: "",
  password: "",
  displayName: "",
  role: "user",
  storeId: "",
  email: "",
  isActive: true,
};

export default function SuperAdminUsers() {
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("");
  const [page, setPage] = useState(1);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingUser, setEditingUser] = useState<any | null>(null);
  const [resetPasswordUser, setResetPasswordUser] = useState<any | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [formData, setFormData] = useState<UserFormData>(emptyUserForm);
  const [deleteConfirmUser, setDeleteConfirmUser] = useState<any | null>(null);
  const [permissionsUser, setPermissionsUser] = useState<any | null>(null);
  const [selectedPermissions, setSelectedPermissions] = useState<{id: string; label: string; description: string; enabled: boolean}[]>([]);

  const { data, isLoading, refetch } = trpc.superAdmin.listAllUsers.useQuery({
    search: search || undefined,
    role: roleFilter || undefined,
    page,
    limit: 20,
  });

  // Get stores list for dropdown
  const { data: storesData } = trpc.superAdmin.listStores.useQuery({ limit: 100 });

  const createUser = trpc.superAdmin.createUser.useMutation({
    onSuccess: () => {
      refetch();
      setShowCreateForm(false);
      setFormData(emptyUserForm);
      toast.success("تم إنشاء المستخدم بنجاح");
    },
    onError: (err) => toast.error(err.message),
  });

  const updateUser = trpc.superAdmin.updateUser.useMutation({
    onSuccess: () => {
      refetch();
      setEditingUser(null);
      setFormData(emptyUserForm);
      toast.success("تم تحديث المستخدم بنجاح");
    },
    onError: (err) => toast.error(err.message),
  });

  const deactivateUser = trpc.superAdmin.deactivateUser.useMutation({
    onSuccess: () => {
      refetch();
      setDeleteConfirmUser(null);
      toast.success("تم تعطيل المستخدم");
    },
    onError: (err) => toast.error(err.message),
  });

  const permanentDeleteUser = trpc.superAdmin.deleteUser.useMutation({
    onSuccess: () => {
      refetch();
      setDeleteConfirmUser(null);
      toast.success("تم حذف المستخدم نهائياً");
    },
    onError: (err) => toast.error(err.message),
  });

  const resetPassword = trpc.superAdmin.resetPassword.useMutation({
    onSuccess: () => {
      setResetPasswordUser(null);
      setNewPassword("");
      toast.success("تم إعادة تعيين كلمة المرور بنجاح");
    },
    onError: (err) => toast.error(err.message),
  });

  const toggleStatus = trpc.superAdmin.toggleUserStatus.useMutation({
    onSuccess: () => {
      refetch();
      toast.success("تم تحديث حالة المستخدم");
    },
    onError: (err) => toast.error(err.message),
  });

  // Permissions management
  // Comprehensive permission groups organized by system modules
  const permissionGroups = [
    { 
      label: "المبيعات",
      icon: "ShoppingBag",
      color: "text-green-500",
      permissions: [
        { id: "salesView", label: "عرض المبيعات", description: "عرض قائمة المبيعات والفواتير", enabled: true },
        { id: "salesAdd", label: "إضافة مبيعات", description: "إنشاء فواتير بيع جديدة", enabled: true },
        { id: "salesEdit", label: "تعديل المبيعات", description: "تعديل بيانات المبيعات المسجلة", enabled: true },
        { id: "salesDelete", label: "حذف المبيعات", description: "حذف فواتير البيع نهائياً", enabled: false },
      ]
    },
    { 
      label: "المخزون",
      icon: "Package",
      color: "text-primary",
      permissions: [
        { id: "inventoryView", label: "عرض المخزون", description: "عرض الأجهزة والمنتجات المتوفرة", enabled: true },
        { id: "inventoryManage", label: "إدارة المخزون", description: "إضافة وتعديل وحذف عناصر المخزون", enabled: true },
      ]
    },
    { 
      label: "المشتريات",
      icon: "ShoppingCart",
      color: "text-amber-500",
      permissions: [
        { id: "purchasesView", label: "عرض المشتريات", description: "عرض فواتير الشراء والدفعات", enabled: true },
        { id: "purchasesManage", label: "إدارة المشتريات", description: "إضافة وتعديل فواتير الشراء", enabled: true },
      ]
    },
    { 
      label: "الموردين",
      icon: "Truck",
      color: "text-primary",
      permissions: [
        { id: "suppliersView", label: "عرض الموردين", description: "عرض قائمة الموردين وبياناتهم", enabled: true },
        { id: "suppliersManage", label: "إدارة الموردين", description: "إضافة وتعديل وحذف الموردين", enabled: false },
      ]
    },
    { 
      label: "الصيانة",
      icon: "Wrench",
      color: "text-yellow-500",
      permissions: [
        { id: "maintenanceView", label: "عرض الصيانة", description: "عرض طلبات الصيانة الداخلية والخارجية", enabled: true },
        { id: "maintenanceManage", label: "إدارة الصيانة", description: "إضافة وتعديل وإتمام طلبات الصيانة", enabled: true },
      ]
    },
    { 
      label: "الأقساط",
      icon: "CreditCard",
      color: "text-primary",
      permissions: [
        { id: "installmentsView", label: "عرض الأقساط", description: "عرض خطط التقسيط والدفعات", enabled: true },
        { id: "installmentsManage", label: "إدارة الأقساط", description: "إنشاء وتعديل خطط التقسيط وتسجيل الدفعات", enabled: false },
      ]
    },
    { 
      label: "دفتر الديون",
      icon: "BookOpen",
      color: "text-red-500",
      permissions: [
        { id: "debtsView", label: "عرض الديون", description: "عرض سجل الديون والمستحقات", enabled: true },
        { id: "debtsManage", label: "إدارة الديون", description: "إضافة وتعديل وتسديد الديون", enabled: false },
      ]
    },
    { 
      label: "المصروفات والمحاسبة",
      icon: "Receipt",
      color: "text-primary",
      permissions: [
        { id: "accountingView", label: "عرض المصروفات", description: "عرض المصروفات والتقارير المالية", enabled: true },
        { id: "accountingManage", label: "إدارة المصروفات", description: "إضافة وتعديل وحذف المصروفات", enabled: false },
      ]
    },
    { 
      label: "الإكسسوارات",
      icon: "Gift",
      color: "text-amber-500",
      permissions: [
        { id: "accessoriesView", label: "عرض الإكسسوارات", description: "عرض مخزون ومبيعات الإكسسوارات", enabled: true },
        { id: "accessoriesManage", label: "إدارة الإكسسوارات", description: "إضافة وبيع وتعديل الإكسسوارات", enabled: true },
      ]
    },
    { 
      label: "المرتجعات والاستبدال",
      icon: "RotateCcw",
      color: "text-amber-500",
      permissions: [
        { id: "returnsView", label: "عرض المرتجعات", description: "عرض سجل المرتجعات والاستبدالات", enabled: true },
        { id: "returnsManage", label: "إدارة المرتجعات", description: "إنشاء وتعديل عمليات الإرجاع والاستبدال", enabled: false },
      ]
    },
    { 
      label: "الولاء والمكافآت",
      icon: "Star",
      color: "text-yellow-400",
      permissions: [
        { id: "loyaltyView", label: "عرض برنامج الولاء", description: "عرض نقاط العملاء والمكافآت", enabled: true },
        { id: "loyaltyManage", label: "إدارة برنامج الولاء", description: "تعديل النقاط وإدارة المكافآت", enabled: false },
      ]
    },
    { 
      label: "التقارير والإحصائيات",
      icon: "TrendingUp",
      color: "text-primary",
      permissions: [
        { id: "reportsView", label: "عرض التقارير", description: "عرض تقارير الأرباح والإحصائيات", enabled: true },
      ]
    },
    { 
      label: "إدارة النظام",
      icon: "Settings",
      color: "text-slate-400",
      permissions: [
        { id: "settingsAccess", label: "الإعدادات", description: "الوصول لإعدادات المتجر وتعديلها", enabled: false },
        { id: "usersView", label: "عرض المستخدمين", description: "عرض قائمة مستخدمي المتجر", enabled: false },
        { id: "usersManage", label: "إدارة المستخدمين", description: "إضافة وتعديل مستخدمي المتجر", enabled: false },
        { id: "trashAccess", label: "سلة المحذوفات", description: "الوصول لاستعادة العناصر المحذوفة", enabled: false },
        { id: "backupAccess", label: "النسخ الاحتياطي", description: "إنشاء واستعادة النسخ الاحتياطية", enabled: false },
      ]
    },
  ];

  const allDefaultPermissions = permissionGroups.flatMap(g => g.permissions);
  const utils = trpc.useUtils();

  const savePermissionsMutation = trpc.permissions.save.useMutation({
    onSuccess: () => {
      if (permissionsUser) {
        utils.permissions.get.invalidate({ userId: permissionsUser.openId });
      }
    },
    onError: (err) => toast.error(err.message),
  });

  const { data: userPermissions } = trpc.permissions.get.useQuery(
    { userId: permissionsUser?.openId || "" },
    { enabled: !!permissionsUser }
  );

  const permissionsLoadedRef = useRef(false);

  useEffect(() => {
    if (userPermissions && permissionsUser && !permissionsLoadedRef.current) {
      const newPerms = allDefaultPermissions.map(p => ({
        ...p,
        enabled: (userPermissions as any)[p.id] ?? p.enabled
      }));
      setSelectedPermissions(newPerms);
      permissionsLoadedRef.current = true;
    }
  }, [userPermissions, permissionsUser]);

  useEffect(() => {
    if (!permissionsUser) {
      permissionsLoadedRef.current = false;
    }
  }, [permissionsUser]);

  const togglePermission = (permissionId: string) => {
    const newPermissions = selectedPermissions.map(p =>
      p.id === permissionId ? { ...p, enabled: !p.enabled } : p
    );
    setSelectedPermissions(newPermissions);

    // Auto-save
    if (permissionsUser) {
      const permissions: any = {};
      newPermissions.forEach(p => { permissions[p.id] = p.enabled; });
      savePermissionsMutation.mutate({
        userId: permissionsUser.openId,
        permissions,
      } as any);
    }
  };

  const openPermissionsDialog = (user: any) => {
    setPermissionsUser(user);
    setSelectedPermissions(allDefaultPermissions);
    permissionsLoadedRef.current = false;
  };

  const handleCreateSubmit = () => {
    if (!formData.username || !formData.password || !formData.storeId) {
      toast.error("يرجى ملء الحقول المطلوبة (اسم المستخدم، كلمة المرور، المتجر)");
      return;
    }
    createUser.mutate({
      username: formData.username,
      password: formData.password,
      displayName: formData.displayName || undefined,
      role: formData.role,
      storeId: formData.storeId,
      email: formData.email || undefined,
      isActive: formData.isActive,
    });
  };

  const handleEditSubmit = () => {
    if (!editingUser) return;
    updateUser.mutate({
      userId: editingUser.openId,
      username: formData.username || undefined,
      displayName: formData.displayName || undefined,
      role: formData.role,
      storeId: formData.storeId || undefined,
      email: formData.email || undefined,
      isActive: formData.isActive,
    });
  };

  const handleResetPassword = () => {
    if (!resetPasswordUser || !newPassword) {
      toast.error("يرجى إدخال كلمة المرور الجديدة");
      return;
    }
    if (newPassword.length < 4) {
      toast.error("كلمة المرور يجب أن تكون 4 أحرف على الأقل");
      return;
    }
    resetPassword.mutate({
      userId: resetPasswordUser.openId,
      newPassword,
    });
  };

  const openEditForm = (user: any) => {
    setEditingUser(user);
    setFormData({
      username: user.username || "",
      password: "",
      displayName: user.displayName || "",
      role: user.role || "user",
      storeId: user.storeId || "",
      email: user.email || "",
      isActive: user.isActive !== false,
    });
  };

  const getRoleBadge = (role: string) => {
    switch (role) {
      case "admin":
        return { label: "مدير النظام", color: "bg-red-500/20 text-red-300", icon: ShieldCheck };
      case "store_admin":
        return { label: "صاحب متجر", color: "bg-primary/50/20 text-teal-300", icon: Shield };
      default:
        return { label: "موظف", color: "bg-primary/20 text-emerald-300", icon: User };
    }
  };

  return (
    <>
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-foreground text-2xl font-bold">إدارة المستخدمين</h1>
          <p className="text-muted-foreground text-sm mt-1">
            {data?.total || 0} مستخدم في النظام
          </p>
        </div>
        <Button
          onClick={() => { setShowCreateForm(true); setFormData(emptyUserForm); }}
          className="btn-primary rounded-xl px-4 h-10 text-[13px] font-semibold shadow-lg"
        >
          <UserPlus className="w-4 h-4 ml-1.5" />
          إضافة مستخدم
        </Button>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 mb-6">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="بحث عن مستخدم..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            className="pr-10 bg-background border-border/50 text-foreground placeholder:text-muted-foreground rounded-xl h-10"
          />
        </div>
        <div className="flex items-center gap-1 bg-card/80 border border-border/50 rounded-xl p-1">
          {[
            { value: "", label: "الكل" },
            { value: "store_admin", label: "صاحب متجر" },
            { value: "user", label: "موظف" },
          ].map((r) => (
            <button
              key={r.value}
              onClick={() => { setRoleFilter(r.value); setPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all ${
                roleFilter === r.value
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {/* Users Table */}
      <div className="bg-card/80 backdrop-blur-sm border border-border/50 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border/50">
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">المستخدم</th>
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">المتجر</th>
                <th className="text-center text-muted-foreground text-[12px] font-medium px-5 py-3">الدور</th>
                <th className="text-center text-muted-foreground text-[12px] font-medium px-5 py-3">الحالة</th>
                <th className="text-center text-muted-foreground text-[12px] font-medium px-5 py-3">آخر دخول</th>
                <th className="text-center text-muted-foreground text-[12px] font-medium px-5 py-3">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="border-b border-border/50">
                    <td colSpan={6} className="px-5 py-4">
                      <div className="h-5 bg-muted rounded animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : data?.users?.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center text-muted-foreground py-12">
                    لا يوجد مستخدمون
                  </td>
                </tr>
              ) : (
                data?.users?.map((user) => {
                  const roleBadge = getRoleBadge(user.role);
                  const RoleIcon = roleBadge.icon;
                  return (
                    <tr key={user.openId} className="border-b border-border/50 hover:bg-accent/30 transition-colors">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-xl bg-primary/8 ring-1 ring-primary/15 flex items-center justify-center">
                            <RoleIcon className="w-4 h-4 text-primary" />
                          </div>
                          <div>
                            <p className="text-foreground text-[13px] font-medium">{user.username || user.displayName || "—"}</p>
                            <p className="text-muted-foreground text-[11px]">{user.openId?.slice(0, 16)}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3">
                        <p className="text-foreground/70 text-[13px]">{user.storeName || "—"}</p>
                      </td>
                      <td className="px-5 py-3 text-center">
                        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium ${roleBadge.color}`}>
                          {roleBadge.label}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-center">
                        <button
                          onClick={() => toggleStatus.mutate({ userId: user.openId, isActive: !user.isActive })}
                          className="inline-flex items-center gap-1"
                          disabled={toggleStatus.isPending}
                        >
                          {user.isActive !== false ? (
                            <ToggleRight className="w-6 h-6 text-green-400" />
                          ) : (
                            <ToggleLeft className="w-6 h-6 text-red-400" />
                          )}
                        </button>
                      </td>
                      <td className="px-5 py-3 text-center">
                        <span className="text-muted-foreground text-[12px]">
                          {user.lastLogin ? new Date(user.lastLogin).toLocaleDateString("ar-IQ") : "—"}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openPermissionsDialog(user)}
                            className="text-muted-foreground hover:text-primary hover:bg-primary/10 h-8 w-8 p-0 rounded-lg"
                            title="الصلاحيات"
                          >
                            <ShieldAlert className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditForm(user)}
                            className="text-muted-foreground hover:text-primary hover:bg-primary/10 h-8 w-8 p-0 rounded-lg"
                            title="تعديل"
                          >
                            <Pencil className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => { setResetPasswordUser(user); setNewPassword(""); }}
                            className="text-muted-foreground hover:text-amber-400 hover:bg-amber-500/10 h-8 w-8 p-0 rounded-lg"
                            title="إعادة تعيين كلمة المرور"
                          >
                            <Key className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteConfirmUser(user)}
                            className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 h-8 w-8 p-0 rounded-lg"
                            title="حذف"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {data && data.total > (data.limit || 20) && (
          <div className="flex items-center justify-between px-5 py-3 border-t border-border/50">
            <p className="text-muted-foreground text-[12px]">
              عرض {((page - 1) * 20) + 1} - {Math.min(page * 20, data.total)} من {data.total}
            </p>
            <div className="flex gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                className="text-muted-foreground hover:text-foreground h-8 px-3 text-[12px]"
              >
                السابق
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPage(p => p + 1)}
                disabled={page * 20 >= data.total}
                className="text-muted-foreground hover:text-foreground h-8 px-3 text-[12px]"
              >
                التالي
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Create User Dialog */}
      <Dialog open={showCreateForm} onOpenChange={setShowCreateForm}>
        <DialogContent className="bg-card border-border/50 text-foreground max-w-lg max-h-[85vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-foreground text-lg">إنشاء مستخدم جديد</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">اسم المستخدم *</label>
                <Input
                  value={formData.username}
                  onChange={(e) => setFormData(f => ({ ...f, username: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                  placeholder="مثال: ahmed123"
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">كلمة المرور *</label>
                <Input
                  type="password"
                  value={formData.password}
                  onChange={(e) => setFormData(f => ({ ...f, password: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                  placeholder="4 أحرف على الأقل"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">الاسم الظاهر</label>
                <Input
                  value={formData.displayName}
                  onChange={(e) => setFormData(f => ({ ...f, displayName: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                  placeholder="مثال: أحمد محمد"
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">البريد الإلكتروني</label>
                <Input
                  value={formData.email}
                  onChange={(e) => setFormData(f => ({ ...f, email: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                  placeholder="example@email.com"
                />
              </div>
            </div>
            <div>
              <label className="text-muted-foreground text-[12px] mb-1.5 block">المتجر *</label>
              <StoreCombobox
                stores={(storesData?.stores || []).map((s: any) => ({ id: s.id, name: s.name, city: s.city, isActive: s.isActive, userCount: s.userCount }))}
                value={formData.storeId}
                onValueChange={(v) => setFormData(f => ({ ...f, storeId: v }))}
              />
            </div>
            <div>
              <label className="text-muted-foreground text-[12px] mb-1.5 block">الدور *</label>
              <RoleSelector
                value={formData.role}
                onValueChange={(v) => setFormData(f => ({ ...f, role: v as any }))}
              />
            </div>
            <div className="flex items-center gap-3 bg-muted rounded-xl p-3">
              <label className="text-muted-foreground text-[13px]">الحساب نشط</label>
              <button
                onClick={() => setFormData(f => ({ ...f, isActive: !f.isActive }))}
                className="mr-auto"
              >
                {formData.isActive ? (
                  <ToggleRight className="w-7 h-7 text-green-400" />
                ) : (
                  <ToggleLeft className="w-7 h-7 text-red-400" />
                )}
              </button>
            </div>
            <div className="flex gap-3 pt-2">
              <Button
                onClick={handleCreateSubmit}
                disabled={createUser.isPending}
                className="flex-1 bg-gradient-to-r from-[#00bfff] to-[#0080ff] text-foreground rounded-xl h-10 text-[13px] font-semibold"
              >
                <Save className="w-4 h-4 ml-1.5" />
                {createUser.isPending ? "جاري الإنشاء..." : "إنشاء المستخدم"}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setShowCreateForm(false)}
                className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]"
              >
                إلغاء
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit User Dialog */}
      <Dialog open={!!editingUser} onOpenChange={() => setEditingUser(null)}>
        <DialogContent className="bg-card border-border/50 text-foreground max-w-lg max-h-[85vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-foreground text-lg">تعديل المستخدم: {editingUser?.username}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">اسم المستخدم</label>
                <Input
                  value={formData.username}
                  onChange={(e) => setFormData(f => ({ ...f, username: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
              <div>
                <label className="text-muted-foreground text-[12px] mb-1 block">الاسم الظاهر</label>
                <Input
                  value={formData.displayName}
                  onChange={(e) => setFormData(f => ({ ...f, displayName: e.target.value }))}
                  className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                />
              </div>
            </div>
            <div>
              <label className="text-muted-foreground text-[12px] mb-1 block">البريد الإلكتروني</label>
              <Input
                value={formData.email}
                onChange={(e) => setFormData(f => ({ ...f, email: e.target.value }))}
                className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
              />
            </div>
            <div>
              <label className="text-muted-foreground text-[12px] mb-1.5 block">المتجر</label>
              <StoreCombobox
                stores={(storesData?.stores || []).map((s: any) => ({ id: s.id, name: s.name, city: s.city, isActive: s.isActive, userCount: s.userCount }))}
                value={formData.storeId}
                onValueChange={(v) => setFormData(f => ({ ...f, storeId: v }))}
              />
            </div>
            <div>
              <label className="text-muted-foreground text-[12px] mb-1.5 block">الدور</label>
              <RoleSelector
                value={formData.role}
                onValueChange={(v) => setFormData(f => ({ ...f, role: v as any }))}
              />
            </div>
            <div className="flex items-center gap-3 bg-muted rounded-xl p-3">
              <label className="text-muted-foreground text-[13px]">الحساب نشط</label>
              <button
                onClick={() => setFormData(f => ({ ...f, isActive: !f.isActive }))}
                className="mr-auto"
              >
                {formData.isActive ? (
                  <ToggleRight className="w-7 h-7 text-green-400" />
                ) : (
                  <ToggleLeft className="w-7 h-7 text-red-400" />
                )}
              </button>
            </div>
            <div className="flex gap-3 pt-2">
              <Button
                onClick={handleEditSubmit}
                disabled={updateUser.isPending}
                className="flex-1 bg-gradient-to-r from-[#00bfff] to-[#0080ff] text-foreground rounded-xl h-10 text-[13px] font-semibold"
              >
                <Save className="w-4 h-4 ml-1.5" />
                {updateUser.isPending ? "جاري الحفظ..." : "حفظ التعديلات"}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setEditingUser(null)}
                className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]"
              >
                إلغاء
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reset Password Dialog */}
      <Dialog open={!!resetPasswordUser} onOpenChange={() => setResetPasswordUser(null)}>
        <DialogContent className="bg-card border-border/50 text-foreground max-w-sm" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-foreground text-lg">إعادة تعيين كلمة المرور</DialogTitle>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <div className="bg-muted rounded-xl p-3">
              <p className="text-muted-foreground text-[12px]">المستخدم</p>
              <p className="text-foreground text-[14px] font-medium mt-1">{resetPasswordUser?.username || resetPasswordUser?.displayName}</p>
            </div>
            <div>
              <label className="text-muted-foreground text-[12px] mb-1 block">كلمة المرور الجديدة *</label>
              <Input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="bg-muted border-border/50 text-foreground rounded-lg h-9 text-[13px]"
                placeholder="أدخل كلمة المرور الجديدة (4 أحرف على الأقل)"
              />
            </div>
            <div className="flex gap-3">
              <Button
                onClick={handleResetPassword}
                disabled={resetPassword.isPending}
                className="flex-1 bg-gradient-to-r from-amber-500 to-amber-500 text-foreground rounded-xl h-10 text-[13px] font-semibold"
              >
                <Key className="w-4 h-4 ml-1.5" />
                {resetPassword.isPending ? "جاري التغيير..." : "تغيير كلمة المرور"}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setResetPasswordUser(null)}
                className="text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 px-4 text-[13px]"
              >
                إلغاء
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={!!deleteConfirmUser} onOpenChange={() => setDeleteConfirmUser(null)}>
        <DialogContent className="bg-card border-border/50 text-foreground max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-foreground text-lg">إدارة المستخدم</DialogTitle>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <div className="bg-muted rounded-xl p-3">
              <p className="text-muted-foreground text-[12px]">المستخدم</p>
              <p className="text-foreground text-[14px] font-medium mt-1">
                {deleteConfirmUser?.username || deleteConfirmUser?.displayName}
              </p>
            </div>

            {/* Option 1: Deactivate */}
            <div className="border border-amber-500/20 rounded-xl p-4 bg-amber-500/5">
              <div className="flex items-center gap-2 mb-2">
                <ToggleLeft className="w-5 h-5 text-amber-400" />
                <h3 className="text-amber-300 text-[14px] font-semibold">تعطيل الحساب</h3>
              </div>
              <p className="text-muted-foreground text-[12px] mb-3">
                سيتم تعطيل الحساب مؤقتاً. لن يتمكن المستخدم من تسجيل الدخول، لكن يمكن إعادة تفعيله لاحقاً.
              </p>
              <Button
                onClick={() => deleteConfirmUser && deactivateUser.mutate({ userId: deleteConfirmUser.openId })}
                disabled={deactivateUser.isPending}
                className="w-full bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 rounded-xl h-9 text-[13px] font-medium"
              >
                {deactivateUser.isPending ? "جاري التعطيل..." : "تعطيل الحساب"}
              </Button>
            </div>

            {/* Option 2: Permanent Delete */}
            <div className="border border-red-500/20 rounded-xl p-4 bg-red-500/5">
              <div className="flex items-center gap-2 mb-2">
                <Trash2 className="w-5 h-5 text-red-400" />
                <h3 className="text-red-300 text-[14px] font-semibold">حذف نهائي</h3>
              </div>
              <p className="text-red-300/70 text-[12px] mb-1 font-medium">
                ⚠️ تحذير: هذا الإجراء لا يمكن التراجع عنه!
              </p>
              <p className="text-muted-foreground text-[12px] mb-3">
                سيتم حذف المستخدم نهائياً من النظام مع جميع بيانات عضويته. السجلات التاريخية (المبيعات، المخزون) ستبقى محفوظة.
              </p>
              <Button
                onClick={() => deleteConfirmUser && permanentDeleteUser.mutate({ userId: deleteConfirmUser.openId, confirmDelete: true })}
                disabled={permanentDeleteUser.isPending}
                className="w-full bg-red-500/20 hover:bg-red-500/30 text-red-400 border border-red-500/30 rounded-xl h-9 text-[13px] font-medium"
              >
                {permanentDeleteUser.isPending ? "جاري الحذف النهائي..." : "حذف نهائي"}
              </Button>
            </div>

            <Button
              variant="ghost"
              onClick={() => setDeleteConfirmUser(null)}
              className="w-full text-muted-foreground hover:text-foreground border border-border/50 rounded-xl h-10 text-[13px]"
            >
              إلغاء
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {/* Permissions Dialog - Professional Checkbox-Based */}
      <Dialog open={!!permissionsUser} onOpenChange={() => setPermissionsUser(null)}>
        <DialogContent className="bg-card border-border/50 text-foreground max-w-4xl max-h-[90vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-foreground text-lg flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-primary" />
              تخصيص صلاحيات: {permissionsUser?.displayName || permissionsUser?.username}
            </DialogTitle>
            <p className="text-[12px] text-muted-foreground mt-1">
              حدد الصلاحيات التي يملكها هذا الموظف في كل قسم من أقسام النظام
            </p>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            {permissionsUser?.role === 'admin' || permissionsUser?.role === 'store_admin' ? (
              <div className="bg-primary/10 border border-primary/20 rounded-xl p-6 text-center">
                <ShieldCheck className="w-10 h-10 text-primary mx-auto mb-3" />
                <p className="text-primary font-semibold text-[15px]">صاحب المتجر</p>
                <p className="text-muted-foreground text-[12px] mt-1">يملك جميع الصلاحيات تلقائياً ويمكنه إدارة صلاحيات موظفيه</p>
              </div>
            ) : (
              <>
                {/* Quick Actions */}
                <div className="flex items-center gap-2 pb-3 border-b border-border/30">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const allEnabled = allDefaultPermissions.map(p => ({ ...p, enabled: true }));
                      setSelectedPermissions(allEnabled);
                      if (permissionsUser) {
                        const permissions: any = {};
                        allEnabled.forEach(p => { permissions[p.id] = true; });
                        savePermissionsMutation.mutate({ userId: permissionsUser.openId, permissions } as any);
                      }
                    }}
                    className="text-[11px] h-7 px-3"
                  >
                    تفعيل الكل
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const allDisabled = allDefaultPermissions.map(p => ({ ...p, enabled: false }));
                      setSelectedPermissions(allDisabled);
                      if (permissionsUser) {
                        const permissions: any = {};
                        allDisabled.forEach(p => { permissions[p.id] = false; });
                        savePermissionsMutation.mutate({ userId: permissionsUser.openId, permissions } as any);
                      }
                    }}
                    className="text-[11px] h-7 px-3"
                  >
                    تعطيل الكل
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const viewOnly = allDefaultPermissions.map(p => ({
                        ...p,
                        enabled: p.id.includes('View') || p.id === 'reportsView'
                      }));
                      setSelectedPermissions(viewOnly);
                      if (permissionsUser) {
                        const permissions: any = {};
                        viewOnly.forEach(p => { permissions[p.id] = p.enabled; });
                        savePermissionsMutation.mutate({ userId: permissionsUser.openId, permissions } as any);
                      }
                    }}
                    className="text-[11px] h-7 px-3"
                  >
                    عرض فقط
                  </Button>
                  <div className="flex-1" />
                  <span className="text-[11px] text-muted-foreground">
                    {selectedPermissions.filter(p => p.enabled).length} / {selectedPermissions.length} صلاحية مفعّلة
                  </span>
                </div>

                {/* Permission Groups Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {permissionGroups.map((group) => {
                    const groupPerms = group.permissions.map(p => {
                      const current = selectedPermissions.find(sp => sp.id === p.id);
                      return { ...p, enabled: current?.enabled ?? p.enabled };
                    });
                    const enabledCount = groupPerms.filter(p => p.enabled).length;
                    const allEnabled = enabledCount === groupPerms.length;

                    return (
                      <div key={group.label} className="bg-muted/30 rounded-xl p-3 border border-border/30 hover:border-border/50 transition-colors">
                        {/* Group Header with toggle all */}
                        <div className="flex items-center justify-between mb-2.5 pb-2 border-b border-border/20">
                          <h4 className={`text-[12px] font-bold flex items-center gap-1.5 ${group.color}`}>
                            <span className={`w-2 h-2 rounded-full ${group.color.replace('text-', 'bg-')}`}></span>
                            {group.label}
                          </h4>
                          <button
                            type="button"
                            onClick={() => {
                              const newState = !allEnabled;
                              const updatedPerms = selectedPermissions.map(p => {
                                const isInGroup = group.permissions.some(gp => gp.id === p.id);
                                return isInGroup ? { ...p, enabled: newState } : p;
                              });
                              setSelectedPermissions(updatedPerms);
                              if (permissionsUser) {
                                const permissions: any = {};
                                updatedPerms.forEach(p => { permissions[p.id] = p.enabled; });
                                savePermissionsMutation.mutate({ userId: permissionsUser.openId, permissions } as any);
                              }
                            }}
                            className={`text-[10px] px-2 py-0.5 rounded-md font-medium transition-colors ${
                              allEnabled
                                ? 'bg-green-500/15 text-green-500 hover:bg-green-500/25'
                                : 'bg-muted text-muted-foreground hover:bg-muted/80'
                            }`}
                          >
                            {allEnabled ? 'مفعّل' : `${enabledCount}/${groupPerms.length}`}
                          </button>
                        </div>

                        {/* Individual Permissions */}
                        <div className="space-y-1.5">
                          {groupPerms.map((perm) => (
                            <label
                              key={perm.id}
                              className="flex items-center gap-2 py-1 px-1.5 rounded-lg cursor-pointer hover:bg-background/50 transition-colors group"
                            >
                              <input
                                type="checkbox"
                                checked={perm.enabled}
                                onChange={() => togglePermission(perm.id)}
                                className="w-4 h-4 rounded border-border/50 text-primary focus:ring-blue-500/30 focus:ring-offset-0 cursor-pointer"
                              />
                              <div className="flex-1 min-w-0">
                                <p className={`text-[11px] font-medium transition-colors ${
                                  perm.enabled ? 'text-foreground' : 'text-muted-foreground'
                                }`}>
                                  {perm.label}
                                </p>
                                <p className="text-[10px] text-muted-foreground/70 truncate">
                                  {perm.description}
                                </p>
                              </div>
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {/* Footer */}
            <div className="flex items-center justify-between pt-3 border-t border-border/30">
              <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3 text-green-500" />
                يتم الحفظ تلقائياً عند التغيير
              </p>
              <Button
                variant="ghost"
                onClick={() => setPermissionsUser(null)}
                className="text-muted-foreground hover:text-foreground text-[13px]"
              >
                إغلاق
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
