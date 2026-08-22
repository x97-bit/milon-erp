import { formatDate } from "@/lib/formatDate";
/**
 * Warranties Page (الضمان)
 * Professional warranty management with tracking, claims, and search
 */
import { useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ShieldCheck,
  Search,
  Plus,
  AlertTriangle,
  Clock,
  CheckCircle2,
  XCircle,
  Eye,
  FileText,
  Phone,
  Smartphone,
  Calendar,
  User,
  Filter,
  ChevronLeft,
  Wrench,
  ArrowLeft,
  BarChart3,
  TrendingDown,
  Download,
  CalendarPlus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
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
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { WarrantyCard } from "@/components/WarrantyCard";
import { SearchableSelect } from "@/components/SearchableSelect";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, PieChart, Pie, Legend } from "recharts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// ============ TYPES ============
type WarrantyType = "comprehensive" | "screen" | "battery" | "software" | "custom";
type WarrantyStatus = "active" | "expired" | "voided" | "claimed";
type ClaimDecision = "pending" | "approved" | "rejected" | "partial";
type ClaimStatus = "open" | "in_progress" | "resolved" | "closed";
type ProblemCategory = "screen" | "battery" | "charging" | "software" | "speaker" | "microphone" | "camera" | "buttons" | "network" | "other";

// ============ CONSTANTS ============
const WARRANTY_TYPE_LABELS: Record<WarrantyType, string> = {
  comprehensive: "شاملة",
  screen: "شاشة فقط",
  battery: "بطارية فقط",
  software: "سوفتوير",
  custom: "مخصصة",
};

const WARRANTY_STATUS_LABELS: Record<WarrantyStatus, string> = {
  active: "سارية",
  expired: "منتهية",
  voided: "ملغاة",
  claimed: "مستخدمة",
};

const CLAIM_DECISION_LABELS: Record<ClaimDecision, string> = {
  pending: "قيد المراجعة",
  approved: "مقبولة",
  rejected: "مرفوضة",
  partial: "جزئية",
};

const CLAIM_STATUS_LABELS: Record<ClaimStatus, string> = {
  open: "مفتوحة",
  in_progress: "قيد التنفيذ",
  resolved: "تم الحل",
  closed: "مغلقة",
};

const PROBLEM_CATEGORY_LABELS: Record<ProblemCategory, string> = {
  screen: "شاشة",
  battery: "بطارية",
  charging: "شحن",
  software: "سوفتوير",
  speaker: "سماعة",
  microphone: "مايكروفون",
  camera: "كاميرا",
  buttons: "أزرار",
  network: "شبكة",
  other: "أخرى",
};

const DURATION_OPTIONS = [
  { value: 7, label: "أسبوع" },
  { value: 14, label: "أسبوعين" },
  { value: 20, label: "20 يوم" },
  { value: 30, label: "شهر" },
  { value: 60, label: "شهرين" },
  { value: 90, label: "3 أشهر" },
  { value: 180, label: "6 أشهر" },
  { value: 365, label: "سنة" },
];

