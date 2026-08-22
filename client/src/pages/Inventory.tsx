/*
 * DESIGN: Milon - Apple-Inspired Elegant Theme
 * Inventory Management Page - Unified for ALL product types
 * Supports: phone, accessory, spare_part, other
 */

import { useState, useMemo } from "react";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { UnsavedChangesDialog } from "@/components/UnsavedChangesDialog";
import { trpc } from "@/lib/trpc";
import { motion, AnimatePresence } from "framer-motion";
import { ModalPortal } from "@/components/ModalPortal";
import { PageSkeleton } from "@/components/TableSkeleton";
import { SortableHeader, useTableSort } from "@/components/SortableHeader";
import { ImageUpload } from "@/components/ImageUpload";
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  Smartphone,
  Package,
  X,
  Save,
  CheckCircle,
  Clock,
  ShoppingCart,
  Hash,
  Upload,
  Download,
  FileSpreadsheet,
  Wrench,
  Headphones,
  Cog,
  Box,
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Banknote,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { useInventoryStore } from "@/hooks/useInventoryStore";
import { useSuppliersStore } from "@/hooks/useSuppliersStore";
import { InventoryItem, NewInventoryItem } from "@/types/inventory";
import { BarcodeScanInput } from "@/components/BarcodeScanInput";
import { Link } from "wouter";
import { playSuccessSound } from "@/lib/scanSounds";
import { toast } from "sonner";
import { StatsCard } from "@/components/StatsCard";
import type { ProductType } from "@/types/sales";
import { IPHONE_MODELS, IPHONE_COLORS } from "@shared/iphone-models";
import { ModelCombobox } from "@/components/ModelCombobox";
import { ColorCombobox } from "@/components/ColorCombobox";
import { SupplierCombobox } from "@/components/SupplierCombobox";

// Product type labels and icons
const PRODUCT_TYPE_LABELS: Record<ProductType, string> = {
  phone: "هاتف",
  accessory: "إكسسوار",
  spare_part: "قطعة غيار",
  other: "أخرى",
};

const PRODUCT_TYPE_ICONS: Record<ProductType, any> = {
  phone: Smartphone,
  accessory: Headphones,
  spare_part: Cog,
  other: Box,
};

