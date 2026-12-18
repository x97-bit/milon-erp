import { useDisplayCopy } from "@/lib/displayCopy";
import { useState, useMemo } from "react";
import { TableSkeleton } from "@/components/TableSkeleton";
import {
  RotateCcw,
  RefreshCw,
  Package,
  Calendar,
  DollarSign,
  FileText,
  Search,
  Clock,
  CheckCircle,
  XCircle,
  Filter,
  ArrowUpDown,
  Trash2,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { usePermissionLanguage } from "@/hooks/usePermissionLanguage";
import { toast } from "sonner";

type ReturnStatus = "pending" | "completed" | "cancelled";

const statusConfig: Record<ReturnStatus, { label: string; color: string; icon: React.ReactNode }> = {
  pending: { label: "قيد المعالجة", color: "bg-yellow-100 text-yellow-800 border-yellow-300 dark:bg-yellow-900/30 dark:text-yellow-300 dark:border-yellow-700", icon: <Clock className="h-3 w-3" /> },
  completed: { label: "مكتمل", color: "bg-green-100 text-green-800 border-green-300 dark:bg-green-900/30 dark:text-green-300 dark:border-green-700", icon: <CheckCircle className="h-3 w-3" /> },
  cancelled: { label: "ملغي", color: "bg-red-100 text-red-800 border-red-300 dark:bg-red-900/30 dark:text-red-300 dark:border-red-700", icon: <XCircle className="h-3 w-3" /> },
};

export default function Returns() {
  const uiCopy = useDisplayCopy();
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [activeTab, setActiveTab] = useState("returns");
  
  const utils = trpc.useUtils();
  const { canManage } = usePermissions();
  const { text, isRtl } = usePermissionLanguage();
  const canManageReturns = canManage("returns");
  const { data: returns = [], isLoading: returnsLoading } = trpc.returns.list.useQuery();
  const { data: exchanges = [], isLoading: exchangesLoading } = trpc.exchanges.list.useQuery();
  const saleIds = useMemo(
    () => Array.from(new Set([...returns, ...exchanges].map((record) => record.saleId))),
    [returns, exchanges],
  );
  const { data: saleSummaries = [] } = trpc.returns.saleSummaries.useQuery(
    { saleIds },
    { enabled: saleIds.length > 0 },
  );
  const salesById = useMemo(
    () => new Map(saleSummaries.map((sale) => [sale.id, sale])),
    [saleSummaries],
  );

  const updateReturnStatus = trpc.returns.updateStatus.useMutation({
    onSuccess: () => {
      toast.success(uiCopy("تم تحديث الحالة بنجاح"));
      utils.returns.list.invalidate();
      void utils.sales?.getById?.invalidate?.();
      void utils.customerView?.invalidate?.();
      void utils.accounting?.statements?.invalidate?.();
      void utils.installments?.invalidate?.();
      void utils.warranties?.invalidate?.();
      utils.inventory.list.invalidate();
    },
    onError: (error) => {
      toast.error("فشل في تحديث الحالة: " + error.message);
    },
  });

  const deleteReturn = trpc.returns.delete.useMutation({
    onSuccess: () => {
      toast.success(uiCopy("تم حذف سجل المرتجع"));
      utils.returns.list.invalidate();
      void utils.sales?.getById?.invalidate?.();
      void utils.customerView?.invalidate?.();
      void utils.accounting?.statements?.invalidate?.();
      void utils.installments?.invalidate?.();
      void utils.warranties?.invalidate?.();
    },
    onError: (error) => {
      toast.error("فشل في الحذف: " + error.message);
    },
  });

  const getSaleInfo = (saleId: string) => {
    return salesById.get(saleId);
  };

  const filteredReturns = useMemo(() => {
    return returns.filter(r => {
      const sale = getSaleInfo(r.saleId);
      const searchLower = searchTerm.toLowerCase();
      const matchesSearch = !searchTerm || (
        sale?.customerName?.toLowerCase().includes(searchLower) ||
        sale?.invoiceNumber?.toLowerCase().includes(searchLower) ||
        r.reason?.toLowerCase().includes(searchLower) ||
        r.notes?.toLowerCase().includes(searchLower)
      );
      const matchesStatus = statusFilter === "all" || r.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [returns, searchTerm, statusFilter, salesById]);

  const filteredExchanges = useMemo(() => {
    return exchanges.filter(e => {
      const sale = getSaleInfo(e.saleId);
      const searchLower = searchTerm.toLowerCase();
      const matchesSearch = !searchTerm || (
        sale?.customerName?.toLowerCase().includes(searchLower) ||
        sale?.invoiceNumber?.toLowerCase().includes(searchLower) ||
        e.reason?.toLowerCase().includes(searchLower) ||
        e.notes?.toLowerCase().includes(searchLower)
      );
      const matchesStatus = statusFilter === "all" || e.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [exchanges, searchTerm, statusFilter, salesById]);

  // Stats
  const completedReturns = returns.filter(r => r.status === "completed");
  const totalRefundsDinar = completedReturns.reduce((sum, r) => sum + (r.refundAmountDinar || 0), 0);
  const totalRefundsUSD = completedReturns.reduce((sum, r) => sum + (r.refundAmountUSD || 0), 0);
  const pendingCount = returns.filter(r => r.status === "pending").length + exchanges.filter(e => e.status === "pending").length;

  const handleStatusChange = (returnId: string, newStatus: ReturnStatus) => {
    if (!canManageReturns) return;
    updateReturnStatus.mutate({ id: returnId, status: newStatus });
  };

  const handleDeleteReturn = (returnId: string) => {
    if (!canManageReturns) return;
    deleteReturn.mutate(returnId);
  };

  return (
    <>
      {/* Page Header */}
      <div className="page-header">
        <h1 className="page-title">{uiCopy("المرتجعات والتبديل")}</h1>
        <p className="page-subtitle">{uiCopy("سجل جميع عمليات الإرجاع والتبديل • لإرجاع منتج اذهب إلى صفحة المبيعات واضغط على زر الإرجاع بجانب المنتج")}</p>
        {!canManageReturns && (
          <p className="mt-2 text-sm text-muted-foreground" dir={isRtl ? "rtl" : "ltr"}>
            {text("لديك صلاحية عرض السجل فقط؛ لا يمكن تغيير عمليات المرتجعات أو التبديل من هذه الصفحة.", "You have view-only access to this record; returns and exchanges cannot be changed from this page.")}
          </p>
        )}
      </div>

      <div className="space-y-6">
        {/* Stats Cards */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <Card className="border-red-200 dark:border-red-800/50">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="p-2.5 bg-red-100 dark:bg-red-900/30 rounded-xl shrink-0">
                <RotateCcw className="h-5 w-5 text-red-600 dark:text-red-400" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground truncate">{uiCopy("المرتجعات")}</p>
                <p className="text-xl font-bold">{returns.length}</p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-amber-200 dark:border-amber-800/50">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="p-2.5 bg-amber-100 dark:bg-amber-900/30 rounded-xl shrink-0">
                <RefreshCw className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground truncate">{uiCopy("التبديلات")}</p>
                <p className="text-xl font-bold">{exchanges.length}</p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-yellow-200 dark:border-yellow-800/50">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="p-2.5 bg-yellow-100 dark:bg-yellow-900/30 rounded-xl shrink-0">
                <Clock className="h-5 w-5 text-yellow-600 dark:text-yellow-400" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground truncate">{uiCopy("قيد المعالجة")}</p>
                <p className="text-xl font-bold">{pendingCount}</p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-primary/20 dark:border-blue-800/50">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="p-2.5 bg-blue-100 dark:bg-emerald-900/30 rounded-xl shrink-0">
                <DollarSign className="h-5 w-5 text-blue-600 dark:text-primary" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground truncate">{uiCopy("مسترد (دينار)")}</p>
                <p className="text-lg font-bold">{totalRefundsDinar.toLocaleString("en-US")}</p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-green-200 dark:border-green-800/50">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="p-2.5 bg-green-100 dark:bg-green-900/30 rounded-xl shrink-0">
                <DollarSign className="h-5 w-5 text-green-600 dark:text-green-400" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground truncate">{uiCopy("مسترد (دولار)")}</p>
                <p className="text-lg font-bold">${totalRefundsUSD.toLocaleString("en-US")}</p>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Search and Filter */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder={uiCopy("بحث بالاسم، رقم الفاتورة، أو السبب...")}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-10 h-9"
            />
          </div>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[160px] h-9">
              <Filter className="h-3.5 w-3.5 mr-2 text-muted-foreground" />
              <SelectValue placeholder={uiCopy("الحالة")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{uiCopy("جميع الحالات")}</SelectItem>
              <SelectItem value="pending">{uiCopy("قيد المعالجة")}</SelectItem>
              <SelectItem value="completed">{uiCopy("مكتمل")}</SelectItem>
              <SelectItem value="cancelled">{uiCopy("ملغي")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="grid w-full max-w-md grid-cols-2">
            <TabsTrigger value="returns" className="gap-2">
              <RotateCcw className="h-3.5 w-3.5" />{uiCopy("المرتجعات (")}{filteredReturns.length})
            </TabsTrigger>
            <TabsTrigger value="exchanges" className="gap-2">
              <RefreshCw className="h-3.5 w-3.5" />{uiCopy("التبديلات (")}{filteredExchanges.length})
            </TabsTrigger>
          </TabsList>

          {/* Returns Tab */}
          <TabsContent value="returns" className="mt-4">
            {returnsLoading ? (
              <Card>
                <CardContent className="p-4">
                  <TableSkeleton rows={4} columns={5} />
                </CardContent>
              </Card>
            ) : filteredReturns.length === 0 ? (
              <Card>
                <CardContent className="p-12">
                  <div className="text-center text-muted-foreground">
                    <RotateCcw className="h-12 w-12 mx-auto mb-4 opacity-20" />
                    <p className="font-medium">{uiCopy("لا توجد مرتجعات")}</p>
                    <p className="text-sm mt-1">{uiCopy("لإرجاع منتج، اذهب إلى صفحة المبيعات واضغط على زر الإرجاع (↺) بجانب المنتج المراد إرجاعه")}</p>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-3">
                {filteredReturns.map((ret) => {
                  const sale = getSaleInfo(ret.saleId);
                  const status = (ret.status as ReturnStatus) || "pending";
                  const config = statusConfig[status];
                  return (
                    <Card key={ret.id} className="hover:shadow-sm transition-shadow">
                      <CardContent className="p-4">
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="p-2 bg-red-100 dark:bg-red-900/30 rounded-lg shrink-0 mt-0.5">
                              <RotateCcw className="h-4 w-4 text-red-600 dark:text-red-400" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-sm">{sale?.customerName || uiCopy("غير معروف")}</p>
                              <p className="text-xs text-muted-foreground mt-0.5">{uiCopy("فاتورة: ")}{sale?.invoiceNumber || "-"}{uiCopy(" • الكمية: ")}{ret.quantity || 1}
                              </p>
                              {ret.reason && (
                                <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                                  <FileText className="h-3 w-3 shrink-0" />
                                  <span className="truncate">{ret.reason}</span>
                                </p>
                              )}
                              {ret.notes && (
                                <p className="text-xs text-muted-foreground mt-0.5 truncate">{uiCopy("ملاحظات: ")}{ret.notes}
                                </p>
                              )}
                            </div>
                          </div>
                          
                          <div className="flex items-center gap-3 shrink-0">
                            {/* Status Badge */}
                            <Badge variant="outline" className={`${config.color} flex items-center gap-1 text-xs`}>
                              {config.icon}
                              {config.label}
                            </Badge>
                            
                            {canManageReturns && status !== "completed" && (
                              <Select
                                value={status}
                                onValueChange={(value) => handleStatusChange(ret.id, value as ReturnStatus)}
                                disabled={updateReturnStatus.isPending}
                              >
                                <SelectTrigger className="w-[130px] h-8 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="pending">{uiCopy("قيد المعالجة")}</SelectItem>
                                  <SelectItem value="completed">{uiCopy("اعتماد المرتجع")}</SelectItem>
                                  <SelectItem value="cancelled">{uiCopy("ملغي")}</SelectItem>
                                </SelectContent>
                              </Select>
                            )}
                            
                            <div className="text-left min-w-[100px]">
                              {(ret.refundAmountDinar || 0) > 0 && (
                                <p className="text-sm font-semibold text-red-600 dark:text-red-400">
                                  -{(ret.refundAmountDinar || 0).toLocaleString("en-US")} IQD
                                </p>
                              )}
                              {(ret.refundAmountUSD || 0) > 0 && (
                                <p className="text-xs text-muted-foreground">
                                  -${(ret.refundAmountUSD || 0).toLocaleString("en-US")}
                                </p>
                              )}
                              <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                                <Calendar className="h-3 w-3" />
                                {ret.returnDate}
                              </p>
                            </div>

                            {canManageReturns && status !== "completed" ? <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button aria-label={uiCopy("حذف المرتجع")} variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-red-500">
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent>
                                <AlertDialogHeader>
                                  <AlertDialogTitle>{uiCopy("حذف مسودة المرتجع")}</AlertDialogTitle>
                                  <AlertDialogDescription>{uiCopy("هل أنت متأكد من حذف مسودة المرتجع؟ لن يتم التراجع عن هذا الإجراء.")}</AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogCancel>{uiCopy("إلغاء")}</AlertDialogCancel>
                                  <AlertDialogAction
                                    className="bg-red-600 hover:bg-red-700"
                                    onClick={() => handleDeleteReturn(ret.id)}
                                  >{uiCopy("حذف")}</AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog> : <span className="text-xs text-muted-foreground max-w-28 text-center">{uiCopy("عملية مثبتة مالياً ومخزنياً")}</span>}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </TabsContent>

          {/* Exchanges Tab */}
          <TabsContent value="exchanges" className="mt-4">
            {exchangesLoading ? (
              <Card>
                <CardContent className="p-4">
                  <TableSkeleton rows={4} columns={5} />
                </CardContent>
              </Card>
            ) : filteredExchanges.length === 0 ? (
              <Card>
                <CardContent className="p-12">
                  <div className="text-center text-muted-foreground">
                    <RefreshCw className="h-12 w-12 mx-auto mb-4 opacity-20" />
                    <p className="font-medium">{uiCopy("لا توجد تبديلات")}</p>
                    <p className="text-sm mt-1">{uiCopy("لتبديل منتج، اذهب إلى صفحة المبيعات واضغط على زر الإرجاع (↺) بجانب المنتج ثم اختر \"تبديل\"")}</p>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-3">
                {filteredExchanges.map((exc) => {
                  const sale = getSaleInfo(exc.saleId);
                  const status = (exc.status as ReturnStatus) || "pending";
                  const config = statusConfig[status];
                  return (
                    <Card key={exc.id} className="hover:shadow-sm transition-shadow">
                      <CardContent className="p-4">
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="p-2 bg-amber-100 dark:bg-amber-900/30 rounded-lg shrink-0 mt-0.5">
                              <RefreshCw className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-sm">{sale?.customerName || uiCopy("غير معروف")}</p>
                              <p className="text-xs text-muted-foreground mt-0.5">{uiCopy("فاتورة: ")}{sale?.invoiceNumber || "-"}
                              </p>
                              {exc.reason && (
                                <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                                  <FileText className="h-3 w-3 shrink-0" />
                                  <span className="truncate">{exc.reason}</span>
                                </p>
                              )}
                              {exc.notes && (
                                <p className="text-xs text-muted-foreground mt-0.5 truncate">{uiCopy("ملاحظات: ")}{exc.notes}
                                </p>
                              )}
                            </div>
                          </div>
                          
                          <div className="flex items-center gap-3 shrink-0">
                            {/* Status Badge */}
                            <Badge variant="outline" className={`${config.color} flex items-center gap-1 text-xs`}>
                              {config.icon}
                              {config.label}
                            </Badge>
                            
                            <div className="text-left min-w-[100px]">
                              {(exc.priceDifferenceDinar ?? 0) !== 0 && (
                                <p className={`text-sm font-semibold ${(exc.priceDifferenceDinar ?? 0) > 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}>
                                  {(exc.priceDifferenceDinar ?? 0) > 0 ? "+" : ""}{(exc.priceDifferenceDinar ?? 0).toLocaleString("en-US")} IQD
                                </p>
                              )}
                              {(exc.priceDifferenceUSD ?? 0) !== 0 && (
                                <p className={`text-xs ${(exc.priceDifferenceUSD ?? 0) > 0 ? "text-green-600" : "text-red-600"}`}>
                                  {(exc.priceDifferenceUSD ?? 0) > 0 ? "+" : ""}${(exc.priceDifferenceUSD ?? 0).toLocaleString("en-US")}
                                </p>
                              )}
                              <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                                <Calendar className="h-3 w-3" />
                                {exc.exchangeDate}
                              </p>
                            </div>

                            <span className="text-xs text-muted-foreground max-w-28 text-center">{uiCopy("عملية مثبتة مالياً ومخزنياً")}</span>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}
