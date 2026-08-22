import { formatDate } from "@/lib/formatDate";
/**
 * ExternalMaintenanceTab - Customer Device Reception (استلام أجهزة)
 * Repair services for external customers (Profit Center)
 */
import React, { useState, useMemo, useEffect } from "react";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { UnsavedChangesDialog } from "@/components/UnsavedChangesDialog";
import { Link } from "wouter";
import { playPageFlipOpenSound, playPageFlipCloseSound } from "@/lib/scanSounds";
import { motion, AnimatePresence } from "framer-motion";
import { ModalPortal } from "@/components/ModalPortal";
import { TableSkeleton } from "@/components/TableSkeleton";
import { SortableHeader, useTableSort } from "@/components/SortableHeader";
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
  Plus,
  Truck,
  TrendingUp,
  Phone,
  Trash2,
  Printer,
  Receipt,
  LayoutGrid,
  LayoutList,
  CheckCheck,
  ExternalLink,
} from "lucide-react";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import {
  generateIntakeReceipt,
  generateGroupedIntakeReceipt,
  generateDeliveryReceipt,
  generateGroupedDeliveryReceipt,
  generateInternalInvoice,
} from "@/utils/maintenanceInvoiceTemplates";
import { DataPagination } from "@/components/DataPagination";
import { CustomerAutocomplete } from "@/components/CustomerAutocomplete";

