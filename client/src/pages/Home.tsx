import { useIsMobile } from "@/hooks/useMobile";
import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/*
 * DESIGN: Xstate - Premium Enterprise Theme
 * Clean, sophisticated sales page with refined UI
 */

import { useState, useMemo, useEffect, useRef } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  playPageFlipOpenSound,
  playPageFlipCloseSound,
} from "@/lib/scanSounds";
import { motion, useReducedMotion } from "framer-motion";
import {
  Search,
  BarChart3,
  ShoppingBag,
  Filter,
  FileText,
  ListOrdered,
  PlusCircle,
  Archive,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SalesTable } from "@/components/SalesTable";
import { SalesForm } from "@/components/SalesForm";
import { EditSalesForm } from "@/components/EditSalesForm";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { InvoiceModal } from "@/components/InvoiceModal";
import { useSalesStore } from "@/hooks/useSalesStore";
import { useSalesRegisterControls1218 } from "@/hooks/useSalesRegisterControls1218";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Link } from "wouter";
import "@/styles/pearl-02-sales.css";
import "@/styles/ux14-targets.css";
// useInventoryStore no longer needed here - inventory updates handled server-side
import { ItemEditModal } from "@/components/ItemEditModal";
import { ReturnExchangeModal } from "@/components/ReturnExchangeModal";
import { SpinWheelModal } from "@/components/SpinWheelModal";
import { PostSaleNotification } from "@/components/PostSaleNotification";
import { trpc } from "@/lib/trpc";
import { ModalPortal } from "@/components/ModalPortal";
import { PageSkeleton } from "@/components/TableSkeleton";
import { SaleVoidDialog } from "@/components/SaleVoidDialog";
import { VoidedSalesArchive } from "@/components/VoidedSalesArchive";
import { SALE_VOID_REASON_PRESETS } from "@shared/saleVoidReasons";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import { SalesRegisterSummary1218 } from "@/components/sales/SalesRegisterSummary1218";
import type { SalesRegisterSaleType1218, SalesRegisterSortField1218 } from "@shared/salesRegister1218";
import type { SalesEntry, SalesFormData, SaleItem } from "@/types/sales";
import { toast } from "sonner";
import { canReturnSaleItem } from "@/lib/saleReturnQuantity";
import { salePaymentDisplay1221 } from "@/components/sales/SalePaymentDisplay1221";

const SALES_PAGE_LIMIT = 50;

