/**
 * DESIGN: Milon - Premium POS (Point of Sale) Interface
 * Full-screen professional POS with large product cards, premium visuals, and elegant cart
 * Supports all product types: phones, accessories, spare parts, other
 */

import { useState, useMemo, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Plus, X, Package, AlertCircle, Trash2, ShoppingCart, Check,
  Store, ScanBarcode, Smartphone, Headphones, Wrench, Box,
  Search, Minus, User, Calendar, Shield, Receipt, Percent, Tag,
  ArrowRight, CreditCard, AlertTriangle, TrendingDown
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import type { SalesFormData, SaleItem, WarrantyPeriod, ProductType } from "@/types/sales";
import { trpc } from "@/lib/trpc";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import { BarcodeScanInput } from "@/components/BarcodeScanInput";
import { playSuccessSound, playErrorSound, playInfoSound } from "@/lib/scanSounds";
import { toast } from "sonner";
import { Link } from "wouter";

const productTypeLabels: Record<string, string> = {
  phone: "هاتف",
  accessory: "إكسسوار",
  spare_part: "قطع غيار",
  other: "أخرى",
};

const productTypeIcons: Record<string, any> = {
  phone: Smartphone,
  accessory: Headphones,
  spare_part: Wrench,
  other: Box,
};

interface SalesFormProps {
  onSubmit: (data: SalesFormData, inventoryIds: string[]) => void;
  isOpen: boolean;
  onClose: () => void;
}

const getTodayDate = () => new Date().toISOString().split("T")[0];

export function SalesForm({ onSubmit, isOpen, onClose }: SalesFormProps) {
  const { data: inStockItems = [] } = trpc.inventory.listAvailable.useQuery();
  const { settings } = useBusinessSettings();
  const [selectedItems, setSelectedItems] = useState<SaleItem[]>([]);
  const [sellerName, setSellerName] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [saleDate, setSaleDate] = useState(getTodayDate());
  const [warrantyPeriod, setWarrantyPeriod] = useState<WarrantyPeriod>("none");
  const [warrantyDays, setWarrantyDays] = useState<number>(0);
  const [warrantyNotes, setWarrantyNotes] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | ProductType>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [discountType, setDiscountType] = useState<"percentage" | "fixed">("percentage");
  const [discountValue, setDiscountValue] = useState<number>(0);
  const [showDiscount, setShowDiscount] = useState(false);
  const [showMobileCart, setShowMobileCart] = useState(false);
  // Payment & Sale Type
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "electronic">("cash");
  const [saleType, setSaleType] = useState<"cash" | "credit" | "installment" | "delivery">("cash");
  const [installmentMonths, setInstallmentMonths] = useState<number>(3);
  const [installmentDownPayment, setInstallmentDownPayment] = useState<number>(0);
  const [deliveryCompanyId, setDeliveryCompanyId] = useState("");
  const [deliveryFee, setDeliveryFee] = useState<number>(0);
  const [paymentReference, setPaymentReference] = useState("");
  const [showQuickAddCompany, setShowQuickAddCompany] = useState(false);
  const [quickCompanyName, setQuickCompanyName] = useState("");
  
  // Fetch delivery companies
  const { data: deliveryCompanies = [], refetch: refetchCompanies } = trpc.delivery.listCompanies.useQuery();
  const createCompanyMutation = trpc.delivery.createCompany.useMutation({
    onSuccess: (data) => {
      refetchCompanies();
      setDeliveryCompanyId(data.id);
      setShowQuickAddCompany(false);
      setQuickCompanyName("");
    },
  });

  // Filter inventory items by type and search
  const filteredInStockItems = useMemo(() => {
    return inStockItems.filter((item) => {
      const matchesType = typeFilter === "all" || item.productType === typeFilter;
      const matchesSearch = !searchQuery ||
        (item.name || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
        (item.model || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
        (item.imei || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
        (item.color || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
        (item.barcode || "").toLowerCase().includes(searchQuery.toLowerCase());
      return matchesType && matchesSearch;
    });
  }, [inStockItems, typeFilter, searchQuery]);

  // Calculate totals
  const totals = useMemo(() => {
    return selectedItems.reduce(
      (acc, item) => ({
        dinar: acc.dinar + (item.priceDinar * (item.quantity || 1)),
      }),
      { dinar: 0 }
    );
  }, [selectedItems]);

  // Calculate discount
  const discountAmount = useMemo(() => {
    if (!discountValue || discountValue <= 0) return 0;
    if (discountType === "percentage") {
      return Math.round((totals.dinar * Math.min(discountValue, 100)) / 100);
    }
    return Math.min(discountValue, totals.dinar);
  }, [discountType, discountValue, totals.dinar]);

  const finalTotal = totals.dinar - discountAmount;

  // Add item to cart
  const addToCart = useCallback((inventoryId: string) => {
    setSelectedItems((prev) => {
      const existing = prev.find((i) => i.inventoryId === inventoryId);
      if (existing) {
        const inventoryItem = inStockItems.find((i) => i.id === inventoryId);
        const isPhone = (inventoryItem?.productType || "phone") === "phone";
        if (!isPhone) {
          const maxQty = inventoryItem?.quantity || 1;
          const currentQty = existing.quantity || 1;
          if (currentQty < maxQty) {
            return prev.map((i) =>
              i.inventoryId === inventoryId
                ? { ...i, quantity: currentQty + 1 }
                : i
            );
          }
        }
        return prev;
      }

      const inventoryItem = inStockItems.find((i) => i.id === inventoryId);
      if (inventoryItem) {
        return [
          ...prev,
          {
            inventoryId: inventoryItem.id,
            name: inventoryItem.name || inventoryItem.model || "",
            productType: (inventoryItem.productType || "phone") as import("@/types/sales").ProductType,
            model: inventoryItem.model || undefined,
            color: inventoryItem.color || undefined,
            imei: inventoryItem.imei || undefined,
            storage: inventoryItem.storage || undefined,
            quantity: 1,
            priceDinar: inventoryItem.salePriceDinar || 0,
            priceUSD: 0,
          },
        ];
      }
      return prev;
    });
  }, [inStockItems]);

  // Update item price
  const updateItemPrice = useCallback((inventoryId: string, value: number) => {
    setSelectedItems((prev) =>
      prev.map((item) =>
        item.inventoryId === inventoryId ? { ...item, priceDinar: value } : item
      )
    );
  }, []);

  // Update item quantity
  const updateItemQuantity = useCallback((inventoryId: string, quantity: number) => {
    setSelectedItems((prev) =>
      prev.map((item) =>
        item.inventoryId === inventoryId ? { ...item, quantity: Math.max(1, quantity) } : item
      )
    );
  }, []);

  // Remove item from cart
  const removeItem = useCallback((inventoryId: string) => {
    setSelectedItems((prev) => prev.filter((i) => i.inventoryId !== inventoryId));
  }, []);

  // Check if item is in cart
  const isItemInCart = useCallback((itemId: string) => {
    return selectedItems.some((s) => s.inventoryId === itemId);
  }, [selectedItems]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (selectedItems.length === 0) {
      toast.error("يجب اختيار عنصر واحد على الأقل");
      return;
    }

    if (!sellerName.trim() || !customerName.trim()) {
      toast.error("يرجى ملء اسم البائع واسم الزبون");
      return;
    }

    // Check for loss items - show confirmation dialog
    if (hasLossItems && !showLossConfirm) {
      setShowLossConfirm(true);
      return;
    }

    // Reset loss confirmation state
    setShowLossConfirm(false);

    // Keep original item prices - discount is stored separately
    const formData: SalesFormData = {
      sellerName: sellerName.trim(),
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim() || undefined,
      item: selectedItems.length === 1 ? (selectedItems[0].name || selectedItems[0].model || "") : `${selectedItems.length} عنصر`,
      color: selectedItems.length === 1 ? (selectedItems[0].color || "") : "",
      imei: selectedItems.length === 1 ? (selectedItems[0].imei || "") : "",
      priceDinar: finalTotal,
      priceUSD: 0,
      items: selectedItems,
      saleDate,
      warrantyPeriod,
      warrantyDays: warrantyPeriod === "custom" ? warrantyDays : 0,
      warrantyNotes: warrantyNotes.trim() || undefined,
      // Discount info
      subtotalDinar: discountAmount > 0 ? totals.dinar : undefined,
      discountType: discountAmount > 0 ? discountType : undefined,
      discountValue: discountAmount > 0 ? discountValue : undefined,
      discountAmount: discountAmount > 0 ? discountAmount : undefined,
      // Payment & Sale Type
      paymentMethod,
      saleType,
      installmentMonths: saleType === "installment" ? installmentMonths : undefined,
      installmentDownPayment: saleType === "installment" ? installmentDownPayment : undefined,
      deliveryCompanyId: saleType === "delivery" ? deliveryCompanyId : undefined,
      deliveryFee: saleType === "delivery" ? deliveryFee : undefined,
      paymentReference: paymentMethod === "electronic" ? paymentReference : undefined,
    };

    const inventoryIds = selectedItems.map((i) => i.inventoryId).filter((id): id is string => !!id);
    onSubmit(formData, inventoryIds);

    // Reset form
    setSelectedItems([]);
    setSellerName("");
    setCustomerName("");
    setCustomerPhone("");
    setSaleDate(getTodayDate());
    setWarrantyPeriod("none");
    setWarrantyDays(0);
    setWarrantyNotes("");
    setSearchQuery("");
    setTypeFilter("all");
    setDiscountType("percentage");
    setDiscountValue(0);
    setShowDiscount(false);
    setPaymentMethod("cash");
    setSaleType("cash");
    setInstallmentMonths(3);
    setInstallmentDownPayment(0);
    setDeliveryCompanyId("");
    setDeliveryFee(0);
    setPaymentReference("");
  };

  const handleClose = () => {
    setSelectedItems([]);
    setSellerName("");
    setCustomerName("");
    setCustomerPhone("");
    setSaleDate(getTodayDate());
    setSearchQuery("");
    setTypeFilter("all");
    setDiscountType("percentage");
    setDiscountValue(0);
    setShowDiscount(false);
    onClose();
  };

  // Loss detection: compare sale price with total cost (purchase + maintenance)
  const lossWarnings = useMemo(() => {
    return selectedItems
      .map((item) => {
        const inventoryItem = inStockItems.find((i) => i.id === item.inventoryId);
        if (!inventoryItem) return null;
        const costPrice = inventoryItem.totalCostDinar || inventoryItem.purchasePriceDinar || 0;
        const salePrice = item.priceDinar * (item.quantity || 1);
        const totalCost = costPrice * (item.quantity || 1);
        if (salePrice > 0 && salePrice < totalCost) {
          return {
            name: item.name || item.model || "-",
            inventoryId: item.inventoryId,
            salePrice,
            costPrice: totalCost,
            lossAmount: totalCost - salePrice,
          };
        }
        return null;
      })
      .filter(Boolean) as { name: string; inventoryId: string; salePrice: number; costPrice: number; lossAmount: number }[];
  }, [selectedItems, inStockItems]);

  const totalLoss = useMemo(() => lossWarnings.reduce((sum, w) => sum + w.lossAmount, 0), [lossWarnings]);
  const hasLossItems = lossWarnings.length > 0;

  // State for loss confirmation
  const [showLossConfirm, setShowLossConfirm] = useState(false);

  const hasNoStock = inStockItems.length === 0;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-50 bg-background"
        >
          <div className="h-full flex flex-col">
            {/* Premium Top Bar */}
            <div className="flex items-center justify-between px-4 sm:px-6 lg:px-8 py-3 sm:py-4 border-b border-border bg-gradient-to-l from-card via-card to-card/80 shrink-0">
              <div className="flex items-center gap-3 sm:gap-4">
                <div className="w-10 h-10 sm:w-12 sm:h-12 bg-gradient-to-br from-primary/90 to-primary rounded-xl sm:rounded-2xl flex items-center justify-center shadow-lg shadow-primary/20">
                  <CreditCard className="w-5 h-5 sm:w-6 sm:h-6 text-primary-foreground" strokeWidth={1.75} />
                </div>
                <div>
                  <h2 className="text-base sm:text-xl font-bold text-foreground tracking-tight">نقطة البيع</h2>
                  <p className="text-xs sm:text-sm text-muted-foreground hidden sm:block">اختر المنتجات من المخزون وأضفها للسلة</p>
                </div>
              </div>
              <div className="flex items-center gap-4">
                {settings.storeNumber && (
                  <div className="hidden md:flex items-center gap-2 px-4 py-2 bg-background/80 rounded-xl border border-border/50">
                    <Store className="w-4 h-4 text-primary" strokeWidth={1.75} />
                    <span className="text-sm text-muted-foreground">المحل:</span>
                    <span className="text-sm font-bold text-foreground" dir="ltr">{settings.storeNumber}</span>
                  </div>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={handleClose}
                  className="h-11 w-11 rounded-xl text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-all"
                >
                  <X className="h-5 w-5" strokeWidth={2} />
                </Button>
              </div>
            </div>

            {hasNoStock ? (
              <div className="flex-1 flex items-center justify-center p-8">
                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex flex-col items-center justify-center text-center max-w-md"
                >
                  <div className="w-24 h-24 rounded-3xl bg-destructive/10 flex items-center justify-center mb-6 shadow-lg">
                    <AlertCircle className="w-12 h-12 text-destructive" strokeWidth={1.5} />
                  </div>
                  <h3 className="text-2xl font-bold text-foreground mb-3">لا يوجد مخزون متوفر</h3>
                  <p className="text-base text-muted-foreground mb-8">
                    يجب إضافة منتجات إلى المخزون قبل إجراء عملية بيع
                  </p>
                  <Link href="/inventory">
                    <Button
                      className="px-8 h-13 text-base font-semibold bg-gradient-to-b from-primary to-primary/90 text-primary-foreground rounded-2xl shadow-lg shadow-primary/25 hover:shadow-xl hover:shadow-primary/30 transition-all"
                      onClick={handleClose}
                    >
                      <Package className="w-5 h-5 ml-2" strokeWidth={2} />
                      الذهاب للمخزون
                    </Button>
                  </Link>
                </motion.div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="flex-1 flex flex-col-reverse md:flex-row overflow-hidden">
                {/* Left: Products Grid */}
                <div className="flex-1 flex flex-col overflow-hidden">
                  {/* Search & Filters Bar */}
                  <div className="px-3 sm:px-6 lg:px-8 py-3 sm:py-4 border-b border-border bg-card/30 shrink-0">
                    {/* Search + Barcode Row */}
                    <div className="flex items-center gap-4 mb-4">
                      <div className="relative flex-1">
                        <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" strokeWidth={1.75} />
                        <Input
                          type="text"
                          placeholder="بحث بالاسم، الموديل، IMEI، الباركود..."
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          className="h-12 pr-12 pl-4 bg-background border border-border/50 rounded-2xl text-base text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/20 focus:border-primary/50 transition-all"
                          dir="rtl"
                        />
                      </div>
                      <div className="w-56 hidden lg:block">
                        <BarcodeScanInput
                          onScan={(barcode) => {
                            const found = inStockItems.find(
                              (item) => item.imei && (item.imei === barcode || item.imei.includes(barcode) || barcode.includes(item.imei))
                            );
                            if (found) {
                              if (!isItemInCart(found.id)) {
                                addToCart(found.id);
                                playSuccessSound();
                                toast.success(`تم إضافة: ${found.name || found.model}`);
                              } else {
                                playInfoSound();
                                toast.info(`العنصر مضاف مسبقاً`);
                              }
                            } else {
                              playErrorSound();
                              toast.error(`لم يتم العثور على منتج بهذا الباركود`);
                            }
                          }}
                        />
                      </div>
                    </div>

                    {/* Type Filter Tabs - Larger */}
                    <div className="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-1">
                      {(["all", "phone", "accessory", "spare_part", "other"] as const).map((type) => {
                        const Icon = type === "all" ? Package : productTypeIcons[type];
                        const label = type === "all" ? "الكل" : productTypeLabels[type];
                        const count = type === "all" ? inStockItems.length : inStockItems.filter(i => i.productType === type).length;
                        if (type !== "all" && count === 0) return null;
                        return (
                          <button
                            key={type}
                            type="button"
                            onClick={() => setTypeFilter(type)}
                            className={`flex items-center gap-2 px-4 sm:px-5 py-2 sm:py-2.5 rounded-xl text-sm font-semibold transition-all duration-200 whitespace-nowrap shrink-0 ${
                              typeFilter === type
                                ? "bg-primary text-primary-foreground shadow-md shadow-primary/25 scale-[1.02]"
                                : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground border border-border/50"
                            }`}
                          >
                            <Icon className="w-4 h-4" strokeWidth={1.75} />
                            {label}
                            <span className={`text-xs px-1.5 py-0.5 rounded-md ${
                              typeFilter === type ? "bg-primary-foreground/20" : "bg-muted"
                            }`}>
                              {count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Products Grid - Larger Cards */}
                  <div className="flex-1 overflow-y-auto p-3 sm:p-6 lg:p-8">
                    {filteredInStockItems.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-20 text-center">
                        <div className="w-20 h-20 rounded-3xl bg-muted/50 flex items-center justify-center mb-4">
                          <Package className="w-10 h-10 text-muted-foreground" strokeWidth={1.25} />
                        </div>
                        <p className="text-lg font-medium text-muted-foreground">لا توجد منتجات مطابقة</p>
                        <p className="text-sm text-muted-foreground/70 mt-1">جرّب تغيير الفلتر أو كلمة البحث</p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 lg:gap-5">
                        {filteredInStockItems.map((item) => {
                          const isInCart = isItemInCart(item.id);
                          const isPhone = (item.productType || "phone") === "phone";
                          const TypeIcon = productTypeIcons[item.productType || "phone"] || Package;

                          return (
                            <motion.div
                              key={item.id}
                              initial={{ opacity: 0, scale: 0.95 }}
                              animate={{ opacity: 1, scale: 1 }}
                              transition={{ duration: 0.2 }}
                              onClick={() => addToCart(item.id)}
                              className={`group relative cursor-pointer rounded-2xl border-2 overflow-hidden transition-all duration-200 hover:shadow-xl hover:-translate-y-1 active:scale-[0.97] ${
                                isInCart
                                  ? "border-primary bg-primary/5 ring-2 ring-primary/30 shadow-lg shadow-primary/10"
                                  : "border-border/50 bg-card hover:border-primary/30 hover:shadow-primary/5"
                              }`}
                            >
                              {/* Product Image - Larger */}
                              <div className="aspect-[4/3] bg-gradient-to-br from-muted/20 to-muted/40 flex items-center justify-center overflow-hidden relative">
                                {item.imageUrl ? (
                                  <img
                                    src={item.imageUrl}
                                    alt={item.name}
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                    loading="lazy"
                                  />
                                ) : (
                                  <div className="flex flex-col items-center gap-2">
                                    <TypeIcon className="w-14 h-14 text-muted-foreground/30" strokeWidth={1} />
                                  </div>
                                )}
                                {/* Gradient overlay at bottom for readability */}
                                <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/20 to-transparent" />
                              </div>

                              {/* Product Info - Larger */}
                              <div className="p-4">
                                <p className="text-sm font-bold text-foreground leading-tight line-clamp-2 mb-1.5" dir="rtl">
                                  {item.name || item.model || "-"}
                                </p>
                                {item.color && (
                                  <p className="text-xs text-muted-foreground mb-2">{item.color}</p>
                                )}
                                <div className="flex items-center justify-between mt-2">
                                  <div className="flex items-baseline gap-1">
                                    <p className="text-lg font-black text-foreground">
                                      {(item.salePriceDinar || item.purchasePriceDinar || 0).toLocaleString()}
                                    </p>
                                    <span className="text-xs font-medium text-muted-foreground">IQD</span>
                                  </div>
                                </div>
                                {!isPhone && item.quantity && (
                                  <div className="mt-2 flex items-center gap-1.5">
                                    <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
                                    <p className="text-xs text-muted-foreground">
                                      متوفر: <span className="font-semibold text-foreground">{item.quantity}</span>
                                    </p>
                                  </div>
                                )}
                              </div>

                              {/* In Cart Badge - Larger */}
                              {isInCart && (
                                <motion.div
                                  initial={{ scale: 0 }}
                                  animate={{ scale: 1 }}
                                  className="absolute top-3 left-3 w-8 h-8 bg-primary rounded-xl flex items-center justify-center shadow-lg shadow-primary/30"
                                >
                                  <Check className="w-4.5 h-4.5 text-primary-foreground" strokeWidth={3} />
                                </motion.div>
                              )}

                              {/* Type Badge - Larger */}
                              <div className="absolute top-3 right-3">
                                <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-background/90 backdrop-blur-md text-muted-foreground border border-border/50 shadow-sm">
                                  {productTypeLabels[item.productType || "phone"]}
                                </span>
                              </div>
                            </motion.div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Mobile Floating Cart Button */}
                {selectedItems.length > 0 && (
                  <div className="md:hidden fixed bottom-4 left-4 right-4 z-50">
                    <button
                      type="button"
                      onClick={() => setShowMobileCart(true)}
                      className="w-full flex items-center justify-between px-5 py-3.5 bg-gradient-to-r from-primary to-primary/90 text-primary-foreground rounded-2xl shadow-xl shadow-primary/30"
                    >
                      <div className="flex items-center gap-2">
                        <ShoppingCart className="w-5 h-5" />
                        <span className="font-bold text-sm">السلة ({selectedItems.length})</span>
                      </div>
                      <span className="font-bold">{finalTotal.toLocaleString()} IQD</span>
                    </button>
                  </div>
                )}

                {/* Mobile Cart Sheet */}
                <AnimatePresence>
                  {showMobileCart && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="md:hidden fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm"
                      onClick={() => setShowMobileCart(false)}
                    >
                      <motion.div
                        initial={{ y: "100%" }}
                        animate={{ y: 0 }}
                        exit={{ y: "100%" }}
                        transition={{ type: "spring", damping: 25, stiffness: 300 }}
                        className="absolute bottom-0 left-0 right-0 max-h-[85vh] bg-card rounded-t-3xl overflow-hidden flex flex-col"
                        onClick={(e) => e.stopPropagation()}
                        dir="rtl"
                      >
                        <div className="px-4 py-3 border-b border-border flex items-center justify-between shrink-0">
                          <div className="flex items-center gap-2">
                            <ShoppingCart className="w-4 h-4 text-primary" />
                            <span className="font-bold text-foreground">السلة ({selectedItems.length})</span>
                          </div>
                          <Button variant="ghost" size="icon" onClick={() => setShowMobileCart(false)} className="rounded-xl">
                            <X className="w-5 h-5" />
                          </Button>
                        </div>
                        <div className="flex-1 overflow-y-auto p-4 space-y-2">
                          {selectedItems.map((item, idx) => (
                            <div key={idx} className="flex items-center justify-between p-3 bg-secondary rounded-xl">
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-foreground truncate">{item.name || item.model}</p>
                                <p className="text-xs text-muted-foreground">{item.priceDinar?.toLocaleString()} IQD</p>
                              </div>
                              <Button variant="ghost" size="icon" onClick={() => removeItem(item.inventoryId || "")} className="shrink-0 text-red-500 h-8 w-8">
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </div>
                          ))}
                        </div>
                        <div className="px-4 py-3 border-t border-border space-y-3 shrink-0">
                          <div className="space-y-2">
                            <div className="grid grid-cols-2 gap-2">
                              <Input value={sellerName} onChange={(e) => setSellerName(e.target.value)} placeholder="البائع" className="h-10 text-sm bg-secondary rounded-xl" />
                              <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="الزبون" className="h-10 text-sm bg-secondary rounded-xl" />
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-muted-foreground">المجموع:</span>
                            <span className="font-bold text-foreground text-lg">{finalTotal.toLocaleString()} IQD</span>
                          </div>
                          <Button
                            type="submit"
                            disabled={selectedItems.length === 0}
                            onClick={() => setShowMobileCart(false)}
                            className="w-full h-12 font-bold btn-primary rounded-lg shadow-lg"
                          >
                            <Receipt className="w-4 h-4 ml-1.5" />
                            إتمام البيع ({finalTotal.toLocaleString()})
                          </Button>
                        </div>
                      </motion.div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Right: Cart Sidebar - Wider & More Premium */}
                <div className="hidden md:flex w-[400px] lg:w-[440px] border-r border-border bg-card flex-col shrink-0 shadow-[-4px_0_24px_rgba(0,0,0,0.1)]">
                  {/* Cart Header - Compact */}
                  <div className="px-4 py-3 border-b border-border shrink-0">
                    <div className="flex items-center gap-2 mb-3">
                      <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
                        <ShoppingCart className="w-4 h-4 text-primary" strokeWidth={1.75} />
                      </div>
                      <span className="text-sm font-bold text-foreground">السلة</span>
                      <span className="text-xs text-muted-foreground">({selectedItems.length})</span>
                    </div>

                    {/* Customer Info - Compact 2-row layout */}
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          value={sellerName}
                          onChange={(e) => setSellerName(e.target.value)}
                          placeholder="البائع *"
                          className="h-9 bg-background border border-border/50 rounded-lg text-xs placeholder:text-muted-foreground"
                          dir="rtl"
                        />
                        <Input
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          placeholder="الزبون *"
                          className="h-9 bg-background border border-border/50 rounded-lg text-xs placeholder:text-muted-foreground"
                          dir="rtl"
                        />
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <Input
                          value={customerPhone}
                          onChange={(e) => setCustomerPhone(e.target.value)}
                          placeholder="الهاتف"
                          className="h-9 bg-background border border-border/50 rounded-lg text-xs placeholder:text-muted-foreground"
                          dir="ltr"
                        />
                        <Input
                          type="date"
                          value={saleDate}
                          onChange={(e) => setSaleDate(e.target.value)}
                          className="h-9 bg-background border border-border/50 rounded-lg text-xs"
                        />
                        <select
                          value={warrantyPeriod}
                          onChange={(e) => {
                            const val = e.target.value as WarrantyPeriod;
                            setWarrantyPeriod(val);
                            if (val === "none") setWarrantyDays(0);
                          }}
                          className="h-9 bg-background border border-border/50 rounded-lg text-xs text-foreground px-2 outline-none"
                        >
                          <option value="none">بدون ضمان</option>
                          <option value="custom">بضمان</option>
                        </select>
                        {warrantyPeriod === "custom" && (
                          <Input
                            type="number"
                            min={1}
                            placeholder="عدد أيام الضمان"
                            value={warrantyDays || ""}
                            onChange={(e) => setWarrantyDays(parseInt(e.target.value) || 0)}
                            className="h-9 w-24 bg-background border border-border/50 rounded-lg text-xs text-center"
                            dir="ltr"
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Cart Items */}
                  {/* Payment Method & Sale Type */}
                  <div className="px-4 py-2 border-t border-border/30">
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value as any)}
                        className="h-9 bg-background border border-border/50 rounded-lg text-xs text-foreground px-2 outline-none"
                      >
                        <option value="cash">نقد</option>
                        <option value="electronic">إلكتروني</option>
                      </select>
                      <select
                        value={saleType}
                        onChange={(e) => setSaleType(e.target.value as any)}
                        className="h-9 bg-background border border-border/50 rounded-lg text-xs text-foreground px-2 outline-none"
                      >
                        <option value="cash">نقدي</option>
                        <option value="credit">بالأجل (دين)</option>
                        <option value="installment">أقساط</option>
                        <option value="delivery">توصيل</option>
                      </select>
                    </div>
                    {/* Electronic payment reference */}
                    {paymentMethod === "electronic" && (
                      <div className="mt-2">
                        <Input
                          value={paymentReference}
                          onChange={(e) => setPaymentReference(e.target.value)}
                          placeholder="الرقم المرجعي للتحويل"
                          className="h-9 bg-background border border-border/50 rounded-lg text-xs"
                          dir="ltr"
                        />
                      </div>
                    )}
                    {/* Installment fields */}
                    {saleType === "installment" && (
                      <div className="grid grid-cols-2 gap-2 mt-2">
                        <Input
                          type="number"
                          min={1}
                          value={installmentMonths}
                          onChange={(e) => setInstallmentMonths(parseInt(e.target.value) || 3)}
                          placeholder="عدد الأشهر"
                          className="h-9 bg-background border border-border/50 rounded-lg text-xs"
                        />
                        <Input
                          type="number"
                          min={0}
                          value={installmentDownPayment || ""}
                          onChange={(e) => setInstallmentDownPayment(parseInt(e.target.value) || 0)}
                          placeholder="الدفعة الأولى"
                          className="h-9 bg-background border border-border/50 rounded-lg text-xs"
                        />
                      </div>
                    )}
                    {/* Delivery fields */}
                    {saleType === "delivery" && (
                      <div className="mt-2 space-y-2">
                        <div className="grid grid-cols-[1fr_auto] gap-2">
                          <select
                            value={deliveryCompanyId}
                            onChange={(e) => setDeliveryCompanyId(e.target.value)}
                            className="h-9 bg-background border border-border/50 rounded-lg text-xs text-foreground px-2 outline-none"
                          >
                            <option value="">اختر شركة التوصيل</option>
                            {deliveryCompanies.map((c: any) => (
                              <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => setShowQuickAddCompany(!showQuickAddCompany)}
                            className="h-9 px-2.5 bg-primary/10 hover:bg-primary/20 text-primary rounded-lg text-xs font-medium transition-colors"
                          >
                            + جديدة
                          </button>
                        </div>
                        {showQuickAddCompany && (
                          <div className="flex gap-2">
                            <Input
                              value={quickCompanyName}
                              onChange={(e) => setQuickCompanyName(e.target.value)}
                              placeholder="اسم الشركة الجديدة"
                              className="h-9 bg-background border border-border/50 rounded-lg text-xs flex-1"
                              dir="rtl"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (quickCompanyName.trim()) {
                                  createCompanyMutation.mutate({ name: quickCompanyName.trim() });
                                }
                              }}
                              disabled={!quickCompanyName.trim() || createCompanyMutation.isPending}
                              className="h-9 px-3 bg-primary text-primary-foreground rounded-lg text-xs font-medium disabled:opacity-50"
                            >
                              {createCompanyMutation.isPending ? "..." : "إضافة"}
                            </button>
                          </div>
                        )}
                        <Input
                          type="number"
                          min={0}
                          value={deliveryFee || ""}
                          onChange={(e) => setDeliveryFee(parseInt(e.target.value) || 0)}
                          placeholder="رسوم التوصيل"
                          className="h-9 bg-background border border-border/50 rounded-lg text-xs"
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex-1 overflow-y-auto px-4 py-3">
                    {selectedItems.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-10 text-center">
                        <div className="w-14 h-14 rounded-2xl bg-muted/30 flex items-center justify-center mb-3">
                          <ShoppingCart className="w-7 h-7 text-muted-foreground/25" strokeWidth={1.25} />
                        </div>
                        <p className="text-sm font-medium text-muted-foreground">السلة فارغة</p>
                        <p className="text-xs text-muted-foreground/70 mt-1">اضغط على أي منتج لإضافته</p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {selectedItems.map((item, index) => {
                          const isPhone = (item.productType || "phone") === "phone";
                          const inventoryItem = inStockItems.find(i => i.id === item.inventoryId);
                          const maxQty = inventoryItem?.quantity || 1;

                          return (
                            <motion.div
                              key={item.inventoryId}
                              initial={{ opacity: 0, x: 20 }}
                              animate={{ opacity: 1, x: 0 }}
                              transition={{ delay: index * 0.03 }}
                              className="p-2.5 bg-background rounded-xl border border-border/50 hover:border-border transition-colors"
                            >
                              <div className="flex items-center gap-2.5">
                                {/* Item image/icon */}
                                <div className="w-10 h-10 rounded-lg bg-muted/30 flex items-center justify-center overflow-hidden shrink-0 border border-border/30">
                                  {inventoryItem?.imageUrl ? (
                                    <img src={inventoryItem.imageUrl} alt="" className="w-full h-full object-cover" />
                                  ) : (
                                    (() => {
                                      const Icon = productTypeIcons[item.productType || "phone"] || Package;
                                      return <Icon className="w-6 h-6 text-muted-foreground" />;
                                    })()
                                  )}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-sm font-semibold text-foreground truncate" dir="rtl">
                                    {item.name || item.model || "-"}
                                  </p>
                                  <p className="text-xs text-muted-foreground truncate mt-0.5">
                                    {item.color || ""}{item.imei ? ` • ${item.imei.slice(-6)}` : ""}
                                  </p>
                                </div>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => removeItem(item.inventoryId || "")}
                                  className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg shrink-0"
                                >
                                  <X className="w-4 h-4" strokeWidth={2} />
                                </Button>
                              </div>

                              {/* Price + Quantity Controls */}
                              <div className="flex items-center gap-2 mt-2">
                                {!isPhone && (
                                  <div className="flex items-center gap-0.5 bg-muted/30 rounded-lg p-0.5 border border-border/30">
                                    <button
                                      type="button"
                                      onClick={() => updateItemQuantity(item.inventoryId || "", (item.quantity || 1) - 1)}
                                      className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-background transition-colors"
                                      disabled={(item.quantity || 1) <= 1}
                                    >
                                      <Minus className="w-3 h-3" />
                                    </button>
                                    <span className="text-xs font-bold w-6 text-center">{item.quantity || 1}</span>
                                    <button
                                      type="button"
                                      onClick={() => updateItemQuantity(item.inventoryId || "", Math.min((item.quantity || 1) + 1, maxQty))}
                                      className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-background transition-colors"
                                      disabled={(item.quantity || 1) >= maxQty}
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}
                                <div className="flex-1">
                                  <Input
                                    type="number"
                                    placeholder="السعر"
                                    value={item.priceDinar || ""}
                                    onChange={(e) => updateItemPrice(item.inventoryId || "", Number(e.target.value))}
                                    className={`h-8 bg-muted/30 border rounded-lg text-xs text-foreground placeholder:text-muted-foreground text-center font-semibold ${
                                      (() => {
                                        const inv = inStockItems.find(i => i.id === item.inventoryId);
                                        const cost = (inv?.totalCostDinar || inv?.purchasePriceDinar || 0) * (item.quantity || 1);
                                        const sale = item.priceDinar * (item.quantity || 1);
                                        return sale > 0 && sale < cost ? "border-red-500 bg-red-50/50 dark:bg-red-950/20" : "border-border/30";
                                      })()
                                    }`}
                                  />
                                </div>
                                <span className="text-[10px] font-medium text-muted-foreground shrink-0">IQD</span>
                              </div>
                              {/* Per-item loss warning */}
                              {(() => {
                                const inv = inStockItems.find(i => i.id === item.inventoryId);
                                const cost = (inv?.totalCostDinar || inv?.purchasePriceDinar || 0) * (item.quantity || 1);
                                const sale = item.priceDinar * (item.quantity || 1);
                                if (sale > 0 && sale < cost) {
                                  return (
                                    <div className="flex items-center gap-1.5 mt-1.5 px-2 py-1.5 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/50 rounded-lg">
                                      <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                                      <span className="text-[10px] font-semibold text-red-600 dark:text-red-400" dir="rtl">
                                        خسارة: التكلفة {cost.toLocaleString()} - البيع {sale.toLocaleString()} = -{(cost - sale).toLocaleString()} IQD
                                      </span>
                                    </div>
                                  );
                                }
                                return null;
                              })()}
                            </motion.div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Cart Footer - Compact */}
                  <div className="px-4 py-3 border-t border-border bg-gradient-to-t from-background to-card shrink-0">
                    {selectedItems.length > 0 && (
                      <div className="space-y-2 mb-3">
                        {/* Subtotal + Discount Row */}
                        <div className="flex items-center justify-between px-2 py-1.5 bg-muted/20 rounded-lg">
                          <span className="text-xs text-muted-foreground">
                            المجموع ({selectedItems.length})
                          </span>
                          <span className="text-xs font-bold text-foreground">
                            {totals.dinar.toLocaleString()} IQD
                          </span>
                        </div>

                        {/* Discount - Always visible inline */}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowDiscount(!showDiscount)}
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg transition-all font-medium ${
                              showDiscount || discountAmount > 0
                                ? "bg-primary/10 text-primary border border-primary/20"
                                : "text-muted-foreground hover:text-primary hover:bg-primary/5"
                            }`}
                          >
                            <Tag className="w-3.5 h-3.5" />
                            خصم
                          </button>
                          {showDiscount && (
                            <>
                              <div className="flex bg-background rounded-lg p-0.5 border border-border/50">
                                <button
                                  type="button"
                                  onClick={() => setDiscountType("percentage")}
                                  className={`px-2 py-1 rounded-md text-[10px] font-semibold transition-all ${
                                    discountType === "percentage"
                                      ? "bg-primary text-primary-foreground shadow-sm"
                                      : "text-muted-foreground hover:text-foreground"
                                  }`}
                                >
                                  <Percent className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDiscountType("fixed")}
                                  className={`px-2 py-1 rounded-md text-[10px] font-semibold transition-all ${
                                    discountType === "fixed"
                                      ? "bg-primary text-primary-foreground shadow-sm"
                                      : "text-muted-foreground hover:text-foreground"
                                  }`}
                                >
                                  IQD
                                </button>
                              </div>
                              <Input
                                type="number"
                                min={0}
                                max={discountType === "percentage" ? 100 : totals.dinar}
                                value={discountValue || ""}
                                onChange={(e) => setDiscountValue(Number(e.target.value))}
                                placeholder={discountType === "percentage" ? "%" : "IQD"}
                                className="h-7 w-16 bg-background border border-border/50 rounded-lg text-xs text-center font-semibold placeholder:text-muted-foreground"
                              />
                              {discountType === "percentage" && (
                                <div className="flex gap-1">
                                  {[5, 10, 15, 20].map((pct) => (
                                    <button
                                      key={pct}
                                      type="button"
                                      onClick={() => setDiscountValue(pct)}
                                      className={`px-1.5 py-1 rounded-md text-[10px] font-bold transition-all ${
                                        discountValue === pct
                                          ? "bg-primary/20 text-primary"
                                          : "bg-muted/50 text-muted-foreground hover:text-foreground"
                                      }`}
                                    >
                                      {pct}%
                                    </button>
                                  ))}
                                </div>
                              )}
                              <button
                                type="button"
                                onClick={() => { setShowDiscount(false); setDiscountValue(0); }}
                                className="text-muted-foreground hover:text-destructive p-1 rounded-md"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>

                        {/* Discount Amount Display */}
                        {discountAmount > 0 && (
                          <div className="flex items-center justify-between px-2 py-1 bg-destructive/5 rounded-lg">
                            <span className="text-[11px] font-semibold text-destructive">
                              خصم: -{discountAmount.toLocaleString()} IQD
                              {discountType === "percentage" && ` (${discountValue}%)`}
                            </span>
                          </div>
                        )}

                        {/* Final Total */}
                        <div className="flex items-center justify-between p-3 bg-gradient-to-l from-primary/10 to-primary/5 rounded-xl border border-primary/20">
                          <span className="text-sm font-bold text-foreground">
                            {discountAmount > 0 ? "بعد الخصم" : "الإجمالي"}
                          </span>
                          <div className="flex items-baseline gap-1">
                            <span className="text-xl font-black text-foreground">
                              {finalTotal.toLocaleString()}
                            </span>
                            <span className="text-xs font-semibold text-muted-foreground">IQD</span>
                          </div>
                        </div>

                        {/* Total Loss Warning Banner */}
                        {hasLossItems && (
                          <motion.div
                            initial={{ opacity: 0, y: -5 }}
                            animate={{ opacity: 1, y: 0 }}
                            className="p-3 bg-red-50 dark:bg-red-950/30 border border-red-300 dark:border-red-700/50 rounded-xl"
                          >
                            <div className="flex items-center gap-2 mb-1.5">
                              <TrendingDown className="w-4 h-4 text-red-500" />
                              <span className="text-xs font-bold text-red-600 dark:text-red-400" dir="rtl">
                                تحذير: بيع بخسارة!
                              </span>
                            </div>
                            <div className="space-y-1">
                              {lossWarnings.map((w) => (
                                <div key={w.inventoryId} className="flex items-center justify-between text-[10px]" dir="rtl">
                                  <span className="text-red-600 dark:text-red-400 font-medium truncate max-w-[120px]">{w.name}</span>
                                  <span className="text-red-700 dark:text-red-300 font-bold">-{w.lossAmount.toLocaleString()} IQD</span>
                                </div>
                              ))}
                            </div>
                            <div className="flex items-center justify-between mt-2 pt-2 border-t border-red-200 dark:border-red-700/50">
                              <span className="text-[11px] font-bold text-red-700 dark:text-red-300" dir="rtl">إجمالي الخسارة</span>
                              <span className="text-sm font-black text-red-600 dark:text-red-400">-{totalLoss.toLocaleString()} IQD</span>
                            </div>
                          </motion.div>
                        )}

                        {/* Loss Confirmation Dialog */}
                        {showLossConfirm && (
                          <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            className="p-3 bg-amber-50 dark:bg-amber-950/30 border-2 border-amber-400 dark:border-amber-600 rounded-xl"
                          >
                            <div className="flex items-center gap-2 mb-2">
                              <AlertTriangle className="w-5 h-5 text-amber-500" />
                              <span className="text-sm font-bold text-amber-700 dark:text-amber-300" dir="rtl">
                                هل أنت متأكد؟
                              </span>
                            </div>
                            <p className="text-xs text-amber-600 dark:text-amber-400 mb-3" dir="rtl">
                              ستبيع {lossWarnings.length} منتج{lossWarnings.length > 1 ? "ات" : ""} بخسارة إجمالية {totalLoss.toLocaleString()} IQD. هل تريد المتابعة؟
                            </p>
                            <div className="flex gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setShowLossConfirm(false)}
                                className="flex-1 h-8 text-xs font-semibold rounded-lg border-amber-300 hover:bg-amber-100 dark:border-amber-700 dark:hover:bg-amber-900/30"
                              >
                                إلغاء
                              </Button>
                              <Button
                                type="submit"
                                size="sm"
                                className="flex-1 h-8 text-xs font-bold bg-red-500 hover:bg-red-600 text-white rounded-lg"
                              >
                                بيع بخسارة
                              </Button>
                            </div>
                          </motion.div>
                        )}
                      </div>
                    )}
                    {!showLossConfirm && (
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleClose}
                        className="flex-1 h-11 text-sm font-semibold rounded-xl border-border hover:bg-muted"
                      >
                        إلغاء
                      </Button>
                      <Button
                        type="submit"
                        disabled={selectedItems.length === 0}
                        className="flex-[2] h-11 text-sm font-bold btn-primary rounded-lg shadow-lg transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none"
                      >
                        <Receipt className="w-4 h-4 ml-1.5" strokeWidth={2} />
                        إتمام البيع
                        {finalTotal > 0 && (
                          <span className="mr-1.5 text-xs opacity-90">
                            ({finalTotal.toLocaleString()})
                          </span>
                        )}
                      </Button>
                    </div>
                    )}
                  </div>
                </div>
              </form>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
