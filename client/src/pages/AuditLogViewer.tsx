import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/**
 * Audit Log Viewer - Store Admin Panel
 * Comprehensive activity monitoring with advanced filtering
 * Accessible only by store_admin (root) users
 */
import { Fragment, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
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
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";

// Display labels only: the action/resource keys and query values are unchanged.
const ACTION_MAP: Record<string, { label: string; englishLabel: string; icon: typeof Activity; tone: string }> = {
  "sales.create": { label: "إنشاء فاتورة", englishLabel: "Create invoice", icon: Plus, tone: "milon-v8-status--neutral" },
  "sales.update": { label: "تعديل فاتورة", englishLabel: "Update invoice", icon: Edit, tone: "milon-v8-status--neutral" },
  "sales.delete": { label: "حذف فاتورة", englishLabel: "Delete invoice", icon: Trash2, tone: "milon-v8-status--danger" },
  "sales.bulkDelete": { label: "حذف مجمع", englishLabel: "Bulk delete", icon: Trash2, tone: "milon-v8-status--danger" },
  "saleItems.update": { label: "تعديل عنصر مبيعات", englishLabel: "Update sales item", icon: Edit, tone: "milon-v8-status--success" },
  "saleItems.delete": { label: "حذف عنصر مبيعات", englishLabel: "Delete sales item", icon: Trash2, tone: "milon-v8-status--danger" },
  "inventory.create": { label: "إضافة للمخزون", englishLabel: "Add to inventory", icon: Plus, tone: "milon-v8-status--neutral" },
  "inventory.update": { label: "تعديل المخزون", englishLabel: "Update inventory", icon: Edit, tone: "milon-v8-status--neutral" },
  "inventory.delete": { label: "حذف من المخزون", englishLabel: "Delete from inventory", icon: Trash2, tone: "milon-v8-status--danger" },
  "supplierPurchases.create": { label: "إضافة مشتريات", englishLabel: "Add purchase", icon: Plus, tone: "milon-v8-status--success" },
  "supplierPurchases.delete": { label: "حذف مشتريات", englishLabel: "Delete purchase", icon: Trash2, tone: "milon-v8-status--danger" },
  "permissions.update": { label: "تغيير صلاحيات", englishLabel: "Change permissions", icon: Key, tone: "milon-v8-status--warning" },
  "backup.export": { label: "تصدير نسخة احتياطية", englishLabel: "Export backup", icon: Download, tone: "milon-v8-status--success" },
  "backup.import": { label: "استيراد نسخة احتياطية", englishLabel: "Import backup", icon: Upload, tone: "milon-v8-status--warning" },
  "login": { label: "تسجيل دخول", englishLabel: "Sign in", icon: CheckCircle2, tone: "milon-v8-status--success" },
  "login_failed": { label: "فشل تسجيل الدخول", englishLabel: "Failed sign in", icon: AlertTriangle, tone: "milon-v8-status--danger" },
  "logout": { label: "تسجيل خروج", englishLabel: "Sign out", icon: Activity, tone: "milon-v8-status--neutral" },
  "password_change": { label: "تغيير كلمة المرور", englishLabel: "Change password", icon: Key, tone: "milon-v8-status--warning" },
};

const RESOURCE_LABELS: Record<string, [string, string]> = {
  sales: ["المبيعات", "Sales"],
  saleItems: ["عناصر المبيعات", "Sales items"],
  inventory: ["المخزون", "Inventory"],
  supplierPurchases: ["المشتريات", "Purchases"],
  permissions: ["الصلاحيات", "Permissions"],
  backup: ["النسخ الاحتياطي", "Backup"],
  auth: ["المصادقة", "Authentication"],
};

function getActionInfo(action: string) {
  return ACTION_MAP[action] || { label: action, englishLabel: action, icon: Activity, tone: "milon-v8-status--neutral" };
}

function formatDate(date: string | Date, language: "ar" | "en" | "ckb") {
  return new Date(date).toLocaleDateString(language === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatRelativeTime(date: string | Date, language: "ar" | "en" | "ckb") {
  const diffMs = new Date().getTime() - new Date(date).getTime();
  const diffMin = Math.floor(diffMs / 60000);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);
  const relative = new Intl.RelativeTimeFormat(language === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en", { numeric: "auto" });
  if (diffMin < 1) return language === "ckb" ? "ئێستا" : language === "ar" ? "الآن" : "Now";
  if (diffMin < 60) return relative.format(-diffMin, "minute");
  if (diffHour < 24) return relative.format(-diffHour, "hour");
  if (diffDay < 7) return relative.format(-diffDay, "day");
  return formatDate(date, language);
}

function AuditMetric({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Activity;
  label: string;
  value: number | undefined;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3 px-1 py-1">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-muted)]">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="counter-num milon-v8-number text-[24px] font-extrabold leading-none text-[var(--milon-ink)]">
          {value === undefined ? "—" : value.toLocaleString("en-US")}
        </p>
        <p className="milon-v8-muted mt-1 text-sm font-semibold">{label}</p>
      </div>
    </div>
  );
}

// ==================== MAIN COMPONENT ====================
export default function AuditLogViewer() {
  const displayLocale = useDisplayLocale();
  const uiCopy = useDisplayCopy();
  const { language, isRtl, text } = useWorkspaceLanguage();
  const [actionFilter, setActionFilter] = useState<string>("");
  const [resourceFilter, setResourceFilter] = useState<string>("");
  const [userFilter, setUserFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);

  // Query names, inputs, scope, and pagination are intentionally unchanged.
  const { data: stats, isLoading: statsLoading, isFetching: statsFetching, isError: statsError, refetch: refetchStats } = trpc.auditLog.getStats.useQuery();
  const { data: actions, isError: actionsError } = trpc.auditLog.getActions.useQuery();
  const { data: resources, isError: resourcesError } = trpc.auditLog.getResources.useQuery();
  const { data: users, isError: usersError } = trpc.auditLog.getUsers.useQuery();

  const { data: logsData, isLoading: logsLoading, isFetching: logsFetching, isError: logsError, refetch } = trpc.auditLog.list.useQuery({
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
  const resourceLabel = (resource: string) => RESOURCE_LABELS[resource] ? text(...RESOURCE_LABELS[resource]) : resource;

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
    if (!userId) return text("نظام", "System");
    const user = users?.find((u) => u.id.toString() === userId || u.username === userId);
    return user?.displayName || user?.username || userId;
  };

  const parseDetails = (details: string | null): { input?: unknown; resultId?: string | number } | null => {
    if (!details) return null;
    try {
      const parsed = JSON.parse(details);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  };

  return (
    <div dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language} data-milon-page="AuditLogViewer" className="milon-v8-page min-w-0">
      <CounterPage page="audit-log" className="mx-auto max-w-[1400px] space-y-4 px-4 py-4 md:px-6 md:py-6 lg:px-8">
        <CounterPageHeader
          className="milon-v8-title"
          eyebrow={text("المتابعة والأمان", "Monitoring and security")}
          title={text("سجل المتجر", "Store audit log")}
          subtitle={text("مراقبة العمليات والأنشطة المسجلة في النظام", "Review operations and activities recorded in the system")}
          icon={Shield}
          actions={(
            <Button variant="outline" onClick={() => refetch()} disabled={logsFetching} className="counter-action-secondary min-h-12" aria-busy={logsFetching}>
              <RefreshCw className={`h-4 w-4 ${logsFetching ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
              {logsFetching ? text("جارٍ تحديث السجل", "Refreshing log") : text("تحديث السجل", "Refresh log")}
            </Button>
          )}
        />

        <CounterPanel className="milon-v8-panel" title={text("ملخص نشاط المتجر", "Store activity summary")}>
          <p className="milon-v8-muted mb-3 text-sm">{text("هذا الملخص مستقل عن مرشحات السجل أدناه.", "This summary is independent of the log filters below.")}</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3" aria-busy={statsFetching}>
            <AuditMetric icon={Activity} label={text("إجمالي الأحداث", "Total events")} value={stats?.total} />
            <AuditMetric icon={Clock} label={text("أحداث اليوم", "Today's events")} value={stats?.today} />
            <AuditMetric icon={TrendingUp} label={text("هذا الأسبوع", "This week")} value={stats?.thisWeek} />
          </div>
          {statsLoading && !stats && <p className="milon-v8-muted mt-3 text-sm" role="status">{text("جارٍ تحميل الملخص…", "Loading summary…")}</p>}
          {statsFetching && stats && <p className="milon-v8-muted mt-3 text-sm" role="status">{text("جارٍ تحديث الملخص؛ الأرقام من آخر قراءة ناجحة.", "Refreshing summary; figures are from the last successful read.")}</p>}
          {statsError && (
            <div className="milon-v8-state milon-v8-status--danger mt-3 flex flex-wrap items-center gap-3" role="alert">
              <p>{stats ? text("تعذر تحديث الملخص؛ الأرقام من آخر قراءة ناجحة.", "Could not refresh the summary; figures are from the last successful read.") : text("تعذر تحميل ملخص النشاط.", "Could not load the activity summary.")}</p>
              <Button variant="outline" className="counter-action-secondary min-h-11" disabled={statsFetching} onClick={() => refetchStats()}>{text("إعادة تحميل الملخص", "Retry summary")}</Button>
            </div>
          )}
        </CounterPanel>

        <CounterPanel className="milon-v8-panel" title={text("بحث وتصفية السجل", "Search and filter log")}>
          <CounterToolbar label={text("مرشحات سجل المتجر", "Store log filters")} className="milon-v8-toolbar items-end">
            <div className="relative min-w-0 basis-full sm:min-w-[220px] sm:flex-1">
              <label htmlFor="audit-log-search" className="milon-v8-muted mb-1 block text-sm font-bold">{text("بحث", "Search")}</label>
              <Search className="pointer-events-none absolute start-3 bottom-3 h-4 w-4 text-[var(--milon-muted)]" aria-hidden="true" />
              <Input id="audit-log-search" type="text" placeholder={text("بحث في السجل…", "Search the log…")} value={searchQuery} onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }} className="min-h-12 ps-10 text-base" />
            </div>

            <div className="min-w-0 basis-full sm:min-w-[176px] sm:basis-auto">
              <label htmlFor="audit-log-action" id="audit-log-action-label" className="milon-v8-muted mb-1 block text-sm font-bold">{text("العملية", "Action")}</label>
              <Select dir={isRtl ? "rtl" : "ltr"} value={actionFilter || "all_actions"} onValueChange={(v) => { setActionFilter(v === "all_actions" ? "" : v); setPage(1); }}>
                <SelectTrigger id="audit-log-action" aria-labelledby="audit-log-action-label" className="min-h-12 w-full text-base"><SelectValue placeholder={text("كل العمليات", "All actions")} /></SelectTrigger>
                <SelectContent className="max-h-60 bg-[var(--milon-surface)]">
                  <SelectItem value="all_actions">{text("كل العمليات", "All actions")}</SelectItem>
                  {actions?.map((a) => <SelectItem key={a} value={a}>{text(getActionInfo(a).label, getActionInfo(a).englishLabel)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="min-w-0 basis-full sm:min-w-[160px] sm:basis-auto">
              <label htmlFor="audit-log-resource" id="audit-log-resource-label" className="milon-v8-muted mb-1 block text-sm font-bold">{text("المورد", "Resource")}</label>
              <Select dir={isRtl ? "rtl" : "ltr"} value={resourceFilter || "all_resources"} onValueChange={(v) => { setResourceFilter(v === "all_resources" ? "" : v); setPage(1); }}>
                <SelectTrigger id="audit-log-resource" aria-labelledby="audit-log-resource-label" className="min-h-12 w-full text-base"><SelectValue placeholder={text("كل الموارد", "All resources")} /></SelectTrigger>
                <SelectContent className="bg-[var(--milon-surface)]">
                  <SelectItem value="all_resources">{text("كل الموارد", "All resources")}</SelectItem>
                  {resources?.map((r) => <SelectItem key={r} value={r!}>{resourceLabel(r!)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="min-w-0 basis-full sm:min-w-[160px] sm:basis-auto">
              <label htmlFor="audit-log-user" id="audit-log-user-label" className="milon-v8-muted mb-1 block text-sm font-bold">{text("المستخدم", "User")}</label>
              <Select dir={isRtl ? "rtl" : "ltr"} value={userFilter || "all_users"} onValueChange={(v) => { setUserFilter(v === "all_users" ? "" : v); setPage(1); }}>
                <SelectTrigger id="audit-log-user" aria-labelledby="audit-log-user-label" className="min-h-12 w-full text-base"><SelectValue placeholder={text("كل المستخدمين", "All users")} /></SelectTrigger>
                <SelectContent className="bg-[var(--milon-surface)]">
                  <SelectItem value="all_users">{text("كل المستخدمين", "All users")}</SelectItem>
                  {users?.map((u) => <SelectItem key={u.id} value={u.id.toString()}><bdi>{u.displayName || u.username || text(uiCopy`مستخدم #${u.id}`, `User #${u.id}`)}</bdi></SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="grid min-w-0 basis-full grid-cols-1 gap-2 sm:basis-auto sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="audit-log-start-date" className="milon-v8-muted mb-1 flex items-center gap-1 text-sm font-bold"><Calendar className="h-3.5 w-3.5" aria-hidden="true" />{text("من تاريخ", "From date")}</label>
                <Input id="audit-log-start-date" type="date" value={startDate} onChange={(e) => { setStartDate(e.target.value); setPage(1); }} className="min-h-12 w-full min-w-0 px-2 text-base" />
              </div>
              <div className="min-w-0">
                <label htmlFor="audit-log-end-date" className="milon-v8-muted mb-1 block text-sm font-bold">{text("إلى تاريخ", "To date")}</label>
                <Input id="audit-log-end-date" type="date" value={endDate} onChange={(e) => { setEndDate(e.target.value); setPage(1); }} className="min-h-12 w-full min-w-0 px-2 text-base" />
              </div>
            </div>

            {hasFilters && <Button variant="ghost" onClick={clearFilters} className="counter-action-secondary min-h-11"><Filter className="h-4 w-4" aria-hidden="true" />{text("مسح الفلاتر", "Clear filters")}</Button>}
          </CounterToolbar>
          {(actionsError || resourcesError || usersError) && <p className="milon-v8-state milon-v8-status--warning mt-3" role="alert">{text("تعذر تحميل بعض خيارات التصفية أو أسماء المستخدمين. تبقى القيم المحددة محفوظة.", "Some filter options or user names could not be loaded. Selected values are retained.")}</p>}
        </CounterPanel>

        <CounterPanel className="milon-v8-panel min-w-0" title={text("الأحداث المسجلة", "Recorded events")} actions={logsData ? <span className="milon-v8-muted text-sm">{text("النتائج", "Results")}: <bdi className="milon-v8-number">{logsData.total.toLocaleString("en-US")}</bdi>{hasFilters ? text(" — حسب المرشحات", " — filtered") : text(" — دون تصفية", " — unfiltered")}</span> : undefined}>
          {logsFetching && logsData && <p className="milon-v8-state milon-v8-muted mb-3" role="status">{text("جارٍ تحديث السجل؛ النتائج من آخر قراءة ناجحة.", "Refreshing log; results are from the last successful read.")}</p>}
          {logsError && (
            <div className="milon-v8-state milon-v8-status--danger mb-3 flex flex-wrap items-center gap-3" role="alert">
              <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
              <p>{logsData ? text("تعذر تحديث السجل؛ النتائج من آخر قراءة ناجحة.", "Could not refresh the log; results are from the last successful read.") : text("تعذر تحميل السجل. هذه ليست نتيجة بحث فارغة.", "Could not load the log. This is not an empty search result.")}</p>
              <Button variant="outline" className="counter-action-secondary min-h-11" onClick={() => refetch()} disabled={logsFetching}>{text("إعادة تحميل السجل", "Retry log")}</Button>
            </div>
          )}
          {logsLoading && !logsData && (
            <div className="milon-v8-state flex min-h-48 flex-col items-center justify-center gap-3 px-4 py-8 text-center" role="status">
              <RefreshCw className="h-6 w-6 animate-spin text-[var(--milon-action)] motion-reduce:animate-none" aria-hidden="true" />
              <p className="milon-v8-muted font-semibold">{text("جارٍ تحميل السجل…", "Loading log…")}</p>
            </div>
          )}
          {!logsLoading && !logsError && logsData && logsData.logs.length === 0 && (
            <div className="milon-v8-state flex min-h-48 flex-col items-center justify-center px-4 py-8 text-center" role="status">
              <Shield className="mb-3 h-6 w-6 text-[var(--milon-muted)]" aria-hidden="true" />
              <p className="font-extrabold text-[var(--milon-ink)]">{hasFilters ? text("لا توجد أحداث تطابق المرشحات", "No events match the filters") : text("لا توجد أحداث مسجلة", "No recorded events")}</p>
              <p className="milon-v8-muted mt-1">{hasFilters ? text("جرّب تغيير معايير البحث", "Try changing the search criteria") : text("ستظهر الأحداث هنا عند إجراء عمليات في النظام", "Events will appear here when operations are recorded in the system")}</p>
            </div>
          )}

          {!!logsData?.logs.length && (
            <>
              <p id="audit-log-scroll-help" className="milon-v8-muted mb-2 text-sm">{text("استخدم زر عرض التفاصيل للتحقيق في الحدث. مرّر الجدول أفقيًا لرؤية بقية الأعمدة على الشاشة الضيقة.", "Use Show details to inspect an event. Scroll the table horizontally to see all columns on narrow screens.")}</p>
              <div className="counter-table-wrap milon-v8-scroll max-w-full" role="region" tabIndex={0} aria-label={text("جدول أحداث المتجر", "Store events table")} aria-describedby="audit-log-scroll-help" aria-busy={logsFetching}>
                <table className="w-full min-w-[940px] border-collapse text-base">
                  <caption className="sr-only">{text("العملية والمستخدم وعنوان IP والتوقيت وتفاصيل كل حدث", "Action, user, IP address, timestamp and details for each event")}</caption>
                  <thead className="bg-[var(--milon-header)] text-[var(--milon-ink)]">
                    <tr className="border-b border-[var(--milon-line)] text-start text-sm">
                      <th scope="col" className="w-64 px-4 py-3 text-start">{text("العملية", "Action")}</th>
                      <th scope="col" className="w-44 px-4 py-3 text-start">{text("المستخدم", "User")}</th>
                      <th scope="col" className="w-44 px-4 py-3 text-start">{text("عنوان IP", "IP address")}</th>
                      <th scope="col" className="w-56 px-4 py-3 text-start">{text("الوقت", "Time")}</th>
                      <th scope="col" className="px-4 py-3 text-start">{text("التفاصيل", "Details")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logsData.logs.map((log) => {
                      const actionInfo = getActionInfo(log.action);
                      const ActionIcon = actionInfo.icon;
                      const details = parseDetails(log.details);
                      const isExpanded = expandedRow === log.id;
                      const detailId = `audit-log-details-${log.id}`;
                      const triggerId = `audit-log-trigger-${log.id}`;
                      const toggleDetails = () => setExpandedRow(isExpanded ? null : log.id);
                      return (
                        <Fragment key={log.id}>
                          <tr className={`cursor-pointer border-b border-[var(--milon-line)] hover:bg-[var(--milon-hover)] ${isExpanded ? "bg-[var(--milon-selected)]" : "bg-[var(--milon-surface)]"}`} onClick={toggleDetails}>
                            <td className="px-4 py-3 align-top">
                              <div className="flex items-start gap-3">
                                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--milon-line)] ${actionInfo.tone}`}><ActionIcon className="h-5 w-5" aria-hidden="true" /></span>
                                <div className="min-w-0">
                                  <p className="font-bold text-[var(--milon-ink)]"><bdi>{text(actionInfo.label, actionInfo.englishLabel)}</bdi></p>
                                  {log.resourceId && <p className="milon-v8-muted mt-1 break-words text-sm">{resourceLabel(log.resource || "")} <bdi className="milon-v8-number">#{log.resourceId.slice(0, 8)}</bdi></p>}
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3 align-top text-[var(--milon-ink)]"><bdi className="break-words [overflow-wrap:anywhere]">{getUserName(log.userId)}</bdi></td>
                            <td className="px-4 py-3 align-top"><bdi dir="ltr" className="milon-v8-number milon-v8-muted [overflow-wrap:anywhere]">{log.ipAddress || "—"}</bdi></td>
                            <td className="px-4 py-3 align-top"><time dateTime={new Date(log.createdAt).toISOString()} className="block text-sm font-semibold text-[var(--milon-ink)]">{formatDate(log.createdAt, displayLocale ?? language)}</time><span className="milon-v8-muted mt-1 block text-sm">{formatRelativeTime(log.createdAt, displayLocale ?? language)}</span></td>
                            <td className="px-4 py-3 align-top">
                              <Button id={triggerId} variant="outline" className="counter-action-secondary min-h-11 whitespace-nowrap" aria-expanded={isExpanded} aria-controls={isExpanded ? detailId : undefined} aria-label={text(uiCopy`${isExpanded ? uiCopy("إخفاء") : uiCopy("عرض")} تفاصيل الحدث ${log.id}`, `${isExpanded ? "Hide" : "Show"} details for event ${log.id}`)} onClick={(event) => { event.stopPropagation(); toggleDetails(); }}><Eye className="h-4 w-4" aria-hidden="true" />{isExpanded ? text("إخفاء التفاصيل", "Hide details") : text("عرض التفاصيل", "Show details")}</Button>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="border-b border-[var(--milon-line)] bg-[var(--milon-header)]">
                              <td colSpan={5} className="p-4">
                                <div id={detailId} role="region" aria-labelledby={triggerId} className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                                  <div className="min-w-0">
                                    <h3 className="milon-v8-section-title mb-2 flex items-center gap-2 font-bold"><FileText className="h-4 w-4" aria-hidden="true" />{text("بيانات العملية", "Operation data")}</h3>
                                    {details?.input ? <pre tabIndex={0} aria-label={text("بيانات العملية بصيغة JSON", "Operation data as JSON")} className="milon-v8-scroll max-h-60 overflow-auto rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-3 text-sm text-[var(--milon-ink)]" dir="ltr">{JSON.stringify(details.input, null, 2)}</pre> : <p className="milon-v8-muted">{log.details && !details ? text("تعذر قراءة بيانات العملية الإضافية. معلومات الحدث متاحة أدناه.", "Additional operation data could not be read. Event information is available below.") : text("لا تتوفر بيانات عملية إضافية لهذا الحدث.", "No additional operation data is available for this event.")}</p>}
                                  </div>
                                  <div className="min-w-0">
                                    <h3 className="milon-v8-section-title mb-2 flex items-center gap-2 font-bold"><Eye className="h-4 w-4" aria-hidden="true" />{text("معلومات الحدث", "Event information")}</h3>
                                    <dl className="grid grid-cols-[minmax(100px,auto)_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-3 text-sm">
                                      <dt className="milon-v8-muted font-semibold">{text("المعرّف", "Event ID")}</dt><dd className="min-w-0 [overflow-wrap:anywhere]"><bdi dir="ltr" className="milon-v8-number">{log.id}</bdi></dd>
                                      <dt className="milon-v8-muted font-semibold">{text("المستخدم", "User")}</dt><dd className="min-w-0 [overflow-wrap:anywhere]"><bdi>{getUserName(log.userId)}</bdi></dd>
                                      {log.resourceId && <><dt className="milon-v8-muted font-semibold">{text("معرّف المورد", "Resource ID")}</dt><dd className="min-w-0 [overflow-wrap:anywhere]"><bdi dir="ltr" className="milon-v8-number">{log.resourceId}</bdi></dd></>}
                                      <dt className="milon-v8-muted font-semibold">{text("التاريخ الكامل", "Full timestamp")}</dt><dd><time dateTime={new Date(log.createdAt).toISOString()}>{formatDate(log.createdAt, displayLocale ?? language)}</time></dd>
                                      {log.userAgent && <><dt className="milon-v8-muted font-semibold">{text("المتصفح", "User agent")}</dt><dd className="min-w-0 [overflow-wrap:anywhere]"><bdi dir="ltr">{log.userAgent}</bdi></dd></>}
                                      {details?.resultId && <><dt className="milon-v8-muted font-semibold">{text("معرّف النتيجة", "Result ID")}</dt><dd className="min-w-0 [overflow-wrap:anywhere]"><bdi dir="ltr" className="milon-v8-number">{details.resultId}</bdi></dd></>}
                                    </dl>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {logsData && logsData.total > 0 && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--milon-line)] pt-3">
              <p className="milon-v8-muted text-sm font-semibold">{text("عرض", "Showing")} <bdi className="milon-v8-number">{((page - 1) * 30) + 1} – {Math.min(page * 30, logsData.total)}</bdi> {text("من", "of")} <bdi className="milon-v8-number">{logsData.total}</bdi></p>
              {logsData.totalPages > 1 && (
                <nav className="flex items-center gap-2" aria-label={text("صفحات سجل التدقيق", "Audit log pages")}>
                  <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="counter-action-secondary min-h-11 min-w-11 px-2" aria-label={text("الصفحة السابقة", "Previous page")}>{isRtl ? <ChevronRight className="h-4 w-4" aria-hidden="true" /> : <ChevronLeft className="h-4 w-4" aria-hidden="true" />}</Button>
                  <span className="milon-v8-number min-w-16 text-center text-sm font-extrabold text-[var(--milon-ink)]"><bdi>{page} / {logsData.totalPages}</bdi></span>
                  <Button variant="outline" size="sm" disabled={page >= logsData.totalPages} onClick={() => setPage(p => p + 1)} className="counter-action-secondary min-h-11 min-w-11 px-2" aria-label={text("الصفحة التالية", "Next page")}>{isRtl ? <ChevronLeft className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}</Button>
                </nav>
              )}
            </div>
          )}
        </CounterPanel>
      </CounterPage>
    </div>
  );
}
