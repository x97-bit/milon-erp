/*
 * Admin Dashboard - User Management (Store Admin)
 * Premium enterprise design
 * Only accessible by store_admin role
 */

import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useLocation, Link } from "wouter";
import { StatsCard } from "@/components/StatsCard";
import {
  Users,
  Plus,
  Edit,
  Trash2,
  Shield,
  ShieldCheck,
  ShieldOff,
  LogOut,
  Eye,
  EyeOff,
  RefreshCw,
  UserPlus,
  Settings,
  Home,
  Key,
  Lock,
  Upload,
  Activity,
  Database,
  Download,
  BarChart3,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Search,
  Filter,
  MoreVertical,
  UserCog,
  Building2,
  Mail,
  Phone,
  Calendar,
  Layers,
  Zap,
  TrendingUp,
  Crown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface UserFormData {
  username: string;
  password: string;
  displayName: string;
  role: "admin" | "user";
  storeName: string;
  logoUrl: string;
}

interface Permission {
  id: string;
  label: string;
  description: string;
  enabled: boolean;
}

interface PermissionGroup {
  label: string;
  permissions: Permission[];
}

const permissionGroups: PermissionGroup[] = [
  {
    label: "المبيعات",
    permissions: [
      { id: "salesView", label: "عرض المبيعات", description: "السماح بعرض قائمة المبيعات", enabled: true },
      { id: "salesAdd", label: "إضافة مبيعات", description: "السماح بإضافة مبيعات جديدة", enabled: true },
      { id: "salesEdit", label: "تعديل المبيعات", description: "السماح بتعديل المبيعات", enabled: true },
      { id: "salesDelete", label: "حذف المبيعات", description: "السماح بحذف المبيعات", enabled: false },
    ],
  },
  {
    label: "المخزون",
    permissions: [
      { id: "inventoryView", label: "عرض المخزون", description: "السماح بعرض المخزون", enabled: true },
      { id: "inventoryManage", label: "إدارة المخزون", description: "السماح بإضافة وتعديل وحذف المخزون", enabled: true },
    ],
  },
  {
    label: "المشتريات",
    permissions: [
      { id: "purchasesView", label: "عرض المشتريات", description: "السماح بعرض المشتريات والدفعات", enabled: true },
      { id: "purchasesManage", label: "إدارة المشتريات", description: "السماح بإضافة وتعديل المشتريات", enabled: true },
    ],
  },
  {
    label: "الموردين",
    permissions: [
      { id: "suppliersView", label: "عرض الموردين", description: "السماح بعرض قائمة الموردين", enabled: true },
      { id: "suppliersManage", label: "إدارة الموردين", description: "السماح بإضافة وتعديل وحذف الموردين", enabled: false },
    ],
  },
  {
    label: "الصيانة",
    permissions: [
      { id: "maintenanceView", label: "عرض الصيانة", description: "السماح بعرض الصيانة الداخلية والخارجية", enabled: true },
      { id: "maintenanceManage", label: "إدارة الصيانة", description: "السماح بإدارة عمليات الصيانة", enabled: true },
    ],
  },
  {
    label: "الإكسسوارات",
    permissions: [
      { id: "accessoriesView", label: "عرض الإكسسوارات", description: "السماح بعرض مخزون ومبيعات الإكسسوارات", enabled: true },
      { id: "accessoriesManage", label: "إدارة الإكسسوارات", description: "السماح بإضافة وبيع وتعديل الإكسسوارات", enabled: true },
    ],
  },
  {
    label: "المحاسبة",
    permissions: [
      { id: "accountingView", label: "عرض المصروفات والتقارير", description: "السماح بعرض المصروفات والتقارير", enabled: true },
      { id: "accountingManage", label: "إدارة المحاسبة", description: "السماح بإضافة وتعديل وحذف المصروفات", enabled: false },
    ],
  },
  {
    label: "المرتجعات",
    permissions: [
      { id: "returnsView", label: "عرض المرتجعات", description: "السماح بعرض المرتجعات", enabled: true },
      { id: "returnsManage", label: "إدارة المرتجعات", description: "السماح بإنشاء وتعديل المرتجعات", enabled: false },
    ],
  },
  {
    label: "دفتر الديون",
    permissions: [
      { id: "debtsView", label: "عرض دفتر الديون", description: "السماح بعرض سجلات الديون والدفعات", enabled: true },
      { id: "debtsManage", label: "إدارة دفتر الديون", description: "السماح بإضافة وتعديل وحذف السجلات وتسجيل وتعديل الدفعات", enabled: false },
    ],
  },
  {
    label: "الأقساط",
    permissions: [
      { id: "installmentsView", label: "عرض الأقساط", description: "السماح بعرض سجلات الأقساط والدفعات", enabled: true },
      { id: "installmentsManage", label: "إدارة الأقساط", description: "السماح بإنشاء وتعديل وحذف الأقساط وتسجيل الدفعات", enabled: false },
    ],
  },
  {
    label: "الولاء",
    permissions: [
      { id: "loyaltyView", label: "عرض برنامج الولاء", description: "السماح بعرض نقاط الولاء والمكافآت", enabled: true },
      { id: "loyaltyManage", label: "إدارة برنامج الولاء", description: "السماح بإدارة النقاط والمكافآت والإعدادات", enabled: false },
    ],
  },
  {
    label: "الألعاب",
    permissions: [
      { id: "gamesView", label: "عرض الألعاب", description: "السماح بعرض ألعاب العملاء والسحوبات", enabled: true },
      { id: "gamesManage", label: "إدارة الألعاب", description: "السماح بإدارة السحوبات والجوائز والإعدادات", enabled: false },
    ],
  },
  {
    label: "المستخدمين",
    permissions: [
      { id: "usersView", label: "عرض المستخدمين", description: "السماح بعرض قائمة المستخدمين ومعلوماتهم", enabled: false },
      { id: "usersManage", label: "إدارة المستخدمين", description: "السماح بإضافة وتعديل وحذف المستخدمين وصلاحياتهم", enabled: false },
    ],
  },
  {
    label: "التقارير والنظام",
    permissions: [
      { id: "reportsView", label: "عرض التقارير", description: "السماح بعرض التقارير والإحصائيات", enabled: true },
      { id: "settingsAccess", label: "الوصول للإعدادات", description: "السماح بالوصول لإعدادات المتجر", enabled: false },
      { id: "trashAccess", label: "الوصول للمحذوفات", description: "السماح بالوصول لسلة المحذوفات والاستعادة", enabled: false },
      { id: "backupAccess", label: "النسخ الاحتياطي", description: "السماح بإنشاء واستعادة النسخ الاحتياطية", enabled: false },
    ],
  },
];

const defaultPermissions: Permission[] = permissionGroups.flatMap(g => g.permissions);

export default function Admin() {
  const [, setLocation] = useLocation();
  const [activeTab, setActiveTab] = useState("users");
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [showChangePasswordDialog, setShowChangePasswordDialog] = useState(false);
  const [showPermissionsDialog, setShowPermissionsDialog] = useState(false);
  const [permSearchQuery, setPermSearchQuery] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [editingUser, setEditingUser] = useState<any>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<Permission[]>(defaultPermissions);
  const [passwordData, setPasswordData] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [formData, setFormData] = useState<UserFormData>({
    username: "",
    password: "",
    displayName: "",
    role: "user",
    storeName: "",
    logoUrl: "",
  });
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoFile, setLogoFile] = useState<File | null>(null);

  // Check if current user is admin
  const currentRole = sessionStorage.getItem("authRole");
  const currentUser = sessionStorage.getItem("authUser");

  // Fetch users list
  const { data: users, isLoading, refetch } = trpc.users.list.useQuery();

  // Mutations
  const createMutation = trpc.users.create.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        toast.success("تم إنشاء المستخدم بنجاح");
        setShowAddDialog(false);
        resetForm();
        refetch();
      } else {
        toast.error(data.message || "فشل إنشاء المستخدم");
      }
    },
    onError: () => {
      toast.error("حدث خطأ أثناء إنشاء المستخدم");
    },
  });

  const updateMutation = trpc.users.update.useMutation({
    onSuccess: () => {
      toast.success("تم تحديث المستخدم بنجاح");
      setShowEditDialog(false);
      setEditingUser(null);
      resetForm();
      refetch();
    },
    onError: () => {
      toast.error("حدث خطأ أثناء تحديث المستخدم");
    },
  });

  const deleteMutation = trpc.users.delete.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        toast.success("تم حذف المستخدم بنجاح");
        refetch();
      } else {
        toast.error(data.message || "فشل حذف المستخدم");
      }
    },
    onError: () => {
      toast.error("حدث خطأ أثناء حذف المستخدم");
    },
  });

  const toggleActiveMutation = trpc.users.toggleActive.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        toast.success(data.isActive ? "تم تفعيل المستخدم" : "تم تعطيل المستخدم");
        refetch();
      } else {
        toast.error(data.message || "فشل تغيير حالة المستخدم");
      }
    },
    onError: () => {
      toast.error("حدث خطأ أثناء تغيير حالة المستخدم");
    },
  });

  const changePasswordMutation = trpc.users.changePassword.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        toast.success("تم تغيير كلمة المرور بنجاح");
        setShowChangePasswordDialog(false);
        setPasswordData({ currentPassword: "", newPassword: "", confirmPassword: "" });
      } else {
        toast.error(data.message || "فشل تغيير كلمة المرور");
      }
    },
    onError: () => {
      toast.error("حدث خطأ أثناء تغيير كلمة المرور");
    },
  });

  const handleChangePassword = () => {
    if (!passwordData.currentPassword || !passwordData.newPassword || !passwordData.confirmPassword) {
      toast.error("يرجى ملء جميع الحقول");
      return;
    }
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      toast.error("كلمة المرور الجديدة غير متطابقة");
      return;
    }
    if (passwordData.newPassword.length < 4) {
      toast.error("كلمة المرور يجب أن تكون 4 أحرف على الأقل");
      return;
    }
    changePasswordMutation.mutate({
      currentPassword: passwordData.currentPassword,
      newPassword: passwordData.newPassword,
    });
  };

  const resetForm = () => {
    setFormData({
      username: "",
      password: "",
      displayName: "",
      role: "user",
      storeName: "",
      logoUrl: "",
    });
    setShowPassword(false);
    setLogoFile(null);
    setLogoPreview("");
    setSelectedPermissions(defaultPermissions);
  };

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setLogoFile(file);
      const reader = new FileReader();
      reader.onload = (event) => {
        setLogoPreview(event.target?.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleCreate = () => {
    if (!formData.username || !formData.password) {
      toast.error("يرجى ملء جميع الحقول المطلوبة");
      return;
    }
    createMutation.mutate({
      username: formData.username,
      password: formData.password,
      displayName: formData.displayName || formData.username,
      role: formData.role,
      storeName: formData.storeName || undefined,
      logoUrl: logoPreview || "",
    });
  };

  const handleUpdate = () => {
    if (!editingUser) return;
    
    const updateData: any = {};
    if (formData.displayName) updateData.displayName = formData.displayName;
    if (formData.password) updateData.password = formData.password;
    if (formData.role) updateData.role = formData.role;
    if (formData.storeName !== undefined) updateData.storeName = formData.storeName;
    if (logoPreview !== null && logoPreview !== editingUser.logoUrl) {
      updateData.logoUrl = logoPreview;
    }

    updateMutation.mutate({
      openId: editingUser.openId,
      data: updateData,
    });
  };

  const handleLogout = () => {
    sessionStorage.removeItem("isAuthenticated");
    sessionStorage.removeItem("authUser");
    sessionStorage.removeItem("authRole");
    sessionStorage.removeItem("authDisplayName");
    sessionStorage.removeItem("authStoreName");
    sessionStorage.removeItem("authOpenId");
    sessionStorage.removeItem("authLogoUrl");
    sessionStorage.removeItem("authTime");
    sessionStorage.removeItem("authToken");
    sessionStorage.removeItem("currentStoreId");
    sessionStorage.removeItem("currentStoreName");
    fetch("/api/logout", { method: "POST", credentials: "include" }).catch(() => {});
    setLocation("/login");
    toast.success("تم تسجيل الخروج");
  };

  const openEditDialog = (user: any) => {
    setEditingUser(user);
    setFormData({
      username: user.username || "",
      password: "",
      displayName: user.displayName || "",
      role: user.role || "user",
      storeName: user.storeName || "",
      logoUrl: user.logoUrl || "",
    });
    setLogoPreview((user as any).logoUrl || null);
    setShowEditDialog(true);
  };

  // Get trpc utils for cache invalidation
  const utils = trpc.useUtils();

  // Permissions mutation - auto-save on toggle
  const savePermissionsMutation = trpc.permissions.save.useMutation({
    onSuccess: () => {
      // Invalidate permissions cache to ensure fresh data on next dialog open
      if (editingUser) {
        utils.permissions.get.invalidate({ userId: editingUser.openId });
      }
      // Show subtle success indicator (don't close dialog)
      toast.success("تم الحفظ", { duration: 1000 });
    },
    onError: () => {
      toast.error("فشل حفظ الصلاحية");
    },
  });

  // Backup queries
  const { data: backupStats, refetch: refetchStats } = trpc.backup.stats.useQuery();
  const importBackupMutation = trpc.backup.import.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        toast.success("تم استيراد البيانات بنجاح");
        refetchStats();
      } else {
        toast.error(data.message || "فشل استيراد البيانات");
      }
    },
    onError: () => {
      toast.error("حدث خطأ أثناء استيراد البيانات");
    },
  });

  const openPermissionsDialog = (user: any) => {
    setEditingUser(user);
    // Reset to defaults first, will be updated when permissions load
    setSelectedPermissions(defaultPermissions);
    setShowPermissionsDialog(true);
  };

  // Track if permissions have been loaded for this dialog session
  const permissionsLoadedRef = useRef(false);

  // Fetch permissions when dialog opens
  const { data: userPermissions } = trpc.permissions.get.useQuery(
    { userId: editingUser?.openId || "" },
    { enabled: !!editingUser && showPermissionsDialog }
  );

  // Update selected permissions when data loads - only once per dialog open
  useEffect(() => {
    if (userPermissions && showPermissionsDialog && !permissionsLoadedRef.current) {
      const newPerms = defaultPermissions.map(p => ({
        ...p,
        enabled: (userPermissions as any)[p.id] ?? p.enabled
      }));
      setSelectedPermissions(newPerms);
      permissionsLoadedRef.current = true;
    }
  }, [userPermissions, showPermissionsDialog]);

  // Reset the loaded flag when dialog closes
  useEffect(() => {
    if (!showPermissionsDialog) {
      permissionsLoadedRef.current = false;
    }
  }, [showPermissionsDialog]);

  const togglePermission = (permissionId: string) => {
    if (!editingUser) return;
    
    // Find current permission state
    const currentPermission = selectedPermissions.find(p => p.id === permissionId);
    const newValue = !currentPermission?.enabled;
    
    // Build the new permissions state
    const newPermissions = selectedPermissions.map(p =>
      p.id === permissionId ? { ...p, enabled: newValue } : p
    );
    
    // Update local state immediately for instant UI feedback
    setSelectedPermissions(newPermissions);
    
    // Build the full permissions object with ALL permissions (required by API)
    const permissions: any = Object.fromEntries(
      newPermissions.map(p => [p.id, p.enabled])
    );
    
    // Save immediately
    savePermissionsMutation.mutate({
      userId: editingUser.openId,
      permissions,
    });
  };

  const savePermissions = () => {
    if (!editingUser) return;
    
    const permissions: any = {};
    selectedPermissions.forEach(p => {
      permissions[p.id] = p.enabled;
    });
    
    savePermissionsMutation.mutate({
      userId: editingUser.openId,
      permissions,
    });
  };

  const { refetch: fetchBackupData } = trpc.backup.export.useQuery(undefined, { enabled: false });

  const handleExportBackup = async () => {
    try {
      toast.info("جاري تصدير البيانات...");
      const { data: result } = await fetchBackupData();
      
      // Create and download JSON file
      const blob = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `xstate-backup-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      
      toast.success("تم تصدير البيانات بنجاح");
    } catch (error) {
      toast.error("حدث خطأ أثناء تصدير البيانات");
    }
  };

  const handleImportBackup = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const content = e.target?.result as string;
        const backup = JSON.parse(content);
        
        if (!backup.data) {
          toast.error("ملف النسخة الاحتياطية غير صالح");
          return;
        }
        
        if (confirm("هل أنت متأكد من استيراد البيانات؟ سيتم استبدال البيانات الحالية.")) {
          importBackupMutation.mutate({
            data: backup.data,
            clearExisting: true,
          });
        }
      } catch {
        toast.error("فشل قراءة ملف النسخة الاحتياطية");
      }
    };
    reader.readAsText(file);
    
    // Reset input
    event.target.value = '';
  };

  // Filter users based on search
  const filteredUsers = users?.filter(user =>
    user.username?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    user.displayName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    user.storeName?.toLowerCase().includes(searchQuery.toLowerCase())
  ) || [];

  // Stats
  const totalUsers = users?.length || 0;
  const activeUsers = users?.filter(u => u.isActive).length || 0;
  const adminUsers = users?.filter(u => u.role === "admin").length || 0;

  // Redirect if not admin
  if (currentRole !== "admin") {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div
          className="text-center bg-card/80 backdrop-blur-sm rounded-2xl border border-border/50 p-12 shadow-lg"
        >
          <div className="w-20 h-20 mx-auto mb-6 rounded-full bg-red-500/10 flex items-center justify-center">
            <ShieldOff className="w-10 h-10 text-red-500" />
          </div>
          <h1 className="text-2xl font-bold text-foreground mb-2">غير مصرح</h1>
          <p className="text-muted-foreground mb-6">ليس لديك صلاحية الوصول لهذه الصفحة</p>
          <Button 
            onClick={() => setLocation("/dashboard")} 
            className="btn-primary"
          >
            <Home className="w-4 h-4 mr-2" />
            العودة للرئيسية
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>

      {/* Header */}
      <div className="page-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-11 h-11 rounded-xl bg-primary/10 ring-1 ring-primary/20 flex items-center justify-center">
            <Crown className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h1 className="page-title">لوحة تحكم المسؤول</h1>
            <p className="page-subtitle">مرحباً، {currentUser}</p>
          </div>
        </div>
        
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowChangePasswordDialog(true)}
            className="text-muted-foreground hover:text-foreground"
          >
            <Key className="w-4 h-4 ml-1.5" />
            <span className="hidden sm:inline">تغيير كلمة المرور</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleLogout}
            className="text-destructive hover:text-destructive hover:bg-destructive/10"
          >
            <LogOut className="w-4 h-4 ml-1.5" />
            <span className="hidden sm:inline">خروج</span>
          </Button>
        </div>
      </div>

      {/* Main Content */}
      <div>
        {/* Stats Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
          <StatsCard title="إجمالي المستخدمين" value={totalUsers} icon={Users} glow="teal" delay={0.1} />
          <StatsCard title="المستخدمين النشطين" value={activeUsers} icon={CheckCircle2} glow="emerald" delay={0.2} />
          <StatsCard title="المسؤولين" value={adminUsers} icon={Shield} glow="teal" delay={0.3} />
          <StatsCard title="المستخدمين المعطلين" value={totalUsers - activeUsers} icon={Activity} glow="gold" delay={0.4} />
        </div>

        {/* Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="bg-card/80 backdrop-blur-sm border border-border/50 p-1 rounded-xl">
            <TabsTrigger 
              value="users" 
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground rounded-lg px-6"
            >
              <Users className="w-4 h-4 mr-2" />
              المستخدمين
            </TabsTrigger>
            <TabsTrigger 
              value="activity" 
              className="data-[state=active]:bg-gradient-to-r data-[state=active]:from-emerald-500 data-[state=active]:to-emerald-700 data-[state=active]:text-white rounded-lg px-6"
            >
              <Activity className="w-4 h-4 mr-2" />
              سجل النشاط
            </TabsTrigger>
            <TabsTrigger 
              value="settings" 
              className="data-[state=active]:bg-gradient-to-r data-[state=active]:from-emerald-500 data-[state=active]:to-emerald-700 data-[state=active]:text-white rounded-lg px-6"
            >
              <Settings className="w-4 h-4 mr-2" />
              إعدادات النظام
            </TabsTrigger>
            <TabsTrigger 
              value="backup" 
              className="data-[state=active]:bg-gradient-to-r data-[state=active]:from-emerald-500 data-[state=active]:to-emerald-700 data-[state=active]:text-white rounded-lg px-6"
            >
              <Database className="w-4 h-4 mr-2" />
              النسخ الاحتياطي
            </TabsTrigger>
          </TabsList>

          {/* Users Tab */}
          <TabsContent value="users">
            <div className="bg-muted backdrop-blur-xl rounded-2xl border border-border overflow-hidden">
              {/* Users Header */}
              <div className="p-6 border-b border-border">
                <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500/20 to-emerald-700/20 flex items-center justify-center">
                      <Users className="w-5 h-5 text-teal-400" />
                    </div>
                    <div>
                      <h2 className="text-lg font-semibold text-foreground">قائمة المستخدمين</h2>
                      <p className="text-sm text-muted-foreground">{totalUsers} مستخدم مسجل</p>
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-3 w-full sm:w-auto">
                    <div className="relative flex-1 sm:flex-initial">
                      <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <Input
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="بحث..."
                        className="bg-muted border-border text-foreground placeholder:text-muted-foreground pr-10 rounded-xl w-full sm:w-64"
                      />
                    </div>
                    <Button
                      onClick={() => refetch()}
                      variant="ghost"
                      size="icon"
                      className="text-muted-foreground hover:text-foreground hover:bg-accent rounded-xl"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </Button>
                    <Button
                      onClick={() => setShowAddDialog(true)}
                      className="bg-gradient-to-r from-primary to-primary/80 hover:from-emerald-600 hover:to-emerald-800 text-white rounded-xl shadow-lg shadow-emerald-500/25"
                    >
                      <UserPlus className="w-4 h-4 mr-2" />
                      إضافة مستخدم
                    </Button>
                  </div>
                </div>
              </div>

              {/* Users Table */}
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="border-border hover:bg-transparent">
                      <TableHead className="text-muted-foreground font-medium">المستخدم</TableHead>
                      <TableHead className="text-muted-foreground font-medium">المتجر</TableHead>
                      <TableHead className="text-muted-foreground font-medium">الدور</TableHead>
                      <TableHead className="text-muted-foreground font-medium">الحالة</TableHead>
                      <TableHead className="text-muted-foreground font-medium">آخر دخول</TableHead>
                      <TableHead className="text-muted-foreground font-medium text-left">الإجراءات</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLoading ? (
                      <TableRow>
                        <TableCell colSpan={6} className="py-4">
                          <div className="space-y-3">
                            {[...Array(5)].map((_, i) => (
                              <div key={i} className="h-10 bg-muted/50 rounded-lg animate-pulse" />
                            ))}
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : filteredUsers.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center py-12">
                          <Users className="w-12 h-12 text-muted-foreground mx-auto mb-3" />
                          <p className="text-muted-foreground">لا يوجد مستخدمين</p>
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredUsers.map((user, index) => (
                        <tr
                          key={user.openId}
                          className="border-white/5 hover:bg-muted transition-colors group"
                        >
                          <TableCell>
                            <div className="flex items-center gap-3">
                              <div className="relative">
                                {(user as any).logoUrl ? (
                                  <img
                                    src={(user as any).logoUrl}
                                    alt={user.displayName || "User"}
                                    className="w-10 h-10 rounded-xl object-cover border border-border"
                                  />
                                ) : (
                                  <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500/20 to-teal-500/20 flex items-center justify-center">
                                    <span className="text-foreground font-semibold">
                                      {(user.displayName || user.username || "U").charAt(0).toUpperCase()}
                                    </span>
                                  </div>
                                )}
                                {user.username === "root" && (
                                  <div className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-amber-500 flex items-center justify-center">
                                    <Crown className="w-2.5 h-2.5 text-white" />
                                  </div>
                                )}
                              </div>
                              <div>
                                <p className="text-foreground font-medium">{user.displayName || user.username}</p>
                                <p className="text-muted-foreground text-sm">@{user.username}</p>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <span className="text-muted-foreground">{user.storeName || "-"}</span>
                          </TableCell>
                          <TableCell>
                            <Badge
                              className={
                                user.role === "admin"
                                  ? "bg-primary/50/20 text-teal-300 border-teal-500/30"
                                  : "bg-primary/20 text-emerald-300 border-primary/30"
                              }
                            >
                              {user.role === "admin" ? (
                                <>
                                  <Shield className="w-3 h-3 mr-1" />
                                  مسؤول
                                </>
                              ) : (
                                <>
                                  <Building2 className="w-3 h-3 mr-1" />
                                  مستخدم
                                </>
                              )}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Badge
                              className={
                                user.isActive
                                  ? "bg-primary/20 text-emerald-300 border-primary/30"
                                  : "bg-red-500/20 text-red-300 border-red-500/30"
                              }
                            >
                              {user.isActive ? (
                                <>
                                  <CheckCircle2 className="w-3 h-3 mr-1" />
                                  نشط
                                </>
                              ) : (
                                <>
                                  <XCircle className="w-3 h-3 mr-1" />
                                  معطل
                                </>
                              )}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2 text-muted-foreground">
                              <Clock className="w-4 h-4" />
                              <span className="text-sm">
                                {user.lastLogin
                                  ? new Date(user.lastLogin).toLocaleDateString("ar-IQ")
                                  : "-"}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => openPermissionsDialog(user)}
                                className="text-teal-400 hover:text-teal-300 hover:bg-primary/50/10 rounded-lg h-8 w-8"
                                title="الصلاحيات"
                              >
                                <UserCog className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => openEditDialog(user)}
                                className="text-primary hover:text-emerald-300 hover:bg-primary/10 rounded-lg h-8 w-8"
                                title="تعديل"
                              >
                                <Edit className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => toggleActiveMutation.mutate(user.openId)}
                                className={
                                  user.isActive
                                    ? "text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 rounded-lg h-8 w-8"
                                    : "text-primary hover:text-emerald-300 hover:bg-primary/10 rounded-lg h-8 w-8"
                                }
                                disabled={user.username === "root"}
                                title={user.isActive ? "تعطيل" : "تفعيل"}
                              >
                                {user.isActive ? (
                                  <ShieldOff className="w-4 h-4" />
                                ) : (
                                  <ShieldCheck className="w-4 h-4" />
                                )}
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => {
                                  if (confirm("هل أنت متأكد من حذف هذا المستخدم؟")) {
                                    deleteMutation.mutate(user.openId);
                                  }
                                }}
                                className="text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-lg h-8 w-8"
                                disabled={user.username === "root"}
                                title="حذف"
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </div>
                          </TableCell>
                        </tr>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </TabsContent>

          {/* Activity Tab */}
          <TabsContent value="activity">
            <div className="bg-muted backdrop-blur-xl rounded-2xl border border-border p-6">
              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500/20 to-amber-500/20 flex items-center justify-center">
                    <Activity className="w-5 h-5 text-amber-400" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-foreground">سجل النشاط</h2>
                    <p className="text-sm text-muted-foreground">آخر الأنشطة في النظام</p>
                  </div>
                </div>
                <Link href="/admin/audit-log">
                  <Button variant="outline" size="sm" className="rounded-xl border-border/50">
                    <Shield className="w-4 h-4 mr-2" />
                    عرض السجل الكامل
                  </Button>
                </Link>
              </div>

              <RecentAuditLogs />
            </div>
          </TabsContent>

          {/* Settings Tab */}
          <TabsContent value="settings">
            <div className="bg-muted backdrop-blur-xl rounded-2xl border border-border p-6">
              <div className="flex items-center gap-3 mb-6">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500/20 to-yellow-500/20 flex items-center justify-center">
                  <Settings className="w-5 h-5 text-teal-400" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-foreground">إعدادات النظام</h2>
                  <p className="text-sm text-muted-foreground">إعدادات عامة للنظام</p>
                </div>
              </div>

              <div className="space-y-6">
                <div className="flex items-center justify-between p-4 bg-muted rounded-xl border border-white/5">
                  <div>
                    <p className="text-foreground font-medium">السماح بالتسجيل الذاتي</p>
                    <p className="text-sm text-muted-foreground">السماح للمستخدمين الجدد بإنشاء حسابات</p>
                  </div>
                  <Switch />
                </div>

                <div className="flex items-center justify-between p-4 bg-muted rounded-xl border border-white/5">
                  <div>
                    <p className="text-foreground font-medium">تفعيل المصادقة الثنائية</p>
                    <p className="text-sm text-muted-foreground">إجبار المستخدمين على تفعيل المصادقة الثنائية</p>
                  </div>
                  <Switch />
                </div>

                <div className="flex items-center justify-between p-4 bg-muted rounded-xl border border-white/5">
                  <div>
                    <p className="text-foreground font-medium">إشعارات البريد الإلكتروني</p>
                    <p className="text-sm text-muted-foreground">إرسال إشعارات للمسؤولين</p>
                  </div>
                  <Switch defaultChecked />
                </div>

                <div className="flex items-center justify-between p-4 bg-muted rounded-xl border border-white/5">
                  <div>
                    <p className="text-foreground font-medium">وضع الصيانة</p>
                    <p className="text-sm text-muted-foreground">تعطيل الوصول للمستخدمين العاديين</p>
                  </div>
                  <Switch />
                </div>
              </div>
            </div>
          </TabsContent>

          {/* Backup Tab */}
          <TabsContent value="backup">
            <div className="bg-muted backdrop-blur-xl rounded-2xl border border-border p-6">
              <div className="flex items-center gap-3 mb-6">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500/20 to-teal-500/20 flex items-center justify-center">
                  <Database className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-foreground">النسخ الاحتياطي</h2>
                  <p className="text-sm text-muted-foreground">إدارة النسخ الاحتياطية للبيانات</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="p-6 bg-muted rounded-xl border border-white/5">
                  <div className="flex items-center gap-3 mb-4">
                    <Download className="w-6 h-6 text-teal-400" />
                    <h3 className="text-foreground font-medium">تصدير البيانات</h3>
                  </div>
                  <p className="text-muted-foreground text-sm mb-4">تصدير جميع بيانات النظام كملف JSON</p>
                  <Button 
                    className="w-full bg-gradient-to-r from-primary to-primary/80 hover:from-emerald-600 hover:to-emerald-800"
                    onClick={handleExportBackup}
                  >
                    <Download className="w-4 h-4 mr-2" />
                    تصدير الآن
                  </Button>
                </div>

                <div className="p-6 bg-muted rounded-xl border border-white/5">
                  <div className="flex items-center gap-3 mb-4">
                    <Upload className="w-6 h-6 text-primary" />
                    <h3 className="text-foreground font-medium">استيراد البيانات</h3>
                  </div>
                  <p className="text-muted-foreground text-sm mb-4">استيراد بيانات من نسخة احتياطية سابقة</p>
                  <label className="w-full cursor-pointer">
                    <Button 
                      variant="outline" 
                      className="w-full border-border text-foreground hover:bg-accent"
                      asChild
                    >
                      <span>
                        <Upload className="w-4 h-4 mr-2" />
                        اختيار ملف
                      </span>
                    </Button>
                    <input
                      type="file"
                      accept=".json"
                      onChange={handleImportBackup}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div className="mt-6 p-4 bg-amber-500/10 rounded-xl border border-amber-500/20">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-amber-400 mt-0.5" />
                  <div>
                    <p className="text-amber-300 font-medium">تنبيه مهم</p>
                    <p className="text-amber-300/70 text-sm">استيراد البيانات سيستبدل جميع البيانات الحالية. تأكد من عمل نسخة احتياطية قبل الاستيراد.</p>
                  </div>
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </div>

      {/* Add User Dialog */}
      <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
        <DialogContent className="bg-card border-border text-foreground max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary to-primary/80 flex items-center justify-center">
                <UserPlus className="w-4 h-4" />
              </div>
              إضافة مستخدم جديد
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              أدخل بيانات المستخدم الجديد
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label className="text-muted-foreground">اسم المستخدم *</Label>
              <Input
                value={formData.username}
                onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                placeholder="أدخل اسم المستخدم"
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground rounded-xl"
                dir="ltr"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-muted-foreground">كلمة المرور *</Label>
              <div className="relative">
                <Input
                  type={showPassword ? "text" : "password"}
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  placeholder="أدخل كلمة المرور"
                  className="bg-muted border-border text-foreground placeholder:text-muted-foreground pr-10 rounded-xl"
                  dir="ltr"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-muted-foreground"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-muted-foreground">الاسم المعروض</Label>
              <Input
                value={formData.displayName}
                onChange={(e) => setFormData({ ...formData, displayName: e.target.value })}
                placeholder="أدخل الاسم المعروض"
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground rounded-xl"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-muted-foreground">الدور</Label>
              <Select
                value={formData.role}
                onValueChange={(value: "admin" | "user") =>
                  setFormData({ ...formData, role: value })
                }
              >
                <SelectTrigger className="bg-muted border-border text-foreground rounded-xl">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-card border-border">
                  <SelectItem value="user" className="text-foreground hover:bg-accent">
                    <div className="flex items-center gap-2">
                      <Building2 className="w-4 h-4" />
                      مستخدم (صاحب متجر)
                    </div>
                  </SelectItem>
                  <SelectItem value="admin" className="text-foreground hover:bg-accent">
                    <div className="flex items-center gap-2">
                      <Shield className="w-4 h-4" />
                      مسؤول
                    </div>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-muted-foreground">اسم المتجر</Label>
              <Input
                value={formData.storeName}
                onChange={(e) =>
                  setFormData({ ...formData, storeName: e.target.value })
                }
                placeholder="أدخل اسم المتجر"
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground rounded-xl"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-muted-foreground">شعار المتجر</Label>
              <label className="block cursor-pointer">
                <div className="bg-muted border border-dashed border-border rounded-xl p-6 hover:bg-accent hover:border-white/30 transition text-center">
                  {logoPreview ? (
                    <img
                      src={logoPreview}
                      alt="Logo preview"
                      className="h-16 w-16 object-contain rounded-xl mx-auto"
                    />
                  ) : (
                    <>
                      <Upload className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
                      <p className="text-muted-foreground text-sm">اضغط لاختيار صورة</p>
                    </>
                  )}
                </div>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleLogoChange}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setShowAddDialog(false)}
              className="text-muted-foreground hover:text-foreground hover:bg-accent rounded-xl"
            >
              إلغاء
            </Button>
            <Button
              onClick={handleCreate}
              disabled={createMutation.isPending}
              className="bg-gradient-to-r from-primary to-primary/80 hover:from-emerald-600 hover:to-emerald-800 text-white rounded-xl"
            >
              {createMutation.isPending ? "جاري الإنشاء..." : "إنشاء"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit User Dialog */}
      <Dialog open={showEditDialog} onOpenChange={setShowEditDialog}>
        <DialogContent className="bg-card border-border text-foreground max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-emerald-600 to-teal-700 flex items-center justify-center">
                <Edit className="w-4 h-4" />
              </div>
              تعديل المستخدم
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              تعديل بيانات: {editingUser?.username}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label className="text-muted-foreground">الاسم المعروض</Label>
              <Input
                value={formData.displayName}
                onChange={(e) => setFormData({ ...formData, displayName: e.target.value })}
                placeholder="أدخل الاسم المعروض"
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground rounded-xl"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-muted-foreground">كلمة المرور الجديدة (اتركها فارغة للإبقاء)</Label>
              <div className="relative">
                <Input
                  type={showPassword ? "text" : "password"}
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  placeholder="أدخل كلمة المرور الجديدة"
                  className="bg-muted border-border text-foreground placeholder:text-muted-foreground pr-10 rounded-xl"
                  dir="ltr"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-muted-foreground"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-muted-foreground">الدور</Label>
              <Select
                value={formData.role}
                onValueChange={(value: "admin" | "user") =>
                  setFormData({ ...formData, role: value })
                }
              >
                <SelectTrigger className="bg-muted border-border text-foreground rounded-xl">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-card border-border">
                  <SelectItem value="user" className="text-foreground hover:bg-accent">
                    مستخدم (صاحب متجر)
                  </SelectItem>
                  <SelectItem value="admin" className="text-foreground hover:bg-accent">
                    مسؤول
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-muted-foreground">اسم المتجر</Label>
              <Input
                value={formData.storeName}
                onChange={(e) =>
                  setFormData({ ...formData, storeName: e.target.value })
                }
                placeholder="أدخل اسم المتجر"
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground rounded-xl"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-muted-foreground">شعار المتجر</Label>
              <label className="block cursor-pointer">
                <div className="bg-muted border border-dashed border-border rounded-xl p-6 hover:bg-accent hover:border-white/30 transition text-center">
                  {logoPreview ? (
                    <img
                      src={logoPreview}
                      alt="Logo preview"
                      className="h-16 w-16 object-contain rounded-xl mx-auto"
                    />
                  ) : (
                    <>
                      <Upload className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
                      <p className="text-muted-foreground text-sm">اضغط لاختيار صورة</p>
                    </>
                  )}
                </div>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleLogoChange}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setShowEditDialog(false)}
              className="text-muted-foreground hover:text-foreground hover:bg-accent rounded-xl"
            >
              إلغاء
            </Button>
            <Button
              onClick={handleUpdate}
              disabled={updateMutation.isPending}
              className="bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white rounded-xl"
            >
              {updateMutation.isPending ? "جاري الحفظ..." : "حفظ التغييرات"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Permissions Dialog - Redesigned */}
      <Dialog open={showPermissionsDialog} onOpenChange={(open) => { setShowPermissionsDialog(open); if (!open) setPermSearchQuery(""); }}>
        <DialogContent className="bg-card border-border text-foreground max-w-4xl">
          <DialogHeader>
            <div className="flex items-center justify-between">
              <DialogTitle className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center">
                  <UserCog className="w-4 h-4" />
                </div>
                صلاحيات المستخدم
                <Badge variant="secondary" className="mr-2 bg-primary/50/10 text-teal-400 border-teal-500/20">
                  {selectedPermissions.filter(p => p.enabled).length}/{selectedPermissions.length} مفعّلة
                </Badge>
              </DialogTitle>
            </div>
            <DialogDescription className="text-muted-foreground">
              إدارة صلاحيات: {editingUser?.displayName || editingUser?.username}
            </DialogDescription>
          </DialogHeader>

          {/* Permission Templates */}
          <div className="flex flex-wrap gap-2 py-2 border-b border-border">
            <span className="text-xs text-muted-foreground self-center ml-2">قوالب:</span>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs rounded-lg border-green-500/30 text-green-400 hover:bg-green-500/10"
              onClick={() => {
                const newPerms = selectedPermissions.map(p => ({ ...p, enabled: true }));
                setSelectedPermissions(newPerms);
                const permissions: any = Object.fromEntries(newPerms.map(p => [p.id, p.enabled]));
                if (editingUser) savePermissionsMutation.mutate({ userId: editingUser.openId, permissions });
              }}
            >
              <ShieldCheck className="w-3 h-3 ml-1" />
              وصول كامل
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs rounded-lg border-primary/30 text-primary hover:bg-primary/10"
              onClick={() => {
                const viewPerms = ['salesView','inventoryView','purchasesView','suppliersView','maintenanceView','reportsView','accountingView','accessoriesView','returnsView','debtsView','installmentsView','loyaltyView','gamesView'];
                const newPerms = selectedPermissions.map(p => ({ ...p, enabled: viewPerms.includes(p.id) }));
                setSelectedPermissions(newPerms);
                const permissions: any = Object.fromEntries(newPerms.map(p => [p.id, p.enabled]));
                if (editingUser) savePermissionsMutation.mutate({ userId: editingUser.openId, permissions });
              }}
            >
              <Eye className="w-3 h-3 ml-1" />
              قراءة فقط
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs rounded-lg border-teal-500/30 text-teal-400 hover:bg-primary/50/10"
              onClick={() => {
                const sellerPerms = ['salesView','salesAdd','salesEdit','inventoryView','purchasesView','suppliersView','maintenanceView','reportsView','accessoriesView','returnsView','debtsView','installmentsView','loyaltyView','gamesView'];
                const newPerms = selectedPermissions.map(p => ({ ...p, enabled: sellerPerms.includes(p.id) }));
                setSelectedPermissions(newPerms);
                const permissions: any = Object.fromEntries(newPerms.map(p => [p.id, p.enabled]));
                if (editingUser) savePermissionsMutation.mutate({ userId: editingUser.openId, permissions });
              }}
            >
              <Users className="w-3 h-3 ml-1" />
              بائع
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs rounded-lg border-amber-500/30 text-amber-400 hover:bg-amber-500/10"
              onClick={() => {
                const warehousePerms = ['inventoryView','inventoryManage','purchasesView','purchasesManage','suppliersView','suppliersManage','maintenanceView','maintenanceManage','accessoriesView','accessoriesManage','returnsView','returnsManage'];
                const newPerms = selectedPermissions.map(p => ({ ...p, enabled: warehousePerms.includes(p.id) }));
                setSelectedPermissions(newPerms);
                const permissions: any = Object.fromEntries(newPerms.map(p => [p.id, p.enabled]));
                if (editingUser) savePermissionsMutation.mutate({ userId: editingUser.openId, permissions });
              }}
            >
              <Layers className="w-3 h-3 ml-1" />
              أمين مخزن
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs rounded-lg border-red-500/30 text-red-400 hover:bg-red-500/10"
              onClick={() => {
                const newPerms = selectedPermissions.map(p => ({ ...p, enabled: false }));
                setSelectedPermissions(newPerms);
                const permissions: any = Object.fromEntries(newPerms.map(p => [p.id, p.enabled]));
                if (editingUser) savePermissionsMutation.mutate({ userId: editingUser.openId, permissions });
              }}
            >
              <ShieldOff className="w-3 h-3 ml-1" />
              بدون صلاحيات
            </Button>
          </div>

          {/* Search */}
          <div className="relative">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder="بحث في الصلاحيات..."
              value={permSearchQuery}
              onChange={(e) => setPermSearchQuery(e.target.value)}
              className="pr-10 bg-muted border-border rounded-lg h-9 text-sm"
            />
          </div>

          {/* Permissions Grid - 2 columns */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 py-2 max-h-[450px] overflow-y-auto">
            {permissionGroups
              .map((group) => {
                const filteredPerms = group.permissions.filter((p) => {
                  if (!permSearchQuery) return true;
                  const q = permSearchQuery.toLowerCase();
                  return p.label.toLowerCase().includes(q) || p.description.toLowerCase().includes(q) || group.label.toLowerCase().includes(q);
                });
                if (filteredPerms.length === 0) return null;
                return { ...group, permissions: filteredPerms };
              })
              .filter(Boolean)
              .map((group) => (
              <div key={group!.label} className="space-y-2 bg-muted/30 rounded-xl p-3 border border-border/50">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-gradient-to-r from-emerald-500 to-teal-600" />
                    {group!.label}
                  </h4>
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-[10px] text-green-400 hover:bg-green-500/10 rounded-md"
                      onClick={() => {
                        const groupIds = group!.permissions.map(p => p.id);
                        const newPerms = selectedPermissions.map(p => groupIds.includes(p.id) ? { ...p, enabled: true } : p);
                        setSelectedPermissions(newPerms);
                        const permissions: any = Object.fromEntries(newPerms.map(p => [p.id, p.enabled]));
                        if (editingUser) savePermissionsMutation.mutate({ userId: editingUser.openId, permissions });
                      }}
                    >
                      تفعيل الكل
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-[10px] text-red-400 hover:bg-red-500/10 rounded-md"
                      onClick={() => {
                        const groupIds = group!.permissions.map(p => p.id);
                        const newPerms = selectedPermissions.map(p => groupIds.includes(p.id) ? { ...p, enabled: false } : p);
                        setSelectedPermissions(newPerms);
                        const permissions: any = Object.fromEntries(newPerms.map(p => [p.id, p.enabled]));
                        if (editingUser) savePermissionsMutation.mutate({ userId: editingUser.openId, permissions });
                      }}
                    >
                      إلغاء الكل
                    </Button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  {group!.permissions.map((groupPerm) => {
                    const currentPerm = selectedPermissions.find(p => p.id === groupPerm.id);
                    const isEnabled = currentPerm?.enabled ?? groupPerm.enabled;
                    return (
                      <div
                        key={groupPerm.id}
                        className={`flex items-center justify-between p-2.5 rounded-lg border transition-all ${
                          isEnabled
                            ? "bg-primary/50/5 border-teal-500/20"
                            : "bg-muted border-border/30"
                        }`}
                      >
                        <div className="flex-1 min-w-0">
                          <p className={`font-medium text-sm ${isEnabled ? "text-foreground" : "text-muted-foreground"}`}>{groupPerm.label}</p>
                          <p className="text-xs text-muted-foreground truncate">{groupPerm.description}</p>
                        </div>
                        <Switch
                          checked={isEnabled}
                          onCheckedChange={() => togglePermission(groupPerm.id)}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <DialogFooter className="flex items-center justify-between border-t border-border pt-3">
            <span className="text-xs text-muted-foreground flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3 text-green-400" />
              يتم الحفظ تلقائياً
            </span>
            <Button
              onClick={() => setShowPermissionsDialog(false)}
              className="bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white rounded-xl"
            >
              إغلاق
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Change Password Dialog */}
      <Dialog open={showChangePasswordDialog} onOpenChange={setShowChangePasswordDialog}>
        <DialogContent className="bg-card border-border text-foreground max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-amber-500 to-amber-500 flex items-center justify-center">
                <Key className="w-4 h-4" />
              </div>
              تغيير كلمة المرور
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              أدخل كلمة المرور الحالية والجديدة
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label className="text-muted-foreground">كلمة المرور الحالية</Label>
              <Input
                type="password"
                value={passwordData.currentPassword}
                onChange={(e) => setPasswordData({ ...passwordData, currentPassword: e.target.value })}
                placeholder="أدخل كلمة المرور الحالية"
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground rounded-xl"
                dir="ltr"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-muted-foreground">كلمة المرور الجديدة</Label>
              <Input
                type="password"
                value={passwordData.newPassword}
                onChange={(e) => setPasswordData({ ...passwordData, newPassword: e.target.value })}
                placeholder="أدخل كلمة المرور الجديدة"
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground rounded-xl"
                dir="ltr"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-muted-foreground">تأكيد كلمة المرور الجديدة</Label>
              <Input
                type="password"
                value={passwordData.confirmPassword}
                onChange={(e) => setPasswordData({ ...passwordData, confirmPassword: e.target.value })}
                placeholder="أعد إدخال كلمة المرور الجديدة"
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground rounded-xl"
                dir="ltr"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setShowChangePasswordDialog(false)}
              className="text-muted-foreground hover:text-foreground hover:bg-accent rounded-xl"
            >
              إلغاء
            </Button>
            <Button
              onClick={handleChangePassword}
              disabled={changePasswordMutation.isPending}
              className="bg-gradient-to-r from-amber-500 to-amber-500 hover:from-amber-600 hover:to-orange-600 text-white rounded-xl"
            >
              {changePasswordMutation.isPending ? "جاري التغيير..." : "تغيير"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ==================== RECENT AUDIT LOGS COMPONENT ====================
function RecentAuditLogs() {
  const { data, isLoading } = trpc.auditLog.list.useQuery({ page: 1, limit: 10 });

  const ACTION_LABELS: Record<string, { label: string; color: string }> = {
    "sales.create": { label: "إنشاء فاتورة", color: "emerald" },
    "sales.update": { label: "تعديل فاتورة", color: "blue" },
    "sales.delete": { label: "حذف فاتورة", color: "red" },
    "sales.bulkDelete": { label: "حذف مجمع", color: "red" },
    "inventory.create": { label: "إضافة للمخزون", color: "emerald" },
    "inventory.update": { label: "تعديل المخزون", color: "blue" },
    "inventory.delete": { label: "حذف من المخزون", color: "red" },
    "permissions.update": { label: "تغيير صلاحيات", color: "amber" },
    "backup.export": { label: "تصدير نسخة احتياطية", color: "purple" },
    "backup.import": { label: "استيراد نسخة", color: "orange" },
    "login": { label: "تسجيل دخول", color: "green" },
    "login_failed": { label: "فشل تسجيل دخول", color: "red" },
    "logout": { label: "تسجيل خروج", color: "gray" },
  };

  const formatRelativeTime = (date: string | Date) => {
    const now = new Date();
    const d = new Date(date);
    const diffMs = now.getTime() - d.getTime();
    const diffMin = Math.floor(diffMs / 60000);
    const diffHour = Math.floor(diffMin / 60);
    const diffDay = Math.floor(diffHour / 24);
    if (diffMin < 1) return "الآن";
    if (diffMin < 60) return `منذ ${diffMin} دقيقة`;
    if (diffHour < 24) return `منذ ${diffHour} ساعة`;
    if (diffDay < 7) return `منذ ${diffDay} يوم`;
    return new Date(date).toLocaleDateString("ar-IQ");
  };

  if (isLoading) {
    return (
      <div className="space-y-3">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-16 bg-background/50 rounded-xl animate-pulse" />
        ))}
      </div>
    );
  }

  if (!data?.logs || data.logs.length === 0) {
    return (
      <div className="text-center py-8">
        <Activity className="w-10 h-10 text-muted-foreground/30 mx-auto mb-2" />
        <p className="text-muted-foreground text-sm">لا توجد أنشطة مسجلة بعد</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {data.logs.map((log) => {
        const actionInfo = ACTION_LABELS[log.action] || { label: log.action, color: "gray" };
        return (
          <div
            key={log.id}
            className="flex items-center gap-4 p-4 bg-background/50 rounded-xl border border-border/30 hover:border-border/60 transition-all"
          >
            <div className={`w-10 h-10 rounded-xl bg-${actionInfo.color}-500/15 flex items-center justify-center`}>
              <Activity className={`w-5 h-5 text-${actionInfo.color}-400`} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-foreground text-sm">
                <span className="font-medium">{log.userId || "نظام"}</span>
                <span className="text-muted-foreground mx-2">—</span>
                {actionInfo.label}
              </p>
              {log.resourceId && (
                <p className="text-xs text-muted-foreground truncate">#{log.resourceId.slice(0, 12)}</p>
              )}
            </div>
            <div className="text-xs text-muted-foreground whitespace-nowrap">
              {formatRelativeTime(log.createdAt)}
            </div>
          </div>
        );
      })}
    </div>
  );
}