export default function Inventory() {
  // Pagination state
  const [page, setPage] = useState(1);
  const [pageLimit, setPageLimit] = useState(50);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");

  const {
    inventory,
    isLoading,
    pagination,
    addItem,
    updateItem,
    updateItemWithSync,
    deleteItem,
    inStockItems,
    soldItems,
  } = useInventoryStore({
    page,
    limit: pageLimit,
    search: searchQuery || undefined,
    productType: typeFilter !== "all" ? typeFilter : undefined,
    status: statusFilter !== "all" ? statusFilter : undefined,
  });
  const { suppliers } = useSuppliersStore();
  
  // Low stock alerts
  const { data: lowStockCount = 0 } = trpc.lowStockAlerts.count.useQuery(undefined);
  const { data: lowStockItems = [] } = trpc.lowStockAlerts.list.useQuery(undefined,  { enabled: lowStockCount > 0 });
  const [showLowStockPanel, setShowLowStockPanel] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const invFormUnsaved = useUnsavedChanges();
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importData, setImportData] = useState<any[]>([]);
  const [importError, setImportError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [sendToMaintenanceId, setSendToMaintenanceId] = useState<string | null>(null);
  const [maintenanceForm, setMaintenanceForm] = useState({
    description: "",
    technicianName: "",
  });


  // Form state - supports all product types
  const [formData, setFormData] = useState<NewInventoryItem & { quantity: number }>({
    name: "",
    productType: "phone",
    supplierId: "",
    supplierName: "",
    model: "",
    modelNumber: "",
    modelType: "",
    storage: "",
    color: "",
    imei: "",
    purchaseDate: new Date().toISOString().split("T")[0],
    imageUrl: "",
    quantity: 1,
    minQuantity: 0,
    salePriceDinar: 0,
  });

  // Multiple IMEI inputs for bulk add (phones only)
  const [imeiList, setImeiList] = useState<string[]>([""]);
  const [colorList, setColorList] = useState<string[]>([""]);

  // Filter inventory
  // Filtering is now done server-side via useInventoryStore options
  // Reset page when filters change
  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    setPage(1);
  };
  const handleStatusFilterChange = (val: string) => {
    setStatusFilter(val);
    setPage(1);
  };
  const handleTypeFilterChange = (val: string) => {
    setTypeFilter(val);
    setPage(1);
  };

  const filteredInventory = inventory;

  const { sortField, sortDirection, handleSort, sortedData: sortedInventory } = useTableSort(filteredInventory);

  // Stats by type
  const typeStats = useMemo(() => {
    const phones = inventory.filter(i => i.productType === "phone");
    const accessories = inventory.filter(i => i.productType === "accessory");
    const spareParts = inventory.filter(i => i.productType === "spare_part");
    const other = inventory.filter(i => i.productType === "other");
    // Calculate total inventory value at selling price (in_stock items only)
    const totalSaleValue = inventory
      .filter(i => i.status === "in_stock")
      .reduce((sum, i) => sum + ((i.salePriceDinar || 0) * (i.quantity || 1)), 0);
    return {
      phones: phones.filter(i => i.status === "in_stock").length,
      accessories: accessories.filter(i => i.status === "in_stock").reduce((sum, i) => sum + (i.quantity || 1), 0),
      spareParts: spareParts.filter(i => i.status === "in_stock").reduce((sum, i) => sum + (i.quantity || 1), 0),
      other: other.filter(i => i.status === "in_stock").reduce((sum, i) => sum + (i.quantity || 1), 0),
      totalSaleValue,
    };
  }, [inventory]);

  const resetForm = () => {
    setFormData({
      name: "",
      productType: "phone",
      supplierId: "",
      supplierName: "",
      model: "",
      modelNumber: "",
      modelType: "",
      storage: "",
      color: "",
      imei: "",
      purchaseDate: new Date().toISOString().split("T")[0],
      quantity: 1,
      minQuantity: 0,
    });
    setImeiList([""]);
    setColorList([""]);
    setEditingItem(null);
    setShowForm(false);
    invFormUnsaved.resetDirty();
  };

  const handleSupplierChange = (supplierId: string) => {
    const supplier = suppliers.find((s) => s.id === supplierId);
    setFormData({
      ...formData,
      supplierId,
      supplierName: supplier?.name || "",
    });
  };

  const handleQuantityChange = (quantity: number) => {
    const newQuantity = Math.max(1, Math.min(100, quantity));
    setFormData({ ...formData, quantity: newQuantity });
    
    if (formData.productType === "phone") {
      // Adjust IMEI list to match quantity
      const newImeiList = [...imeiList];
      while (newImeiList.length < newQuantity) {
        newImeiList.push("");
      }
      while (newImeiList.length > newQuantity) {
        newImeiList.pop();
      }
      setImeiList(newImeiList);
      
      // Adjust color list to match quantity
      const newColorList = [...colorList];
      while (newColorList.length < newQuantity) {
        newColorList.push(colorList[0] || "");
      }
      while (newColorList.length > newQuantity) {
        newColorList.pop();
      }
      setColorList(newColorList);
    }
  };

  const handleImeiChange = (index: number, value: string) => {
    const newImeiList = [...imeiList];
    newImeiList[index] = value;
    setImeiList(newImeiList);
  };

  const handleColorChange = (index: number, value: string) => {
    const newColorList = [...colorList];
    newColorList[index] = value;
    setColorList(newColorList);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!formData.supplierId) {
      toast.error("يرجى اختيار المورد");
      return;
    }

    if (formData.productType === "phone") {
      // Phone mode
      const combinedModel = formData.model || "";
      
      if (!combinedModel.trim()) {
        toast.error("يرجى اختيار الموديل");
        return;
      }

      if (editingItem) {
        // Update single phone item
        if (!(formData.imei || "").trim()) {
          toast.error("IMEI مطلوب");
          return;
        }
        
        const updateData = {
          supplierId: formData.supplierId,
          supplierName: formData.supplierName,
          model: combinedModel,
          productType: formData.productType as ProductType,
          color: formData.color,
          imei: formData.imei,
          storage: formData.storage,
          imageUrl: formData.imageUrl,
          salePriceDinar: formData.salePriceDinar || 0,
        };
        
        if (editingItem.status === "sold") {
          updateItemWithSync(editingItem.id, updateData);
          toast.success("تم تحديث الجهاز والفاتورة المرتبطة");
        } else {
          updateItem(editingItem.id, updateData);
          toast.success("تم تحديث العنصر");
        }
      } else {
        // Add multiple phone items
        const validImeis = imeiList.filter((imei) => imei.trim() !== "");
        if (validImeis.length === 0) {
          toast.error("يرجى إدخال IMEI واحد على الأقل");
          return;
        }

        const uniqueImeis = new Set(validImeis);
        if (uniqueImeis.size !== validImeis.length) {
          toast.error("يوجد IMEI مكرر في القائمة");
          return;
        }

        const existingImeis = validImeis.filter((imei) =>
          inventory.some((item) => item.imei === imei)
        );
        if (existingImeis.length > 0) {
          toast.error(`IMEI موجود مسبقاً: ${existingImeis[0]}`);
          return;
        }

        validImeis.forEach((imei, index) => {
          const originalIndex = imeiList.findIndex((i) => i === imei);
          const itemColor = colorList[originalIndex] || formData.color || "";
          addItem({
            name: combinedModel || "Phone",
            productType: "phone",
            supplierId: formData.supplierId,
            supplierName: formData.supplierName,
            model: combinedModel,
            storage: formData.storage,
            color: itemColor,
            imei: imei.trim(),
            imageUrl: formData.imageUrl,
          });
        });

        toast.success(`تم إضافة ${validImeis.length} جهاز`);
      }
    } else {
      // Non-phone mode (accessory, spare_part, other)
      if (!formData.name.trim()) {
        toast.error("يرجى إدخال اسم المنتج");
        return;
      }
      if (formData.quantity <= 0) {
        toast.error("يرجى إدخال الكمية");
        return;
      }

      if (editingItem) {
        updateItem(editingItem.id, {
          name: formData.name,
          productType: formData.productType as ProductType,
          supplierId: formData.supplierId,
          color: formData.color,
          quantity: formData.quantity,
          minQuantity: formData.minQuantity,
          imageUrl: formData.imageUrl,
          salePriceDinar: formData.salePriceDinar || 0,
        });
        toast.success("تم تحديث العنصر");
      } else {
        addItem({
          name: formData.name,
          productType: formData.productType as ProductType,
          supplierId: formData.supplierId,
          supplierName: formData.supplierName,
          model: formData.name,
          color: formData.color,
          quantity: formData.quantity,
          minQuantity: formData.minQuantity,
          imageUrl: formData.imageUrl,
        });
        toast.success("تم إضافة العنصر");
      }
    }
    resetForm();
  };

  const handleEdit = (item: InventoryItem) => {
    setFormData({
      name: item.name || item.model || "",
      productType: item.productType || "phone",
      supplierId: item.supplierId || "",
      supplierName: "",
      model: item.model || "",
      modelNumber: "",
      modelType: "",
      storage: item.storage || "",
      color: item.color || "",
      imei: item.imei || "",
      purchaseDate: item.purchaseDate || "",
      quantity: item.quantity || 1,
      minQuantity: item.minQuantity || 0,
      imageUrl: item.imageUrl || "",
      salePriceDinar: item.salePriceDinar || 0,
    });
    setImeiList([item.imei || ""]);
    setColorList([item.color || ""]);
    setEditingItem(item);
    setShowForm(true);
  };

  const handleDelete = () => {
    if (deleteId) {
      deleteItem(deleteId);
      toast.success("تم حذف العنصر");
      setDeleteId(null);
    }
  };

  // Excel Import/Export Functions
  const handleExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportError(null);
    setImportData([]);

    try {
      const XLSX = await import('xlsx');
      const reader = new FileReader();
      
      reader.onload = (event) => {
        try {
          const data = new Uint8Array(event.target?.result as ArrayBuffer);
          const workbook = XLSX.read(data, { type: 'array' });
          const sheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[sheetName];
          const jsonData = XLSX.utils.sheet_to_json(worksheet);

          const transformedData = jsonData.map((row: any, index: number) => {
            const model = row['Model'] || row['model'] || row['الموديل'] || '';
            const color = row['Color'] || row['color'] || row['اللون'] || '';
            const imei = String(row['IMEI'] || row['imei'] || row['الرقم التسلسلي'] || '');
            const storage = row['Storage'] || row['storage'] || row['السعة'] || '';
            const supplierName = row['Supplier'] || row['supplier'] || row['المورد'] || '';
            const notes = row['Notes'] || row['notes'] || row['ملاحظات'] || '';

            return {
              rowNumber: index + 2,
              model,
              color,
              imei,
              storage,
              supplierName,
              notes,
              isValid: model && color && imei,
              error: !model ? 'Model required' : !color ? 'Color required' : !imei ? 'IMEI required' : null
            };
          });

          setImportData(transformedData);
          setShowImportModal(true);
        } catch (err) {
          setImportError('Failed to parse Excel file. Please check the format.');
          toast.error('فشل في قراءة ملف Excel');
        }
      };

      reader.readAsArrayBuffer(file);
    } catch (err) {
      setImportError('Failed to read file');
      toast.error('فشل في قراءة الملف');
    }

    e.target.value = '';
  };

  const handleConfirmImport = async () => {
    const validItems = importData.filter(item => item.isValid);
    if (validItems.length === 0) {
      toast.error('لا توجد عناصر صالحة للاستيراد');
      return;
    }

    setIsImporting(true);
    let successCount = 0;
    let errorCount = 0;

    for (const item of validItems) {
      try {
        let supplierId = '';
        if (item.supplierName) {
          const supplier = suppliers.find(s => s.name.toLowerCase() === item.supplierName.toLowerCase());
          if (supplier) supplierId = supplier.id;
        }

        await addItem({
          name: item.model || "Phone",
          productType: "phone",
          model: item.model,
          color: item.color,
          imei: item.imei,
          storage: item.storage,
          supplierId,
          supplierName: item.supplierName,
          notes: item.notes,
        });
        successCount++;
      } catch (err) {
        errorCount++;
      }
    }

    setIsImporting(false);
    setShowImportModal(false);
    setImportData([]);

    if (successCount > 0) {
      toast.success(`تم استيراد ${successCount} عنصر بنجاح`);
    }
    if (errorCount > 0) {
      toast.error(`فشل استيراد ${errorCount} عنصر`);
    }
  };

  const downloadTemplate = async () => {
    const XLSX = await import('xlsx');
    const templateData = [
      {
        'Model': 'iPhone 13 Pro Max 256GB',
        'Color': 'Gold',
        'IMEI': '352396471872693',
        'Storage': '256GB',
        'Supplier': 'Test Supplier',
        'Notes': 'Sample item'
      }
    ];

    const ws = XLSX.utils.json_to_sheet(templateData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Inventory');
    XLSX.writeFile(wb, 'inventory_template.xlsx');
    toast.success('تم تحميل القالب');
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "in_stock":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-primary/10 text-primary rounded-full text-[12px] font-medium">
            <CheckCircle className="w-3.5 h-3.5" />
            متوفر
          </span>
        );
      case "sold":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-500/10 text-amber-500 rounded-full text-[12px] font-medium">
            <ShoppingCart className="w-3.5 h-3.5" />
            مباع
          </span>
        );
      case "reserved":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-primary/10 text-primary rounded-full text-[12px] font-medium">
            <Clock className="w-3.5 h-3.5" />
            محجوز
          </span>
        );
      default:
        return null;
    }
  };

  const getProductTypeBadge = (productType: string | undefined) => {
    const type = (productType || "phone") as ProductType;
    const Icon = PRODUCT_TYPE_ICONS[type];
    const label = PRODUCT_TYPE_LABELS[type];
    const colors: Record<ProductType, string> = {
      phone: "bg-primary/10 text-primary",
      accessory: "bg-primary/50/10 text-primary",
      spare_part: "bg-amber-500/10 text-amber-500",
      other: "bg-secondary/500/10 text-muted-foreground",
    };
    return (
      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium ${colors[type]}`}>
        <Icon className="w-3 h-3" />
        {label}
      </span>
    );
  };

  const getItemStatusBadge = (itemStatus: string | null | undefined) => {
    switch (itemStatus) {
      case "new":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 text-green-700 rounded text-[11px] font-medium">
            جديد
          </span>
        );
      case "needs_maintenance":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-yellow-100 text-yellow-700 rounded text-[11px] font-medium">
            يحتاج صيانة
          </span>
        );
      case "in_maintenance":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-100 text-amber-700 rounded text-[11px] font-medium">
            في الصيانة
          </span>
        );
      case "ready":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-primary/10 text-primary rounded text-[11px] font-medium">
            جاهز
          </span>
        );
      default:
        return null;
    }
  };

  // Helper to get supplier name from supplierId
  const getSupplierName = (supplierId: string | undefined) => {
    if (!supplierId) return "-";
    const supplier = suppliers.find(s => s.id === supplierId);
    return supplier?.name || "-";
  };

  if (isLoading) {
    return (
      <>
        <PageSkeleton stats={4} rows={10} columns={7} />
      </>
    );
  }

  return (
    <>
    <>
      {/* Page Header */}
      <div className="page-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="page-title">المخزون</h1>
          <p className="page-subtitle">إدارة جميع المنتجات (هواتف، إكسسوارات، قطع غيار)</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={downloadTemplate}
            variant="outline"
            size="sm"
            className="flex-shrink-0"
          >
            <Download className="w-4 h-4 sm:ml-1.5" />
            <span className="hidden sm:inline">قالب</span>
          </Button>
          <label className="cursor-pointer">
            <input
              type="file"
              accept=".xlsx,.xls"
              onChange={handleExcelImport}
              className="hidden"
            />
            <Button variant="outline" size="sm" asChild className="flex-shrink-0">
              <span>
                <Upload className="w-4 h-4 sm:ml-1.5" />
                <span className="hidden sm:inline">استيراد</span>
              </span>
            </Button>
          </label>
          <Link href="/inventory/movements">
            <Button variant="outline" size="sm" className="flex-shrink-0">
              <ArrowDownCircle className="w-4 h-4 sm:ml-1.5" />
              <span className="hidden sm:inline">سجل الحركات</span>
            </Button>
          </Link>
          <Button
            onClick={() => setShowForm(true)}
            className="btn-primary flex-shrink-0"
          >
            <Plus className="w-4 h-4 sm:ml-1.5" />
            <span className="hidden sm:inline">إضافة عنصر</span>
          </Button>
        </div>
      </div>

      {/* Main Content */}
      <div>
        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
          <StatsCard
            title="هواتف متوفرة"
            value={typeStats.phones}
            icon={Smartphone}
            glow="emerald"
            delay={0.1}
          />
          <StatsCard
            title="إكسسوارات"
            value={typeStats.accessories}
            icon={Headphones}
            glow="teal"
            delay={0.15}
          />
          <StatsCard
            title="قطع غيار"
            value={typeStats.spareParts}
            icon={Cog}
            glow="gold"
            delay={0.2}
          />
          <StatsCard
            title="إجمالي العناصر"
            value={inStockItems.length + soldItems.length}
            icon={Package}
            glow="gold"
            delay={0.25}
          />
          <StatsCard
            title="قيمة المخزون (بيع)"
            value={`${typeStats.totalSaleValue.toLocaleString()} IQD`}
            icon={Banknote}
            glow="emerald-light"
            isText
            delay={0.3}
          />
        </div>

        {/* Low Stock Alert Banner */}
        {lowStockCount > 0 && (
          <div
            className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between cursor-pointer hover:bg-amber-100 transition-colors animate-fade-in"
            onClick={() => setShowLowStockPanel(!showLowStockPanel)}
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-500" />
              <span className="text-amber-800 font-medium text-sm">
                تنبيه: {lowStockCount} منتج وصل للحد الأدنى من المخزون
              </span>
            </div>
            <Button variant="ghost" size="sm" className="text-amber-700 hover:text-amber-900">
              {showLowStockPanel ? "إخفاء" : "عرض التفاصيل"}
            </Button>
          </div>
        )}

        {/* Low Stock Items Panel */}
        <AnimatePresence>
          {showLowStockPanel && lowStockItems.length > 0 && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="mb-4 overflow-hidden"
            >
              <div className="bg-white border border-amber-200 rounded-xl p-4 shadow-sm">
                <h3 className="text-sm font-semibold text-amber-800 mb-3 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4" />
                  المنتجات منخفضة المخزون
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-amber-100">
                        <th className="text-right py-2 px-3 text-amber-700 font-medium">المنتج</th>
                        <th className="text-right py-2 px-3 text-amber-700 font-medium">النوع</th>
                        <th className="text-center py-2 px-3 text-amber-700 font-medium">الكمية الحالية</th>
                        <th className="text-center py-2 px-3 text-amber-700 font-medium">الحد الأدنى</th>
                        <th className="text-center py-2 px-3 text-amber-700 font-medium">الحالة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lowStockItems.map((item: any) => (
                        <tr key={item.id} className="border-b border-amber-50 hover:bg-amber-50/50">
                          <td className="py-2 px-3 font-medium text-gray-900">{item.name}</td>
                          <td className="py-2 px-3 text-gray-600">
                            {item.productType === "phone" ? "هاتف" : item.productType === "accessory" ? "إكسسوار" : item.productType === "spare_part" ? "قطعة غيار" : "أخرى"}
                          </td>
                          <td className="text-center py-2 px-3">
                            <span className={`font-bold ${item.quantity === 0 ? "text-red-600" : "text-amber-600"}`}>
                              {item.quantity}
                            </span>
                          </td>
                          <td className="text-center py-2 px-3 text-gray-500">{item.minQuantity}</td>
                          <td className="text-center py-2 px-3">
                            {item.quantity === 0 ? (
                              <span className="px-2 py-0.5 bg-red-100 text-red-700 rounded-full text-xs font-medium">نفذ</span>
                            ) : (
                              <span className="px-2 py-0.5 bg-amber-100 text-amber-700 rounded-full text-xs font-medium">منخفض</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Product Type Tabs */}
        <div className="flex gap-2 overflow-x-auto pb-3 mb-4 scrollbar-hide">
          {[
            { key: "all", label: "الكل", icon: Package },
            { key: "phone", label: "هواتف", icon: Smartphone },
            { key: "accessory", label: "إكسسوارات", icon: Headphones },
            { key: "spare_part", label: "قطع غيار", icon: Cog },
            { key: "other", label: "أخرى", icon: Box },
          ].map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => handleTypeFilterChange(key)}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-all ${
                typeFilter === key
                  ? "bg-primary/20 text-primary border border-primary/30"
                  : "bg-card text-muted-foreground border border-border hover:border-primary/20"
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </div>

        {/* Search and Filter */}
        <div
          className="flex flex-col sm:flex-row gap-4 mb-6 animate-fade-in"
        >
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" strokeWidth={1.75} />
            <Input
              placeholder="بحث بالاسم، الموديل، اللون، IMEI..."
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
              className="h-12 pl-12 pr-4 bg-card border border-border rounded-lg text-[15px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:ring-1 focus:ring-primary transition-colors"
            />
          </div>
          <Select value={statusFilter} onValueChange={handleStatusFilterChange}>
            <SelectTrigger className="h-12 w-[160px] bg-card border border-border rounded-lg text-[15px] text-foreground">
              <SelectValue placeholder="الحالة" />
            </SelectTrigger>
            <SelectContent className="bg-card border-0 rounded-xl shadow-xl">
              <SelectItem value="all">الكل</SelectItem>
              <SelectItem value="in_stock">متوفر</SelectItem>
              <SelectItem value="sold">مباع</SelectItem>
              <SelectItem value="reserved">محجوز</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Inventory List */}
        <div
          className="bg-card rounded-lg shadow-sm border border-border overflow-hidden animate-fade-in"
        >
          {sortedInventory.length === 0 ? (
            <div className="py-16 text-center">
              <div className="w-16 h-16 bg-background rounded-2xl flex items-center justify-center mx-auto mb-4">
                <Package className="w-8 h-8 text-muted-foreground" strokeWidth={1.5} />
              </div>
              <p className="text-[17px] font-medium text-foreground mb-1">لا توجد عناصر</p>
              <p className="text-[15px] text-muted-foreground">اضغط "إضافة عنصر" لإضافة أول عنصر</p>
            </div>
          ) : (
            <>
            {/* Mobile Card View */}
            <div className="md:hidden p-3 space-y-2.5">
              {sortedInventory.map((item) => {
                const isPhone = item.productType === "phone";
                const Icon = PRODUCT_TYPE_ICONS[(item.productType || "phone") as ProductType];
                return (
                  <div key={item.id} className="clean-card p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {item.imageUrl ? (
                          <img src={item.imageUrl} alt={item.name} className="w-10 h-10 rounded-lg object-cover border border-border shrink-0" />
                        ) : (
                          <div className="w-10 h-10 rounded-lg bg-background flex items-center justify-center border border-border shrink-0">
                            <Icon className="w-5 h-5 text-muted-foreground" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-foreground truncate">{item.name || item.model || "-"}</p>
                          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                            {getProductTypeBadge(item.productType)}
                            {item.color && <span className="text-[11px] text-muted-foreground">{item.color}</span>}
                          </div>
                          {isPhone && item.imei && (
                            <p className="text-[10px] font-mono text-muted-foreground mt-0.5 truncate">{item.imei}</p>
                          )}
                          {!isPhone && item.quantity && item.quantity > 1 && (
                            <p className="text-[11px] text-muted-foreground mt-0.5">الكمية: {item.quantity}</p>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0 text-left">
                        {getStatusBadge(item.status)}
                      </div>
                    </div>
                    {/* Actions row */}
                    <div className="flex items-center justify-between mt-2.5 pt-2 border-t border-border/30">
                      <span className="text-[11px] text-muted-foreground">{getSupplierName(item.supplierId)}</span>
                      <div className="flex items-center gap-1">
                        {item.status !== "sold" && (item as any).itemStatus !== "in_maintenance" && (
                          <Button variant="ghost" size="icon" onClick={() => setSendToMaintenanceId(item.id)} className="h-7 w-7 rounded text-muted-foreground hover:text-amber-600 hover:bg-amber-50">
                            <Wrench className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" onClick={() => handleEdit(item)} className="h-7 w-7 rounded text-muted-foreground hover:text-primary hover:bg-primary/10">
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => setDeleteId(item.id)} className="h-7 w-7 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10">
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table View */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border">
                    <th className="hidden sm:table-cell text-right px-4 py-4"><SortableHeader label="النوع" field="productType" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></th>
                    <th className="text-right px-4 py-4"><SortableHeader label="المنتج" field="name" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></th>
                    <th className="hidden md:table-cell text-right px-4 py-4"><SortableHeader label="اللون" field="color" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></th>
                    <th className="hidden lg:table-cell text-right px-4 py-4 text-[12px] font-semibold text-muted-foreground uppercase tracking-wider">IMEI / الكمية</th>
                    <th className="hidden xl:table-cell text-right px-4 py-4"><SortableHeader label="المورد" field="supplierName" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></th>
                    <th className="hidden sm:table-cell text-center px-4 py-4"><SortableHeader label="الحالة" field="status" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} className="justify-center" /></th>
                    <th className="text-center px-4 py-4 text-[12px] font-semibold text-muted-foreground uppercase tracking-wider">الإجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedInventory.map((item, index) => {
                    const isPhone = item.productType === "phone";
                    return (
                      <tr
                        key={item.id}
                        className="border-b border-border last:border-0 hover:bg-background/50 transition-colors group"
                      >
                        <td className="hidden sm:table-cell px-4 py-3">
                          {getProductTypeBadge(item.productType)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            {item.imageUrl ? (
                              <img src={item.imageUrl} alt={item.name} className="w-9 h-9 rounded-lg object-cover border border-white/10" />
                            ) : (
                              <div className="w-9 h-9 rounded-lg bg-background flex items-center justify-center border border-white/10">
                                {(() => { const Icon = PRODUCT_TYPE_ICONS[(item.productType || "phone") as ProductType]; return <Icon className="w-4 h-4 text-muted-foreground" />; })()}
                              </div>
                            )}
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[14px] font-medium text-foreground">{item.name || item.model || "-"}</span>
                                {item.status === "in_stock" && !item.salePriceDinar && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-100 text-red-700 border border-red-200" title="لم يتم تحديد سعر البيع">
                                    <AlertTriangle className="w-3 h-3" />
                                    بدون سعر
                                  </span>
                                )}
                              </div>
                              {isPhone && item.storage && (
                                <span className="text-[12px] text-muted-foreground">{item.storage}</span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="hidden md:table-cell px-4 py-3">
                          <span className="text-[14px] text-foreground">{item.color || "-"}</span>
                        </td>
                        <td className="hidden lg:table-cell px-4 py-3">
                          {isPhone ? (
                            <span className="text-[13px] font-mono text-muted-foreground">{item.imei || "-"}</span>
                          ) : (
                            <span className="text-[14px] font-medium text-foreground">×{item.quantity || 1}</span>
                          )}
                        </td>
                        <td className="hidden xl:table-cell px-4 py-3">
                          <span className="text-[14px] text-foreground">{getSupplierName(item.supplierId)}</span>
                        </td>

                        <td className="hidden sm:table-cell px-4 py-3 text-center">
                          {getStatusBadge(item.status)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-center gap-1">
                            {item.status !== "sold" && (item as any).itemStatus !== "in_maintenance" && (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => setSendToMaintenanceId(item.id)}
                                className="h-8 w-8 rounded-lg text-muted-foreground hover:text-amber-600 hover:bg-amber-50"
                                title="إرسال للصيانة"
                              >
                                <Wrench className="w-4 h-4" strokeWidth={1.75} />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleEdit(item)}
                              className="h-8 w-8 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10"
                            >
                              <Pencil className="w-4 h-4" strokeWidth={1.75} />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setDeleteId(item.id)}
                              className="h-8 w-8 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                            >
                              <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>

        {/* Pagination */}
        {pagination && pagination.totalPages > 1 && (
          <div className="flex items-center justify-between mt-6 px-2">
            <p className="text-sm text-muted-foreground">
              عرض {((page - 1) * pageLimit) + 1} - {Math.min(page * pageLimit, pagination.total)} من {pagination.total} عنصر
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="rounded-lg"
              >
                السابق
              </Button>
              <span className="text-sm font-medium text-foreground px-3">
                {page} / {pagination.totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(p => Math.min(pagination.totalPages, p + 1))}
                disabled={page >= pagination.totalPages}
                className="rounded-lg"
              >
                التالي
              </Button>
            </div>
          </div>
        )}
      </div>

    </>
    <ModalPortal>
      {/* Add/Edit Form Modal */}
      <AnimatePresence>
        {showForm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
            onClick={() => invFormUnsaved.confirmClose(() => { resetForm(); invFormUnsaved.resetDirty(); })}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              transition={{ ease: [0.25, 0.1, 0.25, 1] }}
              className="bg-card rounded-lg shadow-lg border border-border w-full max-w-2xl overflow-hidden max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6 border-b border-border sticky top-0 bg-card z-10">
                <div className="flex items-center justify-between">
                  <h2 className="text-[19px] font-semibold text-foreground">
                    {editingItem ? "تعديل عنصر" : "إضافة للمخزون"}
                  </h2>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => invFormUnsaved.confirmClose(() => { resetForm(); invFormUnsaved.resetDirty(); })}
                    className="h-9 w-9 rounded-xl text-muted-foreground hover:text-foreground hover:bg-background"
                  >
                    <X className="w-5 h-5" strokeWidth={1.75} />
                  </Button>
                </div>
                {editingItem?.status === "sold" && (
                  <div className="mt-3 p-3 bg-primary/10 rounded-xl">
                    <p className="text-[13px] text-primary font-medium">
                      ℹ️ هذا العنصر مباع - التعديلات ستنعكس على الفاتورة المرتبطة تلقائياً
                    </p>
                  </div>
                )}
              </div>

              <form onSubmit={handleSubmit} onChange={() => invFormUnsaved.markDirty()} className="p-6 space-y-4">
                {/* Product Type Selection */}
                <div>
                  <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">نوع المنتج *</Label>
                  <div className="grid grid-cols-4 gap-2">
                    {(["phone", "accessory", "spare_part", "other"] as ProductType[]).map((type) => {
                      const Icon = PRODUCT_TYPE_ICONS[type];
                      return (
                        <label
                          key={type}
                          className={`flex flex-col items-center gap-1.5 p-3 rounded-xl border-2 cursor-pointer transition-all text-center ${
                            formData.productType === type
                              ? "border-primary bg-primary/5"
                              : "border-border hover:border-primary/30"
                          }`}
                        >
                          <input
                            type="radio"
                            name="productType"
                            value={type}
                            checked={formData.productType === type}
                            onChange={() => setFormData({ ...formData, productType: type, quantity: type === "phone" ? 1 : formData.quantity })}
                            className="sr-only"
                          />
                          <Icon className={`w-5 h-5 ${formData.productType === type ? "text-primary" : "text-muted-foreground"}`} />
                          <span className={`text-xs font-medium ${formData.productType === type ? "text-primary" : "text-muted-foreground"}`}>
                            {PRODUCT_TYPE_LABELS[type]}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Supplier */}
                  <div>
                    <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">
                      المورد *
                    </Label>
                    <SupplierCombobox
                      suppliers={suppliers}
                      value={formData.supplierId || ""}
                      onValueChange={handleSupplierChange}
                      placeholder="اختر المورد"
                    />
                  </div>

                  <div>
                    <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">
                      تاريخ الشراء
                    </Label>
                    <Input
                      type="date"
                      value={formData.purchaseDate}
                      onChange={(e) => setFormData({ ...formData, purchaseDate: e.target.value })}
                      className="h-12 bg-background border-0 rounded-xl text-[15px] text-foreground"
                    />
                  </div>

                  {/* ===== PHONE-SPECIFIC FIELDS ===== */}
                  {formData.productType === "phone" && (
                    <>
                      {/* Quantity for phones (bulk add) */}
                      {!editingItem && (
                        <div>
                          <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">
                            <Hash className="w-3.5 h-3.5 inline mr-1" />
                            الكمية
                          </Label>
                          <Input
                            type="number"
                            min="1"
                            max="100"
                            value={formData.quantity}
                            onChange={(e) => handleQuantityChange(Number(e.target.value))}
                            className="h-12 bg-background border-0 rounded-xl text-[15px] text-foreground"
                          />
                        </div>
                      )}

                      {/* Model Selection */}
                      <div className="md:col-span-2">
                        <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">
                          الموديل *
                        </Label>
                        <ModelCombobox
                          models={IPHONE_MODELS}
                          value={formData.model || ""}
                          onValueChange={(value) => setFormData({ ...formData, model: value })}
                          placeholder="ابحث واختر الموديل..."
                        />
                      </div>

                      {/* Color for phones */}
                      <div>
                        <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">اللون</Label>
                        <ColorCombobox
                          colors={IPHONE_COLORS}
                          value={formData.color || ""}
                          onValueChange={(value) => setFormData({ ...formData, color: value })}
                          placeholder="ابحث واختر اللون..."
                        />
                      </div>

                      {/* Storage */}
                      <div>
                        <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">السعة</Label>
                        <Input
                          value={formData.storage}
                          onChange={(e) => setFormData({ ...formData, storage: e.target.value })}
                          className="h-12 bg-background border-0 rounded-xl text-[15px] text-foreground"
                          placeholder="256GB"
                        />
                      </div>
                      {/* Sale Price for phones */}
                      {editingItem && (
                        <div>
                          <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">سعر البيع (IQD)</Label>
                          <Input
                            type="number"
                            min="0"
                            value={formData.salePriceDinar || ""}
                            onChange={(e) => setFormData({ ...formData, salePriceDinar: Number(e.target.value) })}
                            className="h-12 bg-background border-0 rounded-xl text-[15px] text-foreground"
                            placeholder="سعر البيع بالدينار"
                          />
                        </div>
                      )}

                      {/* IMEI fields */}
                      {editingItem ? (
                        <div className="md:col-span-2">
                          <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">IMEI *</Label>
                          <Input
                            value={formData.imei}
                            onChange={(e) => setFormData({ ...formData, imei: e.target.value })}
                            placeholder="أدخل رقم IMEI"
                            className="h-12 bg-background border-0 rounded-xl text-[15px] text-foreground font-mono"
                            required
                          />
                        </div>
                      ) : (
                        <div className="md:col-span-2">
                          <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">
                            الأجهزة ({imeiList.length} عنصر)
                          </Label>

                          {/* Barcode Scanner */}
                          <div className="mb-3 p-3 bg-gradient-to-r from-primary/5 to-emerald-500/5 rounded-xl border border-primary/10">
                            <div className="flex items-center gap-2 mb-2">
                              <span className="text-[12px] font-medium text-primary">مسح سريع / Quick Scan</span>
                              <span className="text-[11px] text-muted-foreground ml-auto flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
                                وجّه المسدس للباركود
                              </span>
                            </div>
                            <BarcodeScanInput
                              placeholder="امسح الباركود لإضافة IMEI تلقائياً..."
                              onScan={(barcode) => {
                                const emptyIndex = imeiList.findIndex((v) => !v.trim());
                                if (emptyIndex >= 0) {
                                  handleImeiChange(emptyIndex, barcode);
                                  playSuccessSound();
                                  toast.success(`تم إضافة IMEI #${emptyIndex + 1}: ${barcode}`);
                                } else {
                                  const newList = [...imeiList, barcode];
                                  setImeiList(newList);
                                  setColorList([...colorList, ""]);
                                  setFormData({ ...formData, quantity: newList.length });
                                  playSuccessSound();
                                  toast.success(`تم إضافة IMEI #${newList.length}: ${barcode}`);
                                }
                              }}
                            />
                          </div>

                          <div className="space-y-3 max-h-[300px] overflow-y-auto pr-2">
                            {imeiList.map((imei, index) => (
                              <div key={index} className="p-3 bg-background rounded-xl">
                                <div className="flex items-center gap-2 mb-2">
                                  <span className="text-[13px] font-medium text-primary bg-primary/10 px-2 py-0.5 rounded-full">#{index + 1}</span>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <Input
                                    value={imei}
                                    onChange={(e) => handleImeiChange(index, e.target.value)}
                                    placeholder="IMEI"
                                    className="h-10 bg-card border-0 rounded-xl text-[14px] text-foreground font-mono"
                                  />
                                  <Input
                                    value={colorList[index] || ""}
                                    onChange={(e) => handleColorChange(index, e.target.value)}
                                    placeholder="اللون"
                                    className="h-10 bg-card border-0 rounded-xl text-[14px] text-foreground"
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {/* ===== NON-PHONE FIELDS ===== */}
                  {formData.productType !== "phone" && (
                    <>
                      {/* Product Name */}
                      <div className="md:col-span-2">
                        <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">اسم المنتج *</Label>
                        <Input
                          value={formData.name}
                          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                          className="h-12 bg-background border-0 rounded-xl text-[15px] text-foreground"
                          placeholder={
                            formData.productType === "accessory" ? "مثال: كفر iPhone 15" :
                            formData.productType === "spare_part" ? "مثال: شاشة iPhone 14 Pro" :
                            "اسم المنتج"
                          }
                          required
                        />
                      </div>

                      {/* Quantity */}
                      <div>
                        <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">الكمية *</Label>
                        <Input
                          type="number"
                          min="1"
                          value={formData.quantity}
                          onChange={(e) => setFormData({ ...formData, quantity: Number(e.target.value) })}
                          className="h-12 bg-background border-0 rounded-xl text-[15px] text-foreground"
                          placeholder="1"
                        />
                      </div>

                      {/* Min Quantity (low stock alert) */}
                      <div>
                        <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">حد التنبيه (مخزون منخفض)</Label>
                        <Input
                          type="number"
                          min="0"
                          value={formData.minQuantity || 0}
                          onChange={(e) => setFormData({ ...formData, minQuantity: Number(e.target.value) })}
                          className="h-12 bg-background border-0 rounded-xl text-[15px] text-foreground"
                          placeholder="5"
                        />
                      </div>
                      {/* Sale Price */}
                      <div>
                        <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">سعر البيع (IQD)</Label>
                        <Input
                          type="number"
                          min="0"
                          value={formData.salePriceDinar || ""}
                          onChange={(e) => setFormData({ ...formData, salePriceDinar: Number(e.target.value) })}
                          className="h-12 bg-background border-0 rounded-xl text-[15px] text-foreground"
                          placeholder="سعر البيع بالدينار"
                        />
                      </div>

                      {/* Color (optional for non-phone) */}
                      <div>
                        <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">اللون (اختياري)</Label>
                        <Input
                          value={formData.color}
                          onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                          className="h-12 bg-background border-0 rounded-xl text-[15px] text-foreground"
                          placeholder="اللون إن وجد"
                        />
                      </div>

                    </>
                  )}



                </div>

                {/* Product Image */}
                <div className="pt-2">
                  <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">صورة المنتج</Label>
                  <ImageUpload
                    value={formData.imageUrl || null}
                    onChange={(url: string | null) => setFormData({ ...formData, imageUrl: url || "" })}
                  />
                </div>

                <div className="flex gap-3 pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => resetForm()}
                    className="flex-1 h-12 rounded-xl text-[15px] font-medium border-border text-foreground hover:bg-background"
                  >
                    إلغاء
                  </Button>
                  <Button
                    type="submit"
                    className="flex-1 h-12 bg-primary hover:bg-primary text-white rounded-xl text-[15px] font-medium"
                  >
                    <Save className="w-4 h-4 mr-2" strokeWidth={2} />
                    {editingItem ? "حفظ التغييرات" : formData.productType === "phone" ? `إضافة ${imeiList.filter(i => i.trim()).length || 1} جهاز` : `إضافة ${formData.quantity} عنصر`}
                  </Button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Delete Confirmation */}
      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent className="bg-card rounded-lg border border-border shadow-lg">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[19px] font-semibold text-foreground">
              حذف العنصر؟
            </AlertDialogTitle>
            <AlertDialogDescription className="text-[15px] text-muted-foreground">
              {inventory.find(i => i.id === deleteId)?.status === "sold" ? (
                <span>
                  <span className="text-amber-500 font-medium">تحذير:</span> هذا العنصر مباع. حذفه سيزيله من المخزون لكن سجل البيع سيبقى. لا يمكن التراجع عن هذا الإجراء.
                </span>
              ) : (
                "لا يمكن التراجع عن هذا الإجراء. سيتم حذف هذا العنصر نهائياً من المخزون."
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 px-5 rounded-xl text-[15px] font-medium border-border text-foreground hover:bg-background">
              إلغاء
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="h-11 px-5 bg-destructive hover:bg-destructive text-white rounded-xl text-[15px] font-medium"
            >
              حذف
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Import Modal */}
      <AnimatePresence>
        {showImportModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4"
            onClick={() => !isImporting && setShowImportModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-card rounded-lg shadow-lg border border-border w-full max-w-3xl max-h-[80vh] overflow-hidden"
            >
              <div className="p-6 border-b border-border">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-primary/10 rounded-xl flex items-center justify-center">
                      <FileSpreadsheet className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <h2 className="text-[19px] font-semibold text-foreground">استيراد من Excel</h2>
                      <p className="text-[13px] text-muted-foreground">
                        {importData.filter(i => i.isValid).length} عنصر صالح، {importData.filter(i => !i.isValid).length} غير صالح
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => !isImporting && setShowImportModal(false)}
                    disabled={isImporting}
                    className="h-8 w-8 rounded-full text-muted-foreground hover:text-foreground hover:bg-background"
                  >
                    <X className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              <div className="p-6 overflow-y-auto max-h-[50vh]">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      <th className="text-right py-2 px-2 text-muted-foreground font-medium">صف</th>
                      <th className="text-right py-2 px-2 text-muted-foreground font-medium">الموديل</th>
                      <th className="text-right py-2 px-2 text-muted-foreground font-medium">اللون</th>
                      <th className="text-right py-2 px-2 text-muted-foreground font-medium">IMEI</th>

                      <th className="text-right py-2 px-2 text-muted-foreground font-medium">الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importData.map((item, index) => (
                      <tr key={index} className={`border-b border-border ${!item.isValid ? 'bg-red-50/10' : ''}`}>
                        <td className="py-2 px-2 text-foreground">{item.rowNumber}</td>
                        <td className="py-2 px-2 text-foreground">{item.model || '-'}</td>
                        <td className="py-2 px-2 text-foreground">{item.color || '-'}</td>
                        <td className="py-2 px-2 text-foreground font-mono text-xs">{item.imei || '-'}</td>

                        <td className="py-2 px-2">
                          {item.isValid ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-primary/10 text-primary rounded-full text-xs">
                              <CheckCircle className="w-3 h-3" />
                              صالح
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-red-500/10 text-red-500 rounded-full text-xs">
                              {item.error}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="p-6 border-t border-border flex gap-3">
                <Button
                  variant="outline"
                  onClick={() => setShowImportModal(false)}
                  disabled={isImporting}
                  className="flex-1 h-11 rounded-xl text-[15px] font-medium border-border text-foreground hover:bg-background"
                >
                  إلغاء
                </Button>
                <Button
                  onClick={handleConfirmImport}
                  disabled={isImporting || importData.filter(i => i.isValid).length === 0}
                  className="flex-1 h-11 bg-primary hover:bg-primary text-white rounded-xl text-[15px] font-medium"
                >
                  {isImporting ? (
                    <span className="flex items-center gap-2">
                      <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      جاري الاستيراد...
                    </span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <Upload className="w-4 h-4" />
                      استيراد {importData.filter(i => i.isValid).length} عنصر
                    </span>
                  )}
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Send to Maintenance Modal */}
      <AlertDialog open={!!sendToMaintenanceId} onOpenChange={() => setSendToMaintenanceId(null)}>
        <AlertDialogContent className="bg-card rounded-lg border border-border shadow-lg">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[19px] font-semibold text-foreground">
              إرسال للصيانة
            </AlertDialogTitle>
            <AlertDialogDescription className="text-[15px] text-muted-foreground">
              سيتم إرسال هذا العنصر إلى قسم الصيانة
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">وصف المشكلة</Label>
              <Input
                value={maintenanceForm.description}
                onChange={(e) => setMaintenanceForm({ ...maintenanceForm, description: e.target.value })}
                placeholder="وصف المشكلة أو الصيانة المطلوبة..."
                className="h-12 bg-background border-0 rounded-xl"
              />
            </div>
            <div>
              <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">اسم الفني</Label>
              <Input
                value={maintenanceForm.technicianName}
                onChange={(e) => setMaintenanceForm({ ...maintenanceForm, technicianName: e.target.value })}
                placeholder="اسم الفني المسؤول..."
                className="h-12 bg-background border-0 rounded-xl"
              />
            </div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 px-5 rounded-xl text-[15px] font-medium border-border text-foreground hover:bg-background">
              إلغاء
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (sendToMaintenanceId) {
                  updateItem(sendToMaintenanceId, { itemStatus: "in_maintenance" } as any);
                  setSendToMaintenanceId(null);
                  setMaintenanceForm({ description: "", technicianName: "" });
                }
              }}
              className="h-11 px-5 bg-amber-500 hover:bg-orange-600 text-white rounded-xl text-[15px] font-medium"
            >
              <Wrench className="w-4 h-4 mr-2" />
              إرسال للصيانة
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ModalPortal>

    <UnsavedChangesDialog
      open={invFormUnsaved.showDialog}
      onConfirm={invFormUnsaved.handleConfirmClose}
      onCancel={invFormUnsaved.handleCancelClose}
    />
    </>
  );
}