export default function ExternalMaintenanceTab() {
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewMode, setViewMode] = useState<"table" | "grouped">("grouped");
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const extFormUnsaved = useUnsavedChanges();
  const [completeId, setCompleteId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deliverAllConfirm, setDeliverAllConfirm] = useState<{ ids: string[]; count: number; totalAmount: number; customerName: string } | null>(null);
  const [deliverPaymentMethod, setDeliverPaymentMethod] = useState<"cash" | "card" | "credit">("cash");
  const [deliverSingleConfirm, setDeliverSingleConfirm] = useState<{ id: string; deviceModel: string; chargeAmount: number } | null>(null);
  const [statsMonth, setStatsMonth] = useState<string>(""); // "" = all time, "YYYY-MM" = specific month
  const [extPage, setExtPage] = useState(1);
  const [extPageLimit] = useState(50);

  const [formData, setFormData] = useState({
    customerName: "",
    customerPhone: "",
    deviceModel: "",
    deviceColor: "",
    deviceImei: "",
    issueDescription: "",
    receivedDate: new Date().toISOString().split("T")[0],
    technicianName: "",
    notes: "",
  });

  // Multi-device support: list of devices to submit together
  const [multiDevices, setMultiDevices] = useState<Array<{
    deviceModel: string;
    deviceColor: string;
    deviceImei: string;
    issueDescription: string;
    notes: string;
  }>>([]); 
  const [multiMode, setMultiMode] = useState(false);

  // Helper: print HTML content using a hidden iframe (matches sales invoice approach)
  const printViaIframe = (htmlContent: string) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'absolute';
    iframe.style.left = '-9999px';
    iframe.style.top = '0';
    iframe.style.width = '210mm';
    iframe.style.height = '350mm';
    iframe.style.border = 'none';
    document.body.appendChild(iframe);

    iframe.contentDocument?.open();
    iframe.contentDocument?.write(htmlContent);
    iframe.contentDocument?.close();

    iframe.onload = () => {
      setTimeout(() => {
        iframe.contentWindow?.print();
        setTimeout(() => {
          document.body.removeChild(iframe);
        }, 1000);
      }, 500);
    };
  };

  const [completeForm, setCompleteForm] = useState({
    partsCost: 0,
    laborCost: 0,
    chargeAmount: 0,
    completedDate: new Date().toISOString().split("T")[0],
  });

  // Escape key handler to close any open modal
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showForm) { extFormUnsaved.confirmClose(() => { resetForm(); extFormUnsaved.resetDirty(); playPageFlipCloseSound(); }); }
        else if (completeId) { setCompleteId(null); playPageFlipCloseSound(); }
        else if (deleteId) { setDeleteId(null); playPageFlipCloseSound(); }
      }
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [showForm, completeId, deleteId]);

  // Queries
  const { data: extData, isLoading: extLoading, refetch } = trpc.externalMaintenance.list.useQuery({
    page: extPage,
    limit: extPageLimit,
    search: searchQuery || undefined,
    status: statusFilter !== "all" ? statusFilter : undefined,
  });
  const items = extData?.items || [];
  const extPagination = extData?.pagination;
  const { data: profitStats, refetch: refetchProfitStats } = trpc.externalMaintenance.profitStats.useQuery(statsMonth ? { month: statsMonth } : undefined);

  // Mutations
  const createMutation = trpc.externalMaintenance.create.useMutation({
    onSuccess: () => {
      toast.success("تم إضافة طلب الصيانة بنجاح");
      refetch();
      resetForm();
    },
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.externalMaintenance.update.useMutation({
    onSuccess: () => {
      toast.success("تم تحديث طلب الصيانة بنجاح");
      refetch();
      resetForm();
    },
    onError: (err) => toast.error(err.message),
  });

  const completeMutation = trpc.externalMaintenance.complete.useMutation({
    onSuccess: () => {
      toast.success("تم إكمال الصيانة بنجاح");
      refetch();
      refetchProfitStats();
      setCompleteId(null);
      setCompleteForm({ partsCost: 0, laborCost: 0, chargeAmount: 0, completedDate: new Date().toISOString().split("T")[0] });
    },
    onError: (err) => toast.error(err.message),
  });

  const deliverMutation = trpc.externalMaintenance.deliver.useMutation({
    onSuccess: () => {
      toast.success("تم تسليم الجهاز للزبون");
      refetch();
      refetchProfitStats();
    },
    onError: (err) => toast.error(err.message),
  });

  const deliverAllMutation = trpc.externalMaintenance.deliverAll.useMutation({
    onSuccess: (data) => {
      toast.success(`تم تسليم جميع الأجهزة المكتملة للزبون (${data.count} جهاز)`);
      refetch();
      refetchProfitStats();
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteMutation = trpc.externalMaintenance.delete.useMutation({
    onSuccess: () => {
      toast.success("تم حذف طلب الصيانة");
      refetch();
      setDeleteId(null);
    },
    onError: (err) => toast.error(err.message),
  });

  const resetForm = () => {
    setFormData({
      customerName: "",
      customerPhone: "",
      deviceModel: "",
      deviceColor: "",
      deviceImei: "",
      issueDescription: "",
      receivedDate: new Date().toISOString().split("T")[0],
      technicianName: "",
      notes: "",
    });
    setMultiDevices([]);
    setMultiMode(false);
    setShowForm(false);
    setEditingId(null);
    extFormUnsaved.resetDirty();
  };

  // Add current device to multi-device list
  const addDeviceToList = () => {
    if (!formData.deviceModel) {
      toast.error("يرجى إدخال موديل الجهاز");
      return;
    }
    setMultiDevices(prev => [...prev, {
      deviceModel: formData.deviceModel,
      deviceColor: formData.deviceColor,
      deviceImei: formData.deviceImei,
      issueDescription: formData.issueDescription,
      notes: formData.notes,
    }]);
    // Clear device fields but keep customer info
    setFormData(prev => ({
      ...prev,
      deviceModel: "",
      deviceColor: "",
      deviceImei: "",
      issueDescription: "",
      notes: "",
    }));
    toast.success("تم إضافة الجهاز للقائمة");
  };

  // Remove device from multi-device list
  const removeDeviceFromList = (index: number) => {
    setMultiDevices(prev => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingId) {
      // Edit mode - single device
      if (!formData.customerName || !formData.deviceModel) {
        toast.error("يرجى إدخال اسم الزبون وموديل الجهاز");
        return;
      }
      updateMutation.mutate({ id: editingId, data: formData });
    } else if (multiMode && multiDevices.length > 0) {
      // Multi-device mode - submit all devices in the list
      // If there's also a current device filled in, add it first
      const devicesToSubmit = [...multiDevices];
      if (formData.deviceModel) {
        devicesToSubmit.push({
          deviceModel: formData.deviceModel,
          deviceColor: formData.deviceColor,
          deviceImei: formData.deviceImei,
          issueDescription: formData.issueDescription,
          notes: formData.notes,
        });
      }
      // Submit each device with the same customer info
      for (const device of devicesToSubmit) {
        createMutation.mutate({
          customerName: formData.customerName,
          customerPhone: formData.customerPhone,
          receivedDate: formData.receivedDate,
          technicianName: formData.technicianName,
          deviceModel: device.deviceModel,
          deviceColor: device.deviceColor,
          deviceImei: device.deviceImei,
          issueDescription: device.issueDescription,
          notes: device.notes,
        });
      }
      toast.success(`تم استلام ${devicesToSubmit.length} جهاز بنجاح`);
      // Print grouped receipt for all devices
      printGroupedReceipt({
        customerName: formData.customerName,
        customerPhone: formData.customerPhone,
        receivedDate: formData.receivedDate,
        technicianName: formData.technicianName,
        devices: devicesToSubmit,
      });
      resetForm();
    } else {
      // Single device mode
      if (!formData.customerName || !formData.deviceModel) {
        toast.error("يرجى إدخال اسم الزبون وموديل الجهاز");
        return;
      }
      createMutation.mutate(formData);
    }
  };

  const handleEdit = (item: any) => {
    setFormData({
      customerName: item.customerName,
      customerPhone: item.customerPhone || "",
      deviceModel: item.deviceModel,
      deviceColor: item.deviceColor || "",
      deviceImei: item.deviceImei || "",
      issueDescription: item.issueDescription || "",
      receivedDate: item.receivedDate,
      technicianName: item.technicianName || "",
      notes: item.notes || "",
    });
    setEditingId(item.id);
    setShowForm(true);
  };

  const handleComplete = () => {
    if (!completeId) return;
    completeMutation.mutate({
      id: completeId,
      ...completeForm,
    });
  };

  // Filter items
  const filteredItems = useMemo(() => {
    let result = items;
    
    if (statusFilter !== "all") {
      result = result.filter((item: any) => item.status === statusFilter);
    }
    
    if (searchQuery) {
      result = result.filter((item: any) =>
        item.customerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.deviceModel.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (item.customerPhone && item.customerPhone.includes(searchQuery))
      );
    }
    
    return result;
  }, [items, statusFilter, searchQuery]);

  const { sortField, sortDirection, handleSort, sortedData: sortedItems } = useTableSort(filteredItems, "receivedDate", "desc");

  // Stats
  const extStats = useMemo(() => {
    const received = items.filter((i: any) => i.status === "received").length;
    const inProgress = items.filter((i: any) => i.status === "in_progress").length;
    const completed = items.filter((i: any) => i.status === "completed").length;
    const delivered = items.filter((i: any) => i.status === "delivered").length;
    return { received, inProgress, completed, delivered };
  }, [items]);

  // Group items by customer name + phone + receivedDate for grouped view
  const groupedItems = useMemo(() => {
    const groups: Record<string, { key: string; customerName: string; customerPhone: string; receivedDate: string; devices: any[] }> = {};
    filteredItems.forEach((item: any) => {
      const groupKey = `${item.customerName}_${item.customerPhone || ''}_${formatDate(item.receivedDate)}`;
      if (!groups[groupKey]) {
        groups[groupKey] = {
          key: groupKey,
          customerName: item.customerName,
          customerPhone: item.customerPhone || '',
          receivedDate: item.receivedDate,
          devices: [],
        };
      }
      groups[groupKey].devices.push(item);
    });
    // Sort groups by most recent date first
    return Object.values(groups).sort((a, b) => new Date(b.receivedDate).getTime() - new Date(a.receivedDate).getTime());
  }, [filteredItems]);

  const toggleGroup = (key: string) => {
    setExpandedGroups(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const getGroupProgress = (devices: any[]) => {
    const delivered = devices.filter(d => d.status === 'delivered').length;
    const completed = devices.filter(d => d.status === 'completed').length;
    const inProgress = devices.filter(d => d.status === 'in_progress').length;
    const received = devices.filter(d => d.status === 'received').length;
    return { delivered, completed, inProgress, received, total: devices.length };
  };

  const { settings: businessSettings } = useBusinessSettings();

  const getPaymentMethodLabel = (method: string | null | undefined) => {
    switch (method) {
      case "cash": return "💵 نقدي";
      case "card": return "💳 بطاقة";
      case "credit": return "📋 آجل";
      default: return null;
    }
  };

  const getStatusBadge = (status: string, paymentMethod?: string | null) => {
    switch (status) {
      case "received":
        return <span className="px-2 py-1 text-xs rounded-full bg-primary/20 text-primary">مستلم</span>;
      case "in_progress":
        return <span className="px-2 py-1 text-xs rounded-full bg-yellow-100 text-yellow-700">قيد العمل</span>;
      case "completed":
        return <span className="px-2 py-1 text-xs rounded-full bg-green-500/20 text-green-700">مكتمل</span>;
      case "delivered":
        return (
          <span className="flex items-center gap-1">
            <span className="px-2 py-1 text-xs rounded-full bg-muted text-foreground">تم التسليم</span>
            {paymentMethod && <span className="px-2 py-1 text-xs rounded-full bg-primary/10 text-primary">{getPaymentMethodLabel(paymentMethod)}</span>}
          </span>
        );
      default:
        return <span className="px-2 py-1 text-xs rounded-full bg-muted text-foreground">{status}</span>;
    }
  };

  // Grouped receipt for multi-device intake
  const printGroupedReceipt = (data: {
    customerName: string;
    customerPhone: string;
    receivedDate: string;
    technicianName: string;
    devices: Array<{ deviceModel: string; deviceColor: string; deviceImei: string; issueDescription: string; notes: string }>;
  }) => {
    const htmlContent = generateGroupedIntakeReceipt(data, businessSettings);
    printViaIframe(htmlContent);
  };

  const printGroupedDeliveryReceipt = (group: { customerName: string; customerPhone: string; receivedDate: string; devices: any[] }) => {
    const completedDevices = group.devices.filter((d: any) => d.status === 'completed' || d.status === 'delivered');
    if (completedDevices.length === 0) {
      toast.error("لا توجد أجهزة مكتملة للتسليم");
      return;
    }
    const htmlContent = generateGroupedDeliveryReceipt(group, businessSettings);
    printViaIframe(htmlContent);
  };

  const printReceipt = (item: any) => {
    const htmlContent = generateIntakeReceipt(item, businessSettings);
    printViaIframe(htmlContent);
  };

  const printDeliveryReceipt = (item: any) => {
    const htmlContent = generateDeliveryReceipt(item, businessSettings);
    printViaIframe(htmlContent);
  };

  // Internal detailed invoice (shows all costs and profit)
  const printInternalInvoice = (item: any) => {
    const htmlContent = generateInternalInvoice(item, businessSettings);
    printViaIframe(htmlContent);
  };

  if (extLoading) {
    return <TableSkeleton rows={6} columns={7} />;
  }

  return (
    <>
      {/* Header with Add Button */}
      <div className="flex items-center justify-between mb-6">
        <div></div>
        <Button
          onClick={() => { setShowForm(true); playPageFlipOpenSound(); }}
          className="btn-primary"
        >
          <Plus className="w-4 h-4 ml-1.5" />
          استلام جهاز
        </Button>
      </div>

      {/* Profit Stats */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 mb-4">
        <Card className="bg-card border border-border">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-primary/20 flex items-center justify-center">
                <Clock className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">مستلم</p>
                <p className="text-xl font-bold text-foreground">{extStats.received}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-card border border-border">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-yellow-100 flex items-center justify-center">
                <Wrench className="w-5 h-5 text-yellow-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">قيد العمل</p>
                <p className="text-xl font-bold text-foreground">{extStats.inProgress}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-card border border-border">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-green-500/20 flex items-center justify-center">
                <CheckCircle className="w-5 h-5 text-green-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">تم التسليم</p>
                <p className="text-xl font-bold text-foreground">{extStats.delivered}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Monthly Filter for Revenue Cards */}
      <div className="flex items-center gap-3 mb-4">
        <label className="text-sm font-medium text-muted-foreground">فلتر الشهر:</label>
        <input
          type="month"
          value={statsMonth}
          onChange={(e) => setStatsMonth(e.target.value)}
          className="h-9 px-3 rounded-lg border border-border bg-card text-foreground text-sm"
        />
        {statsMonth && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setStatsMonth("")}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            عرض الكل
          </Button>
        )}
        <span className="text-xs text-muted-foreground">
          {statsMonth ? `عرض: ${statsMonth}` : "عرض: كل الفترات"}
        </span>
      </div>

      {/* Revenue Cards - Separated: Completed vs Delivered + Total */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        {/* Completed (Pending Collection) Card */}
        <Link href="/stats?tab=maintenance">
          <Card className="bg-amber-500 text-white border-0 cursor-pointer hover:shadow-lg hover:scale-[1.02] transition-all group">
            <CardContent className="p-5">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                  <Clock className="w-5 h-5" />
                </div>
                <div className="flex-1">
                  <p className="text-sm opacity-90 font-medium">مكتملة (بانتظار التسليم)</p>
                  <p className="text-xs opacity-70">{profitStats?.completed?.count || 0} جهاز</p>
                </div>
                <ExternalLink className="w-4 h-4 opacity-0 group-hover:opacity-70 transition-opacity" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-white/10 rounded-lg p-2.5">
                  <p className="text-xs opacity-80">الإيرادات</p>
                  <p className="text-lg font-bold">{(profitStats?.completed?.revenue || 0).toLocaleString()}</p>
                </div>
                <div className="bg-white/10 rounded-lg p-2.5">
                  <p className="text-xs opacity-80">الأرباح</p>
                  <p className="text-lg font-bold">{(profitStats?.completed?.profit || 0).toLocaleString()}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </Link>

        {/* Delivered (Collected) Card */}
        <Link href="/stats?tab=maintenance">
          <Card className="bg-primary text-white border-0 cursor-pointer hover:shadow-lg hover:scale-[1.02] transition-all group">
            <CardContent className="p-5">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                  <CheckCircle className="w-5 h-5" />
                </div>
                <div className="flex-1">
                  <p className="text-sm opacity-90 font-medium">مسلّمة (تم القبض)</p>
                  <p className="text-xs opacity-70">{profitStats?.delivered?.count || 0} جهاز</p>
                </div>
                <ExternalLink className="w-4 h-4 opacity-0 group-hover:opacity-70 transition-opacity" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-white/10 rounded-lg p-2.5">
                  <p className="text-xs opacity-80">الإيرادات</p>
                  <p className="text-lg font-bold">{(profitStats?.delivered?.revenue || 0).toLocaleString()}</p>
                </div>
                <div className="bg-white/10 rounded-lg p-2.5">
                  <p className="text-xs opacity-80">الأرباح</p>
                  <p className="text-lg font-bold">{(profitStats?.delivered?.profit || 0).toLocaleString()}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </Link>

        {/* Total Card */}
        <Link href="/stats?tab=maintenance">
          <Card className="bg-primary text-white border-0 cursor-pointer hover:shadow-lg hover:scale-[1.02] transition-all group">
            <CardContent className="p-5">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <div className="flex-1">
                  <p className="text-sm opacity-90 font-medium">الإجمالي</p>
                  <p className="text-xs opacity-70">{profitStats?.completedCount || 0} جهاز</p>
                </div>
                <ExternalLink className="w-4 h-4 opacity-0 group-hover:opacity-70 transition-opacity" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-white/10 rounded-lg p-2.5">
                  <p className="text-xs opacity-80">الإيرادات</p>
                  <p className="text-lg font-bold">{(profitStats?.totalRevenue || 0).toLocaleString()}</p>
                </div>
                <div className="bg-white/10 rounded-lg p-2.5">
                  <p className="text-xs opacity-80">الأرباح</p>
                  <p className="text-lg font-bold">{(profitStats?.totalProfit || 0).toLocaleString()}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-4 mb-6">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <Input
            placeholder="بحث باسم الزبون أو الموديل أو الهاتف..."
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); setExtPage(1); }}
            className="pl-10 h-12 bg-card border-border rounded-xl"
          />
        </div>
        <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setExtPage(1); }}>
          <SelectTrigger className="w-full sm:w-48 h-12 bg-card border-border rounded-xl">
            <SelectValue placeholder="الحالة" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">الكل</SelectItem>
            <SelectItem value="received">مستلم</SelectItem>
            <SelectItem value="in_progress">قيد العمل</SelectItem>
            <SelectItem value="completed">مكتمل</SelectItem>
            <SelectItem value="delivered">تم التسليم</SelectItem>
          </SelectContent>
        </Select>
        {/* View mode toggle */}
        <div className="flex items-center bg-card border border-border rounded-xl overflow-hidden">
          <Button
            variant="ghost"
            size="sm"
            className={`h-12 px-4 rounded-none ${viewMode === 'grouped' ? 'bg-primary/10 text-primary dark:bg-teal-900/30 dark:text-teal-300' : 'text-muted-foreground'}`}
            onClick={() => setViewMode('grouped')}
            title="عرض مجمّع"
          >
            <LayoutGrid className="w-5 h-5" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className={`h-12 px-4 rounded-none ${viewMode === 'table' ? 'bg-primary/10 text-primary dark:bg-teal-900/30 dark:text-teal-300' : 'text-muted-foreground'}`}
            onClick={() => setViewMode('table')}
            title="عرض جدولي"
          >
            <LayoutList className="w-5 h-5" />
          </Button>
        </div>
      </div>

      {/* Grouped View */}
      {viewMode === 'grouped' && (
        <div className="space-y-4">
          {groupedItems.length === 0 ? (
            <Card className="bg-card border border-border rounded-2xl p-12 text-center text-muted-foreground">
              لا توجد طلبات صيانة
            </Card>
          ) : (
            groupedItems.map((group) => {
              const progress = getGroupProgress(group.devices);
              const isExpanded = expandedGroups.has(group.key);
              const allDelivered = progress.delivered === progress.total;
              const allCompleted = progress.completed + progress.delivered === progress.total;
              return (
                <Card key={group.key} className={`bg-card border rounded-2xl overflow-hidden transition-all ${
                  allDelivered ? 'border-muted opacity-70' : allCompleted ? 'border-green-300 dark:border-green-800' : 'border-border'
                }`}>
                  {/* Group Header */}
                  <div
                    className="p-4 cursor-pointer hover:bg-background/50 transition-colors"
                    onClick={() => toggleGroup(group.key)}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-4">
                        <div className="w-12 h-12 rounded-xl bg-primary/10 dark:bg-teal-900/30 flex items-center justify-center">
                          <User className="w-6 h-6 text-primary" />
                        </div>
                        <div>
                          <h3 className="font-bold text-foreground text-lg">{group.customerName}</h3>
                          <div className="flex items-center gap-3 text-sm text-muted-foreground">
                            {group.customerPhone && (
                              <span className="flex items-center gap-1">
                                <Phone className="w-3.5 h-3.5" />
                                {group.customerPhone}
                              </span>
                            )}
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3.5 h-3.5" />
                              {formatDate(group.receivedDate)}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-4">
                        {/* Progress indicator */}
                        <div className="flex items-center gap-2">
                          <div className="flex items-center gap-1 text-sm">
                            <span className="font-bold text-foreground">{progress.delivered + progress.completed}</span>
                            <span className="text-muted-foreground">/ {progress.total}</span>
                          </div>
                          <div className="w-24 h-2 bg-muted rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-green-500 to-emerald-500 rounded-full transition-all"
                              style={{ width: `${((progress.delivered + progress.completed) / progress.total) * 100}%` }}
                            />
                          </div>
                        </div>
                        {/* Device count badge */}
                        <span className="px-3 py-1 text-xs font-semibold rounded-full bg-primary/10 text-primary dark:bg-teal-900/30 dark:text-teal-300">
                          {progress.total} {progress.total > 1 ? 'أجهزة' : 'جهاز'}
                        </span>
                        {/* Expand/collapse icon */}
                        <ChevronDown className={`w-5 h-5 text-muted-foreground transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                      </div>
                    </div>
                  </div>

                  {/* Expanded devices list */}
                  {isExpanded && (
                    <div className="border-t border-border">
                      {/* Group-level action buttons */}
                      <div className="p-3 bg-muted/30 border-b border-border flex items-center gap-2 flex-wrap">
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-primary border-teal-200 hover:bg-primary/5"
                          onClick={(e) => { e.stopPropagation(); printGroupedReceipt({
                            customerName: group.customerName,
                            customerPhone: group.customerPhone,
                            receivedDate: group.receivedDate,
                            technicianName: group.devices[0]?.technicianName || '',
                            devices: group.devices.map((d: any) => ({
                              deviceModel: d.deviceModel,
                              deviceColor: d.deviceColor,
                              deviceImei: d.deviceImei,
                              issueDescription: d.issueDescription,
                              notes: d.notes || ''
                            }))
                          }); }}
                          title="طباعة إيصال استلام جماعي"
                        >
                          <Printer className="w-4 h-4 ml-1" />
                          إيصال استلام جماعي
                        </Button>
                        {group.devices.some((d: any) => d.status === 'completed' || d.status === 'delivered') && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-green-600 border-green-200 hover:bg-green-50"
                            onClick={(e) => { e.stopPropagation(); printGroupedDeliveryReceipt(group); }}
                            title="طباعة فاتورة تسليم جماعية"
                          >
                            <Receipt className="w-4 h-4 ml-1" />
                            فاتورة تسليم جماعية
                          </Button>
                        )}
                        {group.devices.some((d: any) => d.status === 'completed') && (
                          <Button
                            size="sm"
                            variant="default"
                            className="bg-primary hover:bg-primary/90 text-white"
                            onClick={(e) => {
                              e.stopPropagation();
                              const completedDevices = group.devices.filter((d: any) => d.status === 'completed');
                              const completedIds = completedDevices.map((d: any) => d.id);
                              const totalAmount = completedDevices.reduce((sum: number, d: any) => sum + (d.chargeAmount || 0), 0);
                              setDeliverAllConfirm({
                                ids: completedIds,
                                count: completedIds.length,
                                totalAmount,
                                customerName: group.customerName,
                              });
                            }}
                            disabled={deliverAllMutation.isPending}
                            title="تسليم جميع الأجهزة المكتملة لهذا الزبون"
                          >
                            <CheckCheck className="w-4 h-4 ml-1" />
                            {deliverAllMutation.isPending ? 'جاري التسليم...' : 'تسليم الكل'}
                          </Button>
                        )}
                      </div>
                      {group.devices.map((device: any, idx: number) => {
                        const totalCost = (device.partsCost || 0) + (device.laborCost || 0);
                        const profit = (device.chargeAmount || 0) - totalCost;
                        return (
                          <div
                            key={device.id}
                            className={`p-4 flex items-center gap-4 ${idx > 0 ? 'border-t border-border/50' : ''} hover:bg-background/30 transition-colors`}
                          >
                            {/* Device number */}
                            <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center text-sm font-bold text-muted-foreground">
                              {idx + 1}
                            </div>

                            {/* Device info */}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <Smartphone className="w-4 h-4 text-muted-foreground" />
                                <span className="font-semibold text-foreground">{device.deviceModel}</span>
                                {device.deviceColor && (
                                  <span className="text-sm text-muted-foreground">({device.deviceColor})</span>
                                )}
                              </div>
                              {device.issueDescription && (
                                <p className="text-sm text-muted-foreground mt-1 truncate max-w-md">{device.issueDescription}</p>
                              )}
                              {device.deviceImei && (
                                <p className="text-xs text-muted-foreground font-mono mt-0.5">IMEI: {device.deviceImei}</p>
                              )}
                            </div>

                            {/* Status badge */}
                            <div className="flex-shrink-0">
                              {getStatusBadge(device.status, device.paymentMethod)}
                            </div>

                            {/* Cost info (only for completed/delivered) */}
                            {(device.status === 'completed' || device.status === 'delivered') && (
                              <div className="hidden lg:flex flex-col items-end text-sm">
                                <span className="text-foreground font-medium">{device.chargeAmount?.toLocaleString() || 0} IQD</span>
                                <span className={`text-xs ${profit > 0 ? 'text-green-600' : 'text-red-600'}`}>
                                  ربح: {profit.toLocaleString()} IQD
                                </span>
                              </div>
                            )}

                            {/* Actions */}
                            <div className="flex items-center gap-1 flex-shrink-0">
                              {device.status === 'received' && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 w-8 p-0"
                                    onClick={(e) => { e.stopPropagation(); handleEdit(device); }}
                                    title="تعديل"
                                  >
                                    <Edit className="w-4 h-4" />
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 w-8 p-0 text-yellow-600"
                                    onClick={(e) => { e.stopPropagation(); updateMutation.mutate({ id: device.id, data: { status: 'in_progress' } }); }}
                                    title="بدء العمل"
                                  >
                                    <Wrench className="w-4 h-4" />
                                  </Button>
                                </>
                              )}
                              {device.status === 'in_progress' && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-8 w-8 p-0 text-green-600"
                                  onClick={(e) => { e.stopPropagation(); setCompleteId(device.id); }}
                                  title="إكمال الصيانة"
                                >
                                  <CheckCircle className="w-4 h-4" />
                                </Button>
                              )}
                              {device.status === 'completed' && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-8 w-8 p-0 text-primary"
                                  onClick={(e) => { e.stopPropagation(); setDeliverSingleConfirm({ id: device.id, deviceModel: device.deviceModel, chargeAmount: device.chargeAmount || 0 }); }}
                                  title="تسليم للزبون"
                                >
                                  <Truck className="w-4 h-4" />
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-8 w-8 p-0 text-primary"
                                onClick={(e) => { e.stopPropagation(); printReceipt(device); }}
                                title="طباعة إيصال"
                              >
                                <Printer className="w-4 h-4" />
                              </Button>
                              {(device.status === 'completed' || device.status === 'delivered') && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-8 w-8 p-0 text-green-600"
                                  onClick={(e) => { e.stopPropagation(); printDeliveryReceipt(device); }}
                                  title="طباعة إيصال تسليم"
                                >
                                  <Receipt className="w-4 h-4" />
                                </Button>
                              )}
                              {(device.status === 'completed' || device.status === 'delivered') && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-8 w-8 p-0 text-amber-600"
                                  onClick={(e) => { e.stopPropagation(); printInternalInvoice(device); }}
                                  title="فاتورة داخلية مفصلة"
                                >
                                  <FileText className="w-4 h-4" />
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-8 w-8 p-0 text-red-600"
                                onClick={(e) => { e.stopPropagation(); setDeleteId(device.id); }}
                                title="حذف"
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* Table View */}
      {viewMode === 'table' && (
      <Card className="bg-card border border-border rounded-2xl overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow className="bg-background">
              <TableHead className="text-right"><SortableHeader label="الزبون" field="customerName" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></TableHead>
              <TableHead className="text-right"><SortableHeader label="الجهاز" field="deviceModel" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></TableHead>
              <TableHead className="hidden md:table-cell text-right font-semibold text-foreground">المشكلة</TableHead>
              <TableHead className="hidden sm:table-cell text-right"><SortableHeader label="التاريخ" field="receivedDate" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></TableHead>
              <TableHead className="hidden lg:table-cell text-right"><SortableHeader label="التكلفة" field="partsCost" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></TableHead>
              <TableHead className="hidden lg:table-cell text-right"><SortableHeader label="السعر للزبون" field="customerPrice" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></TableHead>
              <TableHead className="hidden lg:table-cell text-right font-semibold text-foreground">الربح</TableHead>
              <TableHead className="hidden sm:table-cell text-right"><SortableHeader label="الحالة" field="status" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></TableHead>
              <TableHead className="text-right font-semibold text-foreground">الإجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedItems.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="text-center py-12 text-muted-foreground">
                  لا توجد طلبات صيانة
                </TableCell>
              </TableRow>
            ) : (
              sortedItems.map((item: any) => {
                const totalCost = (item.partsCost || 0) + (item.laborCost || 0);
                const profit = (item.chargeAmount || 0) - totalCost;
                return (
                  <TableRow key={item.id} className="hover:bg-background/50">
                    <TableCell>
                      <div>
                        <p className="font-medium text-foreground">{item.customerName}</p>
                        {item.customerPhone && (
                          <p className="text-sm text-muted-foreground">{item.customerPhone}</p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div>
                        <p className="font-medium text-foreground">{item.deviceModel}</p>
                        {item.deviceColor && (
                          <p className="text-sm text-muted-foreground">{item.deviceColor}</p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell max-w-xs truncate text-muted-foreground">
                      {item.issueDescription || "-"}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell text-muted-foreground">{formatDate(item.receivedDate)}</TableCell>
                    <TableCell className="hidden lg:table-cell">
                      {item.status === "completed" || item.status === "delivered" ? (
                        <div className="text-sm">
                          <p>قطع: {(item.partsCost || 0).toLocaleString()}</p>
                          <p>عمل: {(item.laborCost || 0).toLocaleString()}</p>
                        </div>
                      ) : "-"}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell font-medium">
                      {item.chargeAmount ? `${item.chargeAmount.toLocaleString()} IQD` : "-"}
                    </TableCell>
                    <TableCell className={`hidden lg:table-cell font-bold ${profit > 0 ? "text-green-600" : profit < 0 ? "text-red-600" : ""}`}>
                      {item.status === "completed" || item.status === "delivered" 
                        ? `${profit.toLocaleString()} IQD` 
                        : "-"}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">{getStatusBadge(item.status, item.paymentMethod)}</TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        {item.status === "received" && (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 w-8 p-0"
                              onClick={() => handleEdit(item)}
                            >
                              <Edit className="w-4 h-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 w-8 p-0 text-yellow-600"
                              onClick={() => updateMutation.mutate({ id: item.id, data: { status: "in_progress" } })}
                            >
                              <Wrench className="w-4 h-4" />
                            </Button>
                          </>
                        )}
                        {item.status === "in_progress" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 w-8 p-0 text-green-600"
                            onClick={() => setCompleteId(item.id)}
                          >
                            <CheckCircle className="w-4 h-4" />
                          </Button>
                        )}
                        {item.status === "completed" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 w-8 p-0 text-primary"
                            onClick={() => setDeliverSingleConfirm({ id: item.id, deviceModel: item.deviceModel, chargeAmount: item.chargeAmount || 0 })}
                          >
                            <Truck className="w-4 h-4" />
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 w-8 p-0 text-primary"
                          onClick={() => printReceipt(item)}
                          title="طباعة إيصال استلام"
                        >
                          <Printer className="w-4 h-4" />
                        </Button>
                        {(item.status === "completed" || item.status === "delivered") && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 w-8 p-0 text-green-600"
                            onClick={() => printDeliveryReceipt(item)}
                            title="طباعة إيصال تسليم"
                          >
                            <Receipt className="w-4 h-4" />
                          </Button>
                        )}
                        {(item.status === "completed" || item.status === "delivered") && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 w-8 p-0 text-amber-600"
                            onClick={() => printInternalInvoice(item)}
                            title="فاتورة داخلية مفصلة"
                          >
                            <FileText className="w-4 h-4" />
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 w-8 p-0 text-red-600"
                          onClick={() => setDeleteId(item.id)}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>
      )}

      {/* Pagination */}
      {extPagination && extPagination.totalPages > 1 && (
        <div className="mt-6 flex justify-center">
          <DataPagination
            pagination={extPagination}
            onPageChange={setExtPage}
          />
        </div>
      )}

      {/* Add/Edit Form Modal */}
      <ModalPortal>
      <AnimatePresence>
        {showForm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4"
            onClick={() => extFormUnsaved.confirmClose(() => { resetForm(); })}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className="bg-card rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6 border-b border-border">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                      <Wrench className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <h2 className="text-lg font-semibold text-foreground">
                        {editingId ? "تعديل طلب الصيانة" : "استلام جهاز للصيانة"}
                      </h2>
                      <p className="text-sm text-muted-foreground">صيانة خارجية</p>
                    </div>
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => extFormUnsaved.confirmClose(() => { resetForm(); })}>
                    <X className="w-5 h-5" />
                  </Button>
                </div>
              </div>

              <form onSubmit={handleSubmit} onChange={() => extFormUnsaved.markDirty()} className="p-6 space-y-4">
                {/* Customer Info Section */}
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2">
                    <Label>اسم الزبون *</Label>
                    <div className="mt-1">
                      <CustomerAutocomplete
                        value={formData.customerName}
                        onChange={(name, phone) => {
                          setFormData((prev) => ({
                            ...prev,
                            customerName: name,
                            ...(phone && !prev.customerPhone ? { customerPhone: phone } : {}),
                          }));
                        }}
                        placeholder="ابدأ بكتابة اسم الزبون..."
                      />
                    </div>
                  </div>

                  <div>
                    <Label>رقم الهاتف</Label>
                    <Input
                      value={formData.customerPhone}
                      onChange={(e) => setFormData({ ...formData, customerPhone: e.target.value })}
                      className="h-12 mt-1"
                      placeholder="07xxxxxxxxx"
                    />
                  </div>

                  <div>
                    <Label>تاريخ الاستلام</Label>
                    <Input
                      type="date"
                      value={formData.receivedDate}
                      onChange={(e) => setFormData({ ...formData, receivedDate: e.target.value })}
                      className="h-12 mt-1"
                    />
                  </div>

                  <div>
                    <Label>اسم الفني</Label>
                    <Input
                      value={formData.technicianName}
                      onChange={(e) => setFormData({ ...formData, technicianName: e.target.value })}
                      className="h-12 mt-1"
                      placeholder="اسم الفني"
                    />
                  </div>

                  {/* Multi-device toggle */}
                  {!editingId && (
                    <div className="col-span-2">
                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={multiMode}
                          onChange={(e) => setMultiMode(e.target.checked)}
                          className="w-4 h-4 rounded border-gray-300 text-primary focus:ring-purple-500"
                        />
                        <span className="text-sm font-medium text-foreground">استلام أكثر من جهاز لنفس الزبون</span>
                      </label>
                    </div>
                  )}
                </div>

                {/* Separator */}
                <div className="border-t border-border pt-4">
                  <p className="text-sm font-semibold text-foreground mb-3">معلومات الجهاز</p>
                </div>

                {/* Multi-device list */}
                {multiMode && multiDevices.length > 0 && (
                  <div className="space-y-2 mb-4">
                    <p className="text-xs text-muted-foreground">الأجهزة المضافة ({multiDevices.length}):</p>
                    {multiDevices.map((device, index) => (
                      <div key={index} className="flex items-center justify-between bg-primary/5 dark:bg-teal-900/20 rounded-lg px-3 py-2 border border-teal-200 dark:border-purple-800">
                        <div className="flex-1">
                          <span className="text-sm font-medium text-foreground">{device.deviceModel}</span>
                          {device.deviceColor && <span className="text-xs text-muted-foreground mr-2"> - {device.deviceColor}</span>}
                          {device.issueDescription && <p className="text-xs text-muted-foreground mt-0.5 truncate max-w-[250px]">{device.issueDescription}</p>}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-red-500 hover:text-red-700 hover:bg-red-50"
                          onClick={() => removeDeviceFromList(index)}
                        >
                          <X className="w-4 h-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Device fields */}
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2">
                    <Label>موديل الجهاز {!multiMode && '*'}</Label>
                    <Input
                      value={formData.deviceModel}
                      onChange={(e) => setFormData({ ...formData, deviceModel: e.target.value })}
                      className="h-12 mt-1"
                      placeholder="iPhone 15 Pro Max"
                      required={!multiMode || multiDevices.length === 0}
                    />
                  </div>

                  <div>
                    <Label>اللون</Label>
                    <Input
                      value={formData.deviceColor}
                      onChange={(e) => setFormData({ ...formData, deviceColor: e.target.value })}
                      className="h-12 mt-1"
                      placeholder="أسود"
                    />
                  </div>

                  <div>
                    <Label>IMEI</Label>
                    <Input
                      value={formData.deviceImei}
                      onChange={(e) => setFormData({ ...formData, deviceImei: e.target.value })}
                      className="h-12 mt-1 font-mono"
                      placeholder="123456789012345"
                    />
                  </div>

                  <div className="col-span-2">
                    <Label>وصف المشكلة</Label>
                    <Textarea
                      value={formData.issueDescription}
                      onChange={(e) => setFormData({ ...formData, issueDescription: e.target.value })}
                      className="mt-1"
                      placeholder="وصف المشكلة التي يعاني منها الجهاز..."
                      rows={3}
                    />
                  </div>

                  <div className="col-span-2">
                    <Label>ملاحظات</Label>
                    <Input
                      value={formData.notes}
                      onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                      className="h-12 mt-1"
                      placeholder="ملاحظات إضافية..."
                    />
                  </div>
                </div>

                {/* Add device button (multi-mode only) */}
                {multiMode && !editingId && (
                  <div className="pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={addDeviceToList}
                      className="w-full h-10 rounded-xl border-dashed border-purple-300 text-primary hover:bg-primary/5 hover:text-primary"
                    >
                      <Plus className="w-4 h-4 ml-1.5" />
                      إضافة جهاز آخر
                    </Button>
                  </div>
                )}

                <div className="flex gap-3 pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={resetForm}
                    className="flex-1 h-12 rounded-xl"
                  >
                    إلغاء
                  </Button>
                  <Button
                    type="submit"
                    className="flex-1 h-12 bg-teal-600 hover:bg-teal-700 rounded-xl"
                    disabled={createMutation.isPending || updateMutation.isPending}
                  >
                    {editingId ? "تحديث" : multiMode && multiDevices.length > 0 ? `استلام ${multiDevices.length + (formData.deviceModel ? 1 : 0)} جهاز` : "استلام الجهاز"}
                  </Button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      </ModalPortal>

      {/* Complete Maintenance Dialog */}
      <AlertDialog open={!!completeId} onOpenChange={() => setCompleteId(null)}>
        <AlertDialogContent className="bg-card rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <CheckCircle className="w-5 h-5 text-green-600" />
              إكمال الصيانة
            </AlertDialogTitle>
            <AlertDialogDescription>
              أدخل تكاليف الصيانة والسعر للزبون
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="py-4 space-y-4">
            <div>
              <Label className="text-sm font-medium text-muted-foreground">تكلفة قطع الغيار (IQD)</Label>
              <Input
                type="number"
                value={completeForm.partsCost || ""}
                onChange={(e) => setCompleteForm({ ...completeForm, partsCost: Number(e.target.value) })}
                placeholder="0"
                className="mt-2 h-11 bg-background border-0 rounded-xl"
              />
            </div>
            <div>
              <Label className="text-sm font-medium text-muted-foreground">تكلفة العمل/الصيانة (IQD)</Label>
              <Input
                type="number"
                value={completeForm.laborCost || ""}
                onChange={(e) => setCompleteForm({ ...completeForm, laborCost: Number(e.target.value) })}
                placeholder="0"
                className="mt-2 h-11 bg-background border-0 rounded-xl"
              />
            </div>
            <div>
              <Label className="text-sm font-medium text-muted-foreground">السعر للزبون (IQD)</Label>
              <Input
                type="number"
                value={completeForm.chargeAmount || ""}
                onChange={(e) => setCompleteForm({ ...completeForm, chargeAmount: Number(e.target.value) })}
                placeholder="0"
                className="mt-2 h-11 bg-background border-0 rounded-xl"
              />
            </div>
            <div>
              <Label className="text-sm font-medium text-muted-foreground">تاريخ الإكمال</Label>
              <Input
                type="date"
                value={completeForm.completedDate}
                onChange={(e) => setCompleteForm({ ...completeForm, completedDate: e.target.value })}
                className="mt-2 h-11 bg-background border-0 rounded-xl"
              />
            </div>
            <div className="p-3 bg-green-500/10 rounded-xl space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-sm text-green-700">إجمالي التكلفة:</span>
                <span className="font-medium text-green-800">
                  {(completeForm.partsCost + completeForm.laborCost).toLocaleString()} IQD
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-sm font-medium text-green-700">الربح المتوقع:</span>
                <span className="text-lg font-bold text-green-800">
                  {(completeForm.chargeAmount - completeForm.partsCost - completeForm.laborCost).toLocaleString()} IQD
                </span>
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
              إكمال الصيانة
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent className="bg-card rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-600">
              <Trash2 className="w-5 h-5" />
              حذف طلب الصيانة
            </AlertDialogTitle>
            <AlertDialogDescription>
              هل أنت متأكد من حذف هذا الطلب؟ لا يمكن التراجع عن هذا الإجراء.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteId && deleteMutation.mutate(deleteId)}
              className="bg-red-600 hover:bg-red-700 text-white rounded-xl"
            >
              حذف
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Single Deliver Confirmation Dialog */}
      <AlertDialog open={!!deliverSingleConfirm} onOpenChange={() => setDeliverSingleConfirm(null)}>
        <AlertDialogContent className="bg-card rounded-2xl" dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-primary">
              <Truck className="w-5 h-5" />
              تسليم الجهاز
            </AlertDialogTitle>
            <AlertDialogDescription className="text-right space-y-3">
              <span className="block text-base">هل تريد تسليم <strong className="text-foreground">{deliverSingleConfirm?.deviceModel}</strong> للزبون؟</span>
              <span className="block p-3 bg-muted rounded-xl">
                <span className="flex items-center justify-between">
                  <span className="text-muted-foreground">المبلغ:</span>
                  <span className="font-bold text-green-600 text-lg">{deliverSingleConfirm?.chargeAmount?.toLocaleString()} د.ع</span>
                </span>
              </span>
              <span className="block mt-3">
                <span className="block text-sm text-muted-foreground mb-2">طريقة الدفع:</span>
                <span className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setDeliverPaymentMethod("cash")}
                    className={`flex-1 py-2 px-3 rounded-lg text-sm font-medium border transition-all ${
                      deliverPaymentMethod === "cash"
                        ? "bg-green-100 border-green-500 text-green-700 dark:bg-green-900/30 dark:text-green-300"
                        : "bg-card border-border text-muted-foreground hover:border-foreground/30"
                    }`}
                  >
                    💵 نقدي
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeliverPaymentMethod("card")}
                    className={`flex-1 py-2 px-3 rounded-lg text-sm font-medium border transition-all ${
                      deliverPaymentMethod === "card"
                        ? "bg-primary/10 border-primary text-primary dark:bg-emerald-900/30 dark:text-emerald-300"
                        : "bg-card border-border text-muted-foreground hover:border-foreground/30"
                    }`}
                  >
                    💳 بطاقة
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeliverPaymentMethod("credit")}
                    className={`flex-1 py-2 px-3 rounded-lg text-sm font-medium border transition-all ${
                      deliverPaymentMethod === "credit"
                        ? "bg-amber-100 border-amber-500 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
                        : "bg-card border-border text-muted-foreground hover:border-foreground/30"
                    }`}
                  >
                    📋 آجل
                  </button>
                </span>
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex gap-2 sm:gap-2">
            <AlertDialogCancel className="rounded-xl">إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deliverSingleConfirm) {
                  deliverMutation.mutate({ id: deliverSingleConfirm.id, paymentMethod: deliverPaymentMethod });
                  setDeliverSingleConfirm(null);
                  setDeliverPaymentMethod("cash");
                }
              }}
              className="bg-primary hover:bg-primary/90 text-white rounded-xl"
            >
              <Truck className="w-4 h-4 ml-1" />
              تأكيد التسليم
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Deliver All Confirmation Dialog */}
      <AlertDialog open={!!deliverAllConfirm} onOpenChange={() => setDeliverAllConfirm(null)}>
        <AlertDialogContent className="bg-card rounded-2xl" dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-primary">
              <CheckCheck className="w-5 h-5" />
              تأكيد تسليم جميع الأجهزة
            </AlertDialogTitle>
            <AlertDialogDescription className="text-right space-y-3">
              <span className="block text-base">هل تريد تسليم جميع الأجهزة المكتملة للزبون <strong className="text-foreground">{deliverAllConfirm?.customerName}</strong>؟</span>
              <span className="block mt-3 p-3 bg-muted rounded-xl space-y-2">
                <span className="flex items-center justify-between">
                  <span className="text-muted-foreground">عدد الأجهزة:</span>
                  <span className="font-bold text-foreground text-lg">{deliverAllConfirm?.count} جهاز</span>
                </span>
                <span className="flex items-center justify-between border-t border-border pt-2">
                  <span className="text-muted-foreground">المبلغ الإجمالي:</span>
                  <span className="font-bold text-green-600 text-lg">{deliverAllConfirm?.totalAmount?.toLocaleString()} د.ع</span>
                </span>
              </span>
              <span className="block mt-3">
                <span className="block text-sm text-muted-foreground mb-2">طريقة الدفع:</span>
                <span className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setDeliverPaymentMethod("cash")}
                    className={`flex-1 py-2 px-3 rounded-lg text-sm font-medium border transition-all ${
                      deliverPaymentMethod === "cash"
                        ? "bg-green-100 border-green-500 text-green-700 dark:bg-green-900/30 dark:text-green-300"
                        : "bg-card border-border text-muted-foreground hover:border-foreground/30"
                    }`}
                  >
                    💵 نقدي
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeliverPaymentMethod("card")}
                    className={`flex-1 py-2 px-3 rounded-lg text-sm font-medium border transition-all ${
                      deliverPaymentMethod === "card"
                        ? "bg-primary/10 border-primary text-primary dark:bg-emerald-900/30 dark:text-emerald-300"
                        : "bg-card border-border text-muted-foreground hover:border-foreground/30"
                    }`}
                  >
                    💳 بطاقة
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeliverPaymentMethod("credit")}
                    className={`flex-1 py-2 px-3 rounded-lg text-sm font-medium border transition-all ${
                      deliverPaymentMethod === "credit"
                        ? "bg-amber-100 border-amber-500 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
                        : "bg-card border-border text-muted-foreground hover:border-foreground/30"
                    }`}
                  >
                    📋 آجل
                  </button>
                </span>
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex gap-2 sm:gap-2">
            <AlertDialogCancel className="rounded-xl">إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deliverAllConfirm) {
                  deliverAllMutation.mutate({ ids: deliverAllConfirm.ids, paymentMethod: deliverPaymentMethod });
                  setDeliverAllConfirm(null);
                  setDeliverPaymentMethod("cash");
                }
              }}
              className="bg-primary hover:bg-primary/90 text-white rounded-xl"
            >
              <CheckCheck className="w-4 h-4 ml-1" />
              تأكيد التسليم
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
            </AlertDialog>

      <UnsavedChangesDialog
        open={extFormUnsaved.showDialog}
        onConfirm={extFormUnsaved.handleConfirmClose}
        onCancel={extFormUnsaved.handleCancelClose}
      />
    </>
  );
}
// ==========================================
// MAIN MAINTENANCE PAGE WITH TABS
// ==========================================
