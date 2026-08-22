import { useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Search,
  Plus,
  Package,
  Headphones,
  ShoppingCart,
  AlertTriangle,
  Edit2,
  Trash2,
  PackagePlus,
  Filter,
  BarChart3,
  Smartphone,
  Zap,
  Shield,
  BatteryCharging,
  Cable,
  MonitorSmartphone,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Badge } from "@/components/ui/badge";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { PageSkeleton } from "@/components/TableSkeleton";
import { SearchableSelect } from "@/components/SearchableSelect";

// Icon mapping for categories
const categoryIcons: Record<string, React.ElementType> = {
  smartphone: Smartphone,
  zap: Zap,
  shield: Shield,
  headphones: Headphones,
  "battery-charging": BatteryCharging,
  "monitor-smartphone": MonitorSmartphone,
  cable: Cable,
  package: Package,
};

function getCategoryIcon(iconName: string | null) {
  if (!iconName) return Package;
  return categoryIcons[iconName] || Package;
}

export default function Accessories() {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [showAddForm, setShowAddForm] = useState(false);
  const [showSellForm, setShowSellForm] = useState(false);
  const [showAddStockForm, setShowAddStockForm] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [sellingItem, setSellingItem] = useState<any>(null);
  const [addingStockItem, setAddingStockItem] = useState<any>(null);

  // Fetch data
  const { data: categories = [] } = trpc.accessories.categories.list.useQuery();
  const { data: inventory = [], isLoading, refetch: refetchInventory } = trpc.accessories.inventory.list.useQuery(
    selectedCategory !== "all" ? { categoryId: selectedCategory, search: searchQuery || undefined } : { search: searchQuery || undefined }
  );
  const { data: stats } = trpc.accessories.inventory.stats.useQuery();
  const { data: lowStockItems = [] } = trpc.accessories.inventory.lowStock.useQuery();

  // Mutations
  const createItem = trpc.accessories.inventory.create.useMutation({
    onSuccess: () => { refetchInventory(); toast.success("تمت إضافة العنصر بنجاح"); setShowAddForm(false); },
    onError: (e) => toast.error(e.message),
  });
  const updateItem = trpc.accessories.inventory.update.useMutation({
    onSuccess: () => { refetchInventory(); toast.success("تم تحديث العنصر"); setEditingItem(null); },
    onError: (e) => toast.error(e.message),
  });
  const deleteItem = trpc.accessories.inventory.delete.useMutation({
    onSuccess: () => { refetchInventory(); toast.success("تم حذف العنصر"); },
    onError: (e) => toast.error(e.message),
  });
  const addStock = trpc.accessories.inventory.addStock.useMutation({
    onSuccess: () => { refetchInventory(); toast.success("تمت إضافة الكمية"); setShowAddStockForm(false); setAddingStockItem(null); },
    onError: (e) => toast.error(e.message),
  });
  const sellItem = trpc.accessories.sales.create.useMutation({
    onSuccess: (data) => { refetchInventory(); toast.success(`تم البيع - المبلغ: ${data.totalPrice?.toLocaleString()} د.ع`); setShowSellForm(false); setSellingItem(null); },
    onError: (e) => toast.error(e.message),
  });

    // Filter inventory
  const filteredInventory = useMemo(() => {
    return inventory;
  }, [inventory]);

  if (isLoading) {
    return (
      <>
        <PageSkeleton stats={4} rows={8} columns={5} />
      </>
    );
  }

  return (
    <>
        {/* Stats Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <StatsCard
            title="إجمالي العناصر"
            value={stats?.totalItems || 0}
            icon={Package}
            color="text-violet-400"
            bgColor="bg-primary/50/10"
          />
          <StatsCard
            title="قيمة المخزون"
            value={`${(stats?.totalValue || 0).toLocaleString()} د.ع`}
            icon={BarChart3}
            color="text-primary"
            bgColor="bg-primary/10"
            isText
          />
          <StatsCard
            title="مخزون منخفض"
            value={stats?.lowStockCount || 0}
            icon={AlertTriangle}
            color="text-amber-400"
            bgColor="bg-amber-500/10"
            alert={!!stats?.lowStockCount}
          />
          <StatsCard
            title="نفد من المخزون"
            value={stats?.outOfStockCount || 0}
            icon={Package}
            color="text-red-400"
            bgColor="bg-red-500/10"
            alert={!!stats?.outOfStockCount}
          />
        </div>

        {/* Search & Filter Bar */}
        <div className="flex flex-col sm:flex-row gap-3 mb-6">
          <div className="relative flex-1">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              type="text"
              placeholder="بحث عن إكسسوار..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pr-10 bg-card border-border text-foreground placeholder:text-muted-foreground rounded-xl h-11"
            />
          </div>
          <SearchableSelect
            options={[
              { value: "all", label: "كل الفئات" },
              ...categories.map(cat => ({ value: cat.id, label: cat.nameAr || cat.name }))
            ]}
            value={selectedCategory}
            onValueChange={setSelectedCategory}
            placeholder="كل الفئات"
            searchPlaceholder="بحث عن فئة..."
            emptyMessage="لا توجد فئات"
            className="w-full sm:w-[200px] h-11 rounded-xl"
          />
          <Button
            onClick={() => setShowAddForm(true)}
            className="bg-gradient-to-r from-amber-500 to-yellow-600 hover:from-amber-600 hover:to-yellow-700 text-white rounded-xl h-11 px-6 font-semibold shadow-lg shadow-amber-500/20"
          >
            <Plus className="w-4 h-4 ml-2" />
            إضافة عنصر
          </Button>
        </div>

        {/* Category Tabs */}
        <div className="flex gap-2 overflow-x-auto pb-3 mb-6 scrollbar-hide">
          <button
            onClick={() => setSelectedCategory("all")}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-all ${
              selectedCategory === "all"
                ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                : "bg-card text-muted-foreground border border-white/5 hover:border-border"
            }`}
          >
            <Package className="w-4 h-4" />
            الكل
          </button>
          {categories.map((cat) => {
            const Icon = getCategoryIcon(cat.icon);
            return (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-all ${
                  selectedCategory === cat.id
                    ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                    : "bg-card text-muted-foreground border border-white/5 hover:border-border"
                }`}
              >
                <Icon className="w-4 h-4" />
                {cat.nameAr || cat.name}
              </button>
            );
          })}
        </div>

        {/* Low Stock Alert */}
        {lowStockItems.length > 0 && (
          <div className="mb-6 p-4 bg-amber-500/10 border border-amber-500/20 rounded-xl">
            <div className="flex items-center gap-2 mb-2">
              <AlertTriangle className="w-5 h-5 text-amber-400" />
              <span className="text-amber-400 font-semibold text-sm">تنبيه: مخزون منخفض ({lowStockItems.length} عنصر)</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {lowStockItems.slice(0, 5).map((item) => (
                <Badge key={item.id} variant="outline" className="border-amber-500/30 text-amber-300 text-xs">
                  {item.name} ({item.quantity} متبقي)
                </Badge>
              ))}
              {lowStockItems.length > 5 && (
                <Badge variant="outline" className="border-amber-500/30 text-amber-300 text-xs">
                  +{lowStockItems.length - 5} أخرى
                </Badge>
              )}
            </div>
          </div>
        )}

        {/* Inventory Grid */}
        {filteredInventory.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <Headphones className="w-16 h-16 text-foreground/80 mb-4" />
            <h3 className="text-lg font-semibold text-muted-foreground mb-2">لا توجد إكسسوارات</h3>
            <p className="text-muted-foreground text-sm mb-4">أضف أول عنصر إلى مخزون الإكسسوارات</p>
            <Button onClick={() => setShowAddForm(true)} className="bg-amber-500 hover:bg-orange-600 text-white rounded-xl">
              <Plus className="w-4 h-4 ml-2" />
              إضافة عنصر
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredInventory.map((item: any) => {
              const category = categories.find(c => c.id === item.categoryId);
              const Icon = getCategoryIcon(category?.icon || null);
              const isLowStock = item.quantity <= (item.minQuantity || 5);
              const isOutOfStock = item.quantity === 0;

              return (
                <div
                  key={item.id}
                  className="group"
                >
                  <Card className={`bg-card border-white/5 hover:border-border transition-all duration-200 overflow-hidden ${
                    isOutOfStock ? "border-red-500/20" : isLowStock ? "border-amber-500/20" : ""
                  }`}>
                    <CardContent className="p-4">
                      {/* Header */}
                      <div className="flex items-start justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                            isOutOfStock ? "bg-red-500/10" : "bg-amber-500/10"
                          }`}>
                            <Icon className={`w-5 h-5 ${isOutOfStock ? "text-red-400" : "text-amber-400"}`} />
                          </div>
                          <div>
                            <h3 className="text-foreground font-semibold text-sm leading-tight">{item.name}</h3>
                            {item.brand && <p className="text-muted-foreground text-xs">{item.brand}</p>}
                          </div>
                        </div>
                        {isOutOfStock && <Badge className="bg-red-500/20 text-red-400 text-[10px]">نفد</Badge>}
                        {isLowStock && !isOutOfStock && <Badge className="bg-amber-500/20 text-amber-400 text-[10px]">منخفض</Badge>}
                      </div>

                      {/* Details */}
                      <div className="space-y-2 mb-3">
                        {item.model && (
                          <div className="flex justify-between text-xs">
                            <span className="text-muted-foreground">الموديل</span>
                            <span className="text-muted-foreground">{item.model}</span>
                          </div>
                        )}
                        {item.color && (
                          <div className="flex justify-between text-xs">
                            <span className="text-muted-foreground">اللون</span>
                            <span className="text-muted-foreground">{item.color}</span>
                          </div>
                        )}
                        <div className="flex justify-between text-xs">
                          <span className="text-muted-foreground">الكمية</span>
                          <span className={`font-bold ${isOutOfStock ? "text-red-400" : isLowStock ? "text-amber-400" : "text-primary"}`}>
                            {item.quantity}
                          </span>
                        </div>
                        <div className="flex justify-between text-xs">
                          <span className="text-muted-foreground">سعر الشراء</span>
                          <span className="text-muted-foreground">{item.purchasePriceDinar?.toLocaleString()} د.ع</span>
                        </div>
                        <div className="flex justify-between text-xs">
                          <span className="text-muted-foreground">سعر البيع</span>
                          <span className="text-primary font-semibold">{item.salePriceDinar?.toLocaleString()} د.ع</span>
                        </div>
                      </div>

                      {/* Category Badge */}
                      <div className="mb-3">
                        <Badge variant="outline" className="border-border text-muted-foreground text-[10px]">
                          {category?.nameAr || category?.name || "غير مصنف"}
                        </Badge>
                      </div>

                      {/* Actions */}
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={() => { setSellingItem(item); setShowSellForm(true); }}
                          disabled={isOutOfStock}
                          className="flex-1 bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 rounded-lg h-8 text-xs"
                        >
                          <ShoppingCart className="w-3 h-3 ml-1" />
                          بيع
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => { setAddingStockItem(item); setShowAddStockForm(true); }}
                          className="bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 rounded-lg h-8 w-8 p-0"
                        >
                          <PackagePlus className="w-3 h-3" />
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => setEditingItem(item)}
                          className="bg-muted hover:bg-accent text-muted-foreground border border-border rounded-lg h-8 w-8 p-0"
                        >
                          <Edit2 className="w-3 h-3" />
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            if (confirm("هل أنت متأكد من حذف هذا العنصر؟")) {
                              deleteItem.mutate({ id: item.id });
                            }
                          }}
                          className="bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 rounded-lg h-8 w-8 p-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </div>
              );
            })}
          </div>
        )}

      {/* Add Item Dialog */}
      <AddItemDialog
        open={showAddForm}
        onClose={() => setShowAddForm(false)}
        categories={categories}
        onSubmit={(data) => createItem.mutate(data)}
        isLoading={createItem.isPending}
      />

      {/* Edit Item Dialog */}
      {editingItem && (
        <EditItemDialog
          open={!!editingItem}
          onClose={() => setEditingItem(null)}
          categories={categories}
          item={editingItem}
          onSubmit={(data) => updateItem.mutate({ id: editingItem.id, ...data })}
          isLoading={updateItem.isPending}
        />
      )}

      {/* Sell Item Dialog */}
      {sellingItem && (
        <SellDialog
          open={showSellForm}
          onClose={() => { setShowSellForm(false); setSellingItem(null); }}
          item={sellingItem}
          onSubmit={(data) => sellItem.mutate(data)}
          isLoading={sellItem.isPending}
        />
      )}

      {/* Add Stock Dialog */}
      {addingStockItem && (
        <AddStockDialog
          open={showAddStockForm}
          onClose={() => { setShowAddStockForm(false); setAddingStockItem(null); }}
          item={addingStockItem}
          onSubmit={(data) => addStock.mutate(data)}
          isLoading={addStock.isPending}
        />
      )}
    </>
  );
}

// Stats Card Component
function StatsCard({ title, value, icon: Icon, color, bgColor, isText, alert }: {
  title: string;
  value: number | string;
  icon: React.ElementType;
  color: string;
  bgColor: string;
  isText?: boolean;
  alert?: boolean;
}) {
  // Map color to gradient
  const gradientMap: Record<string, string> = {
    "text-violet-400": "bg-primary",
    "text-primary": "bg-primary",
    "text-amber-400": "bg-amber-500",
    "text-red-400": "bg-amber-600",
  };
  const gradient = gradientMap[color] || "bg-primary";

  return (
    <div className={`${gradient} text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all`}>
      <div className="flex items-center gap-3 mb-3">
        <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
          <Icon className="w-5 h-5" strokeWidth={1.75} />
        </div>
        <p className="text-sm opacity-90 font-medium">{title}</p>
      </div>
      <div className="bg-white/10 rounded-lg p-2.5">
        <p className={`font-bold ${isText ? "text-base" : "text-2xl"}`}>{value}</p>
      </div>
    </div>
  );
}

// Add Item Dialog
function AddItemDialog({ open, onClose, categories, onSubmit, isLoading }: {
  open: boolean;
  onClose: () => void;
  categories: any[];
  onSubmit: (data: any) => void;
  isLoading: boolean;
}) {
  const [form, setForm] = useState({
    categoryId: "",
    name: "",
    brand: "",
    model: "",
    color: "",
    quantity: 0,
    minQuantity: 5,
    purchasePriceDinar: 0,
    salePriceDinar: 0,
    barcode: "",
    notes: "",
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.categoryId || !form.name) {
      toast.error("يرجى ملء الحقول المطلوبة");
      return;
    }
    onSubmit(form);
    setForm({ categoryId: "", name: "", brand: "", model: "", color: "", quantity: 0, minQuantity: 5, purchasePriceDinar: 0, salePriceDinar: 0, barcode: "", notes: "" });
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="bg-card border-border text-foreground max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-foreground flex items-center gap-2">
            <Plus className="w-5 h-5 text-amber-400" />
            إضافة إكسسوار جديد
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="text-xs text-muted-foreground mb-1 block">الفئة *</label>
              <SearchableSelect
                options={categories.map(cat => ({ value: cat.id, label: cat.nameAr || cat.name }))}
                value={form.categoryId}
                onValueChange={(v) => setForm(f => ({ ...f, categoryId: v }))}
                placeholder="اختر الفئة"
                searchPlaceholder="بحث عن فئة..."
                emptyMessage="لا توجد فئات"
              />
            </div>
            <div className="col-span-2">
              <label className="text-xs text-muted-foreground mb-1 block">اسم العنصر *</label>
              <Input value={form.name} onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))} placeholder="مثال: كفر آيفون 15 شفاف" className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الماركة</label>
              <Input value={form.brand} onChange={(e) => setForm(f => ({ ...f, brand: e.target.value }))} placeholder="Samsung, Apple..." className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الموديل المتوافق</label>
              <Input value={form.model} onChange={(e) => setForm(f => ({ ...f, model: e.target.value }))} placeholder="iPhone 15 Pro" className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">اللون</label>
              <Input value={form.color} onChange={(e) => setForm(f => ({ ...f, color: e.target.value }))} placeholder="أسود, شفاف..." className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الباركود</label>
              <Input value={form.barcode} onChange={(e) => setForm(f => ({ ...f, barcode: e.target.value }))} placeholder="اختياري" className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الكمية *</label>
              <Input type="number" value={form.quantity} onChange={(e) => setForm(f => ({ ...f, quantity: parseInt(e.target.value) || 0 }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">حد التنبيه</label>
              <Input type="number" value={form.minQuantity} onChange={(e) => setForm(f => ({ ...f, minQuantity: parseInt(e.target.value) || 5 }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">سعر الشراء (د.ع) *</label>
              <Input type="number" value={form.purchasePriceDinar} onChange={(e) => setForm(f => ({ ...f, purchasePriceDinar: parseInt(e.target.value) || 0 }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">سعر البيع (د.ع) *</label>
              <Input type="number" value={form.salePriceDinar} onChange={(e) => setForm(f => ({ ...f, salePriceDinar: parseInt(e.target.value) || 0 }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">ملاحظات</label>
            <Input value={form.notes} onChange={(e) => setForm(f => ({ ...f, notes: e.target.value }))} placeholder="ملاحظات إضافية..." className="bg-background border-border text-foreground rounded-lg" />
          </div>
          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={isLoading} className="flex-1 bg-gradient-to-r from-amber-500 to-yellow-600 hover:from-amber-600 hover:to-yellow-700 text-white rounded-xl h-11 font-semibold">
              {isLoading ? "جاري الإضافة..." : "إضافة العنصر"}
            </Button>
            <Button type="button" onClick={onClose} variant="outline" className="border-border text-muted-foreground hover:bg-muted rounded-xl h-11">
              إلغاء
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Edit Item Dialog
function EditItemDialog({ open, onClose, categories, item, onSubmit, isLoading }: {
  open: boolean;
  onClose: () => void;
  categories: any[];
  item: any;
  onSubmit: (data: any) => void;
  isLoading: boolean;
}) {
  const [form, setForm] = useState({
    categoryId: item.categoryId || "",
    name: item.name || "",
    brand: item.brand || "",
    model: item.model || "",
    color: item.color || "",
    quantity: item.quantity || 0,
    minQuantity: item.minQuantity || 5,
    purchasePriceDinar: item.purchasePriceDinar || 0,
    salePriceDinar: item.salePriceDinar || 0,
    barcode: item.barcode || "",
    notes: item.notes || "",
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(form);
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="bg-card border-border text-foreground max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-foreground flex items-center gap-2">
            <Edit2 className="w-5 h-5 text-primary" />
            تعديل: {item.name}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="text-xs text-muted-foreground mb-1 block">الفئة</label>
              <SearchableSelect
                options={categories.map(cat => ({ value: cat.id, label: cat.nameAr || cat.name }))}
                value={form.categoryId}
                onValueChange={(v) => setForm(f => ({ ...f, categoryId: v }))}
                placeholder="اختر الفئة"
                searchPlaceholder="بحث عن فئة..."
                emptyMessage="لا توجد فئات"
              />
            </div>
            <div className="col-span-2">
              <label className="text-xs text-muted-foreground mb-1 block">اسم العنصر</label>
              <Input value={form.name} onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الماركة</label>
              <Input value={form.brand} onChange={(e) => setForm(f => ({ ...f, brand: e.target.value }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الموديل</label>
              <Input value={form.model} onChange={(e) => setForm(f => ({ ...f, model: e.target.value }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">اللون</label>
              <Input value={form.color} onChange={(e) => setForm(f => ({ ...f, color: e.target.value }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الباركود</label>
              <Input value={form.barcode} onChange={(e) => setForm(f => ({ ...f, barcode: e.target.value }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الكمية</label>
              <Input type="number" value={form.quantity} onChange={(e) => setForm(f => ({ ...f, quantity: parseInt(e.target.value) || 0 }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">حد التنبيه</label>
              <Input type="number" value={form.minQuantity} onChange={(e) => setForm(f => ({ ...f, minQuantity: parseInt(e.target.value) || 5 }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">سعر الشراء (د.ع)</label>
              <Input type="number" value={form.purchasePriceDinar} onChange={(e) => setForm(f => ({ ...f, purchasePriceDinar: parseInt(e.target.value) || 0 }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">سعر البيع (د.ع)</label>
              <Input type="number" value={form.salePriceDinar} onChange={(e) => setForm(f => ({ ...f, salePriceDinar: parseInt(e.target.value) || 0 }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">ملاحظات</label>
            <Input value={form.notes} onChange={(e) => setForm(f => ({ ...f, notes: e.target.value }))} className="bg-background border-border text-foreground rounded-lg" />
          </div>
          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={isLoading} className="flex-1 bg-gradient-to-r from-primary to-primary/80 hover:from-emerald-600 hover:to-emerald-800 text-white rounded-xl h-11 font-semibold">
              {isLoading ? "جاري التحديث..." : "حفظ التعديلات"}
            </Button>
            <Button type="button" onClick={onClose} variant="outline" className="border-border text-muted-foreground hover:bg-muted rounded-xl h-11">
              إلغاء
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Sell Dialog
function SellDialog({ open, onClose, item, onSubmit, isLoading }: {
  open: boolean;
  onClose: () => void;
  item: any;
  onSubmit: (data: any) => void;
  isLoading: boolean;
}) {
  const [form, setForm] = useState({
    quantity: 1,
    unitPrice: item.salePriceDinar || 0,
    discount: 0,
    customerName: "",
    sellerName: "",
    notes: "",
  });

  const totalPrice = (form.unitPrice * form.quantity) - form.discount;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (form.quantity > item.quantity) {
      toast.error(`الكمية المتاحة ${item.quantity} فقط`);
      return;
    }
    onSubmit({
      inventoryItemId: item.id,
      quantity: form.quantity,
      unitPrice: form.unitPrice,
      discount: form.discount,
      customerName: form.customerName,
      sellerName: form.sellerName,
      saleDate: new Date().toISOString().split("T")[0],
      notes: form.notes,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="bg-card border-border text-foreground max-w-md">
        <DialogHeader>
          <DialogTitle className="text-foreground flex items-center gap-2">
            <ShoppingCart className="w-5 h-5 text-primary" />
            بيع: {item.name}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="p-3 bg-background rounded-lg border border-white/5">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">المتاح</span>
              <span className="text-primary font-bold">{item.quantity}</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الكمية *</label>
              <Input type="number" min={1} max={item.quantity} value={form.quantity} onChange={(e) => setForm(f => ({ ...f, quantity: parseInt(e.target.value) || 1 }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">سعر الوحدة (د.ع)</label>
              <Input type="number" value={form.unitPrice} onChange={(e) => setForm(f => ({ ...f, unitPrice: parseInt(e.target.value) || 0 }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الخصم (د.ع)</label>
              <Input type="number" value={form.discount} onChange={(e) => setForm(f => ({ ...f, discount: parseInt(e.target.value) || 0 }))} className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">اسم الزبون</label>
              <Input value={form.customerName} onChange={(e) => setForm(f => ({ ...f, customerName: e.target.value }))} placeholder="اختياري" className="bg-background border-border text-foreground rounded-lg" />
            </div>
            <div className="col-span-2">
              <label className="text-xs text-muted-foreground mb-1 block">اسم البائع</label>
              <Input value={form.sellerName} onChange={(e) => setForm(f => ({ ...f, sellerName: e.target.value }))} placeholder="اختياري" className="bg-background border-border text-foreground rounded-lg" />
            </div>
          </div>
          
          {/* Total */}
          <div className="p-4 bg-primary/10 border border-primary/20 rounded-xl">
            <div className="flex justify-between items-center">
              <span className="text-primary font-semibold">المبلغ الإجمالي</span>
              <span className="text-primary font-bold text-xl">{totalPrice.toLocaleString()} د.ع</span>
            </div>
          </div>

          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={isLoading} className="flex-1 bg-gradient-to-r from-emerald-500 to-green-500 hover:from-emerald-600 hover:to-green-600 text-white rounded-xl h-11 font-semibold">
              {isLoading ? "جاري البيع..." : "تأكيد البيع"}
            </Button>
            <Button type="button" onClick={onClose} variant="outline" className="border-border text-muted-foreground hover:bg-muted rounded-xl h-11">
              إلغاء
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Add Stock Dialog
function AddStockDialog({ open, onClose, item, onSubmit, isLoading }: {
  open: boolean;
  onClose: () => void;
  item: any;
  onSubmit: (data: any) => void;
  isLoading: boolean;
}) {
  const [form, setForm] = useState({
    quantity: 1,
    purchasePriceDinar: item.purchasePriceDinar || 0,
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({
      id: item.id,
      quantity: form.quantity,
      purchasePriceDinar: form.purchasePriceDinar,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="bg-card border-border text-foreground max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-foreground flex items-center gap-2">
            <PackagePlus className="w-5 h-5 text-primary" />
            إضافة كمية: {item.name}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="p-3 bg-background rounded-lg border border-white/5">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">الكمية الحالية</span>
              <span className="text-primary font-bold">{item.quantity}</span>
            </div>
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">الكمية المضافة *</label>
            <Input type="number" min={1} value={form.quantity} onChange={(e) => setForm(f => ({ ...f, quantity: parseInt(e.target.value) || 1 }))} className="bg-background border-border text-foreground rounded-lg" />
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">سعر الشراء الجديد (د.ع)</label>
            <Input type="number" value={form.purchasePriceDinar} onChange={(e) => setForm(f => ({ ...f, purchasePriceDinar: parseInt(e.target.value) || 0 }))} className="bg-background border-border text-foreground rounded-lg" />
          </div>
          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={isLoading} className="flex-1 bg-gradient-to-r from-primary to-primary/80 hover:from-emerald-600 hover:to-emerald-800 text-white rounded-xl h-11 font-semibold">
              {isLoading ? "جاري الإضافة..." : "إضافة الكمية"}
            </Button>
            <Button type="button" onClick={onClose} variant="outline" className="border-border text-muted-foreground hover:bg-muted rounded-xl h-11">
              إلغاء
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
