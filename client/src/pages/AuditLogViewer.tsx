/**
 * Audit Log Viewer - Store Admin Panel
 * Comprehensive activity monitoring with advanced filtering
 * Accessible only by store_admin (root) users
 */
import { useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { trpc } from "@/lib/trpc";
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
  Shield,
  Search,
  Calendar,
  Filter,
  ChevronLeft,
  ChevronRight,
  Activity,
  Clock,
  User,
  Globe,
  FileText,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Edit,
  Plus,
  Download,
  Upload,
  Key,
  Eye,
  RefreshCw,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";

// ==================== ACTION LABELS & ICONS ====================
const ACTION_MAP: Record<string, { label: string; icon: any; color: string; bgColor: string }> = {
  "sales.create": { label: "إنشاء فاتورة", icon: Plus, color: "text-primary", bgColor: "bg-primary/15" },
  "sales.update": { label: "تعديل فاتورة", icon: Edit, color: "text-primary", bgColor: "bg-primary/15" },
  "sales.delete": { label: "حذف فاتورة", icon: Trash2, color: "text-red-400", bgColor: "bg-red-500/15" },
  "sales.bulkDelete": { label: "حذف مجمع", icon: Trash2, color: "text-red-500", bgColor: "bg-red-500/20" },
  "saleItems.update": { label: "تعديل عنصر مبيعات", icon: Edit, color: "text-emerald-300", bgColor: "bg-primary/10" },
  "saleItems.delete": { label: "حذف عنصر مبيعات", icon: Trash2, color: "text-red-300", bgColor: "bg-red-500/10" },
  "inventory.create": { label: "إضافة للمخزون", icon: Plus, color: "text-primary", bgColor: "bg-primary/15" },
  "inventory.update": { label: "تعديل المخزون", icon: Edit, color: "text-primary", bgColor: "bg-primary/15" },
  "inventory.delete": { label: "حذف من المخزون", icon: Trash2, color: "text-red-400", bgColor: "bg-red-500/15" },
  "supplierPurchases.create": { label: "إضافة مشتريات", icon: Plus, color: "text-teal-400", bgColor: "bg-primary/50/15" },
  "supplierPurchases.delete": { label: "حذف مشتريات", icon: Trash2, color: "text-red-400", bgColor: "bg-red-500/15" },
  "permissions.update": { label: "تغيير صلاحيات", icon: Key, color: "text-amber-400", bgColor: "bg-amber-500/15" },
  "backup.export": { label: "تصدير نسخة احتياطية", icon: Download, color: "text-teal-400", bgColor: "bg-primary/50/15" },
  "backup.import": { label: "استيراد نسخة احتياطية", icon: Upload, color: "text-amber-400", bgColor: "bg-amber-500/15" },
  "login": { label: "تسجيل دخول", icon: CheckCircle2, color: "text-green-400", bgColor: "bg-green-500/15" },
  "login_failed": { label: "فشل تسجيل الدخول", icon: AlertTriangle, color: "text-red-400", bgColor: "bg-red-500/15" },
  "logout": { label: "تسجيل خروج", icon: Activity, color: "text-gray-400", bgColor: "bg-gray-500/15" },
  "password_change": { label: "تغيير كلمة المرور", icon: Key, color: "text-yellow-400", bgColor: "bg-yellow-500/15" },
};

const RESOURCE_LABELS: Record<string, string> = {
  sales: "المبيعات",
  saleItems: "عناصر المبيعات",
  inventory: "المخزون",
  supplierPurchases: "المشتريات",
  permissions: "الصلاحيات",
  backup: "النسخ الاحتياطي",
  auth: "المصادقة",
};

function getActionInfo(action: string) {
  return ACTION_MAP[action] || { label: action, icon: Activity, color: "text-muted-foreground", bgColor: "bg-muted" };
}

function formatDate(date: string | Date) {
  const d = new Date(date);
  return d.toLocaleDateString("ar-IQ", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatRelativeTime(date: string | Date) {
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
  return formatDate(date);
}

// ==================== MAIN COMPONENT ====================
export default function AuditLogViewer() {
  const [actionFilter, setActionFilter] = useState<string>("");
  const [resourceFilter, setResourceFilter] = useState<string>("");
  const [userFilter, setUserFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);

  // Queries
  const { data: stats, isLoading: statsLoading } = trpc.auditLog.getStats.useQuery();
  const { data: actions } = trpc.auditLog.getActions.useQuery();
  const { data: resources } = trpc.auditLog.getResources.useQuery();
  const { data: users } = trpc.auditLog.getUsers.useQuery();

  const { data: logsData, isLoading: logsLoading, refetch } = trpc.auditLog.list.useQuery({
    action: actionFilter || undefined,
    resource: resourceFilter || undefined,
    userId: userFilter || undefined,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    search: searchQuery || undefined,
    page,
    limit: 30,
  });

  const hasFilters = actionFilter || resourceFilter || userFilter || startDate || endDate || searchQuery;

  const clearFilters = () => {
    setActionFilter("");
    setResourceFilter("");
    setUserFilter("");
    setSearchQuery("");
    setStartDate("");
    setEndDate("");
    setPage(1);
  };

  const getUserName = (userId: string | null) => {
    if (!userId) return "نظام";
    const user = users?.find((u) => u.id.toString() === userId || u.username === userId);
    return user?.displayName || user?.username || userId;
  };

  const parseDetails = (details: string | null) => {
    if (!details) return null;
    try {
      return JSON.parse(details);
    } catch {
      return null;
    }
  };

  return (
    <>
      <div className="min-h-screen bg-background p-4 md:p-6 lg:p-8" dir="rtl">
        <div className="max-w-[1400px] mx-auto space-y-6">
          {/* Header */}
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4"
          >
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-emerald-500/20 to-teal-500/20 flex items-center justify-center border border-primary/20">
                <Shield className="w-6 h-6 text-violet-400" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-foreground">سجل المراجعة</h1>
                <p className="text-sm text-muted-foreground">مراقبة جميع العمليات والأنشطة في النظام</p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              className="rounded-xl border-border/50"
            >
              <RefreshCw className="w-4 h-4 ml-2" />
              تحديث
            </Button>
          </motion.div>

          {/* Stats Cards */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 }}
            className="grid grid-cols-1 sm:grid-cols-3 gap-4"
          >
            <div className="bg-card/80 backdrop-blur-sm rounded-xl border border-border/50 p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-primary/50/15 flex items-center justify-center">
                  <Activity className="w-5 h-5 text-violet-400" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-foreground">{stats?.total?.toLocaleString() || 0}</p>
                  <p className="text-xs text-muted-foreground">إجمالي الأحداث</p>
                </div>
              </div>
            </div>
            <div className="bg-card/80 backdrop-blur-sm rounded-xl border border-border/50 p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-primary/50/15 flex items-center justify-center">
                  <Clock className="w-5 h-5 text-teal-400" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-foreground">{stats?.today?.toLocaleString() || 0}</p>
                  <p className="text-xs text-muted-foreground">أحداث اليوم</p>
                </div>
              </div>
            </div>
            <div className="bg-card/80 backdrop-blur-sm rounded-xl border border-border/50 p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-primary/15 flex items-center justify-center">
                  <TrendingUp className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-foreground">{stats?.thisWeek?.toLocaleString() || 0}</p>
                  <p className="text-xs text-muted-foreground">هذا الأسبوع</p>
                </div>
              </div>
            </div>
          </motion.div>

          {/* Filters */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-card/80 backdrop-blur-sm rounded-xl border border-border/50 p-4"
          >
            <div className="flex flex-wrap items-center gap-3">
              {/* Search */}
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  type="text"
                  placeholder="بحث في السجل..."
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
                  className="pr-10 bg-background border-border/50 rounded-xl h-10"
                />
              </div>

              {/* Action Filter */}
              <Select value={actionFilter || "all_actions"} onValueChange={(v) => { setActionFilter(v === "all_actions" ? "" : v); setPage(1); }}>
                <SelectTrigger className="w-44 bg-background border-border/50 rounded-xl h-10">
                  <SelectValue placeholder="كل العمليات" />
                </SelectTrigger>
                <SelectContent className="bg-card border-border/50 max-h-60">
                  <SelectItem value="all_actions">كل العمليات</SelectItem>
                  {actions?.map((a) => (
                    <SelectItem key={a} value={a}>
                      {getActionInfo(a).label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {/* Resource Filter */}
              <Select value={resourceFilter || "all_resources"} onValueChange={(v) => { setResourceFilter(v === "all_resources" ? "" : v); setPage(1); }}>
                <SelectTrigger className="w-40 bg-background border-border/50 rounded-xl h-10">
                  <SelectValue placeholder="كل الموارد" />
                </SelectTrigger>
                <SelectContent className="bg-card border-border/50">
                  <SelectItem value="all_resources">كل الموارد</SelectItem>
                  {resources?.map((r) => (
                    <SelectItem key={r} value={r!}>
                      {RESOURCE_LABELS[r!] || r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {/* User Filter */}
              <Select value={userFilter || "all_users"} onValueChange={(v) => { setUserFilter(v === "all_users" ? "" : v); setPage(1); }}>
                <SelectTrigger className="w-40 bg-background border-border/50 rounded-xl h-10">
                  <SelectValue placeholder="كل المستخدمين" />
                </SelectTrigger>
                <SelectContent className="bg-card border-border/50">
                  <SelectItem value="all_users">كل المستخدمين</SelectItem>
                  {users?.map((u) => (
                    <SelectItem key={u.id} value={u.id.toString()}>
                      {u.displayName || u.username || `User #${u.id}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {/* Date Range */}
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-muted-foreground" />
                <Input
                  type="date"
                  value={startDate}
                  onChange={(e) => { setStartDate(e.target.value); setPage(1); }}
                  className="bg-background border-border/50 rounded-xl h-10 w-36"
                />
                <span className="text-muted-foreground text-sm">-</span>
                <Input
                  type="date"
                  value={endDate}
                  onChange={(e) => { setEndDate(e.target.value); setPage(1); }}
                  className="bg-background border-border/50 rounded-xl h-10 w-36"
                />
              </div>

              {/* Clear Filters */}
              {hasFilters && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={clearFilters}
                  className="text-muted-foreground hover:text-foreground rounded-xl"
                >
                  <Filter className="w-4 h-4 ml-1" />
                  مسح الفلاتر
                </Button>
              )}
            </div>
          </motion.div>

          {/* Log Entries */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.15 }}
            className="bg-card/80 backdrop-blur-sm rounded-xl border border-border/50 overflow-hidden"
          >
            {/* Table Header */}
            <div className="grid grid-cols-[auto_1fr_auto_auto_auto] gap-4 px-4 py-3 bg-muted/50 border-b border-border/50 text-sm font-medium text-muted-foreground">
              <span className="w-10"></span>
              <span>العملية</span>
              <span className="w-32 text-center">المستخدم</span>
              <span className="w-32 text-center">IP</span>
              <span className="w-40 text-center">الوقت</span>
            </div>

            {/* Loading State */}
            {logsLoading && (
              <div className="p-8 text-center">
                <RefreshCw className="w-6 h-6 text-muted-foreground animate-spin mx-auto mb-2" />
                <p className="text-sm text-muted-foreground">جاري التحميل...</p>
              </div>
            )}

            {/* Empty State */}
            {!logsLoading && (!logsData?.logs || logsData.logs.length === 0) && (
              <div className="p-12 text-center">
                <Shield className="w-12 h-12 text-muted-foreground/30 mx-auto mb-3" />
                <p className="text-muted-foreground font-medium">لا توجد أحداث مسجلة</p>
                <p className="text-sm text-muted-foreground/70 mt-1">
                  {hasFilters ? "جرب تغيير معايير البحث" : "ستظهر الأحداث هنا عند إجراء عمليات في النظام"}
                </p>
              </div>
            )}

            {/* Log Rows */}
            <div className="divide-y divide-border/30">
              <AnimatePresence mode="popLayout">
                {logsData?.logs?.map((log, index) => {
                  const actionInfo = getActionInfo(log.action);
                  const ActionIcon = actionInfo.icon;
                  const details = parseDetails(log.details);
                  const isExpanded = expandedRow === log.id;

                  return (
                    <motion.div
                      key={log.id}
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: index * 0.02 }}
                    >
                      {/* Main Row */}
                      <div
                        className={`grid grid-cols-[auto_1fr_auto_auto_auto] gap-4 px-4 py-3 hover:bg-muted/30 cursor-pointer transition-colors ${isExpanded ? "bg-muted/20" : ""}`}
                        onClick={() => setExpandedRow(isExpanded ? null : log.id)}
                      >
                        {/* Icon */}
                        <div className={`w-10 h-10 rounded-lg ${actionInfo.bgColor} flex items-center justify-center`}>
                          <ActionIcon className={`w-4 h-4 ${actionInfo.color}`} />
                        </div>

                        {/* Action Description */}
                        <div className="flex flex-col justify-center min-w-0">
                          <p className="text-sm font-medium text-foreground truncate">
                            {actionInfo.label}
                          </p>
                          {log.resourceId && (
                            <p className="text-xs text-muted-foreground truncate">
                              {RESOURCE_LABELS[log.resource || ""] || log.resource} #{log.resourceId.slice(0, 8)}
                            </p>
                          )}
                        </div>

                        {/* User */}
                        <div className="w-32 flex items-center justify-center">
                          <span className="text-xs bg-muted px-2 py-1 rounded-md text-foreground truncate max-w-full">
                            {getUserName(log.userId)}
                          </span>
                        </div>

                        {/* IP */}
                        <div className="w-32 flex items-center justify-center">
                          <span className="text-xs text-muted-foreground font-mono">
                            {log.ipAddress || "-"}
                          </span>
                        </div>

                        {/* Time */}
                        <div className="w-40 flex items-center justify-center">
                          <span className="text-xs text-muted-foreground" title={formatDate(log.createdAt)}>
                            {formatRelativeTime(log.createdAt)}
                          </span>
                        </div>
                      </div>

                      {/* Expanded Details */}
                      <AnimatePresence>
                        {isExpanded && details && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.15 }}
                            className="overflow-hidden"
                          >
                            <div className="px-6 py-4 bg-muted/10 border-t border-border/20">
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                                {/* Input Data */}
                                {details.input && (
                                  <div>
                                    <p className="text-xs font-medium text-muted-foreground mb-2 flex items-center gap-1">
                                      <FileText className="w-3 h-3" />
                                      بيانات العملية
                                    </p>
                                    <pre className="bg-background/50 rounded-lg p-3 text-xs text-foreground overflow-auto max-h-40 border border-border/30" dir="ltr">
                                      {JSON.stringify(details.input, null, 2)}
                                    </pre>
                                  </div>
                                )}

                                {/* Metadata */}
                                <div className="space-y-2">
                                  <p className="text-xs font-medium text-muted-foreground mb-2 flex items-center gap-1">
                                    <Eye className="w-3 h-3" />
                                    تفاصيل إضافية
                                  </p>
                                  <div className="bg-background/50 rounded-lg p-3 border border-border/30 space-y-2">
                                    <div className="flex justify-between text-xs">
                                      <span className="text-muted-foreground">المعرّف:</span>
                                      <span className="text-foreground font-mono" dir="ltr">{log.id}</span>
                                    </div>
                                    <div className="flex justify-between text-xs">
                                      <span className="text-muted-foreground">التاريخ الكامل:</span>
                                      <span className="text-foreground" dir="ltr">{formatDate(log.createdAt)}</span>
                                    </div>
                                    {log.userAgent && (
                                      <div className="flex justify-between text-xs">
                                        <span className="text-muted-foreground">المتصفح:</span>
                                        <span className="text-foreground truncate max-w-[200px]" dir="ltr" title={log.userAgent}>
                                          {log.userAgent.slice(0, 50)}...
                                        </span>
                                      </div>
                                    )}
                                    {details.resultId && (
                                      <div className="flex justify-between text-xs">
                                        <span className="text-muted-foreground">معرّف النتيجة:</span>
                                        <span className="text-foreground font-mono" dir="ltr">{details.resultId}</span>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>

            {/* Pagination */}
            {logsData && logsData.totalPages > 1 && (
              <div className="flex items-center justify-between px-4 py-3 border-t border-border/50 bg-muted/30">
                <p className="text-sm text-muted-foreground">
                  عرض {((page - 1) * 30) + 1} - {Math.min(page * 30, logsData.total)} من {logsData.total}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage(p => p - 1)}
                    className="rounded-lg border-border/50 h-8 w-8 p-0"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                  <span className="text-sm text-foreground font-medium px-2">
                    {page} / {logsData.totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= logsData.totalPages}
                    onClick={() => setPage(p => p + 1)}
                    className="rounded-lg border-border/50 h-8 w-8 p-0"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      </div>
    </>
  );
}
