import { useDisplayCopy } from "@/lib/displayCopy";
/** Inventory prize picker. The existing loyalty-scoped query and selected item are preserved. */
import { useState, useMemo, useRef, useEffect } from "react";
import { Search, Package, Smartphone, Headphones, Wrench, Check, Tag } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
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
    case "phone": return <Smartphone className="h-6 w-6" aria-hidden="true" />;
    case "accessory": return <Headphones className="h-6 w-6" aria-hidden="true" />;
    case "spare_part": return <Wrench className="h-6 w-6" aria-hidden="true" />;
    default: return <Package className="h-6 w-6" aria-hidden="true" />;
  }
}
export function InventoryProductPicker({ isOpen, onClose, onSelect, title }: InventoryProductPickerProps) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl } = useWorkspaceLanguage();
  const { data: items, isLoading, isError, refetch } = trpc.loyalty.wheel.inventoryForPrizes.useQuery(undefined, { enabled: isOpen });
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedType, setSelectedType] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<string | null>(null);
  const selectionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  useEffect(() => () => { if (selectionTimer.current) clearTimeout(selectionTimer.current); }, []);
  const typeLabel = (type: string) => {
    switch (type) {
      case "phone": return text("هاتف", "Phone");
      case "accessory": return text("إكسسوار", "Accessory");
      case "spare_part": return text("قطعة غيار", "Spare part");
      default: return text("أخرى", "Other");
    }
  };
  const filteredItems = useMemo(() => {
    if (!items) return [];
    return (items as InventoryItem[]).filter((item) => {
      const matchesSearch = !searchQuery || item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (item.model && item.model.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (item.color && item.color.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (item.imei && item.imei.includes(searchQuery));
      const matchesType = !selectedType || item.productType === selectedType;
      return matchesSearch && matchesType;
    });
  }, [items, searchQuery, selectedType]);
  const productTypes = useMemo(() => items ? Array.from(new Set((items as InventoryItem[]).map(i => i.productType))) : [], [items]);
  const handleSelect = (item: InventoryItem) => {
    if (selectionTimer.current) return;
    setSelectedItem(item.id);
    selectionTimer.current = setTimeout(() => {
      selectionTimer.current = null;
      onSelect(item);
      setSelectedItem(null);
      setSearchQuery("");
      setSelectedType(null);
    }, 300);
  };
  const handleClose = () => {
    if (selectionTimer.current) clearTimeout(selectionTimer.current);
    selectionTimer.current = null;
    setSelectedItem(null);
    onClose();
  };
  if (!isOpen) return null;
  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) handleClose(); }}>
      <DialogContent data-milon-page="Loyalty" dir={isRtl ? "rtl" : "ltr"} className="flex max-w-[900px] flex-col bg-[var(--milon-surface)] text-[var(--milon-ink)]" onOpenAutoFocus={(event) => { openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; event.preventDefault(); searchRef.current?.focus(); }} onCloseAutoFocus={(event) => { if (openerRef.current?.isConnected) { event.preventDefault(); openerRef.current.focus(); } }}>
        <DialogHeader className="pe-8">
          <DialogTitle className="break-words">{title || text("اختر منتج كجائزة", "Choose an inventory prize")}</DialogTitle>
          <DialogDescription>{text("اضغط على المنتج لاختياره. تبقى مسودة الجائزة محفوظة عند العودة.", "Select a product. Your prize draft is retained when returning.")}</DialogDescription>
        </DialogHeader>
        <div className="milon-v8-toolbar space-y-3">
          <div className="relative">
            <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--milon-muted)]" aria-hidden="true" />
            <label htmlFor="loyalty-product-search" className="sr-only">{text("بحث المنتجات بالاسم أو الموديل أو اللون أو IMEI", "Search products by name, model, color or IMEI")}</label>
            <Input ref={searchRef} id="loyalty-product-search" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder={text("ابحث عن منتج (اسم، موديل، لون، IMEI)…", "Search products (name, model, color, IMEI)…")} className="min-h-12 ps-10 text-base" />
          </div>
          <div className="flex flex-wrap gap-2" aria-label={text("نوع المنتج", "Product type")}>
            <Button variant="outline" aria-pressed={selectedType === null} onClick={() => setSelectedType(null)} className={`min-h-11 ${selectedType === null ? "bg-[var(--milon-selected)]" : ""}`}>{text("الكل", "All")} {items && !isError ? `(${items.length})` : ""}</Button>
            {productTypes.map(type => <Button key={type} variant="outline" aria-pressed={selectedType === type} onClick={() => setSelectedType(type)} className={`min-h-11 gap-2 ${selectedType === type ? "bg-[var(--milon-selected)]" : ""}`}>{getProductIcon(type)}{typeLabel(type)} ({(items as InventoryItem[])?.filter(i => i.productType === type).length || 0})</Button>)}
          </div>
        </div>
        <div className="milon-v8-dialog-body min-h-0 flex-1 overflow-y-auto">
          {isError ? <div role="alert" className="milon-v8-state space-y-3 py-8 text-center"><p>{text("تعذر تحميل منتجات الجوائز.", "Prize products could not be loaded.")}</p><Button variant="outline" onClick={() => void refetch()}>{text("إعادة المحاولة", "Retry")}</Button></div> : isLoading || !items ? <p role="status" className="milon-v8-state py-8 text-center">{text("جارٍ تحميل المنتجات…", "Loading products…")}</p> : filteredItems.length === 0 ? <div role="status" className="milon-v8-state space-y-2 py-8 text-center"><Package className="mx-auto h-10 w-10 text-[var(--milon-muted)]" aria-hidden="true" /><p>{searchQuery || selectedType ? text("لا توجد منتجات مطابقة للبحث أو الفلتر", "No products match the search or filter") : text("لا توجد منتجات متوفرة", "No products available")}</p><p className="text-[var(--milon-muted)]">{text("يمكنك تعديل البحث أو اختيار نوع آخر.", "You can edit the search or choose another product type.")}</p></div> : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredItems.map(item => <button key={item.id} type="button" onClick={() => handleSelect(item)} disabled={selectedItem !== null} aria-pressed={selectedItem === item.id} className={`milon-v8-panel relative rounded-xl border p-4 text-start transition-colors hover:bg-[var(--milon-hover)] disabled:cursor-wait ${selectedItem === item.id ? "border-[var(--milon-success)] bg-[var(--milon-selected)]" : "border-[var(--milon-line)] bg-[var(--milon-surface)]"}`}>
                <div className="mb-3 flex items-start justify-between gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--milon-header)] text-[var(--milon-muted)]">{item.imageUrl ? <img src={item.imageUrl} alt={item.name} className="h-10 w-10 rounded-lg object-cover" /> : getProductIcon(item.productType)}</div>
                  <span className="text-sm text-[var(--milon-muted)]">{typeLabel(item.productType)}</span>
                  {selectedItem === item.id && <Check className="h-5 w-5 shrink-0 text-[var(--milon-success)]" aria-hidden="true" />}
                </div>
                <h4 className="mb-1 break-words text-base font-semibold" dir="auto">{item.name}</h4>
                <div className="mb-3 space-y-1 text-sm text-[var(--milon-muted)]" dir="auto">{item.model && <p>{item.model}</p>}<div className="flex flex-wrap gap-2">{item.color && <span>{item.color}</span>}{item.storage && <span>{item.storage}</span>}</div></div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--milon-line)] pt-3">
                  <span className="milon-v8-number flex items-center gap-1 whitespace-nowrap text-sm"><Tag className="h-3 w-3 text-[var(--milon-muted)]" aria-hidden="true" /><bdi>{((item.salePriceDinar || item.totalCostDinar || item.purchasePriceDinar || 0) as number).toLocaleString("en-US")} IQD</bdi></span>
                  <span className={`text-sm ${item.productType === "phone" || item.quantity > 3 ? "milon-v8-status--success text-[var(--milon-success)]" : item.quantity > 0 ? "milon-v8-status--warning text-[var(--milon-warning)]" : "milon-v8-status--danger text-[var(--milon-danger)]"}`}>{item.productType === "phone" ? text("متوفر", "Available") : item.quantity > 0 ? text(uiCopy`${item.quantity} متوفر`, `${item.quantity} available`) : text("نفد", "Out of stock")}</span>
                </div>
              </button>)}
            </div>
          )}
        </div>
        <DialogFooter className="milon-v8-dialog-footer sm:items-center sm:justify-between">
          <p className="text-sm text-[var(--milon-muted)]" role="status">{items && !isError ? text(uiCopy`${filteredItems.length} منتج في العرض`, `${filteredItems.length} products shown`) : text("العدد غير متاح حتى اكتمال القراءة", "Count unavailable until loading completes")}</p>
          <Button variant="outline" onClick={handleClose} className="counter-action-secondary min-h-11">{text("إلغاء", "Cancel")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
