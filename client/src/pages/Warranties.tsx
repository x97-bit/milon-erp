import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/**
 * Warranties Page (الضمان)
 * Professional warranty management with tracking, claims, and search
 */
import { useState, useMemo, useEffect, useLayoutEffect, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  ShieldCheck,
  Search,
  Plus,
  AlertTriangle,
  Clock,
  CheckCircle2,
  FileText,
  Smartphone,
  Calendar,
  User,
  Wrench,
  BarChart3,
  TrendingDown,
  Download,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { Link, useSearch } from "wouter";
import { warrantyRepairHref } from "@/components/maintenance/ServiceNavigation";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { WorkspaceMetric } from "@/components/WorkspaceMetric";
import { businessDate } from "@shared/businessDate";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { canRunWarrantyAction } from "./warrantyPermissions";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import styles from "./Warranties.module.css";
import { WarrantyCoverageControls } from "./WarrantyCoverageControls";

import { WARRANTY_TYPE_LABELS, WARRANTY_STATUS_LABELS, PROBLEM_CATEGORY_LABELS, DURATION_OPTIONS, WARRANTY_TYPE_EN, PROBLEM_CATEGORY_EN, DURATION_EN, daysRemaining, type WarrantyType, type WarrantyStatus, type ProblemCategory } from "@/components/warranties/warrantyModel";
import { useWarrantyDialogState } from "@/components/warranties/useWarrantyDialogState";
import { useWarrantyData } from "@/components/warranties/useWarrantyData";
import { useWarrantyWorkflow } from "@/components/warranties/useWarrantyWorkflow";
import { WarrantyDialogs, StatusBadge } from "@/components/warranties/WarrantyDialogs";

// Preserve imports used by retained routes and focused component consumers.
export { WarrantyClaimDecisionReview } from "@/components/warranties/WarrantyDialogs";
export { CreateClaimForm, CreateWarrantyForm } from "@/components/warranties/WarrantyForms";

// ============ STAT CARD COMPONENT ============
function StatCard({ title, value, icon, tone }: { title: string; value: number | string; icon: any; tone: "neutral" | "green" | "orange" | "alert" }) {
  return <WorkspaceMetric icon={icon} label={title} value={value} tone={tone} />;
}
// ============ WARRANTY STATUS BADGE ============
function QueryState({ loading, error, onRetry }: { loading: boolean; error: boolean; onRetry: () => unknown }) {
  const { text } = useWorkspaceLanguage();
  return <div className="milon-v8-state space-y-3 py-12 text-center" role={error ? "alert" : "status"}>
    <p>{error ? text("تعذر تحميل البيانات. لم يُؤكد السجل الفارغ.", "Unable to load data. An empty record has not been confirmed.") : loading ? text("جارٍ تحميل البيانات...", "Loading data...") : text("لا توجد بيانات متاحة.", "No data available.")}</p>
    {error && <Button variant="outline" onClick={onRetry}>{text("إعادة المحاولة", "Retry")}</Button>}
  </div>;
}

// ============ MAIN COMPONENT ============
export default function Warranties({targetId, onDismiss}: {targetId?:string; onDismiss?:()=>void} = {}) {
  const uiCopy = useDisplayCopy();
  const displayLocale = useDisplayLocale();
  const { permissions } = usePermissions();
  const { text, isRtl, language } = useWorkspaceLanguage();
  const pageRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const viewport = window.visualViewport;
      const viewportTop = viewport?.offsetTop ?? 0;
      page.style.setProperty("--xm-warranty-top", `${Math.max(0, page.getBoundingClientRect().top - viewportTop)}px`);
      page.style.setProperty("--xm-warranty-viewport-height", `${viewport?.height ?? window.innerHeight}px`);
    };
    const requestMeasure = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    // Locale wrapping, dock layout changes and mobile keyboard resizing must
    // resize the scrollport, never leave the last action beneath navigation.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(requestMeasure);
    observer?.observe(page);
    const main = page.closest("main");
    if (main) observer?.observe(main);
    const column = main?.parentElement;
    if (column) for (const child of column.children) observer?.observe(child);
    measure();
    window.addEventListener("resize", requestMeasure, { passive: true });
    window.addEventListener("scroll", requestMeasure, { passive: true });
    window.visualViewport?.addEventListener("resize", requestMeasure, { passive: true });
    window.visualViewport?.addEventListener("scroll", requestMeasure, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", requestMeasure);
      window.removeEventListener("scroll", requestMeasure);
      window.visualViewport?.removeEventListener("resize", requestMeasure);
      window.visualViewport?.removeEventListener("scroll", requestMeasure);
    };
  }, []);
  const warrantyTypeLabels = language === "ar" ? WARRANTY_TYPE_LABELS : WARRANTY_TYPE_EN;
  const problemCategoryLabels = language === "ar" ? PROBLEM_CATEGORY_LABELS : PROBLEM_CATEGORY_EN;
  const durationOptions = DURATION_OPTIONS.map((option, index) => ({ ...option, label: text(option.label, DURATION_EN[index]) }));
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selectedWarranty, setSelectedWarranty] = useState<any>(null);
  const query = useSearch();
  const reducedMotion = useReducedMotion();
  const [activeTab, setActiveTab] = useState(() => new URLSearchParams(query).get("tab") === "claims" ? "claims" : "warranties");
  useEffect(() => { if (new URLSearchParams(query).get("tab") === "claims") setActiveTab("claims"); }, [query]);
  const dialogState = useWarrantyDialogState();
  const { setShowCreateClaim, setShowCreateWarranty, setShowVoidDialog, setVoidReason, resolutionTarget, setResolutionTarget, setDecisionTarget, setResolutionForm, setShowExtendDialog } = dialogState;
  const canCreateWarranty = canRunWarrantyAction(permissions, "createWarranty");
  const canExtendWarranty = canRunWarrantyAction(permissions, "extendWarranty");
  const canVoidWarranty = canRunWarrantyAction(permissions, "voidWarranty");
  const canCreateClaim = canRunWarrantyAction(permissions, "createClaim");
  const canUpdateClaim = canRunWarrantyAction(permissions, "updateClaim");
  const canResolveClaim = canRunWarrantyAction(permissions, "resolveClaim");
  const canSyncMaintenanceStatus = canRunWarrantyAction(permissions, "syncMaintenanceStatus");

  // ============ DATA FETCHING ============
  const data = useWarrantyData({ targetId, canResolveClaim, resolutionTarget });
  const { requested, warranties, isLoading, warrantiesError, warrantiesFetching, refetchWarranties, stats, statsLoading, statsError, refetchStats, expiringSoon, expiringLoading, expiringError, refetchExpiring, claims, claimsLoading, claimsError, refetchClaims, costReport, costLoading, costError, refetchCosts, problematicDevices, devicesLoading, devicesError, refetchDevices, replacementInventory, utils } = data;
  // Submission lifecycle and refresh effects remain separate from presentation.
  const workflow = useWarrantyWorkflow({ uiCopy, text, permissions, refetchWarranties, refetchClaims, utils, setShowExtendDialog, setSelectedWarranty, setShowCreateWarranty, setShowVoidDialog, setVoidReason, setShowCreateClaim, setResolutionTarget, setResolutionForm });
  const { runAuthorizedWarrantyAction, extendMutation, createWarrantyMutation, voidWarrantyMutation, createClaimMutation, updateClaimMutation, resolveClaimMutation, syncMaintenanceMutation } = workflow;
  useEffect(() => {
    if (targetId) setSelectedWarranty(!requested?.isError && requested?.data?.id === targetId ? requested.data : null);
  }, [targetId, requested?.data, requested?.isError]);

  // ============ FILTERED DATA ============
  const filteredWarranties = useMemo(() => {
    return warranties.filter((w: any) => {
      const matchesSearch = !searchQuery ||
        w.customerName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        w.deviceImei?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        w.customerPhone?.includes(searchQuery) ||
        w.warrantyNumber?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        w.deviceName?.toLowerCase().includes(searchQuery.toLowerCase());
      
      const matchesStatus = statusFilter === "all" || w.status === statusFilter;
      
      return matchesSearch && matchesStatus;
    });
  }, [warranties, searchQuery, statusFilter]);

  // ============ EXPORT FUNCTIONS ============
  const exportWarrantiesToCSV = () => {
    const headers = ["رقم الضمان", "العميل", "الهاتف", "الجهاز", "الموديل", "IMEI", "النوع", "تاريخ البدء", "تاريخ الانتهاء", "المدة (يوم)", "الحالة"];
    const rows = filteredWarranties.map((w: any) => [
      w.warrantyNumber,
      w.customerName,
      w.customerPhone || "",
      w.deviceName,
      w.deviceModel || "",
      w.deviceImei || "",
      WARRANTY_TYPE_LABELS[w.warrantyType as WarrantyType] || w.warrantyType,
      w.startDate,
      w.endDate,
      w.durationDays,
      WARRANTY_STATUS_LABELS[w.status as WarrantyStatus] || w.status,
    ]);
    const BOM = "\uFEFF";
    const csvContent = BOM + [headers, ...rows].map((row) => row.join(",")).join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `warranties-${businessDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(text("تم تصدير الضمان ك CSV", "Displayed warranties exported as CSV"));
  };

  const exportWarrantiesToPDF = async () => {
    const { default: jsPDF } = await import("jspdf");
    const { default: autoTable } = await import("jspdf-autotable");
    const doc = new jsPDF({ orientation: "landscape" });

    // Header
    doc.setFontSize(18);
    doc.setTextColor(29, 29, 31);
    doc.text("Milon - Warranty Report", 14, 15);
    doc.setFontSize(10);
    doc.setTextColor(134, 134, 139);
    doc.text(`Generated: ${new Date().toLocaleDateString()}`, 14, 22);
    doc.text(`Total: ${filteredWarranties.length} warranties`, 14, 28);

    // Table
    autoTable(doc, {
      startY: 34,
      head: [["Warranty #", "Customer", "Phone", "Device", "IMEI", "Type", "Start", "End", "Days", "Status"]],
      body: filteredWarranties.map((w: any) => [
        w.warrantyNumber,
        w.customerName,
        w.customerPhone || "",
        w.deviceName,
        w.deviceImei || "",
        WARRANTY_TYPE_LABELS[w.warrantyType as WarrantyType] || w.warrantyType,
        w.startDate,
        w.endDate,
        w.durationDays,
        WARRANTY_STATUS_LABELS[w.status as WarrantyStatus] || w.status,
      ]),
      styles: { fontSize: 7, cellPadding: 2 },
      headStyles: { fillColor: [34, 197, 94], textColor: 255 },
      alternateRowStyles: { fillColor: [245, 245, 247] },
    });

    doc.save(`warranties-${businessDate()}.pdf`);
    toast.success(text("تم تصدير الضمان ك PDF", "Displayed warranties exported as PDF"));
  };

  // ============ RENDER ============
  return (
    <div ref={pageRef} data-milon-page="Warranties" data-warranty-scroll-region dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language} className={`min-w-0 ${styles.page}`}>
    {targetId && !selectedWarranty && <p role="status">{requested?.isFetching ? text("جارٍ التحميل…", "Loading…") : text("الضمان غير متاح", "Warranty unavailable")}</p>}
    <CounterPage page="warranties" className="milon-v8-page space-y-4">
      {!targetId && <>
      <CounterPageHeader
        eyebrow={text("خدمة ما بعد البيع", "After-sales service")}
        title={text("الضمانات", "Warranties")}
        subtitle={text("متابعة ضمانات الأجهزة المباعة، المطالبات، وتكاليف ما بعد البيع.", "Track sold-device warranties, claims, and after-sales costs.")}
        icon={ShieldCheck}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="counter-action-secondary h-11 gap-2">
                <Download className="w-4 h-4" aria-hidden="true" />
                {text("تصدير", "Export displayed results")}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="rounded-xl">
              <DropdownMenuItem onClick={exportWarrantiesToCSV} className="cursor-pointer gap-2">
                <FileText className="w-4 h-4 text-[#2b7a4b]" aria-hidden="true" />
                {text("تصدير CSV", "Export displayed CSV")}</DropdownMenuItem>
              <DropdownMenuItem onClick={exportWarrantiesToPDF} className="cursor-pointer gap-2">
                <FileText className="w-4 h-4 text-[#c2362b]" aria-hidden="true" />
                {text("تصدير PDF", "Export displayed PDF")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      {/* ملخص تشغيلي */}
      {statsLoading || statsError || !stats ? <QueryState loading={statsLoading} error={statsError} onRetry={refetchStats} /> : (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard title={text("إجمالي الضمان", "Total warranties")} value={stats.total || 0} icon={ShieldCheck} tone="neutral" />
        <StatCard title={text("سارية", "Active")} value={stats.active || 0} icon={CheckCircle2} tone="green" />
        <StatCard title={text("تنتهي قريباً", "Expiring soon")} value={stats.expiringSoon || 0} icon={AlertTriangle} tone="orange" />
        <StatCard title={text("منتهية", "Expired")} value={stats.expired || 0} icon={Clock} tone="alert" />
        <StatCard title={text("مطالبات مفتوحة", "Open claims")} value={stats.openClaims || 0} icon={Wrench} tone="neutral" />
      </div>
      )}

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="counter-toolbar mb-4 flex h-auto w-full flex-wrap justify-start gap-1 p-1">
          <TabsTrigger
            value="warranties"
            className="h-11 flex-none rounded-xl px-3.5 text-sm font-bold data-[state=active]:shadow-none"
          >
            <ShieldCheck className="w-4 h-4 me-2" />
            {text("الضمان", "Warranties")}</TabsTrigger>
          <TabsTrigger
            value="claims"
            className="h-11 flex-none rounded-xl px-3.5 text-sm font-bold data-[state=active]:shadow-none"
          >
            <Wrench className="w-4 h-4 me-2" />
            {text("المطالبات", "Claims")}</TabsTrigger>
          <TabsTrigger
            value="expiring"
            className="h-11 flex-none rounded-xl px-3.5 text-sm font-bold data-[state=active]:shadow-none"
          >
            <AlertTriangle className="w-4 h-4 me-2" />
            {text("تنتهي قريباً", "Expiring soon")}
          </TabsTrigger>
          <TabsTrigger
            value="costReport"
            className="h-11 flex-none rounded-xl px-3.5 text-sm font-bold data-[state=active]:shadow-none"
          >
            <BarChart3 className="w-4 h-4 me-2" />
            {text("التكاليف", "Costs")}</TabsTrigger>
          <TabsTrigger
            value="problematic"
            className="h-11 flex-none rounded-xl px-3.5 text-sm font-bold data-[state=active]:shadow-none"
          >
            <TrendingDown className="w-4 h-4 me-2" />
            {text("الأكثر مشاكل", "Recurring issues")}</TabsTrigger>
        </TabsList>

        {/* ==================== WARRANTIES TAB ==================== */}
        <TabsContent value="warranties" className="mt-0">
          <CounterPanel title={text("سجل الضمانات", "Warranty record")} className="overflow-hidden">
            {/* Search + Actions */}
            <CounterToolbar label={text("البحث وتصفية الضمانات", "Search and filter warranties")} className="mb-4 flex-col sm:flex-row">
            <div className="relative flex-1">
              <Search aria-hidden="true" className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                aria-label={text("البحث في الضمانات", "Search warranties")}
                placeholder={text("بحث بالاسم، IMEI، رقم الهاتف، رقم الضمان...", "Search by name, IMEI, phone or warranty number...")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="ps-10 h-12 rounded-xl bg-card border-border"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger aria-label={text("تصفية حسب حالة الضمان", "Filter by warranty status")} className="h-12 w-full rounded-xl bg-card border-border sm:w-[160px]">
                <SelectValue placeholder={text("الحالة", "Status")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{text("الكل", "All")}</SelectItem>
                <SelectItem value="active">{text("سارية", "Active")}</SelectItem>
                <SelectItem value="expired">{text("منتهية", "Expired")}</SelectItem>
                <SelectItem value="voided">{text("ملغاة", "Voided")}</SelectItem>
                <SelectItem value="claimed">{text("مستخدمة", "Claimed")}</SelectItem>
              </SelectContent>
            </Select>
            {canCreateWarranty && (
              <Button
                onClick={() => runAuthorizedWarrantyAction("createWarranty", () => setShowCreateWarranty(true))}
                className="counter-action-primary min-h-12 gap-2"
              >
                <Plus className="w-4 h-4" />
                {text("ضمان جديد", "New warranty")}</Button>
            )}
            {canCreateWarranty && <WarrantyCoverageControls onSaved={() => { refetchWarranties(); utils.warranties.stats.invalidate(); }} />}
            </CounterToolbar>

            {/* Warranties List */}
            {warrantiesFetching && !isLoading && !warrantiesError && <p role="status" className="milon-v8-muted mb-3">{text("جارٍ تحديث السجل؛ المعروض آخر قراءة ناجحة.", "Updating the record; showing the last successful reading.")}</p>}
            {!isLoading && !warrantiesError && <p role="status" className="milon-v8-muted mb-3">{text("النتائج المعروضة والتصدير", "Displayed results and export")}: {filteredWarranties.length} / {warranties.length}</p>}
            {isLoading || warrantiesError ? <QueryState loading={isLoading} error={warrantiesError} onRetry={refetchWarranties} /> : filteredWarranties.length === 0 ? (
            <div className="milon-v8-state text-center py-16 text-muted-foreground">
              <ShieldCheck className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p>{searchQuery || statusFilter !== "all" ? text("لا توجد نتائج مطابقة للبحث والفلاتر.", "No warranties match the search and filters.") : text("لا توجد ضمانات", "No warranties")}</p>
              {(searchQuery || statusFilter !== "all") && <Button variant="outline" className="mt-3" onClick={() => { setSearchQuery(""); setStatusFilter("all"); }}>{text("مسح البحث والفلاتر", "Clear search and filters")}</Button>}
            </div>
          ) : (
            <div className="counter-table-wrap divide-y divide-[var(--milon-line)]">
              {filteredWarranties.map((warranty: any) => {
                const days = daysRemaining(warranty.endDate);
                const isExpiringSoon = warranty.status === "active" && days <= 30 && days > 0;
                return (
                  <motion.div
                    key={warranty.id}
                    initial={reducedMotion ? false : { opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: reducedMotion ? 0 : 0.2 }}
                    className={`border-0 border-s-4 p-4 transition-colors hover:bg-[var(--milon-hover)] ${
                      isExpiringSoon ? "border-s-[var(--milon-warning)]" : "border-s-transparent"
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          warranty.status === "active" ? "bg-primary/10" : "bg-muted"
                        }`}>
                          <Smartphone className={`w-5 h-5 ${warranty.status === "active" ? "text-primary" : "text-muted-foreground"}`} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <button type="button" onClick={() => setSelectedWarranty(warranty)} aria-label={text(uiCopy`عرض تفاصيل ضمان ${warranty.warrantyNumber} للجهاز ${warranty.deviceName}`, `View warranty ${warranty.warrantyNumber} details for ${warranty.deviceName}`)} className="min-h-11 rounded-lg text-start text-base font-semibold break-words hover:text-[var(--milon-action)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)]"><bdi>{warranty.deviceName}</bdi></button>
                            <StatusBadge status={warranty.status} />
                            {isExpiringSoon && (
                              <Badge variant="outline" className="milon-v8-status--warning text-sm">
                                {text(uiCopy`تنتهي خلال ${days} يوم`, `Expires in ${days} days`)}</Badge>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 mt-1 text-sm text-muted-foreground">
                            <span className="flex items-center gap-1">
                              <User className="w-3 h-3" />
                              <bdi>{warranty.customerName}</bdi>
                            </span>
                            {warranty.deviceImei && (
                              <bdi dir="ltr" className="font-mono break-all">{warranty.deviceImei}</bdi>
                            )}
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3 h-3" />
                              <bdi dir="ltr">{warranty.startDate} → {warranty.endDate}</bdi>
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="text-start shrink-0">
                        <p className="text-sm text-muted-foreground"><bdi>{warranty.warrantyNumber}</bdi></p>
                        <p className="text-[0.75rem] text-muted-foreground mt-0.5">
                          {warrantyTypeLabels[warranty.warrantyType as WarrantyType] || warranty.warrantyType}
                        </p>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
            )}
          </CounterPanel>
        </TabsContent>

        {/* ==================== CLAIMS TAB ==================== */}
        <TabsContent value="claims" className="mt-0">
          <CounterPanel title={text("سجل المطالبات", "Claim record")} className="overflow-hidden">
            {claimsLoading || claimsError ? <QueryState loading={claimsLoading} error={claimsError} onRetry={refetchClaims} /> : claims.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <Wrench className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p className="text-sm">{text("لا توجد مطالبات", "No claims")}</p>
            </div>
          ) : (
            <div className="counter-table-wrap divide-y divide-[var(--milon-line)]">
              {claims.map((claim: any) => (
                <motion.div
                  key={claim.id}
                  initial={reducedMotion ? false : { opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: reducedMotion ? 0 : 0.2 }}
                  className="border-0 p-4 transition-colors hover:bg-[var(--milon-hover)]"
                >
                  <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <bdi className="font-semibold text-base">{claim.claimNumber}</bdi>
                        <StatusBadge status={claim.status} />
                        <StatusBadge status={claim.decision} />
                      </div>
                      <p dir="auto" className="text-base text-foreground mt-2 whitespace-pre-wrap break-words">{claim.problemDescription}</p>
                      <div className="flex flex-wrap items-center gap-3 mt-1.5 text-sm text-muted-foreground">
                        <bdi>{claim.warranty?.customerName || "—"}</bdi>
                        <bdi>{claim.warranty?.deviceName || "—"}</bdi>
                        <Badge variant="outline" className="text-[0.75rem]">
                          {problemCategoryLabels[claim.problemCategory as ProblemCategory] || claim.problemCategory}
                        </Badge>
                        <bdi dir="ltr">{claim.claimDate}</bdi>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 xl:max-w-md" aria-busy={updateClaimMutation.isPending || syncMaintenanceMutation.isPending}>
                      {((updateClaimMutation.isPending && updateClaimMutation.variables?.id === claim.id) || (syncMaintenanceMutation.isPending && syncMaintenanceMutation.variables?.claimId === claim.id)) && <p role="status" className="w-full milon-v8-muted">{text("جارٍ تحديث المطالبة...", "Updating claim...")}</p>}
                      {claim.status === "open" && canUpdateClaim && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={updateClaimMutation.isPending || syncMaintenanceMutation.isPending}
                          className="counter-action-secondary h-11 text-sm"
                          onClick={() => runAuthorizedWarrantyAction("updateClaim", () => {
                            updateClaimMutation.mutate({
                              id: claim.id,
                              status: "in_progress",
                            });
                          })}
                        >
                          {text("بدء العمل", "Start work")}</Button>
                      )}
                      {/* Show maintenance link if claim has linked maintenance */}
                      {claim.maintenanceId && permissions.maintenanceView && (
                        <Button asChild size="sm" variant="outline" className="counter-action-secondary h-11 text-sm">
                          <Link href={warrantyRepairHref(claim.maintenanceId, claim.id)}>
                            <Wrench className="w-3 h-3 me-1" />
                            {text("عرض الصيانة", "View maintenance")}
                          </Link>
                        </Button>
                      )}
                      {/* Sync button for claims with maintenance that aren't resolved yet */}
                      {claim.maintenanceId && claim.status !== "resolved" && claim.status !== "closed" && canSyncMaintenanceStatus && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={updateClaimMutation.isPending || syncMaintenanceMutation.isPending}
                          className="counter-action-secondary h-11 text-sm"
                          onClick={() => runAuthorizedWarrantyAction("syncMaintenanceStatus", () => syncMaintenanceMutation.mutate({ claimId: claim.id }))}
                        >
                          {text("مزامنة الحالة", "Sync status")}</Button>
                      )}
                      {claim.decision === "approved" && claim.status === "in_progress" && canResolveClaim && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={updateClaimMutation.isPending || syncMaintenanceMutation.isPending || resolveClaimMutation.isPending}
                          className="h-11 rounded-xl border-[#e2c1aa] text-sm text-[#8e451c] hover:bg-[#fdf6f0]"
                          onClick={() => runAuthorizedWarrantyAction("resolveClaim", () => {
                            setResolutionTarget(claim);
                            setResolutionForm({ resolution: "replaced", inventoryId: "", refundAmount: 0, refundPaymentMethod: "cash", refundReference: "", resolutionNotes: "", resolutionEvidence: "" });
                          })}
                        >
                          {text("حل بالاستبدال/الاسترداد", "Resolve by replacement/refund")}</Button>
                      )}
                      {/* Approve/Reject buttons only for claims without maintenance link */}
                      {(claim.status === "open" || claim.status === "in_progress") && !claim.maintenanceId && canUpdateClaim && (
                        <>
                          <Button
                            size="sm"
                            disabled={updateClaimMutation.isPending || syncMaintenanceMutation.isPending}
                            className="counter-action-primary min-h-12 text-sm"
                            onClick={() => runAuthorizedWarrantyAction("updateClaim", () => setDecisionTarget({ claim, decision: "approved" }))}
                          >
                            <Wrench className="w-3 h-3 me-1" />
                            {text("موافقة → صيانة", "Approve → maintenance")}</Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={updateClaimMutation.isPending || syncMaintenanceMutation.isPending}
                            className="h-11 rounded-xl text-sm"
                            onClick={() => runAuthorizedWarrantyAction("updateClaim", () => setDecisionTarget({ claim, decision: "rejected" }))}
                          >
                            {text("رفض", "Reject")}</Button>
                        </>
                      )}
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
            )}
          </CounterPanel>
        </TabsContent>

        {/* ==================== EXPIRING SOON TAB ==================== */}
        <TabsContent value="expiring" className="mt-0">
          <CounterPanel title={text("ضمانات تحتاج متابعة", "Warranties to follow up")} className="overflow-hidden">
            {expiringLoading || expiringError ? <QueryState loading={expiringLoading} error={expiringError} onRetry={refetchExpiring} /> : expiringSoon.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <CheckCircle2 className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p className="text-sm">{text("لا توجد ضمانات تنتهي قريباً", "No warranties expiring soon")}</p>
            </div>
          ) : (
            <div className="counter-table-wrap divide-y divide-[var(--milon-line)]">
              {expiringSoon.map((warranty: any) => {
                const days = daysRemaining(warranty.endDate);
                return (
                  <motion.div
                    key={warranty.id}
                    initial={reducedMotion ? false : { opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: reducedMotion ? 0 : 0.2 }}
                    className="border-0 border-s-4 border-s-[var(--milon-warning)] p-4 transition-colors hover:bg-[var(--milon-hover)]"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[#f8ede4] flex items-center justify-center">
                          <AlertTriangle className="w-5 h-5 text-[#b65422]" />
                        </div>
                        <div className="min-w-0">
                          <button type="button" onClick={() => setSelectedWarranty(warranty)} aria-label={text(uiCopy`عرض تفاصيل ضمان ${warranty.warrantyNumber} للجهاز ${warranty.deviceName}`, `View warranty ${warranty.warrantyNumber} details for ${warranty.deviceName}`)} className="min-h-11 rounded-lg text-start text-base font-semibold break-words hover:text-[var(--milon-action)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)]"><bdi>{warranty.deviceName}</bdi></button>
                          <p className="text-sm text-muted-foreground break-words"><bdi>{warranty.customerName}</bdi> • <bdi dir="ltr">{warranty.customerPhone || "—"}</bdi></p>
                        </div>
                      </div>
                      <div className="text-start">
                        <p className="text-sm font-bold text-[var(--milon-warning)]">{days} {text("يوم", "days")}</p>
                        <p className="text-[0.75rem] text-muted-foreground">{text("تنتهي:", "Expires:")}{warranty.endDate}</p>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
            )}
          </CounterPanel>
        </TabsContent>
        {/* ==================== COST REPORT TAB ==================== */}
        <TabsContent value="costReport" className="mt-0">
          <CounterPanel title={text("تقرير تكاليف الضمان", "Warranty cost report")} className="overflow-hidden">
            {costLoading || costError || !costReport ? <QueryState loading={costLoading} error={costError} onRetry={refetchCosts} /> : (
            <div className="space-y-6">
              {/* Summary Cards */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="counter-summary block p-4">
                  <p className="text-xs text-muted-foreground">{text("إجمالي التكاليف", "Total costs")}</p>
                  <p dir="ltr" className="counter-num text-xl font-bold text-foreground">{(costReport.totals.totalCost || 0).toLocaleString("en-US")} <span className="text-xs font-normal text-muted-foreground">IQD</span></p>
                </div>
                <div className="counter-summary block p-4">
                  <p className="text-xs text-muted-foreground">{text("قطع الغيار", "Parts")}</p>
                  <p dir="ltr" className="counter-num milon-v8-number text-xl font-bold text-foreground">{(costReport.totals.partsCost || 0).toLocaleString("en-US")} <span className="text-xs font-normal text-muted-foreground">IQD</span></p>
                </div>
                <div className="counter-summary block p-4">
                  <p className="text-xs text-muted-foreground">{text("العمالة", "Labor")}</p>
                  <p dir="ltr" className="counter-num milon-v8-number text-xl font-bold text-foreground">{(costReport.totals.laborCost || 0).toLocaleString("en-US")} <span className="text-xs font-normal text-muted-foreground">IQD</span></p>
                </div>
                <div className="counter-summary block p-4">
                  <p className="text-xs text-muted-foreground">{text("متوسط التكلفة/مطالبة", "Average cost per claim")}</p>
                  <p dir="ltr" className="counter-num milon-v8-number text-xl font-bold text-foreground">{(costReport.totals.avgCostPerClaim || 0).toLocaleString("en-US")} <span className="text-xs font-normal text-muted-foreground">IQD</span></p>
                </div>
              </div>

              <p className="text-sm text-muted-foreground">{text("التكاليف بحسب شهر الحل؛ أعداد المطالبات بحسب شهر فتحها. كلفة الصيانة السابقة منفصلة عن كلفة الحل النهائي.", "Costs follow resolution month; claim counts follow opening month. Prior repair cost is separate from the final remedy.")} <bdi dir="ltr">{Number(costReport.totals.priorMaintenanceCost || 0).toLocaleString("en-US")} IQD</bdi></p>

              {/* Monthly Chart */}
              <div className="border border-border bg-card p-5 rounded-xl">
                <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{text("التكاليف الشهرية (12 شهر)", "Monthly costs (12 months)")}</h3>
                <div className="h-64">
                  {costReport.monthlyData.some((m: any) => m.totalCost > 0) ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={costReport.monthlyData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                        <XAxis dataKey="month" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                        <Tooltip
                          contentStyle={{ backgroundColor: "var(--card)", border: "1px solid var(--border)", borderRadius: "3px", fontSize: "12px" }}
                          labelStyle={{ color: "var(--foreground)", fontWeight: 600 }}
                        />
                        <Bar dataKey="partsCost" name={text("قطع غيار", "Parts")} stackId="cost" fill="#112b4f" radius={[0, 0, 0, 0]} />
                        <Bar dataKey="laborCost" name={text("عمالة", "Labor")} stackId="cost" fill="#b65422" radius={[0, 0, 0, 0]} />
                        <Bar dataKey="directCost" name={text("استرداد/استبدال", "Refund/replacement")} stackId="cost" fill="#476d60" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-full flex items-center justify-center text-muted-foreground text-sm">
                      {text("لا توجد تكاليف مسجلة بعد", "No costs recorded yet")}</div>
                  )}
                </div>
              </div>

              {/* Category Breakdown */}
              <div className="border border-border bg-card p-5 rounded-xl">
                <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{text("التكاليف حسب نوع المشكلة", "Costs by issue category")}</h3>
                {Object.keys(costReport.categoryBreakdown).length > 0 ? (
                  <div className="space-y-2">
                    {Object.entries(costReport.categoryBreakdown).sort((a: any, b: any) => b[1].totalCost - a[1].totalCost).map(([category, data]: [string, any]) => (
                      <div key={category} className="flex items-center justify-between border border-[var(--milon-line)] bg-[var(--milon-surface)] p-3 rounded-xl">
                        <div className="flex items-center gap-3">
                          <span className="text-sm font-medium">{problemCategoryLabels[category as ProblemCategory] || category}</span>
                          <Badge variant="outline" className="text-[0.75rem]">{data.count} {text("مطالبة", "claims")}</Badge>
                        </div>
                        <span className="text-sm font-bold"><bdi dir="ltr">{data.totalCost.toLocaleString("en-US")} IQD</bdi></span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-8">{text("لا توجد بيانات", "No data")}</p>
                )}
              </div>

              {/* Monthly Table */}
              <div className="border border-border bg-card p-5 rounded-xl">
                <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{text("تفاصيل شهرية", "Monthly details")}</h3>
                <div className="counter-table-wrap milon-v8-scroll" role="region" tabIndex={0} aria-label={text("تفاصيل شهرية؛ مرر أفقياً لمزيد من الأعمدة", "Monthly details; scroll horizontally for more columns")}>
                  <table className="w-full min-w-[640px] text-base">
                    <caption className="sr-only">{text("تفاصيل تكاليف الضمان الشهرية؛ جميع المبالغ IQD", "Monthly warranty costs; all amounts in IQD")}</caption>
                    <thead>
                      <tr className="border-b border-border">
                        <th scope="col" className="text-start py-2 px-3 text-muted-foreground font-medium">{text("الشهر", "Month")}</th>
                        <th scope="col" className="text-start py-2 px-3 text-muted-foreground font-medium">{text("المطالبات", "Claims")}</th>
                        <th scope="col" className="text-start py-2 px-3 text-muted-foreground font-medium">{text("مقبولة", "Approved")}</th>
                        <th scope="col" className="text-start py-2 px-3 text-muted-foreground font-medium">{text("قطع غيار", "Parts")}</th>
                        <th scope="col" className="text-start py-2 px-3 text-muted-foreground font-medium">{text("عمالة", "Labor")}</th>
                        <th scope="col" className="text-start py-2 px-3 text-muted-foreground font-medium">{text("استرداد/استبدال", "Refund/replacement")}</th>
                        <th scope="col" className="text-start py-2 px-3 text-muted-foreground font-medium">{text("الإجمالي", "Total")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {costReport.monthlyData.map((m: any, i: number) => (
                        <tr key={i} className="border-b border-[var(--milon-line)] hover:bg-[var(--milon-hover)]">
                          <td className="counter-num py-2.5 px-3 font-medium">{m.month} {m.year}</td>
                          <td className="counter-num py-2.5 px-3">{m.claimsCount}</td>
                          <td className="counter-num py-2.5 px-3 text-foreground">{m.approvedCount}</td>
                          <td className="counter-num py-2.5 px-3 text-foreground">{m.partsCost.toLocaleString("en-US")}</td>
                          <td className="counter-num py-2.5 px-3 text-foreground">{m.laborCost.toLocaleString("en-US")}</td>
                          <td className="counter-num py-2.5 px-3">{Number(m.directCost || 0).toLocaleString("en-US")}</td>
                          <td className="counter-num py-2.5 px-3 font-bold">{m.totalCost.toLocaleString("en-US")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
            )}
          </CounterPanel>
        </TabsContent>

        {/* ==================== PROBLEMATIC DEVICES TAB ==================== */}
        <TabsContent value="problematic" className="mt-0">
          <CounterPanel title={text("الأجهزة الأكثر تكراراً في المطالبات", "Devices with recurring claims")} className="overflow-hidden">
            {devicesLoading || devicesError ? <QueryState loading={devicesLoading} error={devicesError} onRetry={refetchDevices} /> : problematicDevices.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <CheckCircle2 className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p className="text-sm">{text("لا توجد أجهزة بمشاكل متكررة", "No devices with recurring issues")}</p>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground mb-4">{text("الأجهزة التي تعود بأكثر مطالبات ضمان - فكّر في تجنب شرائها مستقبلاً", "Devices with the most warranty claims — consider this record when making future purchases")}</p>
              {problematicDevices.map((device: any, idx: number) => (
                <motion.div
                  key={idx}
                  initial={reducedMotion ? false : { opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={reducedMotion ? { duration: 0 } : { delay: idx * 0.03 }}
                  className="counter-summary block p-4"
                >
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-xl flex items-center justify-center text-sm font-bold ${
                        idx === 0 ? "bg-red-500/10 text-red-500" : idx === 1 ? "bg-[#f8ede4] text-[#b65422]" : idx === 2 ? "bg-[#f8ede4] text-[#b65422]" : "bg-muted text-muted-foreground"
                      }`}>
                        #{idx + 1}
                      </div>
                      <div>
                        <p className="font-semibold text-sm">{device.deviceName}</p>
                        <p className="text-xs text-muted-foreground">{device.deviceModel || "—"}</p>
                      </div>
                    </div>
                    <div className="text-start">
                      <p className="text-sm font-bold text-red-500">{device.claimsCount} {text("مطالبة", "claims")}</p>
                      <p className="text-[0.75rem] text-muted-foreground">{device.approvedCount} {text("مقبولة", "Approved")}</p>
                    </div>
                  </div>
                  {/* Problem categories */}
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(device.categories).sort((a: any, b: any) => b[1] - a[1]).map(([cat, count]: [string, any]) => (
                      <Badge key={cat} variant="outline" className="text-[0.75rem] bg-muted/50">
                        {problemCategoryLabels[cat as ProblemCategory] || cat}: {count}
                      </Badge>
                    ))}
                  </div>
                  {device.totalCost > 0 && (
                    <p className="text-xs text-muted-foreground mt-2">{text("إجمالي التكلفة:", "Total cost:")}<span className="font-medium text-foreground">{device.totalCost.toLocaleString("en-US")} IQD</span></p>
                  )}
                </motion.div>
              ))}
            </div>
            )}
          </CounterPanel>
        </TabsContent>
      </Tabs></>}

      <WarrantyDialogs
        uiCopy={uiCopy} text={text} isRtl={isRtl} permissions={permissions}
        selectedWarranty={selectedWarranty} setSelectedWarranty={setSelectedWarranty} onDismiss={onDismiss}
        warrantyTypeLabels={warrantyTypeLabels} durationOptions={durationOptions}
        canCreateWarranty={canCreateWarranty} canCreateClaim={canCreateClaim}
        canExtendWarranty={canExtendWarranty} canVoidWarranty={canVoidWarranty}
        refetchWarranties={refetchWarranties} replacementInventory={replacementInventory}
        {...dialogState} {...workflow}
      />
    </CounterPage>
    </div>
  );
}
