/*
 * DESIGN: Xstate - Premium Enterprise Theme
 * Clean, sophisticated sales page with refined UI
 */

import { useState, useMemo } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { playPageFlipOpenSound, playPageFlipCloseSound } from "@/lib/scanSounds";
import { motion } from "framer-motion";
import {
  Search,
  Download,
  Package,
  Users,
  Banknote,
  ShoppingBag,
  Filter,
  FileText,
  FileSpreadsheet,
  ListOrdered,
  PlusCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SalesTable } from "@/components/SalesTable";
import { SalesForm } from "@/components/SalesForm";
import { EditSalesForm } from "@/components/EditSalesForm";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { InvoiceModal } from "@/components/InvoiceModal";
import { useSalesStore } from "@/hooks/useSalesStore";
// useInventoryStore no longer needed here - inventory updates handled server-side
import { ItemEditModal } from "@/components/ItemEditModal";
import { ReturnExchangeModal } from "@/components/ReturnExchangeModal";
import { SpinWheelModal } from "@/components/SpinWheelModal";
import { PostSaleNotification } from "@/components/PostSaleNotification";
import { trpc } from "@/lib/trpc";
import { ModalPortal } from "@/components/ModalPortal";
import { PageSkeleton } from "@/components/TableSkeleton";
import type { SalesEntry, SalesFormData, SaleItem } from "@/types/sales";
import { toast } from "sonner";
// jsPDF loaded dynamically on export to reduce initial bundle size

