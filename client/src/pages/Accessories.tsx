import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import { useState, useMemo, useRef } from "react";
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { PageSkeleton } from "@/components/TableSkeleton";
import { SearchableSelect } from "@/components/SearchableSelect";
import { useLocation } from "wouter";
import { usePermissions } from "@/hooks/usePermissions";
import { businessDate } from "@shared/businessDate";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import StockPanel from "@/components/v2/stock";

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

// New stock-control copy stays scoped to accessories; shared dictionaries are unchanged.
function useAccessoryStockText() {
  const locale = useDisplayLocale();
  return (ar: string, en: string, ckb: string) => locale === "ckb" ? ckb : locale === "en" ? en : ar;
}

export default function Accessories() {
  const uiCopy = useDisplayCopy();
  const stockText = useAccessoryStockText();
  const [, setLocation] = useLocation();
  const { permissions, isAdmin } = usePermissions();
  // Mirrors accessories.inventory and accessories.sales mutation middleware.
  const canManageAccessories = permissions.accessoriesManage;
  // The unified-sale route creates through the sales API, which requires salesAdd.
  const canAddSales = permissions.salesAdd;
  const [reconcileItem, setReconcileItem] = useState<any>(null);
  const [reconcileMode, setReconcileMode] = useState<"move_to_unified" | "already_in_unified">("move_to_unified");
  const [targetIdentity, setTargetIdentity] = useState("");
  const [reconcileReason, setReconcileReason] = useState("");
  const [physicalConfirmed, setPhysicalConfirmed] = useState(false);
  const reconcileKey = useRef<string>("");
  const frozenReconcile = useRef<any>(null);
  const [reconcileUncertain,setReconcileUncertain] = useState(false);
  const [ledgerIdentity,setLedgerIdentity] = useState('');
  const reconcile = trpc.accessories.inventory.reconcile.useMutation({onSuccess:(result)=>{frozenReconcile.current=null;setReconcileUncertain(false);refreshAccessoryStock();setReconcileItem(null);setLedgerIdentity('inventory:'+result.inventoryId);toast.success(stockText("تمت تسوية الهوية دون مضاعفة الرصيد", "Identity reconciled without duplicating stock", "ناسنامە ئاشتکرایەوە بێ دووبارەکردنی کۆگا"));},onError:e=>{setReconcileUncertain(true);toast.error(e.message);}});
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [showAddForm, setShowAddForm] = useState(false);
  const [showSellForm, setShowSellForm] = useState(false);
  const [showAddStockForm, setShowAddStockForm] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [sellingItem, setSellingItem] = useState<any>(null);
  const [addingStockItem, setAddingStockItem] = useState<any>(null);
  const [stockCountItem, setStockCountItem] = useState<any>(null);

  // Fetch data
  const { data: categories = [] } = trpc.accessories.categories.list.useQuery();
  const { data: inventory = [], isLoading, refetch: refetchInventory } = trpc.accessories.inventory.list.useQuery(
    selectedCategory !== "all" ? { categoryId: selectedCategory, search: searchQuery || undefined } : { search: searchQuery || undefined }
  );
  const { data: stats, refetch: refetchStats } = trpc.accessories.inventory.stats.useQuery();
  const { data: lowStockItems = [], refetch: refetchLowStock } = trpc.accessories.inventory.lowStock.useQuery();
  function refreshAccessoryStock() { void Promise.all([refetchInventory(),refetchStats?.(),refetchLowStock?.()]).catch(()=>toast.error(stockText('حُفظت العملية وتعذر تحديث العرض؛ لا تعد الترحيل','Saved, but refresh failed; do not repost','تۆمار کرا بەڵام نوێکردنەوە شکستی هێنا'))); }

  // Mutations
  const createItem = trpc.accessories.inventory.create.useMutation({
    onSuccess: () => { refreshAccessoryStock(); toast.success(uiCopy("تمت إضافة العنصر بنجاح")); setShowAddForm(false); },
    onError: (e) => toast.error(e.message),
  });
  const updateItem = trpc.accessories.inventory.update.useMutation({
    onSuccess: () => { refreshAccessoryStock(); toast.success(uiCopy("تم تحديث العنصر")); setEditingItem(null); },
    onError: (e) => toast.error(e.message),
  });
  const deleteItem = trpc.accessories.inventory.delete.useMutation({
    onSuccess: () => { refreshAccessoryStock(); toast.success(uiCopy("تم حذف العنصر")); },
    onError: (e) => toast.error(e.message),
  });
  const addStock = trpc.accessories.inventory.addStock.useMutation({
    onSuccess: () => { refreshAccessoryStock(); toast.success(uiCopy("تمت إضافة الكمية")); setShowAddStockForm(false); setAddingStockItem(null); },
    onError: (e) => toast.error(e.message),
  });
  const sellItem = trpc.accessories.sales.create.useMutation({
    onSuccess: () => { refetchInventory(); setShowSellForm(false); setSellingItem(null); },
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
      <CounterPage page="inventory-accessories">
        <CounterPageHeader
          icon={Headphones}
          eyebrow="المخزون › الإكسسوارات"
          title={uiCopy("مخزون الإكسسوارات")}
          subtitle={uiCopy("سجل تشغيلي للفئات والكميات وأسعار الشراء والبيع")}
          actions={canManageAccessories ? (
            <Button onClick={() => { if (canManageAccessories) setShowAddForm(true); }} className="counter-action-primary gap-2 px-4">
              <Plus className="h-4 w-4" aria-hidden="true" />{uiCopy("إضافة عنصر")}</Button>
          ) : undefined}
        />

        <CounterPanel title={stockText("سجل الإكسسوارات القديم — مستقل عن البيع الموحد", "Legacy accessories — separate from unified sales", "تۆماری کۆنی ئیکسسوارات — جیاواز لە فرۆشتنی یەکگرتوو")}>
          <p>{stockText("هذه الأرصدة لا تظهر تلقائياً للبائع. راجع الهوية والباركود والجرد ثم سوّ كل صف صراحةً؛ لا دمج بالاسم. السعر الجديد في إضافة الرصيد يستبدل سعر السجل كله، وليس متوسطاً أو FIFO. السجلات المسوّاة محفوظة للتاريخ ولا تدخل الملخص.", "These balances are not automatically sellable. Review identity, barcode and physical count, then reconcile each row explicitly; never merge by name. A new legacy receipt price replaces the whole row cost; it is not average cost or FIFO. Reconciled records stay in history and are excluded from totals.", "ئەم باڵانسانە خۆکار نافرۆشرێن. ناسنامە و بارکۆد و ژماردن بپشکنە؛ بە ناو یەکیان مەخە. نرخی نوێ نرخی تەواوی تۆمار دەگۆڕێت، ناوەند یان FIFO نییە.")}</p>
          {permissions.inventoryView && <Button variant="outline" onClick={()=>setLocation("/inventory")}>{stockText("المخزون القابل للبيع", "Sellable inventory", "کۆگای فرۆشتن")}</Button>}
          {isAdmin && canManageAccessories && permissions.inventoryManage && <div className="mt-3 flex flex-wrap gap-2">{filteredInventory.filter((item:any)=>item.quantity>0&&!['migrated','archived'].includes(item.status)).map((item:any)=><Button key={item.id} variant="outline" onClick={()=>{setReconcileItem(item);setReconcileMode("move_to_unified");setTargetIdentity("");setReconcileReason("");setPhysicalConfirmed(false);reconcileKey.current=crypto.randomUUID();}}>{stockText("تسوية", "Reconcile", "ئاشتکردنەوە")} {item.name} ({item.id})</Button>)}</div>}
        </CounterPanel>
        {permissions.inventoryView && <StockPanel initialIdentity={ledgerIdentity} />}
        {reconcileItem && <Dialog open onOpenChange={(open)=>{if(!open&&!reconcile.isPending&&!frozenReconcile.current)setReconcileItem(null);}}><DialogContent><DialogHeader><DialogTitle>{stockText("تسوية هوية معتمدة من المالك", "Owner-approved identity reconciliation", "ئاشتکردنەوەی ناسنامە بە پەسەندی خاوەن")}</DialogTitle></DialogHeader>
          <p>{reconcileItem.name} · {reconcileItem.id} · {reconcileItem.barcode || "—"} · {reconcileItem.quantity}</p>
          <label><input type="radio" disabled={reconcile.isPending||reconcileUncertain} checked={reconcileMode==="move_to_unified"} onChange={()=>{setReconcileMode("move_to_unified");reconcileKey.current=crypto.randomUUID();}}/>{stockText("نقل الوحدات: غير موجودة في المخزون الموحد", "Move units: not already in unified inventory", "گواستنەوەی دانەکان بۆ کۆگای یەکگرتوو")}</label>
          <label><input type="radio" disabled={reconcile.isPending||reconcileUncertain} checked={reconcileMode==="already_in_unified"} onChange={()=>{setReconcileMode("already_in_unified");reconcileKey.current=crypto.randomUUID();}}/>{stockText("نفس الوحدات مسجلة بالفعل: ربط فقط دون إضافة", "Same units already recorded: link only, no addition", "هەمان دانەکان تۆمارکراون: تەنها بەستن")}</label>
          {reconcileMode==="already_in_unified"&&<Input disabled={reconcile.isPending||reconcileUncertain} aria-label={stockText("معرف صف المخزون المقابل", "Exact target inventory ID", "ناسنامەی وردی کۆگا")} value={targetIdentity} onChange={e=>{setTargetIdentity(e.target.value);reconcileKey.current=crypto.randomUUID();}}/>}
          <Input disabled={reconcile.isPending||reconcileUncertain} aria-label={stockText("سبب واعتماد التسوية", "Reason and approval", "هۆکار و پەسەند")} value={reconcileReason} onChange={e=>{setReconcileReason(e.target.value);reconcileKey.current=crypto.randomUUID();}}/>
          <label><input type="checkbox" disabled={reconcile.isPending||reconcileUncertain} checked={physicalConfirmed} onChange={e=>setPhysicalConfirmed(e.target.checked)}/>{stockText("راجعت الهوية والجرد ولن أكرر وحدات الرف؛ يتطلب حساب المالك", "I verified physical identity and count; owner account required", "ناسنامە و ژماردنم پشکنین کرد؛ هەژماری خاوەن پێویستە")}</label>
          {reconcileUncertain&&<p role="alert">{stockText('النتيجة غير مؤكدة؛ أعد نفس الطلب والمرجع ولا تغيّر الهوية','Outcome uncertain; retry the same payload and reference','ئەنجام نادیارە؛ هەمان داواکاری دووبارە بکەوە')}</p>}
          <Button disabled={reconcile.isPending||!physicalConfirmed||reconcileReason.trim().length<5||(reconcileMode==="already_in_unified"&&!targetIdentity.trim())} onClick={()=>{if(reconcile.isPending)return;frozenReconcile.current??={id:reconcileItem.id,expectedQuantity:reconcileItem.quantity,mode:reconcileMode,targetInventoryId:targetIdentity.trim()||undefined,reason:reconcileReason,confirmPhysicalIdentity:true,requestId:reconcileKey.current};reconcile.mutate(frozenReconcile.current);}}>{stockText("اعتماد التسوية", "Approve reconciliation", "پەسەندکردنی ئاشتکردنەوە")}</Button>
        </DialogContent></Dialog>}

        <section className="counter-summary grid grid-cols-2 gap-0 !p-0 lg:grid-cols-4" aria-label={uiCopy("ملخص مخزون الإكسسوارات")}>
          <div className="border-b border-l border-[#e3ded5] bg-white px-4 py-3 lg:border-b-0"><div className="flex items-center gap-2 text-sm font-bold text-[#6e675d]"><Package className="h-4 w-4 text-[#112b4f]" aria-hidden="true" />{uiCopy("إجمالي العناصر")}</div><p className="counter-num mt-1 text-2xl font-extrabold text-[#17283b]">{stats?.totalItems || 0}</p></div>
          <div className="border-b border-[#e3ded5] bg-white px-4 py-3 lg:border-b-0 lg:border-l"><div className="flex items-center gap-2 text-sm font-bold text-[#6e675d]"><BarChart3 className="h-4 w-4 text-[#112b4f]" aria-hidden="true" />{uiCopy("قيمة المخزون")}</div><p className="counter-num mt-1 text-xl font-extrabold text-[#17283b]">{(stats?.totalValue || 0).toLocaleString("en-US")}{uiCopy(" د.ع")}</p></div>
          <div className="border-l border-[#e3ded5] bg-white px-4 py-3 lg:border-l"><div className="flex items-center gap-2 text-sm font-bold text-[#6e675d]"><AlertTriangle className="h-4 w-4 text-[#b65422]" aria-hidden="true" />{uiCopy("مخزون منخفض")}</div><p className="counter-num mt-1 text-2xl font-extrabold text-[#b65422]">{stats?.lowStockCount || 0}</p></div>
          <div className="bg-white px-4 py-3"><div className="flex items-center gap-2 text-sm font-bold text-[#6e675d]"><Package className="h-4 w-4 text-[#c2362b]" aria-hidden="true" />{uiCopy("نفد من المخزون")}</div><p className="counter-num mt-1 text-2xl font-extrabold text-[#c2362b]">{stats?.outOfStockCount || 0}</p></div>
        </section>

        <CounterToolbar label={uiCopy("البحث وتصفية الإكسسوارات")} className="flex-col sm:flex-row">
          <div className="relative flex-1">
            <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6e675d]" aria-hidden="true" />
            <Input type="text" placeholder={uiCopy("بحث عن إكسسوار...")} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="h-11 border-[#c9c3b8] bg-white pr-10 text-[#17283b] placeholder:text-[#6e675d]" />
          </div>
          <SearchableSelect
            options={[{ value: "all", label: uiCopy("كل الفئات") }, ...categories.map(cat => ({ value: cat.id, label: cat.nameAr || cat.name }))]}
            value={selectedCategory}
            onValueChange={setSelectedCategory}
            placeholder={uiCopy("كل الفئات")}
            searchPlaceholder={uiCopy("بحث عن فئة...")}
            emptyMessage="لا توجد فئات"
            className="h-11 w-full sm:w-[220px]"
          />
        </CounterToolbar>

        <CounterToolbar label={uiCopy("فئات الإكسسوارات")} className="xm-torino-control-group justify-start overflow-x-auto">
          <button type="button" onClick={() => setSelectedCategory("all")} aria-pressed={selectedCategory === "all"} className={`flex min-h-11 shrink-0 items-center gap-2 border px-4 py-2 text-sm font-bold whitespace-nowrap transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b65422] ${selectedCategory === "all" ? "border-[#112b4f] bg-[#112b4f] text-white" : "border-[#c9c3b8] bg-white text-[#6e675d] hover:bg-[#edf1f6]"}`}><Package className="h-4 w-4" aria-hidden="true" />{uiCopy("الكل")}</button>
          {categories.map((cat) => {
            const Icon = getCategoryIcon(cat.icon);
            return <button key={cat.id} type="button" onClick={() => setSelectedCategory(cat.id)} aria-pressed={selectedCategory === cat.id} className={`flex min-h-11 shrink-0 items-center gap-2 border px-4 py-2 text-sm font-bold whitespace-nowrap transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b65422] ${selectedCategory === cat.id ? "border-[#112b4f] bg-[#112b4f] text-white" : "border-[#c9c3b8] bg-white text-[#6e675d] hover:bg-[#edf1f6]"}`}><Icon className="h-4 w-4" aria-hidden="true" />{cat.nameAr || cat.name}</button>;
          })}
        </CounterToolbar>

        {lowStockItems.length > 0 && (
          <CounterPanel title={<span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-[#b65422]" aria-hidden="true" />{uiCopy("تنبيه مخزون منخفض (")}{lowStockItems.length}{uiCopy(" عنصر)")}</span>} className="border-[#b65422]">
            <div className="flex flex-wrap gap-2">
              {lowStockItems.slice(0, 5).map((item) => <span key={item.id} className="counter-status bg-[#fbf0e9] text-[#b65422]">{item.name} <span className="counter-num">({item.quantity}{uiCopy(" متبقي)")}</span></span>)}
              {lowStockItems.length > 5 && <span className="counter-status bg-[#f2efe9] text-[#6e675d]">+{lowStockItems.length - 5}{uiCopy(" أخرى")}</span>}
            </div>
          </CounterPanel>
        )}

        <CounterPanel title={uiCopy("سجل الإكسسوارات")} actions={<span className="text-sm font-semibold text-[#6e675d]">{filteredInventory.length}{uiCopy(" عنصر")}</span>} className="overflow-hidden">
          {filteredInventory.length === 0 ? (
            <div className="py-16 text-center"><div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center border border-[#c9c3b8] bg-[#fbfaf7]"><Headphones className="h-8 w-8 text-[#6e675d]" aria-hidden="true" /></div><h3 className="mb-2 text-lg font-extrabold text-[#17283b]">{uiCopy("لا توجد إكسسوارات")}</h3><p className="mb-4 text-sm text-[#6e675d]">{uiCopy("أضف أول عنصر إلى مخزون الإكسسوارات")}</p>{canManageAccessories && <Button onClick={() => { if (canManageAccessories) setShowAddForm(true); }} className="counter-action-primary gap-2"><Plus className="h-4 w-4" aria-hidden="true" />{uiCopy("إضافة عنصر")}</Button>}</div>
          ) : (
            <>
              <div className="space-y-2 border-t border-[#e3ded5] p-3 md:hidden">
                {filteredInventory.map((item: any) => {
                  const category = categories.find(c => c.id === item.categoryId);
                  const Icon = getCategoryIcon(category?.icon || null);
                  const isLowStock = item.quantity <= (item.minQuantity || 5);
                  const isOutOfStock = item.quantity === 0 || ["migrated","archived"].includes(item.status);
                  return <article key={item.id} className="border border-[#c9c3b8] bg-white p-3"><div className="flex items-start justify-between gap-3"><div className="flex min-w-0 items-center gap-2"><div className={`flex h-9 w-9 shrink-0 items-center justify-center border ${isOutOfStock ? "border-[#c2362b] bg-[#fbe9e7]" : isLowStock ? "border-[#b65422] bg-[#fbf0e9]" : "border-[#c9c3b8] bg-[#fbfaf7]"}`}><Icon className={`h-4 w-4 ${isOutOfStock ? "text-[#c2362b]" : isLowStock ? "text-[#b65422]" : "text-[#6e675d]"}`} aria-hidden="true" /></div><div className="min-w-0"><h3 className="truncate text-sm font-extrabold text-[#17283b]">{item.name}</h3><p className="truncate text-xs text-[#6e675d]">{category?.nameAr || category?.name || uiCopy("غير مصنف")}{item.brand ? ` · ${item.brand}` : ""}</p></div></div>{isOutOfStock ? <span className="counter-status bg-[#fbe9e7] text-[#c2362b]">{uiCopy("نفد")}</span> : isLowStock ? <span className="counter-status bg-[#fbf0e9] text-[#b65422]">{uiCopy("منخفض")}</span> : null}</div><dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-[#e3ded5] pt-3 text-xs"><div><dt className="text-[#6e675d]">{uiCopy("الكمية")}</dt><dd className={`counter-num mt-0.5 font-extrabold ${isOutOfStock ? "text-[#c2362b]" : isLowStock ? "text-[#b65422]" : "text-[#112b4f]"}`}>{item.quantity}</dd></div><div><dt className="text-[#6e675d]">{uiCopy("سعر البيع")}</dt><dd className="counter-num mt-0.5 font-bold text-[#17283b]">{item.salePriceDinar?.toLocaleString("en-US")}{uiCopy(" د.ع")}</dd></div></dl>{(canManageAccessories || canAddSales) && <div className="mt-3 flex flex-wrap gap-2 border-t border-[#e3ded5] pt-3">{canAddSales && <Button size="sm" onClick={() => { if (canAddSales) setLocation("/new-sale"); }} disabled={isOutOfStock} className="counter-action-primary h-10 flex-1 text-xs"><ShoppingCart className="ml-1 h-3 w-3" aria-hidden="true" />{uiCopy("بيع موحّد")}</Button>}{canManageAccessories && <><Button size="sm" onClick={() => { if (!canManageAccessories || ["migrated","archived"].includes(item.status)) return; setAddingStockItem(item); setShowAddStockForm(true); }} aria-label={uiCopy`إضافة كمية إلى ${item.name}`} className="counter-action-secondary h-10 w-10 p-0"><PackagePlus className="h-3.5 w-3.5" aria-hidden="true" /></Button><Button size="sm" onClick={() => { if (canManageAccessories && !["migrated","archived"].includes(item.status)) setEditingItem(item); }} aria-label={uiCopy`تعديل ${item.name}`} className="counter-action-secondary h-10 w-10 p-0"><Edit2 className="h-3.5 w-3.5" aria-hidden="true" /></Button><Button size="sm" onClick={() => { if (canManageAccessories && confirm(uiCopy("هل أنت متأكد من حذف هذا العنصر؟"))) { deleteItem.mutate({ id: item.id }); } }} aria-label={uiCopy`حذف ${item.name}`} className="h-10 w-10 border border-[#c2362b] bg-[#fbe9e7] p-0 text-[#c2362b] hover:bg-[#f6d9d5]"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></Button></>}</div>}</article>;
                })}
              </div>
              <div className="counter-table-wrap hidden border-0 border-t border-[#e3ded5] md:block"><table className="w-full"><thead className="bg-[#fbfaf7]"><tr className="border-b border-[#c9c3b8]"><th className="px-4 py-3 text-right text-sm font-extrabold text-[#17283b]">{uiCopy("العنصر")}</th><th className="px-4 py-3 text-right text-sm font-extrabold text-[#17283b]">{uiCopy("الفئة")}</th><th className="px-4 py-3 text-center text-sm font-extrabold text-[#17283b]">{uiCopy("الكمية")}</th><th className="px-4 py-3 text-right text-sm font-extrabold text-[#17283b]">{uiCopy("سعر الشراء")}</th><th className="px-4 py-3 text-right text-sm font-extrabold text-[#17283b]">{uiCopy("سعر البيع")}</th><th className="px-4 py-3 text-center text-sm font-extrabold text-[#17283b]">{uiCopy("الإجراءات")}</th></tr></thead><tbody>{filteredInventory.map((item: any) => { const category = categories.find(c => c.id === item.categoryId); const Icon = getCategoryIcon(category?.icon || null); const isLowStock = item.quantity <= (item.minQuantity || 5); const isOutOfStock = item.quantity === 0 || ["migrated","archived"].includes(item.status); return <tr key={item.id} className="border-b border-[#e3ded5] last:border-0 hover:bg-[#edf1f6]"><td className="px-4 py-3"><div className="flex items-center gap-3"><div className={`flex h-9 w-9 items-center justify-center border ${isOutOfStock ? "border-[#c2362b] bg-[#fbe9e7]" : isLowStock ? "border-[#b65422] bg-[#fbf0e9]" : "border-[#c9c3b8] bg-white"}`}><Icon className={`h-4 w-4 ${isOutOfStock ? "text-[#c2362b]" : isLowStock ? "text-[#b65422]" : "text-[#6e675d]"}`} aria-hidden="true" /></div><div><p className="font-bold text-[#17283b]">{item.name}</p>{item.brand && <p className="text-xs text-[#6e675d]">{item.brand}</p>}</div></div></td><td className="px-4 py-3"><span className="counter-status bg-[#f2efe9] text-[#6e675d]">{category?.nameAr || category?.name || uiCopy("غير مصنف")}</span></td><td className="px-4 py-3 text-center"><span className={`counter-num font-extrabold ${isOutOfStock ? "text-[#c2362b]" : isLowStock ? "text-[#b65422]" : "text-[#112b4f]"}`}>{item.quantity}</span>{isOutOfStock ? <span className="mr-2 counter-status bg-[#fbe9e7] text-[#c2362b]">{uiCopy("نفد")}</span> : isLowStock ? <span className="mr-2 counter-status bg-[#fbf0e9] text-[#b65422]">{uiCopy("منخفض")}</span> : null}</td><td className="counter-num px-4 py-3 text-[#6e675d]">{item.purchasePriceDinar?.toLocaleString("en-US")}{uiCopy(" د.ع")}</td><td className="counter-num px-4 py-3 font-bold text-[#17283b]">{item.salePriceDinar?.toLocaleString("en-US")}{uiCopy(" د.ع")}</td><td className="px-4 py-3"><div className="flex items-center justify-center gap-2">{canAddSales && <Button size="sm" onClick={() => { if (canAddSales) setLocation("/new-sale"); }} disabled={isOutOfStock} className="counter-action-primary h-10 text-xs"><ShoppingCart className="ml-1 h-3 w-3" aria-hidden="true" />{uiCopy("بيع موحّد")}</Button>}{canManageAccessories && <><Button size="sm" onClick={() => { if (!canManageAccessories || ["migrated","archived"].includes(item.status)) return; setAddingStockItem(item); setShowAddStockForm(true); }} aria-label={uiCopy`إضافة كمية إلى ${item.name}`} className="counter-action-secondary h-10 w-10 p-0"><PackagePlus className="h-3.5 w-3.5" aria-hidden="true" /></Button><Button size="sm" onClick={() => { if (canManageAccessories && !["migrated","archived"].includes(item.status)) setEditingItem(item); }} aria-label={uiCopy`تعديل ${item.name}`} className="counter-action-secondary h-10 w-10 p-0"><Edit2 className="h-3.5 w-3.5" aria-hidden="true" /></Button><Button size="sm" onClick={() => { if (canManageAccessories && confirm(uiCopy("هل أنت متأكد من حذف هذا العنصر؟"))) { deleteItem.mutate({ id: item.id }); } }} aria-label={uiCopy`حذف ${item.name}`} className="h-10 w-10 border border-[#c2362b] bg-[#fbe9e7] p-0 text-[#c2362b] hover:bg-[#f6d9d5]"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></Button></>}</div></td></tr>; })}</tbody></table></div>
            </>
          )}
        </CounterPanel>
      </CounterPage>

      {/* Add Item Dialog */}
      {canManageAccessories && <AddItemDialog
        open={showAddForm}
        onClose={() => setShowAddForm(false)}
        categories={categories}
        onSubmit={(data) => { if (canManageAccessories) createItem.mutate(data); }}
        isLoading={createItem.isPending}
      />}

      {/* Edit Item Dialog */}
      {canManageAccessories && editingItem && (
        <EditItemDialog
          open={!!editingItem}
          onClose={() => setEditingItem(null)}
          categories={categories}
          item={editingItem}
          onSubmit={(data) => { if (canManageAccessories) updateItem.mutate({ id: editingItem.id, ...data }); }}
          onStockCount={() => { if (!canManageAccessories) return; setStockCountItem(editingItem); setEditingItem(null); }}
          isLoading={updateItem.isPending}
        />
      )}

      {canManageAccessories && stockCountItem && (
        <AccessoryStockCountDialog
          item={stockCountItem}
          onClose={() => setStockCountItem(null)}
          onSaved={() => { refreshAccessoryStock(); setStockCountItem(null); }}
          onConflict={() => { refetchInventory(); }}
        />
      )}

      {/* Sell Item Dialog */}
      {canManageAccessories && sellingItem && (
        <SellDialog
          open={showSellForm}
          onClose={() => { setShowSellForm(false); setSellingItem(null); }}
          item={sellingItem}
          onSubmit={(data) => { if (canManageAccessories) sellItem.mutate(data); }}
          isLoading={sellItem.isPending}
        />
      )}

      {/* Add Stock Dialog */}
      {canManageAccessories && addingStockItem && (
        <AddStockDialog
          open={showAddStockForm}
          onClose={() => { setShowAddStockForm(false); setAddingStockItem(null); }}
          item={addingStockItem}
          onSubmit={(data) => { if (canManageAccessories) addStock.mutate(data); }}
          isLoading={addStock.isPending}
        />
      )}
    </>
  );
}

// Stats Card Component — delegates to the shared quiet workspace metric.
// Add Item Dialog
function AddItemDialog({ open, onClose, categories, onSubmit, isLoading }: {
  open: boolean;
  onClose: () => void;
  categories: any[];
  onSubmit: (data: any) => void;
  isLoading: boolean;
}) {
  const uiCopy = useDisplayCopy();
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
      toast.error(uiCopy("يرجى ملء الحقول المطلوبة"));
      return;
    }
    onSubmit(form);
    setForm({ categoryId: "", name: "", brand: "", model: "", color: "", quantity: 0, minQuantity: 5, purchasePriceDinar: 0, salePriceDinar: 0, barcode: "", notes: "" });
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="counter-system max-h-[90vh] max-w-lg overflow-y-auto border border-[#c9c3b8] bg-white text-[#17283b] shadow-none">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-extrabold text-[#17283b]">
            <Plus className="h-5 w-5 text-[#b65422]" />{uiCopy("إضافة إكسسوار جديد")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("الفئة *")}</label>
              <SearchableSelect
                options={categories.map(cat => ({ value: cat.id, label: cat.nameAr || cat.name }))}
                value={form.categoryId}
                onValueChange={(v) => setForm(f => ({ ...f, categoryId: v }))}
                placeholder={uiCopy("اختر الفئة")}
                searchPlaceholder={uiCopy("بحث عن فئة...")}
                emptyMessage="لا توجد فئات"
              />
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("اسم العنصر *")}</label>
              <Input value={form.name} onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))} placeholder={uiCopy("مثال: كفر آيفون 15 شفاف")} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("الماركة")}</label>
              <Input value={form.brand} onChange={(e) => setForm(f => ({ ...f, brand: e.target.value }))} placeholder="Samsung, Apple..." className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("الموديل المتوافق")}</label>
              <Input value={form.model} onChange={(e) => setForm(f => ({ ...f, model: e.target.value }))} placeholder="iPhone 15 Pro" className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("اللون")}</label>
              <Input value={form.color} onChange={(e) => setForm(f => ({ ...f, color: e.target.value }))} placeholder={uiCopy("أسود, شفاف...")} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("الباركود")}</label>
              <Input value={form.barcode} onChange={(e) => setForm(f => ({ ...f, barcode: e.target.value }))} placeholder={uiCopy("اختياري")} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("الكمية *")}</label>
              <Input type="number" value={form.quantity} onChange={(e) => setForm(f => ({ ...f, quantity: parseInt(e.target.value) || 0 }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("حد التنبيه")}</label>
              <Input type="number" value={form.minQuantity} onChange={(e) => setForm(f => ({ ...f, minQuantity: parseInt(e.target.value) || 5 }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("سعر الشراء (د.ع) *")}</label>
              <Input type="number" value={form.purchasePriceDinar} onChange={(e) => setForm(f => ({ ...f, purchasePriceDinar: parseInt(e.target.value) || 0 }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("سعر البيع (د.ع) *")}</label>
              <Input type="number" value={form.salePriceDinar} onChange={(e) => setForm(f => ({ ...f, salePriceDinar: parseInt(e.target.value) || 0 }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("ملاحظات")}</label>
            <Input value={form.notes} onChange={(e) => setForm(f => ({ ...f, notes: e.target.value }))} placeholder={uiCopy("ملاحظات إضافية...")} className="border-[#c9c3b8] bg-white text-[#17283b]" />
          </div>
          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={isLoading} className="counter-action-primary h-11 flex-1">
              {isLoading ? uiCopy("جاري الإضافة...") : uiCopy("إضافة العنصر")}
            </Button>
            <Button type="button" onClick={onClose} variant="outline" className="counter-action-secondary h-11">{uiCopy("إلغاء")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Edit Item Dialog
function EditItemDialog({ open, onClose, categories, item, onSubmit, onStockCount, isLoading }: {
  open: boolean;
  onClose: () => void;
  categories: any[];
  item: any;
  onSubmit: (data: any) => void;
  onStockCount: () => void;
  isLoading: boolean;
}) {
  const uiCopy = useDisplayCopy();
  const stockText = useAccessoryStockText();
  const [form, setForm] = useState({
    categoryId: item.categoryId || "",
    name: item.name || "",
    brand: item.brand || "",
    model: item.model || "",
    color: item.color || "",
    minQuantity: item.minQuantity || 5,
    purchasePriceDinar: item.purchasePriceDinar || 0,
    salePriceDinar: item.salePriceDinar || 0,
    barcode: item.barcode || "",
    notes: item.notes || "",
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    onSubmit(form);
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="counter-system max-h-[90vh] max-w-lg overflow-y-auto border border-[#c9c3b8] bg-white text-[#17283b] shadow-none">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-extrabold text-[#17283b]">
            <Edit2 className="h-5 w-5 text-[#112b4f]" />{uiCopy("تعديل: ")}{item.name}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("الفئة")}</label>
              <SearchableSelect
                options={categories.map(cat => ({ value: cat.id, label: cat.nameAr || cat.name }))}
                value={form.categoryId}
                onValueChange={(v) => setForm(f => ({ ...f, categoryId: v }))}
                placeholder={uiCopy("اختر الفئة")}
                searchPlaceholder={uiCopy("بحث عن فئة...")}
                emptyMessage="لا توجد فئات"
              />
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("اسم العنصر")}</label>
              <Input value={form.name} onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("الماركة")}</label>
              <Input value={form.brand} onChange={(e) => setForm(f => ({ ...f, brand: e.target.value }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("الموديل")}</label>
              <Input value={form.model} onChange={(e) => setForm(f => ({ ...f, model: e.target.value }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("اللون")}</label>
              <Input value={form.color} onChange={(e) => setForm(f => ({ ...f, color: e.target.value }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("الباركود")}</label>
              <Input value={form.barcode} onChange={(e) => setForm(f => ({ ...f, barcode: e.target.value }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("الكمية")}</label>
              <Input type="number" value={item.quantity ?? 0} readOnly aria-describedby="accessory-metadata-stock-note" className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("حد التنبيه")}</label>
              <Input type="number" value={form.minQuantity} onChange={(e) => setForm(f => ({ ...f, minQuantity: parseInt(e.target.value) || 5 }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("سعر الشراء (د.ع)")}</label>
              <Input type="number" value={form.purchasePriceDinar} onChange={(e) => setForm(f => ({ ...f, purchasePriceDinar: parseInt(e.target.value) || 0 }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("سعر البيع (د.ع)")}</label>
              <Input type="number" value={form.salePriceDinar} onChange={(e) => setForm(f => ({ ...f, salePriceDinar: parseInt(e.target.value) || 0 }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
          </div>
          <p id="accessory-metadata-stock-note" className="text-sm text-[#6e675d]">{stockText(
            "حفظ الوصف لا يغيّر الكمية. للإضافة استخدم زر إضافة كمية، وللتصحيح افتح الجرد المنفصل. الانتقال للجرد لا يحفظ مسودة الوصف.",
            "Saving details does not change stock. Use Add stock for an increase, or open the separate stock count for a correction. Opening stock count does not save this draft.",
            "پاشەکەوتکردنی وردەکاری بڕ ناگۆڕێت. بۆ زیادکردن دوگمەی زیادکردنی بڕ بەکاربهێنە، بۆ ڕاستکردنەوە ژماردنی جیاواز بکەرەوە. کردنەوەی ژماردن ئەم ڕەشنووسە پاشەکەوت ناکات.",
          )}</p>
          <Button type="button" onClick={onStockCount} disabled={isLoading} className="counter-action-secondary h-11">{stockText("جرد الكمية", "Stock count", "ژماردنی کۆگا")}</Button>
          <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("ملاحظات")}</label>
              <Input value={form.notes} onChange={(e) => setForm(f => ({ ...f, notes: e.target.value }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
          </div>
          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={isLoading} className="counter-action-primary h-11 flex-1">
              {isLoading ? uiCopy("جاري التحديث...") : uiCopy("حفظ التعديلات")}
            </Button>
            <Button type="button" onClick={onClose} variant="outline" className="counter-action-secondary h-11">{uiCopy("إلغاء")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AccessoryStockCountDialog({ item, onClose, onSaved, onConflict }: {
  item: any;
  onClose: () => void;
  onSaved: () => void;
  onConflict: () => void;
}) {
  const text = useAccessoryStockText();
  const [quantity, setQuantity] = useState(String(item.quantity ?? 0));
  const [conflict, setConflict] = useState(false);
  const submitting = useRef(false);
  const count = trpc.accessories.inventory.stockCount.useMutation({
    onSuccess: () => { toast.success(text("تم حفظ الجرد", "Stock count saved", "ژماردن پاشەکەوت کرا")); onSaved(); },
    onError: (error) => {
      if (error.data?.code === "CONFLICT") { setConflict(true); onConflict(); }
      toast.error(error.data?.code === "CONFLICT"
        ? text("تغيّرت الكمية. أغلق الجرد وحدّث القائمة ثم أعد فتحه.", "Stock changed. Close the count, refresh the list, then reopen it.", "بڕ گۆڕاوە. ژماردن دابخە، لیست نوێ بکەرەوە و دووبارە بیکەرەوە.")
        : error.message);
    },
  });
  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting.current || count.isPending || conflict) return;
    const physicalQuantity = Number(quantity);
    if (!quantity.trim() || !Number.isSafeInteger(physicalQuantity) || physicalQuantity < 0 || physicalQuantity > 2_147_483_647) {
      toast.error(text("أدخل كمية صحيحة غير سالبة", "Enter a non-negative whole quantity", "بڕێکی تەواوی نەسالب بنووسە"));
      return;
    }
    submitting.current = true;
    try { await count.mutateAsync({ id: item.id, expectedQuantity: Number(item.quantity ?? 0), quantity: physicalQuantity }); }
    catch { /* Mutation onError reports the failure; never retry a stock write automatically. */ }
    finally { submitting.current = false; }
  };
  return <Dialog open onOpenChange={() => { if (!submitting.current && !count.isPending) onClose(); }}>
    <DialogContent className="counter-system max-w-sm border border-[#c9c3b8] bg-white text-[#17283b] shadow-none">
      <DialogHeader><DialogTitle>{text("جرد الكمية", "Stock count", "ژماردنی کۆگا")}: {item.name}</DialogTitle></DialogHeader>
      <p className="text-sm text-[#6e675d]">{text("الكمية المتوقعة عند فتح الجرد", "Expected stock when opened", "بڕی چاوەڕوانکراو لە کاتی کردنەوە")}: {item.quantity ?? 0}</p>
      <p className="text-sm text-[#6e675d]">{text("هذا تصحيح تشغيلي منفصل وليس شراءً أو حركة مالية. يُرفض الحفظ إذا تغيّرت الكمية.", "This is a separate operational correction, not a purchase or financial entry. Saving is refused if stock changed.", "ئەمە ڕاستکردنەوەیەکی کارگێڕیی جیاوازە، نە کڕینە و نە تۆمارێکی دارایی. ئەگەر بڕ گۆڕابێت پاشەکەوتکردن ڕەت دەکرێتەوە.")}</p>
      <form onSubmit={handleSubmit} className="space-y-4">
        <label htmlFor="accessory-physical-quantity" className="block text-sm font-bold">{text("الكمية الفعلية", "Physical quantity", "بڕی ڕاستەقینە")}</label>
        <Input id="accessory-physical-quantity" type="number" min={0} max={2_147_483_647} step={1} value={quantity} onChange={event => setQuantity(event.target.value)} disabled={count.isPending || conflict} />
        {conflict && <p role="alert">{text("أغلق الجرد وأعد فتحه بعد تحديث القائمة.", "Close and reopen stock count after refreshing the list.", "دوای نوێکردنەوەی لیست ژماردن دابخە و دووبارە بیکەرەوە.")}</p>}
        <div className="flex gap-3">
          <Button type="submit" disabled={count.isPending || conflict} className="counter-action-primary h-11 flex-1">{count.isPending ? text("جارٍ الحفظ...", "Saving...", "پاشەکەوت دەکرێت...") : text("حفظ الجرد", "Save stock count", "پاشەکەوتکردنی ژماردن")}</Button>
          <Button type="button" onClick={onClose} disabled={count.isPending} className="counter-action-secondary h-11">{text("إلغاء", "Cancel", "هەڵوەشاندنەوە")}</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

// Sell Dialog
function SellDialog({ open, onClose, item, onSubmit, isLoading }: {
  open: boolean;
  onClose: () => void;
  item: any;
  onSubmit: (data: any) => void;
  isLoading: boolean;
}) {
  const uiCopy = useDisplayCopy();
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
      toast.error(uiCopy`الكمية المتاحة ${item.quantity} فقط`);
      return;
    }
    onSubmit({
      inventoryItemId: item.id,
      quantity: form.quantity,
      unitPrice: form.unitPrice,
      discount: form.discount,
      customerName: form.customerName,
      sellerName: form.sellerName,
      saleDate: businessDate(),
      notes: form.notes,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="counter-system max-w-md border border-[#c9c3b8] bg-white text-[#17283b] shadow-none">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-extrabold text-[#17283b]">
            <ShoppingCart className="h-5 w-5 text-[#112b4f]" />{uiCopy("بيع: ")}{item.name}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="border border-[#e3ded5] bg-[#fbfaf7] p-3">
            <div className="flex justify-between text-sm">
              <span className="text-[#6e675d]">{uiCopy("المتاح")}</span>
              <span className="counter-num font-extrabold text-[#112b4f]">{item.quantity}</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("الكمية *")}</label>
              <Input type="number" min={1} max={item.quantity} value={form.quantity} onChange={(e) => setForm(f => ({ ...f, quantity: parseInt(e.target.value) || 1 }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("سعر الوحدة (د.ع)")}</label>
              <Input type="number" value={form.unitPrice} onChange={(e) => setForm(f => ({ ...f, unitPrice: parseInt(e.target.value) || 0 }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("الخصم (د.ع)")}</label>
              <Input type="number" value={form.discount} onChange={(e) => setForm(f => ({ ...f, discount: parseInt(e.target.value) || 0 }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("اسم الزبون")}</label>
              <Input value={form.customerName} onChange={(e) => setForm(f => ({ ...f, customerName: e.target.value }))} placeholder={uiCopy("اختياري")} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("اسم البائع")}</label>
              <Input value={form.sellerName} onChange={(e) => setForm(f => ({ ...f, sellerName: e.target.value }))} placeholder={uiCopy("اختياري")} className="border-[#c9c3b8] bg-white text-[#17283b]" />
            </div>
          </div>
          
          {/* Total */}
          <div className="border border-[#c9c3b8] bg-[#e3e9f1] p-4">
            <div className="flex justify-between items-center">
              <span className="font-bold text-[#112b4f]">{uiCopy("المبلغ الإجمالي")}</span>
              <span className="counter-num text-xl font-extrabold text-[#112b4f]">{totalPrice.toLocaleString("en-US")}{uiCopy(" د.ع")}</span>
            </div>
          </div>

          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={isLoading} className="counter-action-primary h-11 flex-1">
              {isLoading ? uiCopy("جاري البيع...") : uiCopy("تأكيد البيع")}
            </Button>
            <Button type="button" onClick={onClose} variant="outline" className="counter-action-secondary h-11">{uiCopy("إلغاء")}</Button>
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
  const uiCopy = useDisplayCopy();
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
      <DialogContent className="counter-system max-w-sm border border-[#c9c3b8] bg-white text-[#17283b] shadow-none">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-extrabold text-[#17283b]">
            <PackagePlus className="h-5 w-5 text-[#112b4f]" />{uiCopy("إضافة كمية: ")}{item.name}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="border border-[#e3ded5] bg-[#fbfaf7] p-3">
            <div className="flex justify-between text-sm">
              <span className="text-[#6e675d]">{uiCopy("الكمية الحالية")}</span>
              <span className="counter-num font-extrabold text-[#112b4f]">{item.quantity}</span>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("الكمية المضافة *")}</label>
            <Input type="number" min={1} value={form.quantity} onChange={(e) => setForm(f => ({ ...f, quantity: parseInt(e.target.value) || 1 }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-[#6e675d]">{uiCopy("سعر الشراء الجديد (د.ع)")}</label>
            <Input type="number" value={form.purchasePriceDinar} onChange={(e) => setForm(f => ({ ...f, purchasePriceDinar: parseInt(e.target.value) || 0 }))} className="border-[#c9c3b8] bg-white text-[#17283b]" />
          </div>
          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={isLoading} className="counter-action-primary h-11 flex-1">
              {isLoading ? uiCopy("جاري الإضافة...") : uiCopy("إضافة الكمية")}
            </Button>
            <Button type="button" onClick={onClose} variant="outline" className="counter-action-secondary h-11">{uiCopy("إلغاء")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
