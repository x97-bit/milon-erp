/**
 * InventoryProductPicker - POS-style product grid for selecting inventory items
 * Used in PrizeDialog and RaffleDialog to pick products as prizes
 * Full-screen overlay with professional product cards
 */

import { useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Search, X, Package, Smartphone, Headphones, Wrench, Check, Gift, Tag } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";

interface InventoryItem {
  id: string;
  name: string;
  model?: string | null;
  color?: string | null;
  productType: string;
  quantity: number;
  purchasePriceDinar?: number;
  totalCostDinar?: number;
  salePriceDinar?: number;
  imei?: string | null;
  storage?: string | null;
  imageUrl?: string | null;
  category?: string | null;
}

interface InventoryProductPickerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (item: InventoryItem) => void;
  title?: string;
}

function getProductIcon(type: string) {
  switch (type) {
    case "phone": return <Smartphone className="w-6 h-6" />;
    case "accessory": return <Headphones className="w-6 h-6" />;
    case "spare_part": return <Wrench className="w-6 h-6" />;
    default: return <Package className="w-6 h-6" />;
  }
}

function getProductTypeLabel(type: string) {
  switch (type) {
    case "phone": return "هاتف";
    case "accessory": return "إكسسوار";
    case "spare_part": return "قطعة غيار";
    default: return "أخرى";
  }
}

function getProductGradient(type: string) {
  switch (type) {
    case "phone": return "from-emerald-600/30 via-emerald-500/10 to-transparent";
    case "accessory": return "from-teal-600/30 via-teal-500/10 to-transparent";
    case "spare_part": return "from-amber-600/30 via-amber-500/10 to-transparent";
    default: return "from-gray-600/30 via-gray-500/10 to-transparent";
  }
}

function getProductBorder(type: string) {
  switch (type) {
    case "phone": return "border-primary/40 hover:border-blue-400/60";
    case "accessory": return "border-purple-500/40 hover:border-purple-400/60";
    case "spare_part": return "border-orange-500/40 hover:border-orange-400/60";
    default: return "border-gray-500/40 hover:border-gray-400/60";
  }
}

function getProductIconBg(type: string) {
  switch (type) {
    case "phone": return "bg-primary/20 text-primary";
    case "accessory": return "bg-primary/50/20 text-teal-400";
    case "spare_part": return "bg-amber-500/20 text-amber-400";
    default: return "bg-gray-500/20 text-gray-400";
  }
}