export default function Home() {
  const {
    entries,
    isLoading,
    addEntry,
    addEntryAsync,
    updateEntry,
    updateItem,
    deleteEntry,
    deleteItem,
    bulkDelete,
  } = useSalesStore();

  const [searchQuery, setSearchQuery] = useState("");
  const [saleTypeFilter, setSaleTypeFilter] = useState<"all" | "cash" | "credit" | "installment" | "delivery">("all");
  const [activeTab, setActiveTab] = useState("list");
  const [editingEntry, setEditingEntry] = useState<SalesEntry | null>(null);
  const [showDateFilter, setShowDateFilter] = useState(false);
  const [dateRange, setDateRange] = useState<{
    from: string | null;
    to: string | null;
  }>({ from: null, to: null });
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [invoiceEntry, setInvoiceEntry] = useState<SalesEntry | null>(null);
  const [showReturnExchangeInInvoice, setShowReturnExchangeInInvoice] = useState(false);
  const [editingItem, setEditingItem] = useState<{
    saleId: string;
    itemIndex: number;
    item: SaleItem;
  } | null>(null);
  const [returnExchangeData, setReturnExchangeData] = useState<{
    sale: SalesEntry;
    itemIndex: number;
    item: SaleItem;
  } | null>(null);
  const [spinWheelData, setSpinWheelData] = useState<{
    customerPhone: string;
    customerName: string;
    invoiceId: string;
    invoiceTotal: number;
    invoiceProfit: number;
  } | null>(null);
  const [postSaleNotif, setPostSaleNotif] = useState<{
    customerName: string;
    invoiceNumber: string;
    loyaltyPointsEarned: number;
    spinEligible: boolean;
    discountEligible: boolean;
    discountPoints: number;
    activeRaffleTitle: string | null;
    customerTotalPoints: number;
    customerPhone: string;
    invoiceId: string;
    invoiceTotal: number;
  } | null>(null);

  const spinMutation = trpc.loyalty.wheel.spin.useMutation();

  // Filter entries based on search and date range
  const filteredEntries = useMemo(() => {
    return entries
      .filter((entry) => {
        const searchLower = searchQuery.toLowerCase();
        const matchesSearch =
          !searchQuery ||
          entry.sellerName.toLowerCase().includes(searchLower) ||
          entry.customerName.toLowerCase().includes(searchLower) ||
          entry.item.toLowerCase().includes(searchLower) ||
          entry.color.toLowerCase().includes(searchLower) ||
          entry.imei.toLowerCase().includes(searchLower) ||
          entry.saleDate.includes(searchLower) ||
          entry.priceDinar.toString().includes(searchLower);

        let matchesDate = true;
        if (dateRange.from) {
          matchesDate = matchesDate && entry.saleDate >= dateRange.from;
        }
        if (dateRange.to) {
          matchesDate = matchesDate && entry.saleDate <= dateRange.to;
        }

        // Sale type filter
        let matchesSaleType = true;
        if (saleTypeFilter !== "all") {
          matchesSaleType = (entry as any).saleType === saleTypeFilter;
        }

        return matchesSearch && matchesDate && matchesSaleType;
      })
      .sort((a, b) => new Date(a.saleDate).getTime() - new Date(b.saleDate).getTime());
  }, [entries, searchQuery, dateRange, saleTypeFilter]);

  // Calculate stats from filtered entries
  const stats = useMemo(() => {
    const uniqueSellers = new Set(filteredEntries.map((e) => e.sellerName)).size;
    const uniqueCustomers = new Set(filteredEntries.map((e) => e.customerName)).size;
    // Count total devices sold (all items across all invoices)
    const totalDevicesSold = filteredEntries.reduce((sum, e) => {
      // If entry has items array, count them; otherwise count as 1
      return sum + (e.items?.length || 1);
    }, 0);
    const totalDinar = filteredEntries.reduce((sum, e) => sum + (e.priceDinar || 0), 0);

    return {
      totalSales: filteredEntries.length,
      uniqueSellers,
      uniqueCustomers,
      totalDevicesSold,
      totalDinar,
    };
  }, [filteredEntries]);

  // Server-side sales.create already updates inventory status and quantities

  const handleAddEntry = async (data: SalesFormData, inventoryIds: string[]) => {
    setActiveTab("list");
    const itemCount = inventoryIds.length || data.items?.length || 1;

    // Use async version to get server response for spin eligibility
    const serverResult = await addEntryAsync(data);
    if (!serverResult) {
      // Fallback: sale failed, error already shown by mutation
      return;
    }
    toast.success(`تم بيع ${itemCount} عنصر بنجاح`);

    // Show post-sale notification with eligibility info
    const totalDinar = (data.items || []).reduce((sum, item) => sum + (item.priceDinar || 0), 0);
    if (data.customerPhone && (serverResult.loyaltyPointsEarned > 0 || serverResult.spinEligible || serverResult.discountEligible || serverResult.activeRaffleTitle)) {
      setPostSaleNotif({
        customerName: data.customerName,
        invoiceNumber: serverResult.invoiceNumber,
        loyaltyPointsEarned: serverResult.loyaltyPointsEarned || 0,
        spinEligible: serverResult.spinEligible || false,
        discountEligible: serverResult.discountEligible || false,
        discountPoints: serverResult.discountPoints || 0,
        activeRaffleTitle: serverResult.activeRaffleTitle || null,
        customerTotalPoints: serverResult.customerTotalPoints || 0,
        customerPhone: data.customerPhone,
        invoiceId: serverResult.id,
        invoiceTotal: totalDinar,
      });
    }
    
    // Auto-show invoice after successful sale
    const newEntry = serverResult;
    if (newEntry) {
      const invoiceData: SalesEntry = {
        id: newEntry.id,
        invoiceNumber: newEntry.invoiceNumber,
        sellerName: data.sellerName,
        customerName: data.customerName,
        customerPhone: data.customerPhone,
        saleDate: data.saleDate,
        item: data.items?.[0]?.name || "",
        color: data.items?.[0]?.color || "",
        imei: data.items?.[0]?.imei || "",
        priceDinar: (data.items || []).reduce((sum, i) => sum + (i.priceDinar || 0), 0),
        priceUSD: (data.items || []).reduce((sum, i) => sum + (i.priceUSD || 0), 0),
        warrantyPeriod: data.warrantyPeriod,
        warrantyNotes: data.warrantyNotes,
        items: data.items || [],
        createdAt: new Date(),
      };
      setInvoiceEntry(invoiceData);
    }
  };

  const handleDeleteEntry = (id: string) => {
    deleteEntry(id);
    toast.success("تم حذف البيع بنجاح");
  };

  const handleBulkDelete = () => {
    if (selectedIds.length > 0) {
      bulkDelete(selectedIds);
      setSelectedIds([]);
      toast.success(`تم حذف ${selectedIds.length} عملية بيع`);
    }
  };

  const exportToCSV = () => {
    const headers = ["التاريخ", "البائع", "الزبون", "الجهاز", "اللون", "IMEI", "السعر (دينار)"];
    const rows = filteredEntries.map((e) => [
      e.saleDate,
      e.sellerName,
      e.customerName,
      e.item,
      e.color,
      e.imei,
      e.priceDinar.toString(),
    ]);

    const csvContent = [headers, ...rows].map((row) => row.join(",")).join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `milon-sales-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("تم تصدير CSV بنجاح");
  };

  const exportToPDF = async () => {
    const { default: jsPDF } = await import("jspdf");
    const { default: autoTable } = await import("jspdf-autotable");
    const doc = new jsPDF();
    
    doc.setFontSize(20);
    doc.setTextColor(29, 29, 31);
    doc.text("Milon - Sales Report", 14, 15);
    
    doc.setFontSize(10);
    doc.setTextColor(134, 134, 139);
    doc.text(`Generated: ${new Date().toLocaleDateString()}`, 14, 22);
    
    doc.setFontSize(12);
    doc.setTextColor(29, 29, 31);
    doc.text(`Total Sales: ${stats.totalSales}`, 14, 32);
    doc.text(`Revenue (Dinar): ${stats.totalDinar.toLocaleString()} IQD`, 14, 38);

    autoTable(doc, {
      startY: 46,
      head: [["Date", "Seller", "Customer", "Item", "Color", "IMEI", "Price (IQD)"]],
      body: filteredEntries.map((e) => [
        e.saleDate,
        e.sellerName,
        e.customerName,
        e.item,
        e.color,
        e.imei,
        e.priceDinar.toLocaleString(),
      ]),
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [59, 130, 246], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });

    doc.save(`milon-sales-${new Date().toISOString().split("T")[0]}.pdf`);
    toast.success("تم تصدير PDF بنجاح");
  };

  const isDateFilterActive = dateRange.from || dateRange.to;

  if (isLoading) {
    return (
      <>
        <PageSkeleton stats={4} rows={8} columns={6} />
      </>
    );
  }

  return (
    <>
      {/* Page Header — Enterprise Style */}
      <div className="page-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5 mb-8">
        <div>
          <h1 className="text-3xl font-bold text-foreground tracking-tight">المبيعات</h1>
          <p className="text-base text-muted-foreground mt-2">إدارة عمليات البيع والفواتير</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={() => setShowDateFilter(!showDateFilter)}
            variant="outline"
            className={`flex-shrink-0 h-12 px-5 text-[15px] rounded-xl border-border hover:bg-accent ${isDateFilterActive ? "bg-primary/10 border-primary/30 text-primary" : "text-muted-foreground"}`}
          >
            <Filter className="w-5 h-5 ml-2" />
            <span className="hidden sm:inline">فلتر التاريخ</span>
            {isDateFilterActive && (
              <span className="mr-1.5 w-2 h-2 bg-primary rounded-full" />
            )}
          </Button>
          
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="flex-shrink-0 h-12 px-5 text-[15px] rounded-xl border-border text-muted-foreground hover:bg-accent hover:text-foreground">
                <Download className="w-5 h-5 sm:ml-2" />
                <span className="hidden sm:inline">تصدير</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuItem onClick={exportToCSV} className="py-3 text-[15px]">
                <FileSpreadsheet className="w-5 h-5 ml-2 text-primary" />
                CSV
              </DropdownMenuItem>
              <DropdownMenuItem onClick={exportToPDF} className="py-3 text-[15px]">
                <FileText className="w-5 h-5 ml-2 text-rose-400" />
                PDF
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

        </div>
      </div>

      {/* Date Filter */}
      {showDateFilter && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          className="mb-6"
        >
          <DateRangeFilter
            fromDate={dateRange.from || ""}
            toDate={dateRange.to || ""}
            onFromDateChange={(date) => setDateRange((prev) => ({ ...prev, from: date || null }))}
            onToDateChange={(date) => setDateRange((prev) => ({ ...prev, to: date || null }))}
            onClear={() => setDateRange({ from: null, to: null })}
          />
        </motion.div>
      )}

      {/* Stats Cards — Enterprise Size */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-5 mb-8">
        <div className="bg-card border border-border/60 rounded-2xl p-6 hover:shadow-lg transition-all">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-12 h-12 rounded-xl bg-blue-50 flex items-center justify-center">
              <ShoppingBag className="w-6 h-6 text-blue-600" strokeWidth={1.75} />
            </div>
            <p className="text-[15px] text-muted-foreground font-medium">إجمالي المبيعات</p>
          </div>
          <p className="text-3xl font-bold text-foreground">{stats.totalSales}</p>
        </div>

        <div className="bg-card border border-border/60 rounded-2xl p-6 hover:shadow-lg transition-all">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-12 h-12 rounded-xl bg-green-50 flex items-center justify-center">
              <Banknote className="w-6 h-6 text-green-600" strokeWidth={1.75} />
            </div>
            <p className="text-[15px] text-muted-foreground font-medium">الإيرادات</p>
          </div>
          <p className="text-2xl font-bold text-foreground truncate">{stats.totalDinar.toLocaleString()} <span className="text-sm font-normal text-muted-foreground">IQD</span></p>
        </div>

        <div className="bg-card border border-border/60 rounded-2xl p-6 hover:shadow-lg transition-all">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-12 h-12 rounded-xl bg-violet-50 flex items-center justify-center">
              <Users className="w-6 h-6 text-violet-600" strokeWidth={1.75} />
            </div>
            <p className="text-[15px] text-muted-foreground font-medium">الزبائن</p>
          </div>
          <p className="text-3xl font-bold text-foreground">{stats.uniqueCustomers}</p>
        </div>

        <div className="bg-card border border-border/60 rounded-2xl p-6 hover:shadow-lg transition-all">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-12 h-12 rounded-xl bg-amber-50 flex items-center justify-center">
              <Package className="w-6 h-6 text-amber-600" strokeWidth={1.75} />
            </div>
            <p className="text-[15px] text-muted-foreground font-medium">المنتجات المباعة</p>
          </div>
          <p className="text-3xl font-bold text-foreground">{stats.totalDevicesSold}</p>
        </div>
      </div>

      {/* === TABS: Sales List + New Sale === */}
      <div className="w-full">
        <h2 className="text-xl font-bold text-foreground mb-6">سجل المبيعات</h2>
          {/* Search Bar */}
          <div className="mb-6 flex flex-col md:flex-row gap-3">
            <div className="relative flex-1 max-w-lg">
              <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
              <Input
                type="text"
                placeholder="بحث في المبيعات (يدعم مسدس الباركود)..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pr-12 h-12 text-[15px] modern-input font-mono"
              />
            </div>
            <select
              value={saleTypeFilter}
              onChange={(e) => setSaleTypeFilter(e.target.value as any)}
              className="h-12 px-4 bg-background border border-border rounded-xl text-[15px] text-foreground outline-none w-full md:w-48"
            >
              <option value="all">كل الأنواع</option>
              <option value="cash">نقدي</option>
              <option value="credit">بالأجل</option>
              <option value="installment">أقساط</option>
              <option value="delivery">توصيل</option>
            </select>
          </div>

      {/* Bulk Actions */}
      {selectedIds.length > 0 && (
        <div className="mb-4 p-4 bg-secondary border border-border rounded-xl flex items-center justify-between">
          <span className="text-[15px] text-primary font-medium">
            تم تحديد {selectedIds.length} عنصر
          </span>
          <div className="flex gap-3">
            <Button
              variant="ghost"
              onClick={() => setSelectedIds([])}
              className="text-muted-foreground hover:text-foreground h-10 px-4 text-[15px]"
            >
              إلغاء التحديد
            </Button>
            <Button
              variant="destructive"
              onClick={handleBulkDelete}
              className="h-10 px-4 text-[15px]"
            >
              حذف المحدد
            </Button>
          </div>
        </div>
      )}

      {/* Sales Table */}
      <div className="bg-card border border-border rounded-2xl overflow-hidden">
        <SalesTable
          entries={filteredEntries}
          onEdit={(entry) => { setEditingEntry(entry); playPageFlipOpenSound(); }}
          onDelete={handleDeleteEntry}
          onPrintInvoice={(entry) => { setShowReturnExchangeInInvoice(false); setInvoiceEntry(entry); playPageFlipOpenSound(); }}
          onEditItem={(saleId, itemIndex, item) => {
            setEditingItem({ saleId, itemIndex, item });
          }}
          onDeleteItem={(saleId, itemIndex) => {
            deleteItem(saleId, itemIndex);
            toast.success("تم حذف الجهاز من الفاتورة");
          }}
          onReturnExchange={(sale, itemIndex, item) => {
            if (sale.items && sale.items.length > 1) {
              // Multi-item: open invoice with return/exchange section visible
              setShowReturnExchangeInInvoice(true);
              setInvoiceEntry(sale);
              playPageFlipOpenSound();
            } else {
              // Single-item: open return/exchange modal directly
              setReturnExchangeData({ sale, itemIndex, item });
            }
          }}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          isLoading={false}
          hideSearch
        />
      </div>
      </div>

    <ModalPortal>
      {/* Modals */}
      <EditSalesForm
        entry={editingEntry}
        onSave={(id, data) => {
          updateEntry(id, data);
          setEditingEntry(null);
          toast.success("تم تحديث البيع بنجاح");
        }}
        isOpen={!!editingEntry}
        onClose={() => { setEditingEntry(null); playPageFlipCloseSound(); }}
      />

      <InvoiceModal
        entry={invoiceEntry}
        isOpen={!!invoiceEntry}
        onClose={() => { setInvoiceEntry(null); setShowReturnExchangeInInvoice(false); playPageFlipCloseSound(); }}
        showReturnExchange={showReturnExchangeInInvoice}
        onUpdatePhone={(entryId, phone) => {
          updateEntry(entryId, { customerPhone: phone });
          if (invoiceEntry && invoiceEntry.id === entryId) {
            setInvoiceEntry({ ...invoiceEntry, customerPhone: phone });
          }
        }}
        onReturnExchange={(sale, itemIndex, item) => {
          setInvoiceEntry(null);
          setReturnExchangeData({ sale, itemIndex, item });
        }}
      />

      <ItemEditModal
        isOpen={!!editingItem}
        onClose={() => setEditingItem(null)}
        item={editingItem?.item || null}
        onSave={(itemData) => {
          if (editingItem) {
            updateItem(editingItem.saleId, editingItem.itemIndex, itemData);
            toast.success("تم تحديث الجهاز بنجاح");
          }
        }}
      />

      <ReturnExchangeModal
        isOpen={!!returnExchangeData}
        onClose={() => setReturnExchangeData(null)}
        sale={returnExchangeData?.sale || null}
        itemIndex={returnExchangeData?.itemIndex || 0}
        item={returnExchangeData?.item || null}
      />

      <SpinWheelModal
        isOpen={!!spinWheelData}
        onClose={() => setSpinWheelData(null)}
        customerName={spinWheelData?.customerName}
        invoiceTotal={spinWheelData?.invoiceTotal || 0}
        onSpin={async () => {
          if (!spinWheelData) throw new Error("No spin data");
          return spinMutation.mutateAsync({
            customerPhone: spinWheelData.customerPhone,
            invoiceId: spinWheelData.invoiceId,
            invoiceTotal: spinWheelData.invoiceTotal,
            invoiceProfit: spinWheelData.invoiceProfit,
          });
        }}
      />

      <PostSaleNotification
        isOpen={!!postSaleNotif}
        onClose={() => setPostSaleNotif(null)}
        customerName={postSaleNotif?.customerName || ""}
        invoiceNumber={postSaleNotif?.invoiceNumber || ""}
        loyaltyPointsEarned={postSaleNotif?.loyaltyPointsEarned || 0}
        spinEligible={postSaleNotif?.spinEligible || false}
        discountEligible={postSaleNotif?.discountEligible || false}
        discountPoints={postSaleNotif?.discountPoints || 0}
        activeRaffleTitle={postSaleNotif?.activeRaffleTitle || null}
        customerTotalPoints={postSaleNotif?.customerTotalPoints || 0}
        onSpinWheel={() => {
          if (postSaleNotif) {
            setSpinWheelData({
              customerPhone: postSaleNotif.customerPhone,
              customerName: postSaleNotif.customerName,
              invoiceId: postSaleNotif.invoiceId,
              invoiceTotal: postSaleNotif.invoiceTotal,
              invoiceProfit: postSaleNotif.invoiceTotal,
            });
          }
          setPostSaleNotif(null);
        }}
      />
    </ModalPortal>
    </>
  );
}
