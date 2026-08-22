import { formatDate } from "@/lib/formatDate";
/**
 * Supplier Purchases - Add items from suppliers (supports USD and IQD)
 * Supports all product types: phone, accessory, spare_part, other
 * Workflow: Supplier → Maintenance/Inventory → Sales
 */

import { useState, useMemo, useEffect } from "react";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { UnsavedChangesDialog } from "@/components/UnsavedChangesDialog";
import { playPageFlipOpenSound, playPageFlipCloseSound } from "@/lib/scanSounds";
import { motion, AnimatePresence } from "framer-motion";
import { ModalPortal } from "@/components/ModalPortal";
import { DataPagination } from "@/components/DataPagination";
import { SortableHeader, useTableSort } from "@/components/SortableHeader";
import { PageSkeleton } from "@/components/TableSkeleton";
import { ImageUpload } from "@/components/ImageUpload";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { IPHONE_MODELS, IPHONE_COLORS } from "@shared/iphone-models";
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
import { Card, CardContent } from "@/components/ui/card";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { SupplierCombobox } from "@/components/SupplierCombobox";
import { ModelCombobox } from "@/components/ModelCombobox";
import { ColorCombobox } from "@/components/ColorCombobox";
import { Link } from "wouter";
import {
  Plus,
  Package,
  DollarSign,
  Truck,
  Search,
  Trash2,
  Wrench,
  X,
  Building2,
  Edit,
  UserPlus,
  CreditCard,
  History,
  Banknote,
  Smartphone,
  Headphones,
  Cog,
  Box,
  FileText,
} from "lucide-react";

type ProductType = "phone" | "accessory" | "spare_part" | "other";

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