export function InventoryProductPicker({
  isOpen,
  onClose,
  onSelect,
  title = "اختر منتج كجائزة",
}: InventoryProductPickerProps) {
  // Use the loyalty-specific inventory query (no separate inventoryView permission needed)
  const { data: items, isLoading } = trpc.loyalty.wheel.inventoryForPrizes.useQuery(undefined, {
    enabled: isOpen,
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedType, setSelectedType] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<string | null>(null);

  const filteredItems = useMemo(() => {
    if (!items) return [];
    return (items as InventoryItem[]).filter((item) => {
      const matchesSearch = !searchQuery || 
        item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (item.model && item.model.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (item.color && item.color.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (item.imei && item.imei.includes(searchQuery));
      const matchesType = !selectedType || item.productType === selectedType;
      return matchesSearch && matchesType;
    });
  }, [items, searchQuery, selectedType]);

  const productTypes = useMemo(() => {
    if (!items) return [];
    const types = new Set((items as InventoryItem[]).map(i => i.productType));
    return Array.from(types);
  }, [items]);

  const handleSelect = (item: InventoryItem) => {
    setSelectedItem(item.id);
    setTimeout(() => {
      onSelect(item);
      setSelectedItem(null);
      setSearchQuery("");
      setSelectedType(null);
    }, 300);
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 backdrop-blur-md"
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        <motion.div
          initial={{ scale: 0.85, opacity: 0, y: 30 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.85, opacity: 0, y: 30 }}
          transition={{ type: "spring", damping: 22, stiffness: 280 }}
          className="relative bg-card rounded-lg w-full max-w-[900px] max-h-[90vh] mx-4 shadow-lg border border-border flex flex-col overflow-hidden"
          dir="rtl"
        >
          {/* Header */}
          <div className="flex items-center justify-between p-5 border-b border-border">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500/20 to-amber-600/10 flex items-center justify-center">
                <Gift className="w-5 h-5 text-amber-400" />
              </div>
              <div>
                <h2 className="text-foreground text-lg font-bold">{title}</h2>
                <p className="text-muted-foreground text-xs mt-0.5">اضغط على المنتج لاختياره</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="w-9 h-9 rounded-full bg-muted flex items-center justify-center hover:bg-destructive/20 hover:text-destructive transition-all duration-200"
            >
              <X className="w-4 h-4 text-muted-foreground" />
            </button>
          </div>

          {/* Search & Filters */}
          <div className="p-4 border-b border-border space-y-3">
            {/* Search */}
            <div className="relative">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث عن منتج (اسم، موديل، لون، IMEI)..."
                className="pr-10 bg-muted border-border text-foreground placeholder:text-muted-foreground h-11 rounded-lg text-sm focus:border-primary/50 focus:ring-primary/20"
                autoFocus
              />
            </div>

            {/* Type filters */}
            <div className="flex gap-2 flex-wrap">
              <Button
                size="sm"
                variant={selectedType === null ? "default" : "outline"}
                onClick={() => setSelectedType(null)}
                className={`rounded-lg text-xs h-9 px-4 transition-all ${selectedType === null ? "bg-primary/20 text-primary border-primary/30 hover:bg-primary/30" : "border-border text-muted-foreground hover:text-foreground hover:bg-accent hover:border-border"}`}
              >
                الكل ({items?.length || 0})
              </Button>
              {productTypes.map((type) => (
                <Button
                  key={type}
                  size="sm"
                  variant={selectedType === type ? "default" : "outline"}
                  onClick={() => setSelectedType(type)}
                  className={`rounded-lg text-xs h-9 px-4 gap-1.5 transition-all ${selectedType === type ? "bg-primary/20 text-primary border-primary/30 hover:bg-primary/30" : "border-border text-muted-foreground hover:text-foreground hover:bg-accent hover:border-border"}`}
                >
                  {getProductIcon(type)}
                  {getProductTypeLabel(type)} ({(items as InventoryItem[])?.filter(i => i.productType === type).length || 0})
                </Button>
              ))}
            </div>
          </div>

          {/* Product Grid */}
          <div className="flex-1 overflow-y-auto p-5">
            {isLoading ? (
              <div className="flex flex-col items-center justify-center py-20">
                <div className="w-10 h-10 border-3 border-border border-t-primary rounded-full animate-spin" />
                <p className="text-muted-foreground text-sm mt-4">جاري تحميل المنتجات...</p>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="text-center py-20">
                <Package className="w-16 h-16 mx-auto text-muted-foreground/30 mb-4" />
                <p className="text-muted-foreground text-base font-medium">لا توجد منتجات متوفرة</p>
                <p className="text-muted-foreground/60 text-sm mt-1">جرب تغيير البحث أو الفلتر</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredItems.map((item, index) => (
                  <motion.button
                    key={item.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: index * 0.03, duration: 0.2 }}
                    whileHover={{ scale: 1.02, y: -2 }}
                    whileTap={{ scale: 0.97 }}
                    onClick={() => handleSelect(item)}
                    className={`relative p-4 rounded-xl border text-right transition-all duration-200 group overflow-hidden ${
                      selectedItem === item.id
                        ? "bg-green-500/15 border-green-500/50 ring-2 ring-green-500/30 shadow-[0_0_20px_rgba(34,197,94,0.15)]"
                        : `bg-muted/50 ${getProductBorder(item.productType)} hover:bg-muted hover:shadow-lg`
                    }`}
                  >
                    {/* Background gradient */}
                    <div className={`absolute inset-0 bg-gradient-to-br ${getProductGradient(item.productType)} opacity-50 pointer-events-none`} />
                    
                    {/* Selected check */}
                    <AnimatePresence>
                      {selectedItem === item.id && (
                        <motion.div
                          initial={{ scale: 0, rotate: -180 }}
                          animate={{ scale: 1, rotate: 0 }}
                          exit={{ scale: 0 }}
                          className="absolute top-3 left-3 w-7 h-7 bg-green-500 rounded-full flex items-center justify-center shadow-lg z-10"
                        >
                          <Check className="w-4 h-4 text-white" strokeWidth={3} />
                        </motion.div>
                      )}
                    </AnimatePresence>

                    {/* Content */}
                    <div className="relative z-[1]">
                      {/* Top section: Icon/Image + Type badge */}
                      <div className="flex items-start justify-between mb-3">
                        <div className={`w-12 h-12 rounded-xl ${getProductIconBg(item.productType)} flex items-center justify-center`}>
                          {item.imageUrl ? (
                            <img src={item.imageUrl} alt={item.name} className="w-10 h-10 rounded-lg object-cover" />
                          ) : (
                            getProductIcon(item.productType)
                          )}
                        </div>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                          {getProductTypeLabel(item.productType)}
                        </span>
                      </div>

                      {/* Product name */}
                      <h4 className="text-foreground text-sm font-semibold leading-tight mb-1 line-clamp-2">
                        {item.name}
                      </h4>

                      {/* Details */}
                      <div className="space-y-0.5 mb-3">
                        {item.model && (
                          <p className="text-muted-foreground text-xs">{item.model}</p>
                        )}
                        <div className="flex items-center gap-2 flex-wrap">
                          {item.color && (
                            <span className="text-muted-foreground text-xs bg-muted px-1.5 py-0.5 rounded">{item.color}</span>
                          )}
                          {item.storage && (
                            <span className="text-muted-foreground text-xs bg-muted px-1.5 py-0.5 rounded">{item.storage}</span>
                          )}
                        </div>
                      </div>

                      {/* Bottom: Price + Quantity */}
                      <div className="flex items-center justify-between pt-2 border-t border-white/5">
                        <div className="flex items-center gap-1">
                          <Tag className="w-3 h-3 text-amber-400/70" />
                          <span className="text-xs font-medium text-amber-400/90">
                            {((item.salePriceDinar || item.totalCostDinar || item.purchasePriceDinar || 0) as number).toLocaleString()} IQD
                          </span>
                        </div>
                        <span className={`text-xs px-2 py-0.5 rounded-full ${
                          item.productType === "phone"
                            ? "bg-green-500/15 text-green-400"
                            : item.quantity > 3 
                              ? "bg-green-500/15 text-green-400" 
                              : item.quantity > 0 
                                ? "bg-amber-500/15 text-amber-400" 
                                : "bg-red-500/15 text-red-400"
                        }`}>
                          {item.productType === "phone" ? "متوفر" : item.quantity > 0 ? `${item.quantity} متوفر` : "نفد"}
                        </span>
                      </div>
                    </div>
                  </motion.button>
                ))}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="p-4 border-t border-border flex items-center justify-between">
            <p className="text-muted-foreground text-xs">
              {filteredItems.length} منتج متوفر
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={onClose}
              className="border-border text-muted-foreground hover:text-foreground hover:bg-accent rounded-lg"
            >
              إلغاء
            </Button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