export default function Home({ targetId }: { targetId?: string } = {}) {
  const uiCopy = useDisplayCopy();
  const displayLocale = useDisplayLocale();
  const {
    permissions,
    isAdmin,
    isLoading: permissionsLoading,
  } = usePermissions();
  const { text, language, locale } = useWorkspaceLanguage();
  const registerCopy = (arabic: string, english: string, kurdish: string) => locale === "ckb" ? kurdish : text(arabic, english);
  const compactSearch = useIsMobile();
  const salesHint = registerCopy("الفاتورة، الزبون، الهاتف، البائع، المنتج، الموديل أو IMEI…", "Invoice, customer, phone, seller, item, model or IMEI…", "پسوڵە، کڕیار، تەلەفۆن، فرۆشیار، کاڵا، مۆدێل یان IMEI…");
  const archiveHint = text("رقم الفاتورة، الزبون، البائع، السبب أو الموظف", "Invoice, customer, seller, reason or employee");
  // Sales exports live in «التقارير» now; this page only links to the report.
  const canOpenSalesReport = isAdmin || (!permissionsLoading && permissions.reportsView === true && permissions.salesView === true);
  const canAddSale = isAdmin || (!permissionsLoading && permissions.salesAdd);
  const canEditSale = isAdmin || (!permissionsLoading && permissions.salesEdit);
  const canDeleteSale =
    isAdmin || (!permissionsLoading && permissions.salesDelete);
  // The current return/exchange dialog can submit either a return
  // (returnsManage) or an exchange (salesEdit), so expose its combined entry
  // point only when both server capabilities are present.
  const canReturnOrExchange =
    isAdmin ||
    (!permissionsLoading && permissions.returnsManage && permissions.salesEdit);
  const {
    salesPage, setSalesPage, searchQuery, setSearchQuery, saleTypeFilter, setSaleTypeFilter,
    dateRange, setDateRange, sortBy, setSortBy, sortDirection, setSortDirection, resetSalesFilters,
  } = useSalesRegisterControls1218();
  const salesDateInvalid = Boolean(dateRange.from && dateRange.to && dateRange.from > dateRange.to);
  const {
    entries,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
    pagination,
    summary,
    addEntry,
    addEntryAsync,
    updateEntry,
    updateEntryAsync,
    updateItem,
    deleteEntry,
    deleteItem,
    bulkDelete,
  } = useSalesStore({
    page: salesPage, limit: SALES_PAGE_LIMIT,
    ...(targetId ? { targetId } : {
      search: searchQuery.trim(), saleType: saleTypeFilter,
      dateFrom: dateRange.from || undefined, dateTo: dateRange.to || undefined,
      sortBy, sortDirection, includeSummary: true, enabled: !salesDateInvalid,
    }),
  });

  const [activeTab, setActiveTab] = useState("list");
  const [registerView, setRegisterView] = useState<"active" | "voided">(
    "active"
  );
  const [editingEntry, setEditingEntry] = useState<SalesEntry | null>(null);
  const [showDateFilter, setShowDateFilter] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [archiveSearch, setArchiveSearch] = useState("");
  const [archiveReason, setArchiveReason] = useState("");
  const [archiveEmployee, setArchiveEmployee] = useState("");
  const [archiveDateFrom, setArchiveDateFrom] = useState("");
  const [archiveDateTo, setArchiveDateTo] = useState("");
  const [archivePage, setArchivePage] = useState(1);
  const [invoiceEntry, setInvoiceEntry] = useState<SalesEntry | null>(null);
  const [reviewedId, setReviewedId] = useState<string | null>(null);
  const [showReturnExchangeInInvoice, setShowReturnExchangeInInvoice] =
    useState(false);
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
  const [returnInvoiceContext, setReturnInvoiceContext] = useState<SalesEntry | null>(null);
  const reduceMotion = useReducedMotion();
  const [spinWheelData, setSpinWheelData] = useState<{
    customerName: string;
    invoiceId: string;
    invoiceTotal: number;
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
  const archiveInput = useMemo(
    () => ({
      page: archivePage,
      limit: 25,
      search: archiveSearch.trim() || undefined,
      reason: archiveReason || undefined,
      voidedBy: archiveEmployee || undefined,
      dateFrom: archiveDateFrom || undefined,
      dateTo: archiveDateTo || undefined,
    }),
    [
      archiveDateFrom,
      archiveDateTo,
      archiveEmployee,
      archivePage,
      archiveReason,
      archiveSearch,
    ]
  );
  const archiveDateInvalid = Boolean(
    archiveDateFrom && archiveDateTo && archiveDateFrom > archiveDateTo
  );
  const archiveQuery = trpc.sales.voidArchive.useQuery(archiveInput, {
    enabled: registerView === "voided" && !archiveDateInvalid,
  });
  const archiveHasFilters = Boolean(
    archiveSearch.trim() ||
    archiveReason ||
    archiveEmployee ||
    archiveDateFrom ||
    archiveDateTo
  );
  const archiveReasonOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...SALE_VOID_REASON_PRESETS,
          ...(archiveQuery.data?.facets.reasons || []),
        ])
      ),
    [archiveQuery.data?.facets.reasons]
  );

  // The server may move an out-of-range page after a void. Keep local state in
  // sync so the URL-independent register controls always describe its data.
  useEffect(() => {
    if (!salesDateInvalid && !isFetching && !isError && pagination && pagination.page !== salesPage)
      setSalesPage(pagination.page);
  }, [pagination, salesPage, salesDateInvalid, isFetching, isError, setSalesPage]);

  // A selection belongs only to the visible server page and its query.
  useEffect(() => {
    setSelectedIds([]);
  }, [
    salesPage,
    searchQuery,
    saleTypeFilter,
    dateRange.from,
    dateRange.to,
    sortBy,
    sortDirection,
    isFetching,
    isError,
  ]);

  const resetArchiveFilters = () => {
    setArchiveSearch("");
    setArchiveReason("");
    setArchiveEmployee("");
    setArchiveDateFrom("");
    setArchiveDateTo("");
    setArchivePage(1);
  };

  // Search/filter/order already cover the full register before server pagination.
  // Invalid date ranges show no stale rows or money while the request is disabled.
  const filteredEntries = salesDateInvalid && !targetId ? [] : entries;

  // A new query key may be loading again: keep mounted search/date controls and focus.
  const registerHasLoaded = useRef(false);
  useEffect(() => {
    if (!isLoading) registerHasLoaded.current = true;
  }, [isLoading]);

  // Server-side sales.create already updates inventory status and quantities

  const handleAddEntry = async (
    data: SalesFormData,
    inventoryIds: string[]
  ) => {
    if (!canAddSale) {
      toast.error(
        text(
          "لا تملك صلاحية تسجيل بيع جديد.",
          "You do not have permission to record a new sale."
        )
      );
      return null;
    }
    const itemCount = inventoryIds.length || data.items?.length || 1;

    // Use async version to get server response for spin eligibility
    const serverResult = await addEntryAsync(data);
    if (!serverResult) {
      // The shared cashier clears its cart only after confirmed success.
      return null;
    }
    setActiveTab("list");
    toast.success(uiCopy`تم بيع ${itemCount} عنصر بنجاح`);

    // The mutation may expose a canonical persisted total in newer server
    // versions. Fall back to unit price × quantity (less the sale discount)
    // instead of summing unit prices once per line.
    const fallbackTotalDinar = Math.max(
      0,
      (data.items || []).reduce(
        (sum, item) => sum + (item.priceDinar || 0) * (item.quantity || 1),
        0
      ) - (data.discountAmount || 0)
    );
    const canonicalResult = serverResult as typeof serverResult & {
      totalPriceDinar?: number;
      totalDinar?: number;
      totalPriceUSD?: number;
    };
    const invoiceTotal =
      typeof canonicalResult.totalPriceDinar === "number"
        ? canonicalResult.totalPriceDinar
        : typeof canonicalResult.totalDinar === "number"
          ? canonicalResult.totalDinar
          : fallbackTotalDinar;
    const fallbackTotalUsd = (data.items || []).reduce(
      (sum, item) => sum + (item.priceUSD || 0) * (item.quantity || 1),
      0
    );
    const invoiceTotalUsd =
      typeof canonicalResult.totalPriceUSD === "number"
        ? canonicalResult.totalPriceUSD
        : fallbackTotalUsd;
    if (
      data.customerPhone &&
      (serverResult.loyaltyPointsEarned > 0 ||
        serverResult.spinEligible ||
        serverResult.discountEligible ||
        serverResult.activeRaffleTitle)
    ) {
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
        invoiceTotal,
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
        priceDinar: invoiceTotal,
        priceUSD: invoiceTotalUsd,
        warrantyPeriod: data.warrantyPeriod,
        warrantyNotes: data.warrantyNotes,
        items: data.items || [],
        saleType: data.saleType,
        paymentMethod: data.paymentMethod,
        paymentReference: data.paymentReference,
        linkedDebtId: newEntry.linkedDebtId || data.existingDebtId,
        paidNowDinar: newEntry.paidNowDinar,
        remainingDinar: newEntry.remainingDinar,
        createdAt: new Date(),
      };
      setInvoiceEntry(invoiceData);
    }
  };

  const handleDeleteEntry = async (id: string, reason: string) => {
    if (!canDeleteSale) {
      toast.error(
        text(
          "لا تملك صلاحية إلغاء الفواتير.",
          "You do not have permission to void invoices."
        )
      );
      return;
    }
    await deleteEntry(id, reason);
    toast.success(text("تم إلغاء الفاتورة وعكس آثارها المالية والمخزنية", "Invoice voided and its financial and inventory effects reversed"));
  };

  const handleBulkDelete = async (reason: string) => {
    if (!canDeleteSale) {
      toast.error(
        text(
          "لا تملك صلاحية إلغاء الفواتير.",
          "You do not have permission to void invoices."
        )
      );
      return;
    }
    if (selectedIds.length > 0) {
      const count = selectedIds.length;
      await bulkDelete([...selectedIds], reason);
      setSelectedIds([]);
      toast.success(text(uiCopy`تم إلغاء ${count} فاتورة مع حفظ سجلاتها وأسباب الإلغاء`, `${count} invoices voided with their records and reasons preserved`));
    }
  };

  const handleEditEntry = (entry: SalesEntry) => {
    if (!canEditSale) {
      toast.error(
        text(
          "لا تملك صلاحية تعديل المبيعات.",
          "You do not have permission to edit sales."
        )
      );
      return;
    }
    setEditingEntry(entry);
    playPageFlipOpenSound();
  };

  const handleEditItem = (
    saleId: string,
    itemIndex: number,
    item: SaleItem
  ) => {
    if (!canEditSale) {
      toast.error(
        text(
          "لا تملك صلاحية تعديل المبيعات.",
          "You do not have permission to edit sales."
        )
      );
      return;
    }
    setEditingItem({ saleId, itemIndex, item });
  };

  const handleDeleteItem = (saleId: string, itemIndex: number) => {
    if (!canDeleteSale) {
      toast.error(
        text(
          "لا تملك صلاحية حذف عناصر الفواتير.",
          "You do not have permission to delete invoice items."
        )
      );
      return;
    }
    deleteItem(saleId, itemIndex);
  };

  const handleReturnExchange = (
    sale: SalesEntry,
    itemIndex: number,
    item: SaleItem
  ) => {
    if (!canReturnOrExchange) {
      toast.error(
        text(
          "تتطلب عملية الإرجاع أو التبديل صلاحياتها المعتمدة.",
          "Returns or exchanges require their approved permissions."
        )
      );
      return;
    }
    if (sale.status === "voided" || !canReturnSaleItem(item)) return;
    if (sale.items && sale.items.length > 1) {
      setShowReturnExchangeInInvoice(true);
      setInvoiceEntry(sale);
      playPageFlipOpenSound();
      return;
    }
    setReturnExchangeData({ sale, itemIndex, item });
  };

  const isDateFilterActive = dateRange.from || dateRange.to;
  const hasActiveSalesFilters = Boolean(
    searchQuery || saleTypeFilter !== "all" || dateRange.from || dateRange.to
  );

  // Context is always a real invoice from the visible, filtered server page.
  const reviewedEntry =
    filteredEntries.find(entry => entry.id === reviewedId) ||
    filteredEntries[0] ||
    null;
  const reviewSale = reviewedEntry as
    (SalesEntry & { saleType?: string; paymentMethod?: string }) | null;
  const reviewPayment = reviewedEntry ? salePaymentDisplay1221(reviewedEntry, locale ?? language) : null;
  const saleTypeLabel = (value?: string) =>
    locale === "ckb" && reviewPayment ? reviewPayment.saleType :
    ({
      cash: text("بيع مسدد بالكامل", "Fully paid sale"),
      credit: text("بالأجل", "Credit sale"),
      partial: text("جزئي", "Partial"),
      installment: text("أقساط", "Installments"),
      delivery: text("توصيل", "Delivery"),
    })[value || ""] ||
    value ||
    text("غير محدد", "Not specified");

  if (isLoading && !registerHasLoaded.current && !salesDateInvalid && !isError && registerView === "active") {
    return (
      <div
        data-launcher-page-pending
        data-milon-page="Home"
        className="contents"
        lang={displayLocale ?? language}
        dir={language === "ar" ? "rtl" : "ltr"}
      >
      <CounterPage
        page="sales"
        className="pearl-sales workspace-v7 milon-v8-page"
      >
        <PageSkeleton stats={4} rows={8} columns={6} />
      </CounterPage>
      </div>
    );
  }

  return (
    <div
      data-milon-page="Home"
      className="contents"
      lang={displayLocale ?? language}
      dir={language === "ar" ? "rtl" : "ltr"}
    >
    <CounterPage
      page="sales"
      className="pearl-sales workspace-v7 milon-v8-page"
    >
      {!targetId && <>
      <CounterPageHeader
        className="milon-v8-title"
        icon={ShoppingBag}
        title={text("المبيعات", "Sales")}
        actions={
          <>
            {canAddSale && (
              <Button asChild className="pearl-sales-primary">
                <Link href="/new-sale">
                  <PlusCircle aria-hidden="true" />
                  {text("بيع جديد", "New sale")}
                </Link>
              </Button>
            )}
            {registerView === "active" && (
              <>
                <Button
                  onClick={() => setShowDateFilter(!showDateFilter)}
                  variant="outline"
                  aria-expanded={showDateFilter}
                  aria-controls="pearl-sales-date-filter"
                  className={`counter-action-secondary pearl-sales-filter-toggle ${isDateFilterActive ? "is-active" : ""}`}
                >
                  <Filter className="h-5 w-5" aria-hidden="true" />
                  <span>{text("فلتر التاريخ", "Date filter")}</span>
                  {isDateFilterActive && (
                    <span
                      className="pearl-sales-filter-indicator"
                      aria-hidden="true"
                    />
                  )}
                </Button>

                {canOpenSalesReport && (
                  <Button asChild variant="outline" className="counter-action-secondary h-12 px-4">
                    <Link href="/reports?tab=sales" data-report-link="sales">
                      <BarChart3 className="h-5 w-5" aria-hidden="true" />
                      <span>{text("عرض التقرير", "View report")}</span>
                    </Link>
                  </Button>
                )}
              </>
            )}
          </>
        }
      />

      {/* Date Filter */}
      {registerView === "active" && showDateFilter && (
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={reduceMotion ? undefined : { opacity: 0, height: 0 }}
          transition={reduceMotion ? { duration: 0 } : undefined}
          className="counter-panel milon-v8-panel mb-4 overflow-hidden"
          id="pearl-sales-date-filter"
        >
          <DateRangeFilter
            fromDate={dateRange.from || ""}
            toDate={dateRange.to || ""}
            onFromDateChange={date =>
              setDateRange(prev => ({ ...prev, from: date || null }))
            }
            onToDateChange={date =>
              setDateRange(prev => ({ ...prev, to: date || null }))
            }
            onClear={() => setDateRange({ from: null, to: null })}
          />
        </motion.div>
      )}

      {registerView === "active" && isFetching && !isError && (
        <p className="workspace-v7-refresh" role="status">
          {text(
            "جارٍ تحديث السجل. البحث والفلاتر محفوظان، وتظهر المبالغ بعد اكتمال القراءة.",
             "Updating the register. Search and filters are preserved; amounts appear when the read completes."
           )}
         </p>
       )}
       {registerView === "active" && !salesDateInvalid && !isError && !isFetching && summary && <SalesRegisterSummary1218 summary={summary} />}

       </>}
       {targetId && !reviewedEntry && <p role="status">{isFetching ? text("جارٍ التحميل…", "Loading…") : text("الفاتورة غير متاحة", "Invoice unavailable")}</p>}
       <div
         style={targetId ? { display: "block" } : undefined}
         className={`pearl-sales-registry-layout ${registerView === "active" && !isError && !isFetching && reviewedEntry ? "has-review" : ""}`}
      >
        {/* Active register and immutable cancelled-invoice archive */}
        {!targetId && <section
          className="counter-panel pearl-sales-registry milon-v8-panel"
          aria-labelledby="pearl-sales-registry-title"
        >
          <div className="counter-panel-body">
            <div className="pearl-sales-registry-heading">
              <div>
                <h2 id="pearl-sales-registry-title">
                  {text("سجل الفواتير", "Invoice registry")}
                </h2>
              </div>
              <div
                className="pearl-sales-register-switch"
                role="group"
                aria-label={text("نوع سجل الفواتير", "Invoice registry type")}
              >
                <button
                  type="button"
                  aria-pressed={registerView === "active"}
                  onClick={() => setRegisterView("active")}
                  className="pearl-sales-register-tab"
                >
                  <ListOrdered className="h-4 w-4" aria-hidden="true" />
                  {text("النشطة", "Active")}
                </button>
                <button
                  type="button"
                  aria-pressed={registerView === "voided"}
                  onClick={() => setRegisterView("voided")}
                  className="pearl-sales-register-tab"
                >
                  <Archive className="h-4 w-4" aria-hidden="true" />
                  {text("الملغاة", "Cancelled archive")}
                </button>
              </div>
            </div>

            {registerView === "active" ? (
              <>
                {/* Search Bar */}
                <p className="pearl-sales-scope" role="status">
                  <FileText aria-hidden="true" />
                  {registerCopy(
                    "البحث والفلاتر والترتيب تشمل كل الفواتير النشطة قبل تقسيم الصفحات. الملخص لجميع النتائج المطابقة.",
                    "Search, filters and sorting cover all active invoices before pagination. The summary covers all matches.",
                    "گەڕان، پاڵاوتن و ڕیزکردن هەموو پسوڵە چالاکەکان دەگرێتەوە پێش دابەشکردنی لاپەڕەکان. پوختەکە بۆ هەموو ئەنجامە گونجاوەکانە."
                  )}
                </p>
                <CounterToolbar
                  className="pearl-sales-filters"
                  label={text(
                    "أدوات سجل الفواتير النشطة",
                    "Active invoice registry tools"
                  )}
                >
                  <div className="pearl-sales-search">
                    <Search aria-hidden="true" />
                    <Input
                      type="text"
                      maxLength={120}
                      aria-label={registerCopy(
                        "بحث في جميع الفواتير النشطة",
                        "Search all active invoices",
                        "گەڕان لە هەموو پسوڵە چالاکەکان"
                      )}
                      title={salesHint}
                      placeholder={compactSearch ? registerCopy("فاتورة، هاتف، منتج أو IMEI", "Invoice, phone, item or IMEI", "پسوڵە، تەلەفۆن، کاڵا یان IMEI") : salesHint}
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                    />
                  </div>
                  <select
                    aria-label={registerCopy(
                      "نوع البيع في جميع الفواتير النشطة",
                      "Sale type across all active invoices",
                      "جۆری فرۆشتن لە هەموو پسوڵە چالاکەکان"
                    )}
                    value={saleTypeFilter}
                    onChange={e => setSaleTypeFilter(e.target.value as SalesRegisterSaleType1218)}
                    className="pearl-sales-type-filter"
                  >
                    <option value="all">
                      {text("كل الأنواع", "All sale types")}
                    </option>
                    <option value="cash">{registerCopy("مسدد بالكامل", "Fully paid", "بە تەواوی دراو")}</option>
                    <option value="credit">{text("بالأجل", "Credit")}</option>
                    <option value="partial">{text("جزئي", "Partial")}</option>
                    <option value="installment">
                      {text("أقساط", "Installments")}
                    </option>
                    <option value="delivery">
                      {text("توصيل", "Delivery")}
                    </option>
                  </select>
                  <select
                    aria-label={registerCopy("ترتيب جميع الفواتير", "Sort all invoices", "ڕیزکردنی هەموو پسوڵەکان")}
                    value={sortBy}
                    onChange={e => setSortBy(e.target.value as SalesRegisterSortField1218)}
                    className="pearl-sales-type-filter"
                  >
                    <option value="createdAt">{registerCopy("وقت التسجيل", "Recorded time", "کاتی تۆمارکردن")}</option>
                    <option value="saleDate">{text("تاريخ البيع", "Sale date")}</option>
                    <option value="invoiceNumber">{text("رقم الفاتورة", "Invoice number")}</option>
                    <option value="customerName">{text("الزبون", "Customer")}</option>
                    <option value="sellerName">{text("البائع", "Seller")}</option>
                    <option value="totalPriceDinar">{registerCopy("قيمة الفاتورة", "Invoice value", "بەهای پسوڵە")}</option>
                  </select>
                  <select
                    aria-label={registerCopy("اتجاه ترتيب الفواتير", "Invoice sort direction", "ئاڕاستەی ڕیزکردنی پسوڵەکان")}
                    value={sortDirection}
                    onChange={e => setSortDirection(e.target.value as "asc" | "desc")}
                    className="pearl-sales-type-filter"
                  >
                    <option value="desc">{registerCopy("تنازلي", "Descending", "دابەزین")}</option>
                    <option value="asc">{registerCopy("تصاعدي", "Ascending", "بەرەو سەرەوە")}</option>
                  </select>
                </CounterToolbar>

                {/* Bulk Actions */}
                {!isError &&
                  !isFetching &&
                  canDeleteSale &&
                  selectedIds.length > 0 && (
                    <div className="counter-summary pearl-sales-bulk-actions">
                      <span>
                        {text(
                          uiCopy`تم تحديد ${selectedIds.length} فاتورة`,
                          `${selectedIds.length} invoices selected`
                        )}
                      </span>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="ghost"
                          onClick={() => setSelectedIds([])}
                          className="counter-action-secondary h-11 px-4 text-[0.9375rem]"
                        >
                          {text("إلغاء التحديد", "Clear selection")}
                        </Button>
                        <SaleVoidDialog
                          invoiceCount={selectedIds.length}
                          onConfirm={handleBulkDelete}
                          trigger={
                            <Button
                              variant="destructive"
                              className="pearl-sales-danger-action"
                            >
                              {text("إلغاء المحدد", "Void selected")}
                            </Button>
                          }
                        />
                      </div>
                    </div>
                  )}

                {/* Sales Table */}
                <div className="counter-table-wrap" aria-busy={isFetching}>
                  {salesDateInvalid ? (
                    <p role="alert" className="pearl-sales-empty">
                      {registerCopy("تاريخ النهاية يجب ألا يسبق تاريخ البداية", "End date must not precede start date", "بەرواری کۆتایی نابێت پێش بەرواری دەستپێک بێت")}
                    </p>
                  ) : isError ? (
                    <div
                      className="pearl-sales-empty milon-v8-state"
                      role="alert"
                    >
                      <h3>
                        {text(
                          "تعذر تحميل سجل المبيعات",
                          "Unable to load the sales registry"
                        )}
                      </h3>
                      <p>
                        {error?.message ||
                          text(
                            "تحقق من الاتصال ثم أعد المحاولة.",
                            "Check your connection and try again."
                          )}
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        className="counter-action-secondary"
                        onClick={() => void refetch()}
                      >
                        {text("إعادة المحاولة", "Retry")}
                      </Button>
                    </div>
                  ) : !isFetching && filteredEntries.length === 0 && hasActiveSalesFilters ? (
                    <div className="pearl-sales-empty" role="status">
                      <h3>{text("لا توجد نتائج مطابقة", "No matching invoices")}</h3>
                      <p>{registerCopy("لا توجد فواتير نشطة مطابقة في السجل الكامل. جرّب تغيير البحث أو نوع البيع أو التاريخ.", "No active invoices match across the full register. Try changing the search, sale type or date.", "لە تەواوی تۆمارەکەدا پسوڵەی چالاکی گونجاو نییە. گەڕان، جۆری فرۆشتن یان بەروار بگۆڕە.")}</p>
                      <Button type="button" variant="outline" className="counter-action-secondary" onClick={resetSalesFilters}>
                        {text("مسح الفلاتر", "Clear filters")}
                      </Button>
                    </div>
                  ) : (
                    <SalesTable
                      entries={filteredEntries}
                      onEdit={handleEditEntry}
                      onDelete={handleDeleteEntry}
                      onPrintInvoice={entry => {
                        setShowReturnExchangeInInvoice(false);
                        setInvoiceEntry(entry);
                        playPageFlipOpenSound();
                      }}
                      onEditItem={handleEditItem}
                      onDeleteItem={handleDeleteItem}
                      onReturnExchange={handleReturnExchange}
                      canEditSale={canEditSale}
                      canDeleteSale={canDeleteSale}
                      canReturnOrExchange={canReturnOrExchange}
                      selectedIds={canDeleteSale ? selectedIds : []}
                      onSelectionChange={
                        canDeleteSale ? setSelectedIds : undefined
                      }
                      isLoading={isFetching}
                      hasActiveFilters={hasActiveSalesFilters}
                      onResetFilters={resetSalesFilters}
                      reviewedId={reviewedEntry?.id}
                      onReview={entry => setReviewedId(entry.id)}
                      hideSearch
                    />
                  )}
                </div>

                {!salesDateInvalid && !isFetching && !isError && pagination && pagination.total > 0 && (
                  <div
                    className="pearl-sales-pagination"
                    aria-label={text(
                      "تنقل صفحات سجل المبيعات النشطة",
                      "Active sales registry pagination"
                    )}
                  >
                    <div>
                      <p>
                        {registerCopy(
                          uiCopy`صفحة ${pagination.page} من ${pagination.totalPages} — الفواتير ${(pagination.page - 1) * pagination.limit + 1}–${Math.min(pagination.page * pagination.limit, pagination.total)} من ${pagination.total} فاتورة مطابقة.`,
                          `Page ${pagination.page} of ${pagination.totalPages} — invoices ${(pagination.page - 1) * pagination.limit + 1}–${Math.min(pagination.page * pagination.limit, pagination.total)} of ${pagination.total} matching invoices.`,
                          `لاپەڕەی ${pagination.page} لە ${pagination.totalPages} — پسوڵەکانی ${(pagination.page - 1) * pagination.limit + 1}–${Math.min(pagination.page * pagination.limit, pagination.total)} لە ${pagination.total} پسوڵەی گونجاو.`
                        )}
                      </p>
                      <p>
                        {registerCopy(
                          uiCopy`المعروض في هذه الصفحة: ${filteredEntries.length} فاتورة مطابقة.`,
                          `Shown on this page: ${filteredEntries.length} matching invoices.`,
                          `لە ئەم لاپەڕەیە: ${filteredEntries.length} پسوڵەی گونجاو.`
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="counter-action-secondary min-h-11"
                        onClick={() => setSalesPage(pagination.page - 1)}
                        disabled={!pagination.hasPrev || isFetching}
                      >
                        {text("السابق", "Previous")}
                      </Button>
                      <span
                        className="counter-num min-w-20 text-center text-sm font-extrabold text-foreground"
                        aria-live="polite"
                      >
                        {pagination.page} / {pagination.totalPages}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="counter-action-secondary min-h-11"
                        onClick={() => setSalesPage(pagination.page + 1)}
                        disabled={!pagination.hasNext || isFetching}
                      >
                        {text("التالي", "Next")}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-4">
                <CounterToolbar
                  className="pearl-sales-archive-filters"
                  label={text(
                    "فلاتر أرشيف الفواتير الملغاة",
                    "Cancelled invoice archive filters"
                  )}
                >
                  <div className="pearl-sales-archive-filter-grid">
                    <div className="pearl-sales-search">
                      <Search aria-hidden="true" />
                      <Input
                        value={archiveSearch}
                        onChange={event => {
                          setArchiveSearch(event.target.value);
                          setArchivePage(1);
                        }}
                        title={archiveHint}
                        placeholder={compactSearch ? text("بحث في الفواتير الملغاة", "Find cancelled invoice") : archiveHint}
                        aria-label={text(
                          "بحث في أرشيف الفواتير الملغاة",
                          "Search cancelled invoice archive"
                        )}
                      />
                    </div>
                    <select
                      value={archiveReason}
                      onChange={event => {
                        setArchiveReason(event.target.value);
                        setArchivePage(1);
                      }}
                      className="pearl-sales-archive-select"
                      aria-label={text(
                        "تصفية حسب سبب الإلغاء",
                        "Filter by cancellation reason"
                      )}
                    >
                      <option value="">
                        {text("كل أسباب الإلغاء", "All cancellation reasons")}
                      </option>
                      {archiveReasonOptions.map(reason => (
                        <option key={reason} value={reason}>
                          {reason}
                        </option>
                      ))}
                    </select>
                    <select
                      value={archiveEmployee}
                      onChange={event => {
                        setArchiveEmployee(event.target.value);
                        setArchivePage(1);
                      }}
                      className="pearl-sales-archive-select"
                      aria-label={text(
                        "تصفية حسب موظف الإلغاء",
                        "Filter by cancelling employee"
                      )}
                    >
                      <option value="">
                        {text("كل الموظفين", "All employees")}
                      </option>
                      {(archiveQuery.data?.facets.cancellers || []).map(
                        employee => (
                          <option key={employee.id} value={employee.id}>
                            {employee.name}
                          </option>
                        )
                      )}
                    </select>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!archiveHasFilters}
                      onClick={resetArchiveFilters}
                      className="counter-action-secondary h-11"
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      {text("مسح الفلاتر", "Clear filters")}
                    </Button>
                  </div>
                  <div className="pearl-sales-archive-dates">
                    <label>
                      {text("من تاريخ الإلغاء", "Cancellation date from")}
                      <Input
                        type="date"
                        value={archiveDateFrom}
                        onChange={event => {
                          setArchiveDateFrom(event.target.value);
                          setArchivePage(1);
                        }}
                        className="h-12 text-base"
                        dir="ltr"
                        aria-invalid={archiveDateInvalid}
                        aria-describedby={
                          archiveDateInvalid
                            ? "milon-home-archive-date-error"
                            : undefined
                        }
                      />
                    </label>
                    <label>
                      {text("إلى تاريخ الإلغاء", "Cancellation date to")}
                      <Input
                        type="date"
                        value={archiveDateTo}
                        onChange={event => {
                          setArchiveDateTo(event.target.value);
                          setArchivePage(1);
                        }}
                        className="h-12 text-base"
                        dir="ltr"
                        aria-invalid={archiveDateInvalid}
                        aria-describedby={
                          archiveDateInvalid
                            ? "milon-home-archive-date-error"
                            : undefined
                        }
                      />
                    </label>
                  </div>
                  {archiveDateInvalid && (
                    <p
                      id="milon-home-archive-date-error"
                      className="pearl-sales-loss milon-v8-status--danger"
                      role="alert"
                    >
                      {text(
                        "تاريخ النهاية يجب ألا يسبق تاريخ البداية.",
                        "The end date cannot precede the start date."
                      )}
                    </p>
                  )}
                </CounterToolbar>

                {archiveDateInvalid ? (
                  <div className="pearl-sales-empty is-error" role="alert">
                    <h3>
                      {text(
                        "راجع نطاق تاريخ الإلغاء",
                        "Review the cancellation date range"
                      )}
                    </h3>
                    <p>
                      {text(
                        "اختر تاريخ نهاية يساوي تاريخ البداية أو يأتي بعده لعرض الأرشيف.",
                        "Choose an end date on or after the start date to show the archive."
                      )}
                    </p>
                  </div>
                ) : (
                  <VoidedSalesArchive
                    items={archiveQuery.data?.items || []}
                    isLoading={
                      archiveQuery.isLoading ||
                      (archiveQuery.isFetching && !archiveQuery.isError)
                    }
                    isError={archiveQuery.isError}
                    hasActiveFilters={archiveHasFilters}
                    page={archiveQuery.data?.pagination.page || archivePage}
                    totalPages={archiveQuery.data?.pagination.totalPages || 0}
                    total={archiveQuery.data?.pagination.total || 0}
                    onRetry={() => void archiveQuery.refetch()}
                    onResetFilters={resetArchiveFilters}
                    onPageChange={setArchivePage}
                  />
                )}
              </div>
            )}
          </div>
        </section>}

        {registerView === "active" &&
          !isError &&
          !isFetching &&
          reviewedEntry && (
            <aside
              style={targetId ? { position: "static", width: "100%", maxHeight: "none" } : undefined}
              className="pearl-sales-review milon-v8-panel"
              aria-labelledby="pearl-sales-review-title"
            >
              <header>
                <h2 id="pearl-sales-review-title">
                  {text("مراجعة الفاتورة", "Invoice review")}
                </h2>
                <span>
                  {text("سياق الفاتورة المحددة", "Selected invoice context")}
                </span>
              </header>
              <div className="pearl-sales-review-identity">
                <span className="pearl-sales-tag">
                  {text("الفاتورة المحددة", "Selected invoice")}
                </span>
                <bdi dir="ltr">
                  {reviewedEntry.invoiceNumber || reviewedEntry.id}
                </bdi>
                <h3>{reviewedEntry.customerName}</h3>
                <p>
                  {reviewedEntry.sellerName} ·{" "}
                  <bdi dir="ltr">{reviewedEntry.saleDate}</bdi>
                </p>
                <div className="pearl-sales-review-tags">
                  <span className="pearl-sales-tag">
                    {saleTypeLabel(reviewSale?.saleType)}
                  </span>
                  {reviewPayment && (
                    <span className="pearl-sales-tag">
                      {reviewPayment.paymentLabel}
                    </span>
                  )}
                  {reviewPayment?.recordedMethod && <small>{reviewPayment.recordedMethod}</small>}
                </div>
              </div>
              <ul className="pearl-sales-review-items">
                {reviewedEntry.items?.length ? (
                  reviewedEntry.items.map((item, index) => (
                    <li key={item.id || `${item.inventoryId}-${index}`}>
                      <div>
                        <strong>{item.name || item.model || "—"}</strong>
                        <span>
                          {text("الكمية", "Quantity")}:{" "}
                          <bdi dir="ltr">{item.quantity || 1}</bdi>
                          {item.status === "returned" && (
                            <span className="pearl-sales-tag is-warning">
                              {text("مرتجع", "Returned")}
                            </span>
                          )}
                        </span>
                        {(item.color || item.imei) && (
                          <small>
                            {item.color}{" "}
                            {item.imei && <bdi dir="ltr">{item.imei}</bdi>}
                          </small>
                        )}
                      </div>
                      <bdi dir="ltr">
                        {item.priceDinar.toLocaleString("en-US")} IQD
                      </bdi>
                    </li>
                  ))
                ) : (
                  <li>
                    <div>
                      <strong>{reviewedEntry.item}</strong>
                      <small>
                        {reviewedEntry.color}{" "}
                        <bdi dir="ltr">{reviewedEntry.imei}</bdi>
                      </small>
                    </div>
                    <bdi dir="ltr">
                      {reviewedEntry.priceDinar.toLocaleString("en-US")} IQD
                    </bdi>
                  </li>
                )}
              </ul>
              <p className="pearl-sales-review-note">
                {text(
                  "أسعار العناصر كما في السجل؛ الصافي أدناه هو مبلغ الفاتورة المحفوظ.",
                  "Item prices are as recorded; the net below is the stored invoice amount."
                )}
              </p>
              <dl className="pearl-sales-review-totals">
                {reviewedEntry.discountAmount != null &&
                  reviewedEntry.discountAmount > 0 && (
                    <div>
                      <dt>{text("الخصم المسجل", "Recorded discount")}</dt>
                      <dd>
                        <bdi dir="ltr">
                          −
                          {reviewedEntry.discountAmount.toLocaleString(
                            "en-US"
                          )}{" "}
                          IQD
                        </bdi>
                      </dd>
                    </div>
                  )}
                <div className="is-net">
                  <dt>{text("صافي الفاتورة", "Invoice net")}</dt>
                  <dd>
                    <bdi dir="ltr">
                      {reviewedEntry.priceDinar.toLocaleString("en-US")} IQD
                    </bdi>
                  </dd>
                </div>
                {reviewPayment && <div>
                  <dt>{reviewPayment.paidLabel}</dt>
                  <dd><bdi dir="ltr">{reviewPayment.paidText}</bdi></dd>
                </div>}
                {reviewPayment?.debtText != null ? <>
                  <div>
                    <dt>{reviewPayment.debtLabel}</dt>
                    <dd><bdi dir="ltr">{reviewPayment.debtText}</bdi></dd>
                  </div>
                </> : null}
              </dl>
              {reviewPayment?.note ? <p className="pearl-sales-review-note">{locale === "ckb" || (reviewedEntry.saleType !== "credit" && reviewedEntry.saleType !== "partial") ? reviewPayment.note : text("صافي المسجل هو أثر الفاتورة على حساب الدين مع تعديلات الإرجاع والتبديل، وليس رصيد الحساب الحالي بعد التحصيل. التحصيلات اللاحقة في كشف حساب الزبون.", "Net invoice debt charge includes invoice-linked return and exchange adjustments, not the account’s current balance after collections. Later collections appear in the customer account statement.")}</p> : null}
              <Button
                className="pearl-sales-primary"
                onClick={() => {
                  setShowReturnExchangeInInvoice(false);
                  setInvoiceEntry(reviewedEntry);
                  playPageFlipOpenSound();
                }}
              >
                <FileText aria-hidden="true" />
                {text("مراجعة وطباعة الفاتورة", "Review and print invoice")}
              </Button>
              <p className="pearl-sales-review-note">
                {text(
                  "المراجعة والطباعة لا تسجلان تحصيلاً أو تسوية. إلغاء الفاتورة إجراء منفصل للمخول فقط مع سبب وتأكيد.",
                  "Review and printing do not collect or settle funds. Voiding is a separate permitted action with a reason and confirmation."
                )}
              </p>
            </aside>
          )}
      </div>

      <ModalPortal>
        {/* Modals */}
        <EditSalesForm
          entry={editingEntry}
          onSave={async (id, data) => {
            if (!canEditSale) {
              const message = text(
                "لا تملك صلاحية تعديل المبيعات.",
                "You do not have permission to edit sales."
              );
              toast.error(message);
              throw new Error(message);
            }
            await updateEntryAsync(id, data);
            setEditingEntry(null);
            toast.success(
              text("تم تحديث البيع بنجاح", "Sale updated successfully")
            );
          }}
          isOpen={!!editingEntry}
          onClose={() => {
            setEditingEntry(null);
            playPageFlipCloseSound();
          }}
        />

        <InvoiceModal
          entry={invoiceEntry}
          isOpen={!!invoiceEntry}
          onClose={() => {
            setInvoiceEntry(null);
            setShowReturnExchangeInInvoice(false);
            playPageFlipCloseSound();
          }}
          showReturnExchange={showReturnExchangeInInvoice}
          onUpdatePhone={
            canEditSale
              ? (entryId, phone) => {
                  if (!canEditSale) {
                    toast.error(
                      text(
                        "لا تملك صلاحية تعديل المبيعات.",
                        "You do not have permission to edit sales."
                      )
                    );
                    return;
                  }
                  updateEntry(entryId, { customerPhone: phone });
                  if (invoiceEntry && invoiceEntry.id === entryId) {
                    setInvoiceEntry({
                      ...invoiceEntry,
                      customerPhone: phone,
                    });
                  }
                }
              : undefined
          }
          onReturnExchange={
            canReturnOrExchange
              ? (sale, itemIndex, item) => {
                  if (!canReturnOrExchange) {
                    toast.error(
                      text(
                        "تتطلب عملية الإرجاع أو التبديل صلاحياتها المعتمدة.",
                        "Returns or exchanges require their approved permissions."
                      )
                    );
                    return;
                  }
                  if (sale.status === "voided" || !canReturnSaleItem(item)) return;
                  setReturnInvoiceContext(sale.items && sale.items.length > 1 ? sale : null);
                  setInvoiceEntry(null);
                  setReturnExchangeData({ sale, itemIndex, item });
                }
              : undefined
          }
        />

        <ItemEditModal
          isOpen={!!editingItem}
          onClose={() => setEditingItem(null)}
          item={editingItem?.item || null}
          onSave={async itemData => {
            if (!editingItem) return;
            if (!canEditSale) {
              toast.error(
                text(
                  "لا تملك صلاحية تعديل المبيعات.",
                  "You do not have permission to edit sales."
                )
              );
              return;
            }
            await updateItem(
              editingItem.saleId,
              editingItem.itemIndex,
              itemData
            );
            toast.success(text("تم تحديث الجهاز بنجاح", "Device updated successfully"));
          }}
        />

        <ReturnExchangeModal
          isOpen={!!returnExchangeData}
          onClose={() => { setReturnExchangeData(null); setReturnInvoiceContext(null); }}
          onBackToItems={returnInvoiceContext ? () => {
            setInvoiceEntry(returnInvoiceContext);
            setShowReturnExchangeInInvoice(true);
            setReturnExchangeData(null);
            setReturnInvoiceContext(null);
          } : undefined}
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
              invoiceId: spinWheelData.invoiceId,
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
                customerName: postSaleNotif.customerName,
                invoiceId: postSaleNotif.invoiceId,
                invoiceTotal: postSaleNotif.invoiceTotal,
              });
            }
            setPostSaleNotif(null);
          }}
        />
      </ModalPortal>
    </CounterPage>
    </div>
  );
}
