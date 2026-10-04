/**
 * Agent Dashboard
 * Shows agent's stats, recent activity, and quick actions
 */
import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import {
  Store, DollarSign, Clock, CheckCircle, Plus, Users,
  LogOut, Key, ChevronLeft, TrendingUp, Wallet, RefreshCw,
  Bell, History
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { motion } from "framer-motion";
import { BRAND_LOGO_URL } from "@shared/brand";

export default function AgentDashboard() {
  const [, setLocation] = useLocation();
  const [activeTab, setActiveTab] = useState<"dashboard" | "create" | "clients" | "commissions" | "settlements" | "notifications" | "password">("dashboard");

  // Check if agent is logged in (server enforces auth via HttpOnly cookie)
  useEffect(() => {
    const loggedIn = localStorage.getItem("agent-logged-in") || localStorage.getItem("agent-token");
    if (!loggedIn) {
      setLocation("/agent/login");
    }
  }, [setLocation]);

  const { data: agentInfo, error: meError } = trpc.agent.me.useQuery(undefined, {
    retry: false,
  });

  // Handle auth error - redirect to login
  useEffect(() => {
    if (meError) {
      localStorage.removeItem("agent-token");
      localStorage.removeItem("agent-logged-in");
      localStorage.removeItem("agent-info");
      setLocation("/agent/login");
    }
  }, [meError, setLocation]);

  const { data: dashboard, isLoading, refetch } = trpc.agent.dashboard.useQuery(undefined, {
    retry: false,
  });

  const logoutMutation = trpc.agent.logout.useMutation({
    onSuccess: () => {
      localStorage.removeItem("agent-token");
      localStorage.removeItem("agent-logged-in");
      localStorage.removeItem("agent-info");
      toast.success("تم تسجيل الخروج");
      setLocation("/agent/login");
    },
  });

  const handleLogout = () => {
    logoutMutation.mutate();
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100" dir="rtl">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-40 shadow-sm">
        <div className="container mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img 
              src={BRAND_LOGO_URL} 
              alt="Milon - نظام إدارة شركات الموبايل" 
              className="w-[60px] h-[60px] object-contain animate-logo-pulse drop-shadow-[0_0_20px_rgba(16,185,129,0.3)]" 
            />
            <div>
              <h1 className="text-lg font-bold text-slate-800">بوابة الوكلاء</h1>
              <p className="text-xs text-slate-500">{agentInfo?.name || "..."}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setActiveTab("notifications")}
              className="relative text-slate-500 hover:text-primary"
            >
              <Bell className="w-5 h-5" />
              <NotificationBadge />
            </Button>
            <Button variant="ghost" size="sm" onClick={handleLogout} className="text-slate-500 hover:text-red-500">
              <LogOut className="w-4 h-4 ml-1" />
              خروج
            </Button>
          </div>
        </div>
      </header>

      {/* Navigation Tabs */}
      <nav className="bg-white border-b border-slate-200 sticky top-[61px] z-30">
        <div className="container mx-auto px-4 flex gap-1 overflow-x-auto py-2">
          {[
            { id: "dashboard" as const, label: "لوحة التحكم", icon: TrendingUp },
            { id: "create" as const, label: "متجر جديد", icon: Plus },
            { id: "clients" as const, label: "عملائي", icon: Users },
            { id: "commissions" as const, label: "العمولات", icon: Wallet },
            { id: "settlements" as const, label: "التسويات", icon: History },
            { id: "notifications" as const, label: "الإشعارات", icon: Bell },
            { id: "password" as const, label: "كلمة المرور", icon: Key },
          ].map((tab) => (
            <Button
              key={tab.id}
              variant={activeTab === tab.id ? "default" : "ghost"}
              size="sm"
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 ${activeTab === tab.id ? "bg-primary hover:bg-primary text-white" : "text-slate-600"}`}
            >
              <tab.icon className="w-4 h-4 ml-1" />
              {tab.label}
            </Button>
          ))}
        </div>
      </nav>

      {/* Content */}
      <main className="container mx-auto px-4 py-6">
        {activeTab === "dashboard" && (
          <DashboardView dashboard={dashboard} isLoading={isLoading} refetch={refetch} />
        )}
        {activeTab === "create" && <CreateStoreView onSuccess={() => { setActiveTab("clients"); refetch(); }} />}
        {activeTab === "clients" && <ClientsView />}
        {activeTab === "commissions" && <CommissionsView />}
        {activeTab === "settlements" && <SettlementsView />}
        {activeTab === "notifications" && <NotificationsView />}
        {activeTab === "password" && <ChangePasswordView />}
      </main>
    </div>
  );
}

// ==================== DASHBOARD VIEW ====================
function DashboardView({ dashboard, isLoading, refetch }: { dashboard: any; isLoading: boolean; refetch: () => void }) {
  if (isLoading) {
    return (
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-28 bg-white rounded-xl animate-pulse" />
        ))}
      </div>
    );
  }

  const stats = [
    {
      title: "عدد العملاء",
      value: dashboard?.totalClients || 0,
      icon: Users,
      color: "from-blue-400 to-blue-600",
      shadow: "shadow-blue-500/20",
    },
    {
      title: "العمولات المستحقة",
      value: `${Number(dashboard?.pendingCommissions || 0).toLocaleString()} د.ع`,
      icon: Clock,
      color: "from-amber-400 to-amber-600",
      shadow: "shadow-amber-500/20",
    },
    {
      title: "العمولات المستلمة",
      value: `${Number(dashboard?.settledCommissions || 0).toLocaleString()} د.ع`,
      icon: CheckCircle,
      color: "from-emerald-400 to-emerald-600",
      shadow: "shadow-emerald-500/20",
    },
    {
      title: "إجمالي المبيعات",
      value: `${Number(dashboard?.totalSalesAmount || 0).toLocaleString()} د.ع`,
      icon: DollarSign,
      color: "from-purple-400 to-purple-600",
      shadow: "shadow-purple-500/20",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Stats Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {stats.map((stat, i) => (
          <motion.div
            key={stat.title}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
          >
            <Card className="border-0 shadow-lg">
              <CardContent className="p-4">
                <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${stat.color} ${stat.shadow} shadow-lg flex items-center justify-center mb-3`}>
                  <stat.icon className="w-5 h-5 text-white" />
                </div>
                <p className="text-xs text-slate-500 mb-1">{stat.title}</p>
                <p className="text-lg font-bold text-slate-800">{stat.value}</p>
              </CardContent>
            </Card>
          </motion.div>
        ))}
      </div>

      {/* Referral Link Card */}
      {dashboard?.referralCode && (
        <Card className="border-0 shadow-lg bg-gradient-to-r from-indigo-50 to-blue-50">
          <CardContent className="p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <p className="text-sm text-indigo-600 font-medium mb-1">رابط الإحالة الخاص بك</p>
                <p className="text-xs text-slate-500">شارك هذا الرابط مع العملاء للتسجيل تلقائياً باسمك</p>
              </div>
              <div className="w-12 h-12 bg-indigo-100 rounded-full flex items-center justify-center">
                <TrendingUp className="w-6 h-6 text-indigo-500" />
              </div>
            </div>
            <div className="flex items-center gap-2 bg-white rounded-lg p-3 border border-indigo-100">
              <code className="text-sm text-indigo-700 flex-1 truncate" dir="ltr">
                {window.location.origin}/ref/{dashboard.referralCode}
              </code>
              <Button
                size="sm"
                variant="outline"
                className="shrink-0 text-indigo-600 border-indigo-200 hover:bg-indigo-50"
                onClick={() => {
                  navigator.clipboard.writeText(`${window.location.origin}/ref/${dashboard.referralCode}`);
                  toast.success("تم نسخ الرابط!");
                }}
              >
                نسخ
              </Button>
            </div>
            {dashboard.maxStores && (
              <p className="text-xs text-slate-500 mt-2">
                الحد الأقصى للمتاجر: {dashboard.totalClients} / {dashboard.maxStores}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Owner Balance Card */}
      <Card className="border-0 shadow-lg bg-gradient-to-r from-red-50 to-orange-50">
        <CardContent className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-red-600 font-medium mb-1">المبلغ المطلوب تسليمه للمالك</p>
              <p className="text-2xl font-bold text-red-700">
                {Number(dashboard?.ownerPendingAmount || 0).toLocaleString()} د.ع
              </p>
            </div>
            <div className="w-12 h-12 bg-red-100 rounded-full flex items-center justify-center">
              <Wallet className="w-6 h-6 text-red-500" />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Recent Activity */}
      <Card className="border-0 shadow-lg">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">آخر العمليات</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => refetch()}>
              <RefreshCw className="w-4 h-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {dashboard?.recentCommissions?.length > 0 ? (
            <div className="space-y-3">
              {dashboard.recentCommissions.map((comm: any) => (
                <div key={comm.id} className="flex items-center justify-between p-3 bg-slate-50 rounded-lg">
                  <div>
                    <p className="text-sm font-medium text-slate-700">{comm.storeName}</p>
                    <p className="text-xs text-slate-500">
                      {comm.type === "new_subscription" ? "اشتراك جديد" : "تجديد"} • {new Date(comm.createdAt).toLocaleDateString("ar-IQ")}
                    </p>
                  </div>
                  <div className="text-left">
                    <p className="text-sm font-bold text-primary">+{Number(comm.commissionAmount).toLocaleString()}</p>
                    <Badge variant={comm.status === "settled" ? "default" : "secondary"} className="text-[10px]">
                      {comm.status === "settled" ? "تم التسوية" : "معلّق"}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-center text-slate-400 py-8 text-sm">لا توجد عمليات بعد</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ==================== CREATE STORE VIEW ====================
function CreateStoreView({ onSuccess }: { onSuccess: () => void }) {
  const [form, setForm] = useState({
    storeName: "",
    ownerName: "",
    phone: "",
    city: "",
    plan: "basic",
    saleAmount: 75000,
    username: "",
    password: "",
  });

  const createMutation = trpc.agent.createStore.useMutation({
    onSuccess: (data) => {
      toast.success(`تم إنشاء متجر "${data.storeName}" بنجاح`);
      toast.info(`عمولتك: ${data.commissionAmount.toLocaleString()} د.ع`);
      setForm({ storeName: "", ownerName: "", phone: "", city: "", plan: "basic", saleAmount: 75000, username: "", password: "" });
      onSuccess();
    },
    onError: (error) => {
      toast.error(error.message || "فشل إنشاء المتجر");
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.storeName || !form.ownerName || !form.phone || !form.username || !form.password) {
      toast.error("يرجى ملء جميع الحقول المطلوبة");
      return;
    }
    createMutation.mutate(form);
  };

  return (
    <Card className="border-0 shadow-lg max-w-lg mx-auto">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Plus className="w-5 h-5 text-primary" />
          إنشاء متجر جديد
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-sm text-slate-600 mb-1 block">اسم المتجر *</label>
              <Input value={form.storeName} onChange={(e) => setForm({ ...form, storeName: e.target.value })} placeholder="مثال: متجر النور" />
            </div>
            <div>
              <label className="text-sm text-slate-600 mb-1 block">اسم المالك *</label>
              <Input value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} placeholder="الاسم الكامل" />
            </div>
            <div>
              <label className="text-sm text-slate-600 mb-1 block">رقم الهاتف *</label>
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="07xxxxxxxxx" dir="ltr" />
            </div>
            <div>
              <label className="text-sm text-slate-600 mb-1 block">المدينة</label>
              <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="بغداد، البصرة..." />
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4">
            <h3 className="text-sm font-semibold text-slate-700 mb-3">بيانات الدخول للعميل</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-sm text-slate-600 mb-1 block">اسم المستخدم *</label>
                <Input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="username" dir="ltr" />
              </div>
              <div>
                <label className="text-sm text-slate-600 mb-1 block">كلمة المرور *</label>
                <Input value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="كلمة مرور قوية" dir="ltr" />
              </div>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4">
            <h3 className="text-sm font-semibold text-slate-700 mb-3">تفاصيل البيع</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-sm text-slate-600 mb-1 block">مبلغ البيع (د.ع) *</label>
                <Input
                  type="number"
                  value={form.saleAmount}
                  onChange={(e) => setForm({ ...form, saleAmount: Number(e.target.value) })}
                  placeholder="75000"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="text-sm text-slate-600 mb-1 block">الخطة</label>
                <select
                  value={form.plan}
                  onChange={(e) => setForm({ ...form, plan: e.target.value })}
                  className="w-full h-10 rounded-md border border-slate-200 bg-white px-3 text-sm"
                >
                  <option value="basic">أساسي</option>
                  <option value="pro">احترافي</option>
                  <option value="enterprise">مؤسسي</option>
                </select>
              </div>
            </div>
          </div>

          <Button
            type="submit"
            disabled={createMutation.isPending}
            className="w-full h-11 bg-primary hover:bg-primary text-white font-semibold rounded-xl"
          >
            {createMutation.isPending ? "جاري الإنشاء..." : "إنشاء المتجر وتسجيل العمولة"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

// ==================== CLIENTS VIEW ====================
function ClientsView() {
  const { data: clients, isLoading } = trpc.agent.clients.useQuery();

  if (isLoading) {
    return <div className="space-y-3">{[1, 2, 3].map((i) => <div key={i} className="h-20 bg-white rounded-xl animate-pulse" />)}</div>;
  }

  if (!clients?.length) {
    return (
      <div className="text-center py-12">
        <Users className="w-12 h-12 text-slate-300 mx-auto mb-3" />
        <p className="text-slate-500">لا يوجد عملاء بعد</p>
        <p className="text-sm text-slate-400 mt-1">أنشئ متجراً جديداً لبدء كسب العمولات</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <h2 className="text-lg font-bold text-slate-800 mb-4">عملائي ({clients.length})</h2>
      {clients.map((client: any) => (
        <Card key={client.storeId} className="border-0 shadow-md">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="font-semibold text-slate-800">{client.storeName}</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {client.city && `${client.city} • `}
                  {client.phone}
                </p>
                <div className="flex items-center gap-2 mt-2">
                  <Badge variant={client.subscriptionStatus === "active" ? "default" : "destructive"} className="text-[10px]">
                    {client.subscriptionStatus === "active" ? "نشط" : "منتهي"}
                  </Badge>
                  <span className="text-[10px] text-slate-400">
                    {client.subscriptionEndDate && `ينتهي: ${new Date(client.subscriptionEndDate).toLocaleDateString("ar-IQ")}`}
                  </span>
                </div>
              </div>
              <div className="text-left">
                <p className="text-sm font-bold text-slate-700">{client.totalPaid.toLocaleString()} د.ع</p>
                <p className="text-[10px] text-primary">عمولة: {client.totalCommission.toLocaleString()}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

// ==================== COMMISSIONS VIEW ====================
function CommissionsView() {
  const [filter, setFilter] = useState<"all" | "pending" | "settled">("all");
  const { data: commissions, isLoading } = trpc.agent.commissions.useQuery({ status: filter });

  if (isLoading) {
    return <div className="space-y-3">{[1, 2, 3].map((i) => <div key={i} className="h-16 bg-white rounded-xl animate-pulse" />)}</div>;
  }

  const totalPending = commissions?.filter((c: any) => c.status === "pending").reduce((sum: number, c: any) => sum + Number(c.commissionAmount), 0) || 0;
  const totalSettled = commissions?.filter((c: any) => c.status === "settled").reduce((sum: number, c: any) => sum + Number(c.commissionAmount), 0) || 0;

  return (
    <div className="space-y-4">
      {/* Summary */}
      <div className="grid grid-cols-2 gap-3">
        <Card className="border-0 shadow-md bg-amber-50">
          <CardContent className="p-4 text-center">
            <p className="text-xs text-amber-600">معلّقة</p>
            <p className="text-lg font-bold text-amber-700">{totalPending.toLocaleString()} د.ع</p>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-md bg-primary/5">
          <CardContent className="p-4 text-center">
            <p className="text-xs text-primary">مستلمة</p>
            <p className="text-lg font-bold text-primary">{totalSettled.toLocaleString()} د.ع</p>
          </CardContent>
        </Card>
      </div>

      {/* Filter */}
      <div className="flex gap-2">
        {[
          { id: "all" as const, label: "الكل" },
          { id: "pending" as const, label: "معلّقة" },
          { id: "settled" as const, label: "مستلمة" },
        ].map((f) => (
          <Button
            key={f.id}
            variant={filter === f.id ? "default" : "outline"}
            size="sm"
            onClick={() => setFilter(f.id)}
            className={filter === f.id ? "bg-primary hover:bg-primary" : ""}
          >
            {f.label}
          </Button>
        ))}
      </div>

      {/* List */}
      {commissions?.length ? (
        <div className="space-y-2">
          {commissions.map((comm: any) => (
            <div key={comm.id} className="flex items-center justify-between p-3 bg-white rounded-lg shadow-sm border border-slate-100">
              <div>
                <p className="text-sm font-medium text-slate-700">{comm.storeName}</p>
                <p className="text-[11px] text-slate-400">
                  {comm.type === "new_subscription" ? "اشتراك جديد" : "تجديد"} • {new Date(comm.createdAt).toLocaleDateString("ar-IQ")}
                </p>
              </div>
              <div className="text-left">
                <p className="text-sm font-bold text-primary">+{Number(comm.commissionAmount).toLocaleString()}</p>
                <p className="text-[10px] text-slate-400">من {Number(comm.saleAmount).toLocaleString()}</p>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-center text-slate-400 py-8 text-sm">لا توجد عمولات</p>
      )}
    </div>
  );
}

// ==================== CHANGE PASSWORD VIEW ====================
function ChangePasswordView() {
  const [form, setForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });

  const changeMutation = trpc.agent.changePassword.useMutation({
    onSuccess: () => {
      toast.success("تم تغيير كلمة المرور بنجاح");
      setForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
    },
    onError: (error) => {
      toast.error(error.message || "فشل تغيير كلمة المرور");
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (form.newPassword !== form.confirmPassword) {
      toast.error("كلمة المرور الجديدة غير متطابقة");
      return;
    }
    if (form.newPassword.length < 4) {
      toast.error("كلمة المرور يجب أن تكون 4 أحرف على الأقل");
      return;
    }
    changeMutation.mutate({ currentPassword: form.currentPassword, newPassword: form.newPassword });
  };

  return (
    <Card className="border-0 shadow-lg max-w-md mx-auto">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Key className="w-5 h-5 text-primary" />
          تغيير كلمة المرور
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-sm text-slate-600 mb-1 block">كلمة المرور الحالية</label>
            <Input
              type="password"
              value={form.currentPassword}
              onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
              dir="ltr"
            />
          </div>
          <div>
            <label className="text-sm text-slate-600 mb-1 block">كلمة المرور الجديدة</label>
            <Input
              type="password"
              value={form.newPassword}
              onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
              dir="ltr"
            />
          </div>
          <div>
            <label className="text-sm text-slate-600 mb-1 block">تأكيد كلمة المرور الجديدة</label>
            <Input
              type="password"
              value={form.confirmPassword}
              onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
              dir="ltr"
            />
          </div>
          <Button
            type="submit"
            disabled={changeMutation.isPending}
            className="w-full bg-primary hover:bg-primary text-white"
          >
            {changeMutation.isPending ? "جاري التغيير..." : "تغيير كلمة المرور"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

// ==================== NOTIFICATION BADGE ====================
function NotificationBadge() {
  const { data } = trpc.agent.getNotifications.useQuery(undefined, { retry: false });
  if (!data?.unreadCount) return null;
  return (
    <span className="absolute -top-1 -right-1 w-5 h-5 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
      {data.unreadCount > 9 ? "9+" : data.unreadCount}
    </span>
  );
}

// ==================== SETTLEMENTS VIEW ====================
function SettlementsView() {
  const { data, isLoading } = trpc.agent.settlementHistory.useQuery(undefined, { retry: false });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="animate-spin w-8 h-8 border-4 border-primary border-t-transparent rounded-full" />
      </div>
    );
  }

  const settlements = data?.settlements || [];

  if (settlements.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center">
          <History className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-500 text-lg">لا توجد تسويات بعد</p>
          <p className="text-slate-400 text-sm mt-1">ستظهر هنا سجل التسويات عند تسوية عمولاتك</p>
        </CardContent>
      </Card>
    );
  }

  // Group settlements by date
  const totalSettled = settlements.reduce((sum, s) => sum + parseFloat(s.ownerAmount || "0"), 0);

  return (
    <div className="space-y-4">
      {/* Summary Card */}
      <Card className="bg-gradient-to-br from-emerald-50 to-green-50 border-primary/20">
        <CardContent className="py-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-primary">إجمالي المبالغ المسوّاة</p>
              <p className="text-2xl font-bold text-emerald-800">{totalSettled.toLocaleString()} د.ع</p>
            </div>
            <div className="w-12 h-12 bg-primary/10 rounded-xl flex items-center justify-center">
              <CheckCircle className="w-6 h-6 text-primary" />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Settlements List */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <History className="w-5 h-5 text-primary" />
            سجل التسويات ({settlements.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {settlements.map((settlement) => (
              <motion.div
                key={settlement.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="border border-slate-200 rounded-xl p-4 hover:border-primary/20 transition-colors"
              >
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <Badge className="bg-primary/10 text-primary text-xs">
                        {settlement.type === "renewal" ? "تجديد" : "اشتراك جديد"}
                      </Badge>
                      <span className="text-xs text-slate-400">
                        {settlement.storeName}
                      </span>
                    </div>
                    <div className="flex items-center gap-4 text-sm text-slate-600 mt-2">
                      <span>المبلغ الكلي: <strong>{parseFloat(settlement.saleAmount).toLocaleString()} د.ع</strong></span>
                      <span>حصتك: <strong className="text-primary">{parseFloat(settlement.commissionAmount).toLocaleString()} د.ع</strong></span>
                      <span>للمالك: <strong className="text-blue-600">{parseFloat(settlement.ownerAmount).toLocaleString()} د.ع</strong></span>
                    </div>
                    {settlement.settlementNotes && (
                      <p className="text-xs text-slate-500 mt-2 bg-slate-50 rounded-lg p-2">
                        <span className="font-medium">ملاحظات:</span> {settlement.settlementNotes}
                      </p>
                    )}
                  </div>
                  <div className="text-left">
                    <p className="text-xs text-slate-400">تاريخ التسوية</p>
                    <p className="text-sm font-medium text-slate-700">
                      {settlement.settledAt ? new Date(settlement.settledAt).toLocaleDateString("ar-IQ") : "-"}
                    </p>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ==================== NOTIFICATIONS VIEW ====================
function NotificationsView() {
  const { data, isLoading, refetch } = trpc.agent.getNotifications.useQuery(undefined, { retry: false });
  const markReadMutation = trpc.agent.markNotificationRead.useMutation({
    onSuccess: () => refetch(),
  });
  const markAllReadMutation = trpc.agent.markAllNotificationsRead.useMutation({
    onSuccess: () => {
      refetch();
      toast.success("تم تحديد جميع الإشعارات كمقروءة");
    },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="animate-spin w-8 h-8 border-4 border-primary border-t-transparent rounded-full" />
      </div>
    );
  }

  const notifications = data?.notifications || [];
  const unreadCount = data?.unreadCount || 0;

  if (notifications.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center">
          <Bell className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-500 text-lg">لا توجد إشعارات</p>
          <p className="text-slate-400 text-sm mt-1">ستظهر هنا الإشعارات عند تسوية عمولاتك أو تحويل تجربة مجانية</p>
        </CardContent>
      </Card>
    );
  }

  const getNotificationIcon = (type: string) => {
    switch (type) {
      case "commission_settled": return <CheckCircle className="w-5 h-5 text-primary" />;
      case "trial_converted": return <TrendingUp className="w-5 h-5 text-blue-500" />;
      case "referral_registered": return <Users className="w-5 h-5 text-purple-500" />;
      default: return <Bell className="w-5 h-5 text-slate-400" />;
    }
  };

  const getNotificationColor = (type: string) => {
    switch (type) {
      case "commission_settled": return "border-primary/20 bg-primary/5/50";
      case "trial_converted": return "border-blue-200 bg-blue-50/50";
      case "referral_registered": return "border-purple-200 bg-purple-50/50";
      default: return "border-slate-200";
    }
  };

  return (
    <div className="space-y-4">
      {/* Header with mark all read */}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
          <Bell className="w-5 h-5 text-primary" />
          الإشعارات
          {unreadCount > 0 && (
            <Badge className="bg-red-100 text-red-700 text-xs">{unreadCount} جديد</Badge>
          )}
        </h2>
        {unreadCount > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => markAllReadMutation.mutate()}
            disabled={markAllReadMutation.isPending}
            className="text-xs"
          >
            تحديد الكل كمقروء
          </Button>
        )}
      </div>

      {/* Notifications List */}
      <div className="space-y-2">
        {notifications.map((notification) => (
          <motion.div
            key={notification.id}
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            className={`border rounded-xl p-4 transition-all cursor-pointer ${
              notification.isRead
                ? "border-slate-100 bg-white opacity-70"
                : getNotificationColor(notification.type)
            }`}
            onClick={() => {
              if (!notification.isRead) {
                markReadMutation.mutate({ notificationId: notification.id });
              }
            }}
          >
            <div className="flex items-start gap-3">
              <div className="mt-0.5">{getNotificationIcon(notification.type)}</div>
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <h3 className={`text-sm font-medium ${notification.isRead ? "text-slate-500" : "text-slate-800"}`}>
                    {notification.title}
                  </h3>
                  {!notification.isRead && (
                    <span className="w-2 h-2 bg-primary rounded-full" />
                  )}
                </div>
                <p className={`text-sm mt-1 ${notification.isRead ? "text-slate-400" : "text-slate-600"}`}>
                  {notification.message}
                </p>
                <div className="flex items-center gap-3 mt-2">
                  {notification.amount && (
                    <Badge variant="outline" className="text-xs">
                      {parseFloat(notification.amount).toLocaleString()} د.ع
                    </Badge>
                  )}
                  <span className="text-xs text-slate-400">
                    {new Date(notification.createdAt).toLocaleDateString("ar-IQ", {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
              </div>
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