// ============ HELPER: Days remaining ============
function daysRemaining(endDate: string): number {
  const end = new Date(endDate);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);
  return Math.ceil((end.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

// ============ STAT CARD COMPONENT ============
function StatCard({ title, value, icon: Icon, color }: { title: string; value: number | string; icon: any; color: string }) {
  // Map color to gradient
  const gradientMap: Record<string, string> = {
    "bg-primary/10 text-primary": "bg-primary",
    "bg-amber-500/10 text-amber-500": "bg-amber-500",
    "bg-red-500/10 text-red-500": "bg-gradient-to-br from-amber-700 to-amber-900",
    "bg-primary/50/10 text-primary": "bg-primary",
  };
  const gradient = gradientMap[color] || "bg-primary";

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className={`${gradient} text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all`}
    >
      <div className="flex items-center gap-3 mb-3">
        <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
          <Icon className="w-5 h-5" strokeWidth={1.75} />
        </div>
        <p className="text-sm opacity-90 font-medium">{title}</p>
      </div>
      <div className="bg-white/10 rounded-lg p-2.5">
        <p className="text-2xl font-bold">{value}</p>
      </div>
    </motion.div>
  );
}

// ============ WARRANTY STATUS BADGE ============
function StatusBadge({ status }: { status: string }) {
  const config: Record<string, { class: string; label: string }> = {
    active: { class: "bg-primary/10 text-primary border-primary/20", label: "سارية" },
    expired: { class: "bg-red-500/10 text-red-500 border-red-500/20", label: "منتهية" },
    voided: { class: "bg-gray-500/10 text-gray-500 border-gray-500/20", label: "ملغاة" },
    claimed: { class: "bg-amber-500/10 text-amber-500 border-amber-500/20", label: "مستخدمة" },
    open: { class: "bg-primary/10 text-primary border-primary/20", label: "مفتوحة" },
    in_progress: { class: "bg-amber-500/10 text-amber-500 border-amber-500/20", label: "قيد التنفيذ" },
    resolved: { class: "bg-primary/10 text-primary border-primary/20", label: "تم الحل" },
    closed: { class: "bg-gray-500/10 text-gray-500 border-gray-500/20", label: "مغلقة" },
    pending: { class: "bg-yellow-500/10 text-yellow-500 border-yellow-500/20", label: "قيد المراجعة" },
    approved: { class: "bg-primary/10 text-primary border-primary/20", label: "مقبولة" },
    rejected: { class: "bg-red-500/10 text-red-500 border-red-500/20", label: "مرفوضة" },
    partial: { class: "bg-amber-500/10 text-amber-500 border-amber-500/20", label: "جزئية" },
  };
  const c = config[status] || { class: "bg-gray-500/10 text-gray-500", label: status };
  return <Badge variant="outline" className={`${c.class} text-[11px] font-medium border`}>{c.label}</Badge>;
}

// ============ MAIN COMPONENT ============
export default function Warranties() {
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selectedWarranty, setSelectedWarranty] = useState<any>(null);
  const [showCreateClaim, setShowCreateClaim] = useState(false);
  const [showCreateWarranty, setShowCreateWarranty] = useState(false);
  const [activeTab, setActiveTab] = useState("warranties");

  // ============ DATA FETCHING ============
  const { data: warranties = [], isLoading, refetch: refetchWarranties } = trpc.warranties.list.useQuery();
  const { data: stats } = trpc.warranties.stats.useQuery();
  const { data: expiringSoon = [] } = trpc.warranties.expiringSoon.useQuery();
  const { data: claims = [], refetch: refetchClaims } = trpc.warranties.listClaims.useQuery();
  const { data: costReport } = trpc.warranties.costReport.useQuery({ months: 12 });
  const { data: problematicDevices = [] } = trpc.warranties.problematicDevices.useQuery();
  const utils = trpc.useUtils();

  // Extension state
  const [showExtendDialog, setShowExtendDialog] = useState(false);
  const [extendDays, setExtendDays] = useState(30);
  const [extendReason, setExtendReason] = useState("");
  const extendMutation = trpc.warranties.extend.useMutation({
    onSuccess: (data) => {
      toast.success(`\u062a\u0645 \u062a\u0645\u062f\u064a\u062f \u0627\u0644\u0643\u0641\u0627\u0644\u0629 \u062d\u062a\u0649 ${data.newEndDate}`);
      refetchWarranties();
      utils.warranties.stats.invalidate();
      setShowExtendDialog(false);
      setSelectedWarranty(null);
    },
    onError: (err) => toast.error(err.message),
  });

  // ============ MUTATIONS ============
  const createWarrantyMutation = trpc.warranties.create.useMutation({
    onSuccess: () => {
      toast.success("تم إنشاء الضمان بنجاح");
      refetchWarranties();
      utils.warranties.stats.invalidate();
      setShowCreateWarranty(false);
    },
    onError: (err) => toast.error(err.message),
  });

  const voidWarrantyMutation = trpc.warranties.void.useMutation({
    onSuccess: () => {
      toast.success("تم إلغاء الضمان");
      refetchWarranties();
      utils.warranties.stats.invalidate();
      setSelectedWarranty(null);
    },
    onError: (err) => toast.error(err.message),
  });

  const createClaimMutation = trpc.warranties.createClaim.useMutation({
    onSuccess: (data) => {
      toast.success(`تم تسجيل المطالبة: ${data.claimNumber}`);
      refetchClaims();
      refetchWarranties();
      setShowCreateClaim(false);
    },
    onError: (err) => toast.error(err.message),
  });

  const updateClaimMutation = trpc.warranties.updateClaim.useMutation({
    onSuccess: (data) => {
      if (data.maintenanceId) {
        toast.success("تم الموافقة وإنشاء طلب صيانة تلقائياً");
      } else {
        toast.success("تم تحديث المطالبة");
      }
      refetchClaims();
      refetchWarranties();
    },
    onError: (err) => toast.error(err.message),
  });

  const syncMaintenanceMutation = trpc.warranties.syncMaintenanceStatus.useMutation({
    onSuccess: (data) => {
      if (data.synced) {
        toast.success(`تم مزامنة الحالة: ${data.newStatus === "resolved" ? "تم الإصلاح" : "قيد العمل"}`);
        refetchClaims();
      } else {
        toast.info("لا يوجد تحديث جديد من الصيانة");
      }
    },
    onError: (err) => toast.error(err.message),
  });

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
    a.download = `warranties-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("تم تصدير الضمان ك CSV");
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

    doc.save(`warranties-${new Date().toISOString().split("T")[0]}.pdf`);
    toast.success("تم تصدير الضمان ك PDF");
  };

  // ============ RENDER ============
  return (
    <>
      <div className="page-header flex items-center justify-between">
        <div>
          <h1 className="page-title">الضمان</h1>
          <p className="page-subtitle">إدارة ضمانات الأجهزة المباعة ومطالبات الضمان</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="h-9 rounded-xl gap-2 text-xs">
              <Download className="w-3.5 h-3.5" />
              تصدير
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="rounded-xl">
            <DropdownMenuItem onClick={exportWarrantiesToCSV} className="cursor-pointer gap-2">
              <FileText className="w-4 h-4 text-green-500" />
              تصدير CSV
            </DropdownMenuItem>
            <DropdownMenuItem onClick={exportWarrantiesToPDF} className="cursor-pointer gap-2">
              <FileText className="w-4 h-4 text-red-500" />
              تصدير PDF
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
        <StatCard title="إجمالي الضمان" value={stats?.total || 0} icon={ShieldCheck} color="bg-primary/10 text-primary" />
        <StatCard title="سارية" value={stats?.active || 0} icon={CheckCircle2} color="bg-primary/10 text-primary" />
        <StatCard title="تنتهي قريباً" value={stats?.expiringSoon || 0} icon={AlertTriangle} color="bg-amber-500/10 text-amber-500" />
        <StatCard title="منتهية" value={stats?.expired || 0} icon={Clock} color="bg-red-500/10 text-red-500" />
        <StatCard title="مطالبات مفتوحة" value={stats?.openClaims || 0} icon={Wrench} color="bg-primary/50/10 text-primary" />
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="w-full max-w-lg mb-6 bg-secondary/80 p-1 rounded-xl h-12">
          <TabsTrigger
            value="warranties"
            className="flex-1 rounded-lg data-[state=active]:bg-card data-[state=active]:shadow-sm text-sm font-medium h-10"
          >
            <ShieldCheck className="w-4 h-4 ml-2" />
            الضمان
          </TabsTrigger>
          <TabsTrigger
            value="claims"
            className="flex-1 rounded-lg data-[state=active]:bg-card data-[state=active]:shadow-sm text-sm font-medium h-10"
          >
            <Wrench className="w-4 h-4 ml-2" />
            المطالبات
          </TabsTrigger>
          <TabsTrigger
            value="expiring"
            className="flex-1 rounded-lg data-[state=active]:bg-card data-[state=active]:shadow-sm text-sm font-medium h-10"
          >
            <AlertTriangle className="w-4 h-4 ml-2" />
            تنتهي قريباً
          </TabsTrigger>
          <TabsTrigger
            value="costReport"
            className="flex-1 rounded-lg data-[state=active]:bg-card data-[state=active]:shadow-sm text-sm font-medium h-10"
          >
            <BarChart3 className="w-4 h-4 ml-2" />
            التكاليف
          </TabsTrigger>
          <TabsTrigger
            value="problematic"
            className="flex-1 rounded-lg data-[state=active]:bg-card data-[state=active]:shadow-sm text-sm font-medium h-10"
          >
            <TrendingDown className="w-4 h-4 ml-2" />
            الأكثر مشاكل
          </TabsTrigger>
        </TabsList>

        {/* ==================== WARRANTIES TAB ==================== */}
        <TabsContent value="warranties">
          {/* Search + Actions */}
          <div className="flex flex-col sm:flex-row gap-3 mb-5">
            <div className="relative flex-1">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="بحث بالاسم، IMEI، رقم الهاتف، رقم الضمان..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pr-10 h-10 rounded-xl bg-card border-border/50"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-[140px] h-10 rounded-xl bg-card border-border/50">
                <SelectValue placeholder="الحالة" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">الكل</SelectItem>
                <SelectItem value="active">سارية</SelectItem>
                <SelectItem value="expired">منتهية</SelectItem>
                <SelectItem value="voided">ملغاة</SelectItem>
                <SelectItem value="claimed">مستخدمة</SelectItem>
              </SelectContent>
            </Select>
            <Button
              onClick={() => setShowCreateWarranty(true)}
              className="h-10 rounded-xl bg-primary hover:bg-primary/90 text-white gap-2"
            >
              <Plus className="w-4 h-4" />
              ضمان جديد
            </Button>
          </div>

          {/* Warranties List */}
          {isLoading ? (
            <div className="flex items-center justify-center py-20">
              <div className="w-6 h-6 border-2 border-primary/20 border-t-primary rounded-full animate-spin" />
            </div>
          ) : filteredWarranties.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <ShieldCheck className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p className="text-sm">لا توجد ضمانات</p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredWarranties.map((warranty: any) => {
                const days = daysRemaining(warranty.endDate);
                const isExpiringSoon = warranty.status === "active" && days <= 30 && days > 0;
                return (
                  <motion.div
                    key={warranty.id}
                    initial={{ opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    className={`bg-card rounded-xl border p-4 cursor-pointer transition-all hover:shadow-md ${
                      isExpiringSoon ? "border-amber-500/30" : "border-border/50"
                    }`}
                    onClick={() => setSelectedWarranty(warranty)}
                  >
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          warranty.status === "active" ? "bg-primary/10" : "bg-muted"
                        }`}>
                          <Smartphone className={`w-5 h-5 ${warranty.status === "active" ? "text-primary" : "text-muted-foreground"}`} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-sm text-foreground truncate">{warranty.deviceName}</span>
                            <StatusBadge status={warranty.status} />
                            {isExpiringSoon && (
                              <Badge variant="outline" className="bg-amber-500/10 text-amber-500 border-amber-500/20 text-[10px]">
                                تنتهي خلال {days} يوم
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
                            <span className="flex items-center gap-1">
                              <User className="w-3 h-3" />
                              {warranty.customerName}
                            </span>
                            {warranty.deviceImei && (
                              <span className="font-mono text-[11px]">{warranty.deviceImei}</span>
                            )}
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3 h-3" />
                              {warranty.startDate} → {warranty.endDate}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="text-left shrink-0">
                        <p className="text-[11px] text-muted-foreground">{warranty.warrantyNumber}</p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                          {WARRANTY_TYPE_LABELS[warranty.warrantyType as WarrantyType] || warranty.warrantyType}
                        </p>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* ==================== CLAIMS TAB ==================== */}
        <TabsContent value="claims">
          {claims.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <Wrench className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p className="text-sm">لا توجد مطالبات</p>
            </div>
          ) : (
            <div className="space-y-2">
              {claims.map((claim: any) => (
                <motion.div
                  key={claim.id}
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="bg-card rounded-xl border border-border/50 p-4"
                >
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm">{claim.claimNumber}</span>
                        <StatusBadge status={claim.status} />
                        <StatusBadge status={claim.decision} />
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 line-clamp-1">{claim.problemDescription}</p>
                      <div className="flex items-center gap-3 mt-1.5 text-xs text-muted-foreground">
                        <span>{claim.warranty?.customerName || "—"}</span>
                        <span>{claim.warranty?.deviceName || "—"}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {PROBLEM_CATEGORY_LABELS[claim.problemCategory as ProblemCategory] || claim.problemCategory}
                        </Badge>
                        <span>{claim.claimDate}</span>
                      </div>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      {claim.status === "open" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs rounded-lg"
                          onClick={() => {
                            updateClaimMutation.mutate({
                              id: claim.id,
                              status: "in_progress",
                            });
                          }}
                        >
                          بدء العمل
                        </Button>
                      )}
                      {/* Show maintenance link if claim has linked maintenance */}
                      {claim.maintenanceId && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs rounded-lg border-primary/30 text-primary hover:bg-primary/10"
                          onClick={() => {
                            window.location.href = `/maintenance?id=${claim.maintenanceId}`;
                          }}
                        >
                          <Wrench className="w-3 h-3 ml-1" />
                          عرض الصيانة
                        </Button>
                      )}
                      {/* Sync button for claims with maintenance that aren't resolved yet */}
                      {claim.maintenanceId && claim.status !== "resolved" && claim.status !== "closed" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs rounded-lg border-teal-500/30 text-primary hover:bg-primary/50/10"
                          onClick={() => {
                            syncMaintenanceMutation.mutate({ claimId: claim.id });
                          }}
                        >
                          مزامنة الحالة
                        </Button>
                      )}
                      {/* Approve/Reject buttons only for claims without maintenance link */}
                      {(claim.status === "open" || claim.status === "in_progress") && !claim.maintenanceId && (
                        <>
                          <Button
                            size="sm"
                            className="h-8 text-xs rounded-lg bg-primary hover:bg-primary/90 text-white"
                            onClick={() => {
                              updateClaimMutation.mutate({
                                id: claim.id,
                                decision: "approved",
                              });
                            }}
                          >
                            <Wrench className="w-3 h-3 ml-1" />
                            موافقة → صيانة
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            className="h-8 text-xs rounded-lg"
                            onClick={() => {
                              updateClaimMutation.mutate({
                                id: claim.id,
                                decision: "rejected",
                                status: "closed",
                                decisionReason: "خارج نطاق الضمان",
                              });
                            }}
                          >
                            رفض
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* ==================== EXPIRING SOON TAB ==================== */}
        <TabsContent value="expiring">
          {expiringSoon.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <CheckCircle2 className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p className="text-sm">لا توجد ضمانات تنتهي قريباً</p>
            </div>
          ) : (
            <div className="space-y-2">
              {expiringSoon.map((warranty: any) => {
                const days = daysRemaining(warranty.endDate);
                return (
                  <motion.div
                    key={warranty.id}
                    initial={{ opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="bg-card rounded-xl border border-amber-500/30 p-4 cursor-pointer hover:shadow-md transition-all"
                    onClick={() => setSelectedWarranty(warranty)}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-amber-500/10 flex items-center justify-center">
                          <AlertTriangle className="w-5 h-5 text-amber-500" />
                        </div>
                        <div>
                          <p className="font-semibold text-sm">{warranty.deviceName}</p>
                          <p className="text-xs text-muted-foreground">{warranty.customerName} • {warranty.customerPhone || "—"}</p>
                        </div>
                      </div>
                      <div className="text-left">
                        <p className="text-sm font-bold text-amber-500">{days} يوم</p>
                        <p className="text-[11px] text-muted-foreground">تنتهي: {warranty.endDate}</p>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </TabsContent>
        {/* ==================== COST REPORT TAB ==================== */}
        <TabsContent value="costReport">
          {!costReport ? (
            <div className="text-center py-16 text-muted-foreground">
              <BarChart3 className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p className="text-sm">جاري تحميل التقرير...</p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Summary Cards */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-card rounded-xl border border-border/50 p-4">
                  <p className="text-xs text-muted-foreground">إجمالي التكاليف</p>
                  <p className="text-xl font-bold text-foreground">{(costReport.totals.totalCost || 0).toLocaleString()} <span className="text-xs font-normal text-muted-foreground">IQD</span></p>
                </div>
                <div className="bg-card rounded-xl border border-border/50 p-4">
                  <p className="text-xs text-muted-foreground">قطع الغيار</p>
                  <p className="text-xl font-bold text-primary">{(costReport.totals.partsCost || 0).toLocaleString()} <span className="text-xs font-normal text-muted-foreground">IQD</span></p>
                </div>
                <div className="bg-card rounded-xl border border-border/50 p-4">
                  <p className="text-xs text-muted-foreground">العمالة</p>
                  <p className="text-xl font-bold text-amber-500">{(costReport.totals.laborCost || 0).toLocaleString()} <span className="text-xs font-normal text-muted-foreground">IQD</span></p>
                </div>
                <div className="bg-card rounded-xl border border-border/50 p-4">
                  <p className="text-xs text-muted-foreground">متوسط التكلفة/مطالبة</p>
                  <p className="text-xl font-bold text-primary">{(costReport.totals.avgCostPerClaim || 0).toLocaleString()} <span className="text-xs font-normal text-muted-foreground">IQD</span></p>
                </div>
              </div>

              {/* Monthly Chart */}
              <div className="bg-card rounded-xl border border-border/50 p-5">
                <h3 className="text-[15px] font-semibold text-foreground mb-4">التكاليف الشهرية (12 شهر)</h3>
                <div className="h-64">
                  {costReport.monthlyData.some((m: any) => m.totalCost > 0) ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={costReport.monthlyData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis dataKey="month" tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} axisLine={false} tickLine={false} />
                        <Tooltip
                          contentStyle={{ backgroundColor: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "12px", fontSize: "12px" }}
                          labelStyle={{ color: "hsl(var(--foreground))", fontWeight: 600 }}
                        />
                        <Bar dataKey="partsCost" name="قطع غيار" stackId="cost" fill="#3b82f6" radius={[0, 0, 0, 0]} />
                        <Bar dataKey="laborCost" name="عمالة" stackId="cost" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-full flex items-center justify-center text-muted-foreground text-sm">
                      لا توجد تكاليف مسجلة بعد
                    </div>
                  )}
                </div>
              </div>

              {/* Category Breakdown */}
              <div className="bg-card rounded-xl border border-border/50 p-5">
                <h3 className="text-[15px] font-semibold text-foreground mb-4">التكاليف حسب نوع المشكلة</h3>
                {Object.keys(costReport.categoryBreakdown).length > 0 ? (
                  <div className="space-y-2">
                    {Object.entries(costReport.categoryBreakdown).sort((a: any, b: any) => b[1].totalCost - a[1].totalCost).map(([category, data]: [string, any]) => (
                      <div key={category} className="flex items-center justify-between p-3 bg-muted/30 rounded-lg">
                        <div className="flex items-center gap-3">
                          <span className="text-sm font-medium">{PROBLEM_CATEGORY_LABELS[category as ProblemCategory] || category}</span>
                          <Badge variant="outline" className="text-[10px]">{data.count} مطالبة</Badge>
                        </div>
                        <span className="text-sm font-bold">{data.totalCost.toLocaleString()} IQD</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-8">لا توجد بيانات</p>
                )}
              </div>

              {/* Monthly Table */}
              <div className="bg-card rounded-xl border border-border/50 p-5">
                <h3 className="text-[15px] font-semibold text-foreground mb-4">تفاصيل شهرية</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border/50">
                        <th className="text-right py-2 px-3 text-muted-foreground font-medium">الشهر</th>
                        <th className="text-right py-2 px-3 text-muted-foreground font-medium">المطالبات</th>
                        <th className="text-right py-2 px-3 text-muted-foreground font-medium">مقبولة</th>
                        <th className="text-right py-2 px-3 text-muted-foreground font-medium">قطع غيار</th>
                        <th className="text-right py-2 px-3 text-muted-foreground font-medium">عمالة</th>
                        <th className="text-right py-2 px-3 text-muted-foreground font-medium">الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody>
                      {costReport.monthlyData.map((m: any, i: number) => (
                        <tr key={i} className="border-b border-border/20 hover:bg-muted/20">
                          <td className="py-2.5 px-3 font-medium">{m.month} {m.year}</td>
                          <td className="py-2.5 px-3">{m.claimsCount}</td>
                          <td className="py-2.5 px-3 text-primary">{m.approvedCount}</td>
                          <td className="py-2.5 px-3 text-primary">{m.partsCost.toLocaleString()}</td>
                          <td className="py-2.5 px-3 text-amber-500">{m.laborCost.toLocaleString()}</td>
                          <td className="py-2.5 px-3 font-bold">{m.totalCost.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </TabsContent>

        {/* ==================== PROBLEMATIC DEVICES TAB ==================== */}
        <TabsContent value="problematic">
          {problematicDevices.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <CheckCircle2 className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p className="text-sm">لا توجد أجهزة بمشاكل متكررة</p>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground mb-4">الأجهزة التي تعود بأكثر مطالبات ضمان - فكّر في تجنب شرائها مستقبلاً</p>
              {problematicDevices.map((device: any, idx: number) => (
                <motion.div
                  key={idx}
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: idx * 0.03 }}
                  className="bg-card rounded-xl border border-border/50 p-4"
                >
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-sm font-bold ${
                        idx === 0 ? "bg-red-500/10 text-red-500" : idx === 1 ? "bg-amber-500/10 text-amber-500" : idx === 2 ? "bg-amber-500/10 text-amber-500" : "bg-muted text-muted-foreground"
                      }`}>
                        #{idx + 1}
                      </div>
                      <div>
                        <p className="font-semibold text-sm">{device.deviceName}</p>
                        <p className="text-xs text-muted-foreground">{device.deviceModel || "—"}</p>
                      </div>
                    </div>
                    <div className="text-left">
                      <p className="text-sm font-bold text-red-500">{device.claimsCount} مطالبة</p>
                      <p className="text-[11px] text-muted-foreground">{device.approvedCount} مقبولة</p>
                    </div>
                  </div>
                  {/* Problem categories */}
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(device.categories).sort((a: any, b: any) => b[1] - a[1]).map(([cat, count]: [string, any]) => (
                      <Badge key={cat} variant="outline" className="text-[10px] bg-muted/50">
                        {PROBLEM_CATEGORY_LABELS[cat as ProblemCategory] || cat}: {count}
                      </Badge>
                    ))}
                  </div>
                  {device.totalCost > 0 && (
                    <p className="text-xs text-muted-foreground mt-2">إجمالي التكلفة: <span className="font-medium text-foreground">{device.totalCost.toLocaleString()} IQD</span></p>
                  )}
                </motion.div>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* ==================== EXTEND WARRANTY DIALOG ==================== */}
      <Dialog open={showExtendDialog} onOpenChange={setShowExtendDialog}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarPlus className="w-5 h-5 text-primary" />
              تمديد الضمان
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div>
              <label className="text-sm font-medium text-foreground mb-1.5 block">عدد الأيام الإضافية</label>
              <SearchableSelect
                options={DURATION_OPTIONS.map(opt => ({ value: String(opt.value), label: opt.label }))}
                value={String(extendDays)}
                onValueChange={(v) => setExtendDays(Number(v))}
                placeholder="اختر المدة"
                searchPlaceholder="بحث..."
                emptyMessage="لا توجد نتائج"
              />
            </div>
            <div>
              <label className="text-sm font-medium text-foreground mb-1.5 block">السبب (اختياري)</label>
              <Input
                value={extendReason}
                onChange={(e) => setExtendReason(e.target.value)}
                placeholder="سبب التمديد..."
                className="h-10 rounded-xl"
              />
            </div>
            <Button
              onClick={() => {
                if (selectedWarranty) {
                  extendMutation.mutate({
                    warrantyId: selectedWarranty.id,
                    additionalDays: extendDays,
                    reason: extendReason || undefined,
                  });
                }
              }}
              disabled={extendMutation.isPending}
              className="w-full h-11 rounded-xl bg-primary hover:bg-primary/90 text-white"
            >
              {extendMutation.isPending ? "جاري التمديد..." : `تمديد +${extendDays} يوم`}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ==================== WARRANTY DETAIL DIALOG ==================== */}
      <Dialog open={!!selectedWarranty} onOpenChange={() => setSelectedWarranty(null)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-primary" />
              تفاصيل الضمان
            </DialogTitle>
          </DialogHeader>
          {selectedWarranty && (
            <div className="space-y-4">
              {/* Warranty Info */}
              <div className="bg-muted/50 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-mono text-muted-foreground">{selectedWarranty.warrantyNumber}</span>
                  <StatusBadge status={selectedWarranty.status} />
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <p className="text-muted-foreground text-xs">الجهاز</p>
                    <p className="font-medium">{selectedWarranty.deviceName}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">الموديل</p>
                    <p className="font-medium">{selectedWarranty.deviceModel || "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">IMEI</p>
                    <p className="font-mono text-xs">{selectedWarranty.deviceImei || "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">اللون</p>
                    <p className="font-medium">{selectedWarranty.deviceColor || "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">العميل</p>
                    <p className="font-medium">{selectedWarranty.customerName}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">الهاتف</p>
                    <p className="font-medium">{selectedWarranty.customerPhone || "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">نوع الضمان</p>
                    <p className="font-medium">{WARRANTY_TYPE_LABELS[selectedWarranty.warrantyType as WarrantyType]}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">المدة</p>
                    <p className="font-medium">{selectedWarranty.durationDays} يوم</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">تاريخ البدء</p>
                    <p className="font-medium">{selectedWarranty.startDate}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">تاريخ الانتهاء</p>
                    <p className="font-medium">{selectedWarranty.endDate}</p>
                  </div>
                </div>
                {selectedWarranty.conditions && (
                  <div>
                    <p className="text-muted-foreground text-xs mb-1">الشروط</p>
                    <p className="text-sm">{selectedWarranty.conditions}</p>
                  </div>
                )}
                {selectedWarranty.exclusions && (
                  <div>
                    <p className="text-muted-foreground text-xs mb-1">الاستثناءات</p>
                    <p className="text-sm text-red-400">{selectedWarranty.exclusions}</p>
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="flex flex-wrap gap-2">
                <WarrantyCard warranty={selectedWarranty} />
              {selectedWarranty.status === "active" && (
                  <>
                    <Button
                      className="h-9 rounded-xl bg-primary hover:bg-primary/90 text-white gap-2 text-xs"
                      onClick={() => {
                        setShowExtendDialog(true);
                      }}
                    >
                      <CalendarPlus className="w-3.5 h-3.5" />
                      تمديد
                    </Button>
                    <Button
                      className="h-9 rounded-xl bg-amber-600 hover:bg-amber-700 text-white gap-2 text-xs"
                      onClick={() => {
                        setShowCreateClaim(true);
                      }}
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      مطالبة
                    </Button>
                    <Button
                      variant="destructive"
                      className="h-9 rounded-xl gap-2 text-xs"
                      onClick={() => {
                        if (confirm("هل أنت متأكد من إلغاء هذه الضمان؟")) {
                          voidWarrantyMutation.mutate(selectedWarranty.id);
                        }
                      }}
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      إلغاء
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ==================== CREATE CLAIM DIALOG ==================== */}
      <Dialog open={showCreateClaim} onOpenChange={setShowCreateClaim}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wrench className="w-5 h-5 text-primary" />
              تسجيل مطالبة ضمان
            </DialogTitle>
          </DialogHeader>
          <CreateClaimForm
            warrantyId={selectedWarranty?.id}
            onSubmit={(data) => {
              createClaimMutation.mutate(data);
            }}
            isLoading={createClaimMutation.isPending}
          />
        </DialogContent>
      </Dialog>

      {/* ==================== CREATE WARRANTY DIALOG ==================== */}
      <Dialog open={showCreateWarranty} onOpenChange={setShowCreateWarranty}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-primary" />
              إنشاء ضمان جديد
            </DialogTitle>
          </DialogHeader>
          <CreateWarrantyForm
            onSubmit={(data) => {
              createWarrantyMutation.mutate(data);
            }}
            isLoading={createWarrantyMutation.isPending}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

// ============ CREATE CLAIM FORM ============
function CreateClaimForm({ warrantyId, onSubmit, isLoading }: { warrantyId: string; onSubmit: (data: any) => void; isLoading: boolean }) {
  const [problemDescription, setProblemDescription] = useState("");
  const [problemCategory, setProblemCategory] = useState<ProblemCategory>("screen");
  const [technicianName, setTechnicianName] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!problemDescription.trim()) {
      toast.error("يرجى وصف المشكلة");
      return;
    }
    onSubmit({
      warrantyId,
      problemDescription,
      problemCategory,
      technicianName: technicianName || undefined,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label className="text-sm font-medium text-foreground mb-1.5 block">تصنيف المشكلة</label>
        <SearchableSelect
          options={Object.entries(PROBLEM_CATEGORY_LABELS).map(([key, label]) => ({ value: key, label }))}
          value={problemCategory}
          onValueChange={(v) => setProblemCategory(v as ProblemCategory)}
          placeholder="اختر التصنيف"
          searchPlaceholder="بحث..."
          emptyMessage="لا توجد نتائج"
        />
      </div>
      <div>
        <label className="text-sm font-medium text-foreground mb-1.5 block">وصف المشكلة</label>
        <Textarea
          value={problemDescription}
          onChange={(e) => setProblemDescription(e.target.value)}
          placeholder="اشرح المشكلة بالتفصيل..."
          className="min-h-[100px] rounded-xl"
        />
      </div>
      <div>
        <label className="text-sm font-medium text-foreground mb-1.5 block">الفني المسؤول (اختياري)</label>
        <Input
          value={technicianName}
          onChange={(e) => setTechnicianName(e.target.value)}
          placeholder="اسم الفني"
          className="h-10 rounded-xl"
        />
      </div>
      <Button type="submit" disabled={isLoading} className="w-full h-11 rounded-xl bg-primary hover:bg-primary/90 text-white">
        {isLoading ? "جاري التسجيل..." : "تسجيل المطالبة"}
      </Button>
    </form>
  );
}

// ============ CREATE WARRANTY FORM ============
function CreateWarrantyForm({ onSubmit, isLoading }: { onSubmit: (data: any) => void; isLoading: boolean }) {
  const [saleId, setSaleId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [deviceModel, setDeviceModel] = useState("");
  const [deviceColor, setDeviceColor] = useState("");
  const [deviceImei, setDeviceImei] = useState("");
  const [deviceStorage, setDeviceStorage] = useState("");
  const [warrantyType, setWarrantyType] = useState<WarrantyType>("comprehensive");
  const [durationDays, setDurationDays] = useState(30);
  const [startDate, setStartDate] = useState(new Date().toISOString().split("T")[0]);
  const [conditions, setConditions] = useState("");
  const [exclusions, setExclusions] = useState("لا تشمل: السقوط، الماء، الكسر، فتح الجهاز من جهة غير معتمدة");

  // Search recent sales to auto-fill
  const [saleSearch, setSaleSearch] = useState("");
  const { data: salesListResponse } = trpc.sales.list.useQuery();
  const salesList: any[] = useMemo(() => {
    if (!salesListResponse) return [];
    if ('items' in salesListResponse) return (salesListResponse as any).items;
    return salesListResponse as any[];
  }, [salesListResponse]);

  const filteredSales = useMemo(() => {
    if (!saleSearch) return salesList.slice(0, 10);
    const q = saleSearch.toLowerCase();
    return salesList.filter((s: any) =>
      s.customerName?.toLowerCase().includes(q) ||
      s.invoiceNumber?.toLowerCase().includes(q) ||
      s.items?.some((item: any) => item.imei?.includes(q) || item.name?.toLowerCase().includes(q))
    ).slice(0, 10);
  }, [salesList, saleSearch]);

  const selectSale = (sale: any) => {
    setSaleId(sale.id);
    setCustomerName(sale.customerName || "");
    setCustomerPhone(sale.customerPhone || "");
    setStartDate(sale.saleDate || new Date().toISOString().split("T")[0]);
    // Auto-fill from first phone item
    const phoneItem = sale.items?.find((i: any) => i.productType === "phone") || sale.items?.[0];
    if (phoneItem) {
      setDeviceName(phoneItem.name || "");
      setDeviceModel(phoneItem.model || "");
      setDeviceColor(phoneItem.color || "");
      setDeviceImei(phoneItem.imei || "");
      setDeviceStorage(phoneItem.storage || "");
    }
    // Auto-fill warranty days from sale
    if (sale.warrantyDays && sale.warrantyDays > 0) {
      setDurationDays(sale.warrantyDays);
    }
    setSaleSearch("");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || !deviceName.trim()) {
      toast.error("يرجى ملء الحقول المطلوبة");
      return;
    }
    onSubmit({
      saleId: saleId || `manual-${Date.now()}`,
      customerName,
      customerPhone: customerPhone || undefined,
      deviceName,
      deviceModel: deviceModel || undefined,
      deviceColor: deviceColor || undefined,
      deviceImei: deviceImei || undefined,
      deviceStorage: deviceStorage || undefined,
      warrantyType,
      startDate,
      durationDays,
      conditions: conditions || undefined,
      exclusions: exclusions || undefined,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Sale Search */}
      <div>
        <label className="text-sm font-medium text-foreground mb-1.5 block">ربط بعملية بيع (اختياري)</label>
        <Input
          value={saleSearch}
          onChange={(e) => setSaleSearch(e.target.value)}
          placeholder="ابحث بالفاتورة، اسم العميل، أو IMEI..."
          className="h-10 rounded-xl"
        />
        {saleSearch && filteredSales.length > 0 && (
          <div className="mt-1 bg-card border border-border rounded-xl max-h-[150px] overflow-y-auto">
            {filteredSales.map((sale: any) => (
              <div
                key={sale.id}
                className="p-2 hover:bg-muted/50 cursor-pointer text-sm border-b border-border/30 last:border-0"
                onClick={() => selectSale(sale)}
              >
                <span className="font-mono text-xs text-muted-foreground">{sale.invoiceNumber}</span>
                <span className="mx-2">•</span>
                <span>{sale.customerName}</span>
                <span className="mx-2">•</span>
                <span className="text-xs text-muted-foreground">{formatDate(sale.saleDate)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Customer Info */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-sm font-medium text-foreground mb-1.5 block">اسم العميل *</label>
          <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="h-10 rounded-xl" required />
        </div>
        <div>
          <label className="text-sm font-medium text-foreground mb-1.5 block">رقم الهاتف</label>
          <Input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} className="h-10 rounded-xl" />
        </div>
      </div>

      {/* Device Info */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-sm font-medium text-foreground mb-1.5 block">اسم الجهاز *</label>
          <Input value={deviceName} onChange={(e) => setDeviceName(e.target.value)} className="h-10 rounded-xl" required />
        </div>
        <div>
          <label className="text-sm font-medium text-foreground mb-1.5 block">الموديل</label>
          <Input value={deviceModel} onChange={(e) => setDeviceModel(e.target.value)} className="h-10 rounded-xl" />
        </div>
        <div>
          <label className="text-sm font-medium text-foreground mb-1.5 block">IMEI</label>
          <Input value={deviceImei} onChange={(e) => setDeviceImei(e.target.value)} className="h-10 rounded-xl font-mono" />
        </div>
        <div>
          <label className="text-sm font-medium text-foreground mb-1.5 block">اللون</label>
          <Input value={deviceColor} onChange={(e) => setDeviceColor(e.target.value)} className="h-10 rounded-xl" />
        </div>
      </div>

      {/* Warranty Details */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-sm font-medium text-foreground mb-1.5 block">نوع الضمان</label>
          <SearchableSelect
            options={Object.entries(WARRANTY_TYPE_LABELS).map(([key, label]) => ({ value: key, label }))}
            value={warrantyType}
            onValueChange={(v) => setWarrantyType(v as WarrantyType)}
            placeholder="اختر النوع"
            searchPlaceholder="بحث..."
            emptyMessage="لا توجد نتائج"
          />
        </div>
        <div>
          <label className="text-sm font-medium text-foreground mb-1.5 block">مدة الضمان</label>
          <SearchableSelect
            options={DURATION_OPTIONS.map(opt => ({ value: String(opt.value), label: opt.label }))}
            value={String(durationDays)}
            onValueChange={(v) => setDurationDays(Number(v))}
            placeholder="اختر المدة"
            searchPlaceholder="بحث..."
            emptyMessage="لا توجد نتائج"
          />
        </div>
        <div>
          <label className="text-sm font-medium text-foreground mb-1.5 block">تاريخ البدء</label>
          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-10 rounded-xl" />
        </div>
        <div>
          <label className="text-sm font-medium text-foreground mb-1.5 block">التخزين</label>
          <Input value={deviceStorage} onChange={(e) => setDeviceStorage(e.target.value)} placeholder="128GB" className="h-10 rounded-xl" />
        </div>
      </div>

      {/* Conditions */}
      <div>
        <label className="text-sm font-medium text-foreground mb-1.5 block">الشروط</label>
        <Textarea value={conditions} onChange={(e) => setConditions(e.target.value)} placeholder="ما تشمله الضمان..." className="min-h-[60px] rounded-xl" />
      </div>
      <div>
        <label className="text-sm font-medium text-foreground mb-1.5 block">الاستثناءات</label>
        <Textarea value={exclusions} onChange={(e) => setExclusions(e.target.value)} className="min-h-[60px] rounded-xl" />
      </div>

      <Button type="submit" disabled={isLoading} className="w-full h-11 rounded-xl bg-primary hover:bg-primary/90 text-white">
        {isLoading ? "جاري الإنشاء..." : "إنشاء الضمان"}
      </Button>
    </form>
  );
}