export default function SupplierPurchases() {
  const [showForm, setShowForm] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [purchasePage, setPurchasePage] = useState(1);
  const [purchasePageLimit] = useState(50);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [sendToMaintenanceId, setSendToMaintenanceId] = useState<string | null>(null);
  const [maintenanceForm, setMaintenanceForm] = useState({
    maintenanceDate: new Date().toISOString().split("T")[0],
    description: "",
    technicianName: "",
  });

  // Unsaved changes protection for add product form
  const addFormUnsaved = useUnsavedChanges();

  // Supplier management
  const [showSupplierForm, setShowSupplierForm] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<any>(null);
  
  // Payment management
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [paymentSupplierId, setPaymentSupplierId] = useState<string | null>(null);
  const [showPaymentHistory, setShowPaymentHistory] = useState<string | null>(null);
  const [paymentFormData, setPaymentFormData] = useState({
    amountOriginal: 0,
    paymentCurrency: "USD" as "USD" | "IQD",
    paymentDate: new Date().toISOString().split("T")[0],
    notes: "",
  });

  const [supplierFormData, setSupplierFormData] = useState({
    name: "",
    phone: "",
    email: "",
    address: "",
    notes: "",
    preferredCurrency: "USD" as "USD" | "IQD",
  });

  const [formData, setFormData] = useState({
    supplierId: "",
    purchaseDate: new Date().toISOString().split("T")[0],
    productType: "phone" as ProductType,
    name: "", // generic product name
    model: "", // phone model
    color: "",
    imei: "",
    storage: "",
    quantity: 1,
    purchaseCurrency: "USD" as "USD" | "IQD",
    priceOriginal: 0, // price per unit
    salePriceDinar: 0, // preset sale price in IQD
    imageUrl: "" as string,
    notes: "",
    destination: "inventory" as "inventory" | "maintenance",
  });

  // Enhanced bulk mode for phones (multiple IMEI/color)
  const [enhancedBulkMode, setEnhancedBulkMode] = useState(false);
  const [bulkItems, setBulkItems] = useState<Array<{id: string; color: string; imei: string}>>([]);
  
  const addBulkItem = () => {
    setBulkItems([...bulkItems, { id: Date.now().toString(), color: "", imei: "" }]);
  };
  
  const removeBulkItem = (id: string) => {
    setBulkItems(bulkItems.filter(item => item.id !== id));
  };
  
  const updateBulkItem = (id: string, field: string, value: string) => {
    setBulkItems(bulkItems.map(item => item.id === id ? { ...item, [field]: value } : item));
  };

  // Get current user
  const currentUser = sessionStorage.getItem("authOpenId") || "admin-openid-001";

  // Queries
  const { data: purchasesData, isLoading: loadingPurchases, refetch: refetchPurchases } = trpc.supplierPurchases.list.useQuery({
    page: purchasePage,
    limit: purchasePageLimit,
    search: searchQuery || undefined,
  });
  const purchases = purchasesData?.items || [];
  const purchasePagination = purchasesData?.pagination;
  const { data: suppliers = [], isLoading: loadingSuppliers, refetch: refetchSuppliers } = trpc.suppliers.list.useQuery();
  const { data: payments = [], refetch: refetchPayments } = trpc.supplierPayments.list.useQuery();
  const isLoading = loadingPurchases && loadingSuppliers;

  // Supplier mutations
  const createSupplier = trpc.suppliers.create.useMutation({
    onSuccess: (newSupplier) => {
      toast.success("تم إضافة المورد بنجاح");
      refetchSuppliers();
      resetSupplierForm();
      if (newSupplier?.id) {
        setFormData({ ...formData, supplierId: newSupplier.id });
      }
    },
    onError: (err) => toast.error(err.message),
  });

  const updateSupplier = trpc.suppliers.update.useMutation({
    onSuccess: () => {
      toast.success("تم تحديث المورد");
      refetchSuppliers();
      resetSupplierForm();
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteSupplier = trpc.suppliers.delete.useMutation({
    onSuccess: () => {
      toast.success("تم حذف المورد");
      refetchSuppliers();
    },
    onError: (err) => toast.error(err.message),
  });

  // Payment mutations
  const createPayment = trpc.supplierPayments.create.useMutation({
    onSuccess: () => {
      toast.success("تم تسجيل الدفعة بنجاح");
      refetchPayments();
      refetchSuppliers();
      resetPaymentForm();
    },
    onError: (err) => toast.error(err.message),
  });

  const resetPaymentForm = () => {
    setPaymentFormData({
      amountOriginal: 0,
      paymentCurrency: "USD",
      paymentDate: new Date().toISOString().split("T")[0],
      notes: "",
    });
    setPaymentSupplierId(null);
    setShowPaymentForm(false);
  };

  const handlePaymentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentSupplierId || paymentFormData.amountOriginal <= 0) {
      toast.error("يرجى إدخال مبلغ صحيح");
      return;
    }
    
    const supplier = suppliers.find((s: any) => s.id === paymentSupplierId);
    const currency = supplier?.preferredCurrency || "USD";
    
    createPayment.mutate({
      supplierId: paymentSupplierId,
      amountOriginal: paymentFormData.amountOriginal,
      paymentCurrency: currency as "USD" | "IQD",
      paymentDate: paymentFormData.paymentDate,
      notes: paymentFormData.notes,
    });
  };

  const getSupplierPayments = (supplierId: string) => {
    return payments.filter((p: any) => p.supplierId === supplierId);
  };

  const getSupplierTotalPaid = (supplierId: string) => {
    const supplier = suppliers.find((s: any) => s.id === supplierId);
    const currency = supplier?.preferredCurrency || "USD";
    return getSupplierPayments(supplierId).reduce((sum: number, p: any) => {
      if (p.paymentCurrency === currency) {
        return sum + Number(p.amountOriginal || p.amountUsd || 0);
      }
      return sum;
    }, 0);
  };

  // Edit purchase state
  const [editingPurchase, setEditingPurchase] = useState<any>(null);
  const [editPriceForm, setEditPriceForm] = useState({
    priceOriginal: 0,
    purchaseCurrency: "USD" as "USD" | "IQD",
    salePriceDinar: 0,
  });

  // Escape key handler to close any open modal
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (editingPurchase) { setEditingPurchase(null); playPageFlipCloseSound(); }
        else if (sendToMaintenanceId) { setSendToMaintenanceId(null); playPageFlipCloseSound(); }
        else if (showPaymentForm) { setShowPaymentForm(false); setPaymentSupplierId(null); playPageFlipCloseSound(); }
        else if (showPaymentHistory) { setShowPaymentHistory(null); playPageFlipCloseSound(); }
        else if (showSupplierForm) { setShowSupplierForm(false); setEditingSupplier(null); playPageFlipCloseSound(); }
        else if (showForm) { addFormUnsaved.confirmClose(() => { setShowForm(false); addFormUnsaved.resetDirty(); playPageFlipCloseSound(); }); }
        else if (deleteId) { setDeleteId(null); playPageFlipCloseSound(); }
      }
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [editingPurchase, sendToMaintenanceId, showPaymentForm, showPaymentHistory, showSupplierForm, showForm, deleteId]);

  // Mutations
  const updatePurchase = trpc.supplierPurchases.update.useMutation({
    onSuccess: () => {
      toast.success("تم تحديث السعر بنجاح");
      refetchPurchases();
      setEditingPurchase(null);
    },
    onError: (err) => toast.error(err.message),
  });

  const createPurchase = trpc.supplierPurchases.create.useMutation({
    onSuccess: () => {
      toast.success("تم إضافة المنتج بنجاح");
      refetchPurchases();
      refetchSuppliers();
      resetForm();
    },
    onError: (err) => toast.error(err.message),
  });

  const deletePurchase = trpc.supplierPurchases.delete.useMutation({
    onSuccess: () => {
      toast.success("تم حذف المنتج");
      refetchPurchases();
      refetchSuppliers();
      setDeleteId(null);
    },
    onError: (err) => toast.error(err.message),
  });

  const sendToMaintenance = trpc.supplierPurchases.sendToMaintenance.useMutation({
    onSuccess: () => {
      toast.success("تم إرسال القطعة للصيانة");
      refetchPurchases();
      setSendToMaintenanceId(null);
    },
    onError: (err) => toast.error(err.message),
  });

  const resetForm = () => {
    setFormData({
      supplierId: "",
      purchaseDate: new Date().toISOString().split("T")[0],
      productType: "phone",
      name: "",
      model: "",
      color: "",
      imei: "",
      storage: "",
      quantity: 1,
      purchaseCurrency: "USD",
      priceOriginal: 0,
      salePriceDinar: 0,
      imageUrl: "",
      notes: "",
      destination: "inventory",
    });
    setShowForm(false);
    setEnhancedBulkMode(false);
    setBulkItems([]);
    addFormUnsaved.resetDirty();
  };

  const resetSupplierForm = () => {
    setSupplierFormData({ name: "", phone: "", email: "", address: "", notes: "", preferredCurrency: "USD" });
    setEditingSupplier(null);
    setShowSupplierForm(false);
  };

  const handleSupplierSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierFormData.name.trim()) {
      toast.error("يرجى إدخال اسم المورد");
      return;
    }
    if (editingSupplier) {
      updateSupplier.mutate({ id: editingSupplier.id, data: supplierFormData });
    } else {
      createSupplier.mutate(supplierFormData);
    }
  };

  const handleEditSupplier = (supplier: any) => {
    setSupplierFormData({
      name: supplier.name,
      phone: supplier.phone || "",
      email: supplier.email || "",
      address: supplier.address || "",
      notes: supplier.notes || "",
      preferredCurrency: supplier.preferredCurrency || "USD",
    });
    setEditingSupplier(supplier);
    setShowSupplierForm(true);
    playPageFlipOpenSound();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.supplierId) {
      toast.error("يرجى اختيار المورد");
      return;
    }
    if (formData.priceOriginal <= 0) {
      toast.error("يرجى إدخال السعر");
      return;
    }

    // Determine the product name
    const productName = formData.productType === "phone" 
      ? (formData.model || formData.name || "Phone") 
      : formData.name;

    if (!productName) {
      toast.error("يرجى إدخال اسم المنتج");
      return;
    }

    if (formData.productType === "phone") {
      // Phone mode - supports bulk IMEI/color entries
      if (enhancedBulkMode && bulkItems.length > 0) {
        const validItems = bulkItems.filter(i => i.color && i.imei);
        if (validItems.length === 0) {
          toast.error("يرجى إدخال بيانات القطع");
          return;
        }
        validItems.forEach((item) => {
          createPurchase.mutate({
            supplierId: formData.supplierId,
            purchaseDate: formData.purchaseDate,
            name: productName,
            productType: "phone",
            model: formData.model,
            color: item.color,
            imei: item.imei,
            storage: formData.storage,
            quantity: 1,
            purchaseCurrency: formData.purchaseCurrency,
            priceOriginal: formData.priceOriginal,
            salePriceDinar: formData.salePriceDinar || undefined,
            imageUrl: formData.imageUrl || undefined,
            notes: formData.notes,
            destination: formData.destination,
          });
        });
        toast.success(`تم إضافة ${validItems.length} قطعة`);
        setEnhancedBulkMode(false);
        setBulkItems([]);
      } else {
        // Single phone
        if (!formData.imei) {
          toast.error("يرجى إدخال IMEI");
          return;
        }
        createPurchase.mutate({
          supplierId: formData.supplierId,
          purchaseDate: formData.purchaseDate,
          name: productName,
          productType: "phone",
          model: formData.model,
          color: formData.color,
          imei: formData.imei,
          storage: formData.storage,
          quantity: 1,
          purchaseCurrency: formData.purchaseCurrency,
          priceOriginal: formData.priceOriginal,
          salePriceDinar: formData.salePriceDinar || undefined,
          imageUrl: formData.imageUrl || undefined,
          notes: formData.notes,
          destination: formData.destination,
        });
      }
    } else {
      // Non-phone: accessory, spare_part, other - quantity based
      if (formData.quantity <= 0) {
        toast.error("يرجى إدخال الكمية");
        return;
      }
      createPurchase.mutate({
        supplierId: formData.supplierId,
        purchaseDate: formData.purchaseDate,
        name: productName,
        productType: formData.productType,
        model: "",
        color: formData.color || "",
        imei: "",
        storage: "",
        quantity: formData.quantity,
        purchaseCurrency: formData.purchaseCurrency,
        priceOriginal: formData.priceOriginal,
        salePriceDinar: formData.salePriceDinar || undefined,
        imageUrl: formData.imageUrl || undefined,
        notes: formData.notes,
        destination: formData.destination,
      });
    }
  };

  const handleSendToMaintenance = () => {
    if (!sendToMaintenanceId) return;
    sendToMaintenance.mutate({
      purchaseId: sendToMaintenanceId,
      maintenanceDate: maintenanceForm.maintenanceDate,
      description: maintenanceForm.description,
      technicianName: maintenanceForm.technicianName,
    });
  };

  // When supplier is selected, auto-set currency
  const handleSupplierChange = (supplierId: string) => {
    const supplier = suppliers.find((s: any) => s.id === supplierId);
    setFormData({
      ...formData,
      supplierId,
      purchaseCurrency: (supplier?.preferredCurrency || "USD") as "USD" | "IQD",
    });
  };

  // Filter purchases
  const filteredPurchases = useMemo(() => {
    return purchases.filter((p: any) => {
      const searchLower = searchQuery.toLowerCase();
      const matchesSearch = !searchQuery ||
        (p.name || "").toLowerCase().includes(searchLower) ||
        (p.model || "").toLowerCase().includes(searchLower) ||
        (p.imei || "").toLowerCase().includes(searchLower) ||
        (p.color || "").toLowerCase().includes(searchLower);
      const matchesStatus = statusFilter === "all" || p.status === statusFilter;
      const matchesType = typeFilter === "all" || p.productType === typeFilter;
      return matchesSearch && matchesStatus && matchesType;
    });
  }, [purchases, searchQuery, statusFilter, typeFilter]);

  const { sortField, sortDirection, handleSort, sortedData: sortedPurchases } = useTableSort(filteredPurchases, "purchaseDate", "desc");

  // Stats
  const stats = useMemo(() => {
    const pending = purchases.filter((p: any) => p.status === "pending_maintenance").length;
    const inMaintenance = purchases.filter((p: any) => p.status === "in_maintenance").length;
    const inStock = purchases.filter((p: any) => p.status === "in_inventory" || p.status === "in_stock").length;
    
    let totalUSD = 0;
    let totalIQD = 0;
    
    purchases.forEach((p: any) => {
      const currency = p.purchaseCurrency || "USD";
      const priceOriginal = Number(p.priceOriginal || p.priceUSD || 0);
      const qty = Number(p.quantity || 1);
      
      if (currency === "USD") {
        totalUSD += priceOriginal * qty;
      } else {
        totalIQD += priceOriginal * qty;
      }
    });
    
    return { pending, inMaintenance, inStock, totalUSD, totalIQD };
  }, [purchases]);

  // Supplier debt helpers
  const getSupplierDebt = (supplier: any) => {
    const currency = supplier.preferredCurrency || "USD";
    if (currency === "USD") {
      return { amount: Number(supplier.balanceUSD || 0), currency: "USD" };
    } else {
      return { amount: Number(supplier.balanceIQD || 0), currency: "IQD" };
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "pending_maintenance":
        return <span className="px-2 py-1 text-xs rounded-full bg-yellow-100 text-yellow-700">بانتظار الصيانة</span>;
      case "in_maintenance":
        return <span className="px-2 py-1 text-xs rounded-full bg-primary/10 text-primary">في الصيانة</span>;
      case "in_inventory":
      case "in_stock":
        return <span className="px-2 py-1 text-xs rounded-full bg-green-100 text-green-700">في المخزون</span>;
      case "sold":
        return <span className="px-2 py-1 text-xs rounded-full bg-secondary text-foreground">مباع</span>;
      default:
        return <span className="px-2 py-1 text-xs rounded-full bg-secondary text-foreground">{status}</span>;
    }
  };

  const getProductTypeBadge = (type: string) => {
    const Icon = PRODUCT_TYPE_ICONS[type as ProductType] || Box;
    const label = PRODUCT_TYPE_LABELS[type as ProductType] || type;
    const colors: Record<string, string> = {
      phone: "bg-primary/5 text-primary",
      accessory: "bg-primary/5 text-primary",
      spare_part: "bg-amber-50 text-amber-700",
      other: "bg-secondary/50 text-foreground",
    };
    return (
      <span className={`inline-flex items-center gap-1 px-2 py-1 text-xs rounded-full ${colors[type] || colors.other}`}>
        <Icon className="w-3 h-3" />
        {label}
      </span>
    );
  };

  const getSupplierName = (supplierId: string) => {
    const supplier = suppliers.find((s: any) => s.id === supplierId);
    return supplier?.name || "غير معروف";
  };

  const getPriceDisplay = (purchase: any) => {
    const currency = purchase.purchaseCurrency || "USD";
    const priceOriginal = Number(purchase.priceOriginal || purchase.priceUSD || 0);
    const qty = Number(purchase.quantity || 1);
    const total = priceOriginal * qty;
    
    if (currency === "USD") {
      return {
        primary: qty > 1 ? `$${total.toLocaleString()} (${qty}×$${priceOriginal})` : `$${priceOriginal.toLocaleString()}`,
        primaryColor: "text-green-600",
      };
    } else {
      return {
        primary: qty > 1 ? `${total.toLocaleString()} IQD (${qty}×${priceOriginal.toLocaleString()})` : `${priceOriginal.toLocaleString()} IQD`,
        primaryColor: "text-amber-600",
      };
    }
  };

  if (isLoading) {
    return (
      <>
        <PageSkeleton stats={3} rows={8} columns={6} />
      </>
    );
  }

  return (
    <>
    <>
      <div>
        {/* Header */}
        <div className="page-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="page-title">مشتريات الموردين</h1>
            <p className="page-subtitle">إدخال المنتجات من الموردين (هواتف، إكسسوارات، قطع غيار)</p>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/purchases/account-statement">
              <Button variant="outline" className="flex-shrink-0">
                <FileText className="w-4 h-4 sm:ml-1.5" />
                <span className="hidden sm:inline">كشف حساب</span>
              </Button>
            </Link>
            <Button
              onClick={() => { setShowForm(true); playPageFlipOpenSound(); }}
              className="btn-primary flex-shrink-0"
            >
              <Plus className="w-4 h-4 sm:ml-1.5" />
              <span className="hidden sm:inline">إضافة منتج</span>
            </Button>
          </div>
        </div>

        {/* Stats Cards */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
          <div className="bg-amber-500 text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all animate-fade-in-up stagger-1">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                <Package className="w-5 h-5" strokeWidth={1.75} />
              </div>
              <p className="text-sm opacity-90 font-medium">بانتظار الصيانة</p>
            </div>
            <div className="bg-white/10 rounded-lg p-2.5">
              <p className="text-2xl font-bold">{stats.pending}</p>
            </div>
          </div>
          <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all animate-fade-in-up stagger-2">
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
          <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all animate-fade-in-up stagger-3">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                <Package className="w-5 h-5" strokeWidth={1.75} />
              </div>
              <p className="text-sm opacity-90 font-medium">في المخزون</p>
            </div>
            <div className="bg-white/10 rounded-lg p-2.5">
              <p className="text-2xl font-bold">{stats.inStock}</p>
            </div>
          </div>
          <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all animate-fade-in-up stagger-4">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                <DollarSign className="w-5 h-5" strokeWidth={1.75} />
              </div>
              <p className="text-sm opacity-90 font-medium">القيمة (USD)</p>
            </div>
            <div className="bg-white/10 rounded-lg p-2.5">
              <p className="text-lg font-bold">${stats.totalUSD.toLocaleString()}</p>
            </div>
          </div>
          <div className="bg-amber-600 text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all animate-fade-in-up stagger-5">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                <DollarSign className="w-5 h-5" strokeWidth={1.75} />
              </div>
              <p className="text-sm opacity-90 font-medium">القيمة (IQD)</p>
            </div>
            <div className="bg-white/10 rounded-lg p-2.5">
              <p className="text-lg font-bold">{Math.round(stats.totalIQD).toLocaleString()}</p>
            </div>
          </div>
        </div>

        {/* Search and Filters */}
        <div className="flex flex-col sm:flex-row gap-3 mb-6">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder="بحث بالاسم، الموديل، IMEI..."
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setPurchasePage(1); }}
              className="pr-10 modern-input"
            />
          </div>
          <Select value={typeFilter} onValueChange={(v) => { setTypeFilter(v); setPurchasePage(1); }}>
            <SelectTrigger className="w-[140px] bg-secondary border-border">
              <SelectValue placeholder="النوع" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">جميع الأنواع</SelectItem>
              <SelectItem value="phone">هواتف</SelectItem>
              <SelectItem value="accessory">إكسسوارات</SelectItem>
              <SelectItem value="spare_part">قطع غيار</SelectItem>
              <SelectItem value="other">أخرى</SelectItem>
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPurchasePage(1); }}>
            <SelectTrigger className="w-[150px] bg-secondary border-border">
              <SelectValue placeholder="الحالة" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">جميع الحالات</SelectItem>
              <SelectItem value="pending_maintenance">بانتظار الصيانة</SelectItem>
              <SelectItem value="in_maintenance">في الصيانة</SelectItem>
              <SelectItem value="in_inventory">في المخزون</SelectItem>
              <SelectItem value="sold">مباع</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Purchases Table */}
        <div className="unified-card p-0 overflow-hidden">
          {/* Mobile Card View */}
          <div className="md:hidden p-3 space-y-2.5">
            {sortedPurchases.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">لا توجد مشتريات</div>
            ) : (
              sortedPurchases.map((purchase: any) => {
                const priceDisplay = getPriceDisplay(purchase);
                const isPhone = purchase.productType === "phone";
                return (
                  <div key={purchase.id} className="clean-card p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-medium text-foreground truncate">
                          {purchase.name || purchase.model || "-"}
                          {isPhone && purchase.storage && (
                            <span className="text-[11px] text-muted-foreground mr-1">({purchase.storage})</span>
                          )}
                        </p>
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          {getProductTypeBadge(purchase.productType || "phone")}
                          {purchase.color && <span className="text-[11px] text-muted-foreground">{purchase.color}</span>}
                          {getStatusBadge(purchase.status)}
                        </div>
                        {isPhone && purchase.imei && (
                          <p className="text-[10px] font-mono text-muted-foreground mt-1 truncate">{purchase.imei}</p>
                        )}
                      </div>
                      <div className="shrink-0 text-left">
                        <p className={`text-[13px] font-semibold ${priceDisplay.primaryColor}`}>{priceDisplay.primary}</p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between mt-2.5 pt-2 border-t border-border/30">
                      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                        <span>{purchase.purchaseDate}</span>
                        <span>•</span>
                        <span>{getSupplierName(purchase.supplierId)}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        {purchase.status === "pending_maintenance" && (
                          <Button variant="ghost" size="icon" onClick={() => setSendToMaintenanceId(purchase.id)} className="h-7 w-7 rounded text-primary hover:bg-primary/5">
                            <Wrench className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" onClick={() => { playPageFlipOpenSound(); setEditingPurchase(purchase); setEditPriceForm({ priceOriginal: Number(purchase.priceOriginal || purchase.priceUSD || 0), purchaseCurrency: purchase.purchaseCurrency || "USD", salePriceDinar: Number(purchase.salePriceDinar || 0) }); }} className="h-7 w-7 rounded text-primary hover:bg-primary/5">
                          <Edit className="w-3.5 h-3.5" />
                        </Button>
                        {purchase.status !== "sold" && (
                          <Button variant="ghost" size="icon" onClick={() => { playPageFlipOpenSound(); setDeleteId(purchase.id); }} className="h-7 w-7 rounded text-red-500 hover:bg-red-50">
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Table View */}
          <div className="hidden md:block overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border">
                <th className="text-right px-4 py-4"><SortableHeader label="التاريخ" field="purchaseDate" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></th>
                <th className="text-right px-4 py-4"><SortableHeader label="النوع" field="productType" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></th>
                <th className="hidden lg:table-cell text-right px-4 py-4"><SortableHeader label="المورد" field="supplierName" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></th>
                <th className="text-right px-4 py-4"><SortableHeader label="المنتج" field="name" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></th>
                <th className="hidden lg:table-cell text-right px-4 py-4"><SortableHeader label="اللون" field="color" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></th>
                <th className="hidden xl:table-cell text-right px-4 py-4 text-[12px] font-semibold text-muted-foreground uppercase tracking-wider">IMEI / الكمية</th>
                <th className="text-right px-4 py-4"><SortableHeader label="السعر" field="priceOriginal" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></th>
                <th className="text-center px-4 py-4"><SortableHeader label="الحالة" field="status" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} className="justify-center" /></th>
                <th className="text-center px-4 py-4 text-[12px] font-semibold text-muted-foreground uppercase tracking-wider">الإجراءات</th>
              </tr>
            </thead>
            <tbody>
              {sortedPurchases.length === 0 ? (
                <tr>
                  <td colSpan={9} className="text-center py-12 text-muted-foreground">
                    لا توجد مشتريات
                  </td>
                </tr>
              ) : (
                sortedPurchases.map((purchase: any) => {
                  const priceDisplay = getPriceDisplay(purchase);
                  const isPhone = purchase.productType === "phone";
                  return (
                    <tr key={purchase.id} className="border-b border-border last:border-0 hover:bg-background/50 transition-colors">
                      <td className="px-4 py-3 text-[14px] text-foreground">{purchase.purchaseDate}</td>
                      <td className="px-4 py-3">{getProductTypeBadge(purchase.productType || "phone")}</td>
                      <td className="hidden lg:table-cell px-4 py-3 text-[14px] text-foreground">{getSupplierName(purchase.supplierId)}</td>
                      <td className="px-4 py-3">
                        <span className="text-[14px] font-medium text-foreground">
                          {purchase.name || purchase.model || "-"}
                        </span>
                        {isPhone && purchase.storage && (
                          <span className="text-[12px] text-muted-foreground mr-1"> ({purchase.storage})</span>
                        )}
                      </td>
                      <td className="hidden lg:table-cell px-4 py-3 text-[14px] text-foreground">{purchase.color || "-"}</td>
                      <td className="hidden xl:table-cell px-4 py-3">
                        {isPhone ? (
                          <span className="text-[13px] font-mono text-muted-foreground">{purchase.imei || "-"}</span>
                        ) : (
                          <span className="text-[14px] font-medium text-foreground">×{purchase.quantity || 1}</span>
                        )}
                      </td>
                      <td className={`px-4 py-3 text-right text-[14px] font-medium ${priceDisplay.primaryColor}`}>
                        {priceDisplay.primary}
                      </td>
                      <td className="px-4 py-3 text-center">{getStatusBadge(purchase.status)}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-center gap-1">
                          {purchase.status === "pending_maintenance" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setSendToMaintenanceId(purchase.id)}
                              className="text-primary hover:text-primary hover:bg-primary/5"
                            >
                              <Wrench className="w-4 h-4 mr-1" />
                              للصيانة
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => {
                              playPageFlipOpenSound();
                              setEditingPurchase(purchase);
                              setEditPriceForm({
                                priceOriginal: Number(purchase.priceOriginal || purchase.priceUSD || 0),
                                purchaseCurrency: purchase.purchaseCurrency || "USD",
                                salePriceDinar: Number(purchase.salePriceDinar || 0),
                              });
                            }}
                            className="text-primary hover:text-primary hover:bg-primary/5"
                            title="تعديل السعر"
                          >
                            <Edit className="w-4 h-4" />
                          </Button>
                          {purchase.status !== "sold" && (
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => { playPageFlipOpenSound(); setDeleteId(purchase.id); }}
                              className="text-red-500 hover:text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          </div>
        </div>
      </div>

      {/* Pagination */}
      {purchasePagination && purchasePagination.totalPages > 1 && (
        <div className="mt-6 flex justify-center">
          <DataPagination
            pagination={purchasePagination}
            onPageChange={setPurchasePage}
          />
        </div>
      )}

      {/* Delete Purchase Confirmation */}
      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>حذف المنتج</AlertDialogTitle>
            <AlertDialogDescription>
              هل أنت متأكد من حذف هذا المنتج؟ سيتم تعديل رصيد المورد.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteId && deletePurchase.mutate(deleteId)}
              className="bg-red-600 hover:bg-red-700"
            >
              حذف
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
    <ModalPortal>
      {/* Edit Price Modal */}
      <AnimatePresence>
        {editingPurchase && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4"
            onClick={() => { setEditingPurchase(null); playPageFlipCloseSound(); }}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="bg-card rounded-2xl shadow-2xl w-full max-w-xl max-h-[85vh] overflow-y-auto border border-border/50"
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
            >
              <div className="p-5 border-b border-border">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                      <Edit className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-foreground">تعديل الأسعار</h3>
                      <p className="text-sm text-muted-foreground">
                        {editingPurchase.name || editingPurchase.model} {editingPurchase.color && `- ${editingPurchase.color}`}
                      </p>
                    </div>
                  </div>
                  <Button variant="ghost" size="icon" className="rounded-xl" onClick={() => { setEditingPurchase(null); playPageFlipCloseSound(); }}>
                    <X className="w-5 h-5" />
                  </Button>
                </div>
              </div>
              <form
                className="p-6 space-y-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  updatePurchase.mutate({
                    id: editingPurchase.id,
                    data: {
                      priceOriginal: editPriceForm.priceOriginal,
                      purchaseCurrency: editPriceForm.purchaseCurrency,
                      salePriceDinar: editPriceForm.salePriceDinar,
                    },
                  });
                }}
              >
                <div>
                  <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">عملة الشراء</Label>
                  <Select
                    value={editPriceForm.purchaseCurrency}
                    onValueChange={(v) => setEditPriceForm({ ...editPriceForm, purchaseCurrency: v as "USD" | "IQD" })}
                  >
                    <SelectTrigger className="h-12 bg-background border-0 rounded-xl">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="USD">دولار (USD)</SelectItem>
                      <SelectItem value="IQD">دينار (IQD)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">
                    سعر الشراء ({editPriceForm.purchaseCurrency === "USD" ? "$" : "IQD"})
                  </Label>
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    value={editPriceForm.priceOriginal || ""}
                    onChange={(e) => setEditPriceForm({ ...editPriceForm, priceOriginal: Number(e.target.value) })}
                    className="h-12 bg-background border-0 rounded-xl text-[15px] font-mono"
                    placeholder="0"
                  />
                </div>
                <div>
                  <Label className="text-[13px] font-medium text-muted-foreground mb-2 block">سعر البيع (دينار)</Label>
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    value={editPriceForm.salePriceDinar || ""}
                    onChange={(e) => setEditPriceForm({ ...editPriceForm, salePriceDinar: Number(e.target.value) })}
                    className="h-12 bg-background border-0 rounded-xl text-[15px] font-mono"
                    placeholder="0"
                  />
                </div>
                <div className="flex gap-3 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => { setEditingPurchase(null); playPageFlipCloseSound(); }}
                    className="flex-1 h-12 rounded-xl"
                  >
                    إلغاء
                  </Button>
                  <Button
                    type="submit"
                    className="flex-1 h-12 bg-primary hover:bg-primary/90 rounded-xl"
                    disabled={updatePurchase.isPending}
                  >
                    {updatePurchase.isPending ? "جاري التحديث..." : "حفظ التعديل"}
                  </Button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Send to Maintenance Modal */}
      <AnimatePresence>
        {sendToMaintenanceId && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4"
            onClick={() => setSendToMaintenanceId(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="bg-card rounded-2xl shadow-2xl w-full max-w-xl max-h-[85vh] overflow-y-auto border border-border/50"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6 border-b border-border">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                      <Wrench className="w-5 h-5 text-primary" />
                    </div>
                    <h2 className="text-lg font-semibold text-foreground">إرسال للصيانة</h2>
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => setSendToMaintenanceId(null)}>
                    <X className="w-5 h-5" />
                  </Button>
                </div>
              </div>

              <div className="p-6 space-y-4">
                <div>
                  <Label>تاريخ الصيانة</Label>
                  <Input
                    type="date"
                    value={maintenanceForm.maintenanceDate}
                    onChange={(e) => setMaintenanceForm({ ...maintenanceForm, maintenanceDate: e.target.value })}
                    className="h-12 mt-1"
                  />
                </div>
                <div>
                  <Label>وصف المشكلة</Label>
                  <Input
                    value={maintenanceForm.description}
                    onChange={(e) => setMaintenanceForm({ ...maintenanceForm, description: e.target.value })}
                    className="h-12 mt-1"
                    placeholder="وصف المشكلة أو الصيانة المطلوبة..."
                  />
                </div>
                <div>
                  <Label>اسم الفني</Label>
                  <Input
                    value={maintenanceForm.technicianName}
                    onChange={(e) => setMaintenanceForm({ ...maintenanceForm, technicianName: e.target.value })}
                    className="h-12 mt-1"
                    placeholder="اسم الفني المسؤول..."
                  />
                </div>
                <div className="flex gap-3 pt-4">
                  <Button
                    variant="outline"
                    onClick={() => setSendToMaintenanceId(null)}
                    className="flex-1 h-12 rounded-xl"
                  >
                    إلغاء
                  </Button>
                  <Button
                    onClick={handleSendToMaintenance}
                    className="flex-1 h-12 bg-primary hover:bg-primary/90 rounded-xl"
                    disabled={sendToMaintenance.isPending}
                  >
                    إرسال للصيانة
                  </Button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Add/Edit Supplier Form Modal */}
      <AnimatePresence>
        {showSupplierForm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4"
            onClick={() => resetSupplierForm()}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="bg-card rounded-2xl shadow-2xl w-full max-w-xl max-h-[85vh] overflow-y-auto border border-border/50"
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
            >
              <div className="p-5 border-b border-border">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                      <Building2 className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <h2 className="text-lg font-bold text-foreground">
                        {editingSupplier ? "تعديل المورد" : "إضافة مورد جديد"}
                      </h2>
                      <p className="text-sm text-muted-foreground">بيانات المورد الأساسية</p>
                    </div>
                  </div>
                  <Button variant="ghost" size="icon" className="rounded-xl" onClick={() => resetSupplierForm()}>
                    <X className="w-5 h-5" />
                  </Button>
                </div>
              </div>

              <form onSubmit={handleSupplierSubmit} className="p-6 space-y-4">
                <div>
                  <Label>اسم المورد *</Label>
                  <Input
                    value={supplierFormData.name}
                    onChange={(e) => setSupplierFormData({ ...supplierFormData, name: e.target.value })}
                    className="h-12 mt-1"
                    placeholder="اسم المورد"
                    required
                  />
                </div>
                
                <div>
                  <Label>عملة التعامل *</Label>
                  <div className="flex gap-3 mt-2">
                    <label className={`flex-1 flex items-center gap-3 p-3 rounded-xl border-2 cursor-pointer transition-all ${
                      supplierFormData.preferredCurrency === "USD" 
                        ? "border-green-500 bg-green-50" 
                        : "border-gray-200 hover:border-gray-300"
                    }`}>
                      <input
                        type="radio"
                        name="preferredCurrency"
                        value="USD"
                        checked={supplierFormData.preferredCurrency === "USD"}
                        onChange={() => setSupplierFormData({ ...supplierFormData, preferredCurrency: "USD" })}
                        className="sr-only"
                      />
                      <DollarSign className={`w-5 h-5 ${supplierFormData.preferredCurrency === "USD" ? "text-green-600" : "text-muted-foreground"}`} />
                      <span className={`font-medium ${supplierFormData.preferredCurrency === "USD" ? "text-green-700" : "text-foreground/80"}`}>
                        دولار (USD)
                      </span>
                    </label>
                    <label className={`flex-1 flex items-center gap-3 p-3 rounded-xl border-2 cursor-pointer transition-all ${
                      supplierFormData.preferredCurrency === "IQD" 
                        ? "border-amber-500 bg-amber-50" 
                        : "border-gray-200 hover:border-gray-300"
                    }`}>
                      <input
                        type="radio"
                        name="preferredCurrency"
                        value="IQD"
                        checked={supplierFormData.preferredCurrency === "IQD"}
                        onChange={() => setSupplierFormData({ ...supplierFormData, preferredCurrency: "IQD" })}
                        className="sr-only"
                      />
                      <Banknote className={`w-5 h-5 ${supplierFormData.preferredCurrency === "IQD" ? "text-amber-600" : "text-muted-foreground"}`} />
                      <span className={`font-medium ${supplierFormData.preferredCurrency === "IQD" ? "text-amber-700" : "text-foreground/80"}`}>
                        دينار (IQD)
                      </span>
                    </label>
                  </div>
                </div>

                <div>
                  <Label>رقم الهاتف</Label>
                  <Input
                    value={supplierFormData.phone}
                    onChange={(e) => setSupplierFormData({ ...supplierFormData, phone: e.target.value })}
                    className="h-12 mt-1"
                    placeholder="07xxxxxxxxx"
                  />
                </div>
                <div>
                  <Label>العنوان</Label>
                  <Input
                    value={supplierFormData.address}
                    onChange={(e) => setSupplierFormData({ ...supplierFormData, address: e.target.value })}
                    className="h-12 mt-1"
                    placeholder="العنوان"
                  />
                </div>
                <div>
                  <Label>ملاحظات</Label>
                  <Input
                    value={supplierFormData.notes}
                    onChange={(e) => setSupplierFormData({ ...supplierFormData, notes: e.target.value })}
                    className="h-12 mt-1"
                    placeholder="ملاحظات إضافية..."
                  />
                </div>

                <div className="flex gap-3 pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => resetSupplierForm()}
                    className="flex-1 h-12 rounded-xl"
                  >
                    إلغاء
                  </Button>
                  <Button
                    type="submit"
                    className="flex-1 h-12 bg-teal-600 hover:bg-teal-700 rounded-xl"
                    disabled={createSupplier.isPending || updateSupplier.isPending}
                  >
                    {editingSupplier ? "تحديث" : "إضافة"}
                  </Button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Payment Form Modal */}
      <AnimatePresence>
        {showPaymentForm && paymentSupplierId && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4"
            onClick={() => resetPaymentForm()}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="bg-card rounded-2xl shadow-2xl w-full max-w-xl max-h-[85vh] overflow-y-auto border border-border/50"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6 border-b border-border">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center">
                      <CreditCard className="w-5 h-5 text-green-600" />
                    </div>
                    <div>
                      <h2 className="text-lg font-semibold text-foreground">تسجيل دفعة</h2>
                      <p className="text-sm text-muted-foreground">
                        {suppliers.find((s: any) => s.id === paymentSupplierId)?.name}
                      </p>
                    </div>
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => resetPaymentForm()}>
                    <X className="w-5 h-5" />
                  </Button>
                </div>
              </div>

              <form onSubmit={handlePaymentSubmit} className="p-6 space-y-4">
                {(() => {
                  const supplier = suppliers.find((s: any) => s.id === paymentSupplierId);
                  const debt = getSupplierDebt(supplier);
                  
                  return (
                    <div className="bg-secondary/50 p-4 rounded-xl space-y-2">
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">عملة التعامل:</span>
                        <span className={`font-bold ${debt.currency === "USD" ? "text-green-600" : "text-amber-600"}`}>
                          {debt.currency === "USD" ? "دولار (USD)" : "دينار (IQD)"}
                        </span>
                      </div>
                      <div className="flex justify-between text-sm border-t pt-2">
                        <span className="text-muted-foreground">المديونية الحالية:</span>
                        <span className="font-bold text-red-600">
                          {debt.currency === "USD" ? "$" : ""}{debt.amount.toLocaleString()}{debt.currency === "IQD" ? " IQD" : ""}
                        </span>
                      </div>
                    </div>
                  );
                })()}

                <div>
                  <Label>
                    المبلغ ({suppliers.find((s: any) => s.id === paymentSupplierId)?.preferredCurrency === "IQD" ? "IQD" : "USD"}) *
                  </Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={paymentFormData.amountOriginal || ""}
                    onChange={(e) => setPaymentFormData({ ...paymentFormData, amountOriginal: Number(e.target.value) })}
                    className="h-12 mt-1"
                    placeholder="0.00"
                  />
                </div>

                <div>
                  <Label>تاريخ الدفع</Label>
                  <Input
                    type="date"
                    value={paymentFormData.paymentDate}
                    onChange={(e) => setPaymentFormData({ ...paymentFormData, paymentDate: e.target.value })}
                    className="h-12 mt-1"
                  />
                </div>

                <div>
                  <Label>ملاحظات</Label>
                  <Input
                    value={paymentFormData.notes}
                    onChange={(e) => setPaymentFormData({ ...paymentFormData, notes: e.target.value })}
                    className="h-12 mt-1"
                    placeholder="ملاحظات اختيارية..."
                  />
                </div>

                <div className="flex gap-3 pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => resetPaymentForm()}
                    className="flex-1 h-12 rounded-xl"
                  >
                    إلغاء
                  </Button>
                  <Button
                    type="submit"
                    className="flex-1 h-12 rounded-xl bg-green-600 hover:bg-green-700"
                    disabled={createPayment.isPending}
                  >
                    {createPayment.isPending ? "جاري الحفظ..." : "تسجيل الدفعة"}
                  </Button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Payment History Modal */}
      <AnimatePresence>
        {showPaymentHistory && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4"
            onClick={() => setShowPaymentHistory(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="bg-card rounded-2xl shadow-2xl w-full max-w-xl max-h-[80vh] overflow-hidden border border-border/50"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6 border-b border-border">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                      <History className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <h2 className="text-lg font-semibold text-foreground">سجل الدفعات</h2>
                      <p className="text-sm text-muted-foreground">
                        {suppliers.find((s: any) => s.id === showPaymentHistory)?.name}
                      </p>
                    </div>
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => setShowPaymentHistory(null)}>
                    <X className="w-5 h-5" />
                  </Button>
                </div>
              </div>

              <div className="p-6 overflow-y-auto max-h-[60vh]">
                {getSupplierPayments(showPaymentHistory).length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">
                    <CreditCard className="w-12 h-12 mx-auto mb-4 opacity-50" />
                    <p>لا توجد دفعات مسجلة</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {getSupplierPayments(showPaymentHistory).map((payment: any) => {
                      const currency = payment.paymentCurrency || "USD";
                      const amount = Number(payment.amountOriginal || payment.amountUsd || 0);
                      return (
                        <div key={payment.id} className="bg-secondary/50 p-4 rounded-xl">
                          <div className="flex justify-between items-start">
                            <div>
                              <p className={`font-bold text-lg ${currency === "USD" ? "text-green-600" : "text-amber-600"}`}>
                                {currency === "USD" ? "$" : ""}{amount.toLocaleString()}{currency === "IQD" ? " IQD" : ""}
                              </p>
                            </div>
                            <p className="text-sm text-muted-foreground">{formatDate(payment.paymentDate)}</p>
                          </div>
                          {payment.notes && (
                            <p className="text-sm text-muted-foreground mt-2 border-t pt-2">{payment.notes}</p>
                          )}
                        </div>
                      );
                    })}
                    <div className="bg-green-50 p-4 rounded-xl border border-green-200">
                      <div className="flex justify-between">
                        <span className="font-medium text-green-700">إجمالي المدفوع:</span>
                        <span className="font-bold text-green-700">
                          ${getSupplierTotalPaid(showPaymentHistory).toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Add Purchase Form Modal - Professional Full-Width Layout */}
      <AnimatePresence>
        {showForm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4"
            onClick={() => addFormUnsaved.confirmClose(() => { setShowForm(false); addFormUnsaved.resetDirty(); playPageFlipCloseSound(); })}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 20 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="bg-card rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] overflow-hidden border border-border/50 flex flex-col"
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
            >
              {/* Sticky Header */}
              <div className="p-5 border-b border-border bg-card shrink-0">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-primary/10 flex items-center justify-center">
                      <Truck className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <h2 className="text-lg font-bold text-foreground">إضافة منتج جديد</h2>
                      <p className="text-sm text-muted-foreground">تسجيل مشتريات من المورد</p>
                    </div>
                  </div>
                  <Button variant="ghost" size="icon" className="rounded-xl" onClick={() => addFormUnsaved.confirmClose(() => { setShowForm(false); addFormUnsaved.resetDirty(); playPageFlipCloseSound(); })}>
                    <X className="w-5 h-5" />
                  </Button>
                </div>
              </div>

              {/* Scrollable Form Content */}
              <form onSubmit={handleSubmit} onChange={() => addFormUnsaved.markDirty()} className="flex-1 overflow-y-auto p-6 space-y-6">
                
                {/* Section 1: Product Type */}
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                    <Package className="w-4 h-4" />
                    نوع المنتج
                  </h3>
                  <div className="grid grid-cols-4 gap-3">
                    {(["phone", "accessory", "spare_part", "other"] as ProductType[]).map((type) => {
                      const Icon = PRODUCT_TYPE_ICONS[type];
                      return (
                        <label
                          key={type}
                          className={`flex flex-col items-center gap-2 p-4 rounded-xl border-2 cursor-pointer transition-all text-center ${
                            formData.productType === type
                              ? "border-primary bg-primary/5 shadow-sm"
                              : "border-border hover:border-primary/30 hover:bg-muted/30"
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
                          <Icon className={`w-6 h-6 ${formData.productType === type ? "text-primary" : "text-muted-foreground"}`} />
                          <span className={`text-xs font-semibold ${formData.productType === type ? "text-primary" : "text-muted-foreground"}`}>
                            {PRODUCT_TYPE_LABELS[type]}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Section 2: Supplier & Date */}
                <div className="bg-muted/30 rounded-xl p-4 border border-border/50">
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                    <Building2 className="w-4 h-4" />
                    المورد والتاريخ
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {/* Supplier - takes 2 cols */}
                    <div className="md:col-span-2">
                      <Label className="text-[13px] font-medium text-foreground/80">المورد *</Label>
                      <div className="flex gap-2 mt-1.5">
                        <div className="flex-1">
                          <SupplierCombobox
                            suppliers={suppliers}
                            value={formData.supplierId}
                            onValueChange={handleSupplierChange}
                            onAddNew={() => { setShowSupplierForm(true); playPageFlipOpenSound(); }}
                            placeholder="ابحث واختر المورد..."
                          />
                        </div>
                        {formData.supplierId && (
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-11 w-11 rounded-lg shrink-0"
                            title="تعديل المورد"
                            onClick={() => {
                              const supplier = suppliers.find((s: any) => s.id === formData.supplierId);
                              if (supplier) handleEditSupplier(supplier);
                            }}
                          >
                            <Edit className="w-4 h-4" />
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* Date */}
                    <div>
                      <Label className="text-[13px] font-medium text-foreground/80">تاريخ الشراء</Label>
                      <Input
                        type="date"
                        value={formData.purchaseDate}
                        onChange={(e) => setFormData({ ...formData, purchaseDate: e.target.value })}
                        className="h-11 mt-1.5 bg-background border-border/60 rounded-lg"
                      />
                    </div>
                  </div>
                </div>

                {/* Section 3: Pricing */}
                <div className="bg-muted/30 rounded-xl p-4 border border-border/50">
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                    <DollarSign className="w-4 h-4" />
                    التسعير
                  </h3>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    {/* Currency */}
                    <div>
                      <Label className="text-[13px] font-medium text-foreground/80">العملة *</Label>
                      <Select
                        value={formData.purchaseCurrency}
                        onValueChange={(v: "USD" | "IQD") => setFormData({ ...formData, purchaseCurrency: v })}
                      >
                        <SelectTrigger className="h-11 mt-1.5 bg-background border-border/60 rounded-lg">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="USD">
                            <span className="flex items-center gap-2">
                              <DollarSign className="w-3.5 h-3.5 text-green-600" />
                              <span>USD</span>
                            </span>
                          </SelectItem>
                          <SelectItem value="IQD">
                            <span className="flex items-center gap-2">
                              <Banknote className="w-3.5 h-3.5 text-amber-600" />
                              <span>IQD</span>
                            </span>
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Purchase Price */}
                    <div>
                      <Label className="text-[13px] font-medium text-foreground/80">سعر الشراء *</Label>
                      <Input
                        type="number"
                        step="0.01"
                        value={formData.priceOriginal || ""}
                        onChange={(e) => setFormData({ ...formData, priceOriginal: Number(e.target.value) })}
                        className="h-11 mt-1.5 bg-background border-border/60 rounded-lg"
                        placeholder="0.00"
                      />
                    </div>

                    {/* Sale Price */}
                    <div>
                      <Label className="text-[13px] font-medium text-foreground/80">سعر البيع (IQD)</Label>
                      <Input
                        type="number"
                        step="0.01"
                        value={formData.salePriceDinar || ""}
                        onChange={(e) => setFormData({ ...formData, salePriceDinar: Number(e.target.value) })}
                        className="h-11 mt-1.5 bg-background border-border/60 rounded-lg"
                        placeholder="اختياري"
                      />
                    </div>

                    {/* Quantity - only for non-phone */}
                    {formData.productType !== "phone" ? (
                      <div>
                        <Label className="text-[13px] font-medium text-foreground/80">الكمية *</Label>
                        <Input
                          type="number"
                          min="1"
                          value={formData.quantity}
                          onChange={(e) => setFormData({ ...formData, quantity: Number(e.target.value) })}
                          className="h-11 mt-1.5 bg-background border-border/60 rounded-lg"
                          placeholder="1"
                        />
                      </div>
                    ) : (
                      <div />
                    )}
                  </div>
                </div>

                {/* Section 4: Product Details */}
                <div className="bg-muted/30 rounded-xl p-4 border border-border/50">
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                    <FileText className="w-4 h-4" />
                    تفاصيل المنتج
                  </h3>

                  {formData.productType === "phone" ? (
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                      {/* Model */}
                      <div className="md:col-span-2">
                        <Label className="text-[13px] font-medium text-foreground/80">الموديل *</Label>
                        <div className="mt-1.5">
                          <ModelCombobox
                            models={IPHONE_MODELS}
                            value={formData.model}
                            onValueChange={(value) => setFormData({ ...formData, model: value })}
                            placeholder="ابحث واختر الموديل..."
                          />
                        </div>
                      </div>

                      {/* Storage */}
                      <div>
                        <Label className="text-[13px] font-medium text-foreground/80">السعة</Label>
                        <Input
                          value={formData.storage}
                          onChange={(e) => setFormData({ ...formData, storage: e.target.value })}
                          className="h-11 mt-1.5 bg-background border-border/60 rounded-lg"
                          placeholder="256GB"
                        />
                      </div>

                      {/* Color */}
                      <div>
                        <Label className="text-[13px] font-medium text-foreground/80">اللون</Label>
                        <div className="mt-1.5">
                          <ColorCombobox
                            colors={IPHONE_COLORS}
                            value={formData.color}
                            onValueChange={(value) => setFormData({ ...formData, color: value })}
                            placeholder="ابحث واختر اللون..."
                          />
                        </div>
                      </div>

                      {/* IMEI */}
                      <div className="md:col-span-2">
                        <Label className="text-[13px] font-medium text-foreground/80">IMEI *</Label>
                        <Input
                          value={formData.imei}
                          onChange={(e) => setFormData({ ...formData, imei: e.target.value })}
                          className="h-11 mt-1.5 bg-background border-border/60 rounded-lg font-mono"
                          placeholder="123456789012345"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Product Name */}
                      <div className="md:col-span-2">
                        <Label className="text-[13px] font-medium text-foreground/80">اسم المنتج *</Label>
                        <Input
                          value={formData.name}
                          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                          className="h-11 mt-1.5 bg-background border-border/60 rounded-lg"
                          placeholder={formData.productType === "accessory" ? "مثال: كفر iPhone 15" : formData.productType === "spare_part" ? "مثال: شاشة iPhone 14 Pro" : "اسم المنتج"}
                          required
                        />
                      </div>
                      {/* Color */}
                      <div className="md:col-span-2">
                        <Label className="text-[13px] font-medium text-foreground/80">اللون (اختياري)</Label>
                        <Input
                          value={formData.color}
                          onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                          className="h-11 mt-1.5 bg-background border-border/60 rounded-lg"
                          placeholder="اللون إن وجد"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Section 5: Destination */}
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                    <Truck className="w-4 h-4" />
                    الوجهة
                  </h3>
                  <div className="grid grid-cols-2 gap-3">
                    <label className={`flex items-center gap-3 p-4 rounded-xl border-2 cursor-pointer transition-all ${
                      formData.destination === "inventory" 
                        ? "border-green-500 bg-green-50/80 shadow-sm" 
                        : "border-border hover:border-green-300 hover:bg-green-50/30"
                    }`}>
                      <input
                        type="radio"
                        name="destination"
                        value="inventory"
                        checked={formData.destination === "inventory"}
                        onChange={() => setFormData({ ...formData, destination: "inventory" })}
                        className="sr-only"
                      />
                      <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                        formData.destination === "inventory" ? "bg-green-500" : "bg-secondary"
                      }`}>
                        <Package className={`w-5 h-5 ${formData.destination === "inventory" ? "text-white" : "text-muted-foreground"}`} />
                      </div>
                      <div>
                        <p className={`font-semibold text-sm ${formData.destination === "inventory" ? "text-green-700" : "text-foreground"}`}>
                          المخزون مباشرة
                        </p>
                        <p className="text-xs text-muted-foreground">جاهز للبيع</p>
                      </div>
                    </label>
                    <label className={`flex items-center gap-3 p-4 rounded-xl border-2 cursor-pointer transition-all ${
                      formData.destination === "maintenance" 
                        ? "border-primary bg-primary/5/80 shadow-sm" 
                        : "border-border hover:border-blue-300 hover:bg-primary/5/30"
                    }`}>
                      <input
                        type="radio"
                        name="destination"
                        value="maintenance"
                        checked={formData.destination === "maintenance"}
                        onChange={() => setFormData({ ...formData, destination: "maintenance" })}
                        className="sr-only"
                      />
                      <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                        formData.destination === "maintenance" ? "bg-primary" : "bg-secondary"
                      }`}>
                        <Wrench className={`w-5 h-5 ${formData.destination === "maintenance" ? "text-white" : "text-muted-foreground"}`} />
                      </div>
                      <div>
                        <p className={`font-semibold text-sm ${formData.destination === "maintenance" ? "text-primary" : "text-foreground"}`}>
                          الصيانة أولاً
                        </p>
                        <p className="text-xs text-muted-foreground">يحتاج إصلاح</p>
                      </div>
                    </label>
                  </div>
                </div>

                {/* Section 6: Extras (Image, Notes, Bulk) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Product Image */}
                  <div>
                    <Label className="text-[13px] font-medium text-foreground/80">صورة المنتج</Label>
                    <div className="mt-1.5">
                      <ImageUpload
                        value={formData.imageUrl || null}
                        onChange={(url: string | null) => setFormData({ ...formData, imageUrl: url || "" })}
                      />
                    </div>
                  </div>

                  {/* Notes */}
                  <div>
                    <Label className="text-[13px] font-medium text-foreground/80">ملاحظات</Label>
                    <Input
                      value={formData.notes}
                      onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                      className="h-11 mt-1.5 bg-background border-border/60 rounded-lg"
                      placeholder="ملاحظات إضافية..."
                    />
                  </div>
                </div>

                {/* Bulk mode for phones */}
                {formData.productType === "phone" && (
                  <div className="border-t border-border/50 pt-4">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={enhancedBulkMode}
                        onChange={(e) => {
                          setEnhancedBulkMode(e.target.checked);
                          if (e.target.checked && bulkItems.length === 0) {
                            addBulkItem();
                          }
                          if (!e.target.checked) {
                            setBulkItems([]);
                          }
                        }}
                        className="w-4 h-4 rounded"
                      />
                      <span className="text-sm font-semibold text-foreground">إضافة عدة قطع (اللون و IMEI مختلفة)</span>
                    </label>

                    {enhancedBulkMode && (
                      <div className="mt-3 bg-primary/5/80 rounded-xl p-4 border border-primary/20">
                        <div className="flex items-center justify-between mb-3">
                          <h4 className="font-semibold text-blue-900 text-sm">قائمة القطع ({bulkItems.filter(i => i.color && i.imei).length} جاهزة)</h4>
                          <Button
                            type="button"
                            size="sm"
                            onClick={addBulkItem}
                            className="bg-primary hover:bg-primary/90 text-white rounded-lg h-8"
                          >
                            <Plus className="w-3.5 h-3.5 ml-1" />
                            إضافة
                          </Button>
                        </div>
                        
                        <div className="space-y-2 max-h-48 overflow-y-auto">
                          {bulkItems.map((item, idx) => (
                            <div key={item.id} className="flex gap-2 items-center bg-white/60 rounded-lg p-2">
                              <span className="text-xs text-primary font-bold w-6 shrink-0">#{idx + 1}</span>
                              <div className="flex-1">
                                <ColorCombobox
                                  colors={IPHONE_COLORS}
                                  value={item.color}
                                  onValueChange={(value) => updateBulkItem(item.id, "color", value)}
                                  placeholder="اللون"
                                  className="h-9"
                                />
                              </div>
                              <div className="flex-1">
                                <Input
                                  value={item.imei}
                                  onChange={(e) => updateBulkItem(item.id, "imei", e.target.value)}
                                  placeholder="IMEI"
                                  className="h-9 font-mono text-xs"
                                />
                              </div>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="h-8 w-8 text-red-500 hover:text-red-700 hover:bg-red-50 shrink-0"
                                onClick={() => removeBulkItem(item.id)}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {/* Sticky Footer with Actions */}
                <div className="sticky bottom-0 -mx-6 -mb-6 p-4 border-t border-border bg-card mt-6">
                  <div className="flex gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={resetForm}
                      className="flex-1 h-11 rounded-xl"
                    >
                      إلغاء
                    </Button>
                    <Button
                      type="submit"
                      className="flex-[2] h-11 bg-primary hover:bg-primary/90 rounded-xl font-semibold"
                      disabled={createPurchase.isPending || (enhancedBulkMode && bulkItems.filter(i => i.color && i.imei).length === 0)}
                    >
                      {createPurchase.isPending ? (
                        <span className="flex items-center gap-2">
                          <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          جاري الإضافة...
                        </span>
                      ) : enhancedBulkMode ? (
                        `إضافة ${bulkItems.filter(i => i.color && i.imei).length} قطعة`
                      ) : (
                        "إضافة المنتج"
                      )}
                    </Button>
                  </div>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </ModalPortal>

    {/* Unsaved Changes Confirmation Dialog */}
    <UnsavedChangesDialog
      open={addFormUnsaved.showDialog}
      onConfirm={addFormUnsaved.handleConfirmClose}
      onCancel={addFormUnsaved.handleCancelClose}
    />
    </>
  );
}
