/**
 * InternalMaintenanceTab - Track items sent from inventory for maintenance
 */
import React, { useState, useMemo, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ModalPortal } from "@/components/ModalPortal";
import { TableSkeleton } from "@/components/TableSkeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  Wrench,
  Package,
  Search,
  CheckCircle,
  Clock,
  RotateCcw,
  Eye,
  Edit,
  Calendar,
  User,
  FileText,
  DollarSign,
  ChevronDown,
  ChevronUp,
  Smartphone,
  Hash,
  Building2,
  X,
  Save,
  AlertCircle,
} from "lucide-react";
import { playPageFlipOpenSound, playPageFlipCloseSound } from "@/lib/scanSounds";
import { SearchableSelect } from "@/components/SearchableSelect";

export default function InternalMaintenanceTab() {
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("in_maintenance");
  const [returnId, setReturnId] = useState<string | null>(null);
  const [returnForm, setReturnForm] = useState({
    partsCost: 0,
    laborCost: 0,
  });
  
  // Spare parts state
  const [showPartsModal, setShowPartsModal] = useState<string | null>(null);
  const [partQuantity, setPartQuantity] = useState(1);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);

  // Details view state
  const [selectedItem, setSelectedItem] = useState<any>(null);
  const [showDetails, setShowDetails] = useState(false);
  
  // Edit mode state
  const [editMode, setEditMode] = useState(false);
  const [editForm, setEditForm] = useState({
    description: "",
    technicianName: "",
    costDinar: 0,
    notes: "",
    status: "pending",
  });
  
  // Expanded rows for inline details
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());

  // Escape key handler to close any open modal
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showDetails) { setShowDetails(false); playPageFlipCloseSound(); }
        else if (showPartsModal) { setShowPartsModal(null); setSelectedPartId(null); playPageFlipCloseSound(); }
        else if (returnId) { setReturnId(null); playPageFlipCloseSound(); }
      }
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [showDetails, showPartsModal, returnId]);

  // Queries
  const { data: maintenanceItems = [], isLoading, refetch: refetchMaintenance } = trpc.maintenance.list.useQuery();
  const { data: suppliers = [] } = trpc.suppliers.list.useQuery();
  const { data: spareParts = [] } = trpc.inventory.listAvailable.useQuery(undefined, {
    select: (data: any[]) => data.filter((i: any) => (i.productType === 'spare_part' || i.productType === 'accessory') && (i.quantity || 0) > 0),
  });

  // Mutations
  const completeMaintenance = trpc.maintenance.complete.useMutation({
    onSuccess: () => {
      toast.success("تم إكمال الصيانة وإرسال الجهاز للمخزون");
      refetchMaintenance();
      setReturnId(null);
      setReturnForm({ partsCost: 0, laborCost: 0 });
    },
    onError: (err) => toast.error(err.message),
  });
  
  const updateMaintenance = trpc.maintenance.update.useMutation({
    onSuccess: () => {
      toast.success("تم تحديث بيانات الصيانة بنجاح");
      refetchMaintenance();
      setEditMode(false);
      if (selectedItem) {
        const updated = maintenanceItems.find((i: any) => i.id === selectedItem.id);
        if (updated) setSelectedItem(updated);
      }
    },
    onError: (err) => toast.error(err.message),
  });

  const addPartMutation = trpc.maintenance.addPart.useMutation({
    onSuccess: () => {
      toast.success("تم إضافة قطعة الغيار بنجاح");
      refetchMaintenance();
      setShowPartsModal(null);
      setSelectedPartId(null);
      setPartQuantity(1);
    },
    onError: (err) => toast.error(err.message),
  });

  const removePartMutation = trpc.maintenance.removePart.useMutation({
    onSuccess: () => {
      toast.success("تم إزالة قطعة الغيار وإعادة الكمية للمخزون");
      refetchMaintenance();
    },
    onError: (err) => toast.error(err.message),
  });

  const getSupplierName = (supplierId: string | null) => {
    if (!supplierId) return "غير معروف";
    const supplier = suppliers.find((s: any) => s.id === supplierId);
    return supplier?.name || "غير معروف";
  };

  // Filter maintenance items based on status
  const filteredItems = useMemo(() => {
    let items = maintenanceItems.filter((item: any) => {
      if (statusFilter === "in_maintenance") {
        return item.status === "pending" || item.status === "in_progress";
      } else if (statusFilter === "completed") {
        return item.status === "completed";
      } else if (statusFilter === "all") {
        return true;
      }
      return item.status === "pending" || item.status === "in_progress";
    });

    if (searchQuery) {
      items = items.filter((item: any) =>
        item.model?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.imei?.toLowerCase().includes(searchQuery.toLowerCase())
      );
    }

    return items;
  }, [maintenanceItems, searchQuery, statusFilter]);

  // Stats
  const stats = useMemo(() => {
    const inMaintenance = maintenanceItems.filter((i: any) => i.status === "pending" || i.status === "in_progress").length;
    const pending = maintenanceItems.filter((i: any) => i.status === "pending").length;
    const ready = maintenanceItems.filter((i: any) => i.status === "completed").length;
    const totalCost = maintenanceItems.reduce((sum: number, i: any) => sum + (i.costDinar || 0), 0);
    return { inMaintenance, pending, ready, totalCost };
  }, [maintenanceItems]);

  const getStatusBadge = (status: string | null) => {
    switch (status) {
      case "pending":
        return <span className="px-3 py-1.5 text-xs font-medium rounded-full bg-yellow-100 text-yellow-700 flex items-center gap-1"><Clock className="w-3 h-3" /> قيد الانتظار</span>;
      case "in_progress":
        return <span className="px-3 py-1.5 text-xs font-medium rounded-full bg-amber-100 text-amber-700 flex items-center gap-1"><Wrench className="w-3 h-3" /> في الصيانة</span>;
      case "completed":
        return <span className="px-3 py-1.5 text-xs font-medium rounded-full bg-green-100 text-green-700 flex items-center gap-1"><CheckCircle className="w-3 h-3" /> مكتمل</span>;
      default:
        return <span className="px-3 py-1.5 text-xs font-medium rounded-full bg-secondary text-foreground flex items-center gap-1"><Clock className="w-3 h-3" /> قيد الانتظار</span>;
    }
  };

  const handleComplete = () => {
    if (!returnId) return;
    const totalCost = returnForm.partsCost + returnForm.laborCost;
    completeMaintenance.mutate({
      maintenanceId: returnId,
      costDinar: totalCost,
    });
  };
  
  const handleViewDetails = (item: any) => {
    setSelectedItem(item);
    setEditForm({
      description: item.description || "",
      technicianName: item.technicianName || "",
      costDinar: item.costDinar || 0,
      notes: item.notes || "",
      status: item.status || "pending",
    });
    setShowDetails(true);
    setEditMode(false);
  };
  
  const handleSaveEdit = () => {
    if (!selectedItem) return;
    updateMaintenance.mutate({
      id: selectedItem.id,
      data: editForm,
    });
  };
  
  const toggleRowExpand = (id: string) => {
    const newExpanded = new Set(expandedRows);
    if (newExpanded.has(id)) {
      newExpanded.delete(id);
    } else {
      newExpanded.add(id);
    }
    setExpandedRows(newExpanded);
  };
  
  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return "-";
    try {
      return new Date(dateStr).toLocaleDateString("ar-IQ", {
        year: "numeric",
        month: "long",
        day: "numeric",
      });
    } catch {
      return dateStr;
    }
  };

  if (isLoading) {
    return <TableSkeleton rows={6} columns={8} />;
  }

  return (
    <>
      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <div className="bg-amber-500 text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all animate-fade-in-up stagger-1">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
              <Wrench className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <p className="text-sm opacity-90 font-medium">في الصيانة</p>
          </div>
          <div className="bg-white/10 rounded-lg p-2.5">
            <p className="text-2xl font-bold">{stats.inMaintenance}</p>
          </div>
        </div>

        <div className="bg-gradient-to-br from-amber-500 to-yellow-600 text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all animate-fade-in-up stagger-2">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
              <Clock className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <p className="text-sm opacity-90 font-medium">قيد الانتظار</p>
          </div>
          <div className="bg-white/10 rounded-lg p-2.5">
            <p className="text-2xl font-bold">{stats.pending}</p>
          </div>
        </div>

        <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all animate-fade-in-up stagger-3">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
              <CheckCircle className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <p className="text-sm opacity-90 font-medium">مكتمل</p>
          </div>
          <div className="bg-white/10 rounded-lg p-2.5">
            <p className="text-2xl font-bold">{stats.ready}</p>
          </div>
        </div>

        <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all animate-fade-in-up stagger-4">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
              <DollarSign className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <p className="text-sm opacity-90 font-medium">إجمالي التكاليف</p>
          </div>
          <div className="bg-white/10 rounded-lg p-2.5">
            <p className="text-lg font-bold">{stats.totalCost.toLocaleString()} IQD</p>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3 mb-6">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="بحث بالموديل أو IMEI..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pr-10 modern-input"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[150px] bg-secondary border-border">
            <SelectValue placeholder="فلترة حسب الحالة" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">الكل</SelectItem>
            <SelectItem value="in_maintenance">في الصيانة</SelectItem>
            <SelectItem value="completed">مكتمل</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Items Table with Expandable Rows */}
      <div className="unified-card p-0 overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow className="bg-secondary/50/50">
              <TableHead className="w-10"></TableHead>
              <TableHead>الموديل</TableHead>
              <TableHead className="hidden md:table-cell">اللون</TableHead>
              <TableHead className="hidden lg:table-cell">IMEI</TableHead>
              <TableHead className="hidden lg:table-cell">المورد</TableHead>
              <TableHead className="hidden sm:table-cell">تاريخ الصيانة</TableHead>
              <TableHead className="hidden md:table-cell text-right">سعر الشراء</TableHead>
              <TableHead className="text-right">تكلفة الصيانة</TableHead>
              <TableHead className="hidden sm:table-cell">الحالة</TableHead>
              <TableHead className="text-center">الإجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredItems.length === 0 ? (
              <TableRow>
                <TableCell colSpan={10} className="text-center py-16">
                  <div className="flex flex-col items-center gap-3">
                    <div className="p-4 bg-secondary rounded-full">
                      <Wrench className="w-8 h-8 text-muted-foreground" />
                    </div>
                    <p className="text-muted-foreground text-lg">لا توجد أجهزة في الصيانة</p>
                    <p className="text-muted-foreground/60 text-sm">الأجهزة المرسلة للصيانة ستظهر هنا</p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              filteredItems.map((item: any) => (
                <React.Fragment key={item.id}>
                  <TableRow 
                    className={`cursor-pointer hover:bg-secondary/50/50 transition-colors ${expandedRows.has(item.id) ? 'bg-primary/5/30' : ''}`}
                    onClick={() => toggleRowExpand(item.id)}
                  >
                    <TableCell>
                      <Button variant="ghost" size="sm" className="p-1 h-auto">
                        {expandedRows.has(item.id) ? (
                          <ChevronUp className="w-4 h-4 text-muted-foreground" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-muted-foreground" />
                        )}
                      </Button>
                    </TableCell>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        <Smartphone className="w-4 h-4 text-muted-foreground" />
                        {item.model}
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{item.color || "-"}</TableCell>
                    <TableCell className="hidden lg:table-cell font-mono text-sm">{item.imei}</TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <div className="flex items-center gap-1">
                        <Building2 className="w-3 h-3 text-muted-foreground" />
                        {getSupplierName(item.supplierId)}
                      </div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <div className="flex items-center gap-1 text-sm">
                        <Calendar className="w-3 h-3 text-muted-foreground" />
                        {formatDate(item.maintenanceDate)}
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-right font-medium text-green-600">
                      ${Number(item.priceUSD || 0).toFixed(2)}
                    </TableCell>
                    <TableCell className="text-right font-medium text-amber-600">
                      {(item.costDinar || 0).toLocaleString()} IQD
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">{getStatusBadge(item.status)}</TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-center gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleViewDetails(item)}
                          className="text-primary hover:text-primary hover:bg-primary/5"
                        >
                          <Eye className="w-4 h-4" />
                        </Button>
                        {(item.status === "pending" || item.status === "in_progress") && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => { setShowPartsModal(item.id); playPageFlipOpenSound(); }}
                              className="text-primary border-teal-200 hover:bg-primary/5"
                            >
                              <Package className="w-4 h-4 mr-1" />
                              قطع غيار
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setReturnId(item.id)}
                              className="text-green-600 border-green-200 hover:bg-green-50"
                            >
                              <CheckCircle className="w-4 h-4 mr-1" />
                              إكمال
                            </Button>
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                  
                  {/* Expanded Row Details */}
                  <AnimatePresence>
                    {expandedRows.has(item.id) && (
                      <TableRow>
                        <TableCell colSpan={10} className="p-0 border-0">
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.2 }}
                            className="overflow-hidden"
                          >
                            <div className="p-6 bg-gradient-to-r from-emerald-50/50 to-teal-50/50 border-t border-b border-emerald-100">
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                                {/* Device Info */}
                                <div className="space-y-3">
                                  <h4 className="font-semibold text-foreground flex items-center gap-2">
                                    <Smartphone className="w-4 h-4 text-primary" />
                                    معلومات الجهاز
                                  </h4>
                                  <div className="space-y-2 text-sm">
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">الموديل:</span>
                                      <span className="font-medium">{item.model}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">اللون:</span>
                                      <span className="font-medium">{item.color || "-"}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">التخزين:</span>
                                      <span className="font-medium">{item.storage || "-"}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">IMEI:</span>
                                      <span className="font-mono text-xs">{item.imei}</span>
                                    </div>
                                  </div>
                                </div>
                                
                                {/* Maintenance Info */}
                                <div className="space-y-3">
                                  <h4 className="font-semibold text-foreground flex items-center gap-2">
                                    <Wrench className="w-4 h-4 text-amber-500" />
                                    تفاصيل الصيانة
                                  </h4>
                                  <div className="space-y-2 text-sm">
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">تاريخ الصيانة:</span>
                                      <span className="font-medium">{formatDate(item.maintenanceDate)}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">الفني:</span>
                                      <span className="font-medium">{item.technicianName || "غير محدد"}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">الحالة:</span>
                                      {getStatusBadge(item.status)}
                                    </div>
                                    {item.completedAt && (
                                      <div className="flex justify-between">
                                        <span className="text-muted-foreground">تاريخ الإكمال:</span>
                                        <span className="font-medium">{formatDate(item.completedAt)}</span>
                                      </div>
                                    )}
                                  </div>
                                </div>
                                
                                {/* Cost Info */}
                                <div className="space-y-3">
                                  <h4 className="font-semibold text-foreground flex items-center gap-2">
                                    <DollarSign className="w-4 h-4 text-green-500" />
                                    التكاليف
                                  </h4>
                                  <div className="space-y-2 text-sm">
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">سعر الشراء:</span>
                                      <span className="font-medium text-green-600">${Number(item.priceUSD || 0).toFixed(2)}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">تكلفة الصيانة:</span>
                                      <span className="font-medium text-amber-600">{(item.costDinar || 0).toLocaleString()} IQD</span>
                                    </div>
                                    <div className="pt-2 mt-2 border-t border-gray-200">
                                      <div className="flex justify-between">
                                        <span className="text-foreground font-medium">الإجمالي:</span>
                                        <span className="font-bold text-primary">
                                          {(Number(item.priceUSD || 0) * 1480 + (item.costDinar || 0)).toLocaleString()} IQD
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </div>
                              
                              {/* Description */}
                              {item.description && (
                                <div className="mt-4 p-4 bg-muted0 rounded-xl">
                                  <h4 className="font-semibold text-foreground flex items-center gap-2 mb-2">
                                    <FileText className="w-4 h-4 text-primary" />
                                    وصف المشكلة
                                  </h4>
                                  <p className="text-sm text-foreground/80">{item.description}</p>
                                </div>
                              )}
                              
                              {/* Notes */}
                              {item.notes && (
                                <div className="mt-4 p-4 bg-yellow-50/50 rounded-xl">
                                  <h4 className="font-semibold text-foreground flex items-center gap-2 mb-2">
                                    <AlertCircle className="w-4 h-4 text-yellow-500" />
                                    ملاحظات
                                  </h4>
                                  <p className="text-sm text-foreground/80">{item.notes}</p>
                                </div>
                              )}
                              
                              {/* Actions */}
                              <div className="mt-4 flex gap-2 justify-end">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleViewDetails(item)}
                                  className="text-primary border-primary/20 hover:bg-primary/5"
                                >
                                  <Edit className="w-4 h-4 mr-1" />
                                  تعديل التفاصيل
                                </Button>
                                {(item.status === "pending" || item.status === "in_progress") && (
                                  <Button
                                    size="sm"
                                    onClick={() => setReturnId(item.id)}
                                    className="bg-green-600 hover:bg-green-700 text-white"
                                  >
                                    <CheckCircle className="w-4 h-4 mr-1" />
                                    إكمال الصيانة
                                  </Button>
                                )}
                              </div>
                            </div>
                          </motion.div>
                        </TableCell>
                      </TableRow>
                    )}
                  </AnimatePresence>
                </React.Fragment>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Details/Edit Dialog */}
      <Dialog open={showDetails} onOpenChange={setShowDetails}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto bg-card rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Wrench className="w-5 h-5 text-amber-600" />
                سجل الصيانة - {selectedItem?.model}
              </div>
              {!editMode && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setEditMode(true)}
                  className="text-primary border-primary/20 hover:bg-primary/5"
                >
                  <Edit className="w-4 h-4 mr-1" />
                  تعديل
                </Button>
              )}
            </DialogTitle>
            <DialogDescription>
              عرض وتعديل تفاصيل الصيانة الكاملة
            </DialogDescription>
          </DialogHeader>
          
          {selectedItem && (
            <div className="py-4 space-y-6">
              {/* Device Info Card */}
              <Card className="bg-secondary/50/50">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-foreground/80 flex items-center gap-2">
                    <Smartphone className="w-4 h-4" />
                    معلومات الجهاز
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <span className="text-muted-foreground">الموديل:</span>
                    <span className="font-medium mr-2">{selectedItem.model}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">اللون:</span>
                    <span className="font-medium mr-2">{selectedItem.color || "-"}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">IMEI:</span>
                    <span className="font-mono text-xs mr-2">{selectedItem.imei}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">المورد:</span>
                    <span className="font-medium mr-2">{getSupplierName(selectedItem.supplierId)}</span>
                  </div>
                </CardContent>
              </Card>
              
              {/* Maintenance Details */}
              <div className="space-y-4">
                <h4 className="font-semibold text-foreground flex items-center gap-2">
                  <FileText className="w-4 h-4 text-primary" />
                  تفاصيل الصيانة
                </h4>
                
                {editMode ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label className="text-sm font-medium text-foreground/80">الحالة</Label>
                        <Select value={editForm.status} onValueChange={(v) => setEditForm({ ...editForm, status: v })}>
                          <SelectTrigger className="mt-1 h-11 bg-secondary border-border rounded-xl">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="pending">قيد الانتظار</SelectItem>
                            <SelectItem value="in_progress">في الصيانة</SelectItem>
                            <SelectItem value="completed">مكتمل</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label className="text-sm font-medium text-foreground/80">اسم الفني</Label>
                        <Input
                          value={editForm.technicianName}
                          onChange={(e) => setEditForm({ ...editForm, technicianName: e.target.value })}
                          placeholder="أدخل اسم الفني"
                          className="mt-1 h-11 bg-secondary border-border rounded-xl"
                        />
                      </div>
                    </div>
                    
                    <div>
                      <Label className="text-sm font-medium text-foreground/80">وصف المشكلة</Label>
                      <Textarea
                        value={editForm.description}
                        onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                        placeholder="وصف المشكلة والإصلاحات المطلوبة..."
                        className="mt-1 bg-secondary border-border rounded-xl min-h-[80px]"
                      />
                    </div>
                    
                    <div>
                      <Label className="text-sm font-medium text-foreground/80">تكلفة الصيانة (IQD)</Label>
                      <Input
                        type="number"
                        value={editForm.costDinar || ""}
                        onChange={(e) => setEditForm({ ...editForm, costDinar: Number(e.target.value) })}
                        placeholder="0"
                        className="mt-1 h-11 bg-secondary border-border rounded-xl"
                      />
                    </div>
                    
                    <div>
                      <Label className="text-sm font-medium text-foreground/80">ملاحظات إضافية</Label>
                      <Textarea
                        value={editForm.notes}
                        onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                        placeholder="أي ملاحظات إضافية..."
                        className="mt-1 bg-secondary border-border rounded-xl min-h-[60px]"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-4 text-sm">
                      <div className="p-3 bg-secondary/50 rounded-xl">
                        <span className="text-muted-foreground block mb-1">تاريخ الصيانة</span>
                        <span className="font-medium flex items-center gap-1">
                          <Calendar className="w-4 h-4 text-muted-foreground" />
                          {formatDate(selectedItem.maintenanceDate)}
                        </span>
                      </div>
                      <div className="p-3 bg-secondary/50 rounded-xl">
                        <span className="text-muted-foreground block mb-1">الفني</span>
                        <span className="font-medium flex items-center gap-1">
                          <User className="w-4 h-4 text-muted-foreground" />
                          {selectedItem.technicianName || "غير محدد"}
                        </span>
                      </div>
                    </div>
                    
                    <div className="p-3 bg-secondary/50 rounded-xl">
                      <span className="text-muted-foreground block mb-1">الحالة</span>
                      {getStatusBadge(selectedItem.status)}
                    </div>
                    
                    {selectedItem.description && (
                      <div className="p-3 bg-primary/5 rounded-xl">
                        <span className="text-primary block mb-1 font-medium">وصف المشكلة</span>
                        <p className="text-sm text-foreground">{selectedItem.description}</p>
                      </div>
                    )}
                    
                    <div className="p-3 bg-amber-50 rounded-xl">
                      <span className="text-amber-600 block mb-1 font-medium">تكلفة الصيانة</span>
                      <span className="text-2xl font-bold text-amber-700">{(selectedItem.costDinar || 0).toLocaleString()} IQD</span>
                    </div>
                    
                    {selectedItem.notes && (
                      <div className="p-3 bg-yellow-50 rounded-xl">
                        <span className="text-yellow-600 block mb-1 font-medium">ملاحظات</span>
                        <p className="text-sm text-foreground">{selectedItem.notes}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
          
          <DialogFooter>
            {editMode ? (
              <>
                <Button variant="outline" onClick={() => setEditMode(false)} className="rounded-xl">
                  <X className="w-4 h-4 mr-1" />
                  إلغاء
                </Button>
                <Button onClick={handleSaveEdit} className="bg-primary hover:bg-primary/90 text-white rounded-xl">
                  <Save className="w-4 h-4 mr-1" />
                  حفظ التغييرات
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => setShowDetails(false)} className="rounded-xl">
                إغلاق
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Complete Maintenance Dialog */}
      <AlertDialog open={!!returnId} onOpenChange={() => setReturnId(null)}>
        <AlertDialogContent className="bg-card rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <CheckCircle className="w-5 h-5 text-green-600" />
              إكمال الصيانة وإرسال للمخزون
            </AlertDialogTitle>
            <AlertDialogDescription>
              أدخل تكلفة الصيانة النهائية ثم اضغط إكمال لإرسال الجهاز للمخزون
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="py-4 space-y-4">
            <div>
              <Label className="text-sm font-medium text-muted-foreground">تكلفة قطع الغيار (IQD)</Label>
              <Input
                type="number"
                value={returnForm.partsCost || ""}
                onChange={(e) => setReturnForm({ ...returnForm, partsCost: Number(e.target.value) })}
                placeholder="0"
                className="mt-2 h-11 bg-background border-0 rounded-xl"
              />
            </div>
            <div>
              <Label className="text-sm font-medium text-muted-foreground">تكلفة العمل (IQD)</Label>
              <Input
                type="number"
                value={returnForm.laborCost || ""}
                onChange={(e) => setReturnForm({ ...returnForm, laborCost: Number(e.target.value) })}
                placeholder="0"
                className="mt-2 h-11 bg-background border-0 rounded-xl"
              />
            </div>
            <div className="p-4 bg-gradient-to-r from-green-50 to-emerald-50 rounded-xl border border-green-200">
              <div className="flex justify-between items-center">
                <span className="text-sm font-medium text-green-700">إجمالي تكلفة الصيانة:</span>
                <span className="text-2xl font-bold text-green-800">{(returnForm.partsCost + returnForm.laborCost).toLocaleString()} IQD</span>
              </div>
            </div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleComplete}
              className="bg-green-600 hover:bg-green-700 text-white rounded-xl"
            >
              <CheckCircle className="w-4 h-4 mr-2" />
              إكمال وإرسال للمخزون
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Spare Parts Modal */}
      <Dialog open={!!showPartsModal} onOpenChange={() => { setShowPartsModal(null); setSelectedPartId(null); setPartQuantity(1); }}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto bg-card rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Package className="w-5 h-5 text-primary" />
              إضافة قطع غيار
            </DialogTitle>
            <DialogDescription>
              اختر قطعة غيار من المخزون لاستخدامها في هذه الصيانة
            </DialogDescription>
          </DialogHeader>
          
          <div className="py-4 space-y-4">
            {/* Used parts list */}
            {showPartsModal && (() => {
              const currentItem = maintenanceItems.find((i: any) => i.id === showPartsModal);
              const usedParts = currentItem?.parts || [];
              if (usedParts.length === 0) return null;
              return (
                <div className="mb-4">
                  <Label className="text-sm font-medium text-foreground/80 mb-2 block">القطع المستخدمة حالياً:</Label>
                  <div className="space-y-2">
                    {usedParts.map((part: any) => (
                      <div key={part.id} className="flex items-center justify-between p-3 bg-primary/5 rounded-xl">
                        <div>
                          <span className="text-sm font-medium">{part.partName}</span>
                          <span className="text-xs text-muted-foreground mr-2">×{part.quantity}</span>
                          <span className="text-xs text-amber-600 mr-2">{(part.costDinar * part.quantity).toLocaleString()} IQD</span>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => removePartMutation.mutate({ partId: part.id })}
                          className="text-red-500 hover:text-red-700 hover:bg-red-50 h-8 w-8 p-0"
                        >
                          <X className="w-4 h-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Select spare part */}
            <div>
              <Label className="text-sm font-medium text-foreground/80 mb-2 block">اختر قطعة الغيار</Label>
              {spareParts.length === 0 ? (
                <div className="p-4 text-center bg-secondary/50 rounded-xl">
                  <Package className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
                  <p className="text-sm text-muted-foreground">لا توجد قطع غيار متوفرة في المخزون</p>
                </div>
              ) : (
                <SearchableSelect
                  options={spareParts.map((part: any) => ({
                    value: part.id,
                    label: `${part.name} (${part.quantity} متوفر) - ${(part.purchasePriceDinar || 0).toLocaleString()} IQD`
                  }))}
                  value={selectedPartId || ""}
                  onValueChange={setSelectedPartId}
                  placeholder="اختر قطعة غيار..."
                  searchPlaceholder="بحث عن قطعة غيار..."
                  emptyMessage="لا توجد نتائج"
                />
              )}
            </div>

            {/* Quantity */}
            {selectedPartId && (
              <div>
                <Label className="text-sm font-medium text-foreground/80 mb-2 block">الكمية</Label>
                <Input
                  type="number"
                  min="1"
                  max={spareParts.find((p: any) => p.id === selectedPartId)?.quantity || 1}
                  value={partQuantity}
                  onChange={(e) => setPartQuantity(Math.max(1, Number(e.target.value)))}
                  className="h-11 bg-secondary border-border rounded-xl w-32"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  متوفر: {spareParts.find((p: any) => p.id === selectedPartId)?.quantity || 0}
                </p>
              </div>
            )}
          </div>
          
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowPartsModal(null); setSelectedPartId(null); setPartQuantity(1); }} className="rounded-xl">
              إغلاق
            </Button>
            <Button
              onClick={() => {
                if (showPartsModal && selectedPartId) {
                  addPartMutation.mutate({
                    maintenanceId: showPartsModal,
                    inventoryId: selectedPartId,
                    quantity: partQuantity,
                  });
                }
              }}
              disabled={!selectedPartId || addPartMutation.isPending}
              className="bg-teal-600 hover:bg-teal-700 text-white rounded-xl"
            >
              <Package className="w-4 h-4 mr-2" />
              إضافة القطعة
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ==========================================
// EXTERNAL MAINTENANCE (CUSTOMER DEVICES) TAB COMPONENT
// ==========================================
