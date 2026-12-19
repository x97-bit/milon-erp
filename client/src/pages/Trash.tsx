import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import { useState } from "react";
import {
  Trash2, RotateCcw, AlertTriangle, Package, Wrench, ShoppingBag,
  Clock, Search, Filter, X, RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { TableSkeleton } from "@/components/TableSkeleton";
import { trpc } from "@/lib/trpc";
import {
  CounterPage, CounterPageHeader, CounterPanel, CounterToolbar,
} from "@/components/counter/CounterPage";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

export default function Trash() {
  const uiCopy = useDisplayCopy();
  const displayLocale = useDisplayLocale();
  const { language, isRtl, text } = useWorkspaceLanguage();
  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState<string>("all");
  const [isRestoring, setIsRestoring] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [emptyOpen, setEmptyOpen] = useState(false);
  const [operationError, setOperationError] = useState<string | null>(null);
  const utils = trpc.useUtils();

  // Query inputs and retry policy are unchanged. State is presentation-only.
  const {
    data: trashItems, isLoading, isError, isFetching, refetch,
  } = trpc.trash.list.useQuery(undefined, { retry: 1 });
  const {
    data: stats, isLoading: statsLoading, isError: statsError,
    isFetching: statsFetching, refetch: refetchStats,
  } = trpc.trash.stats.useQuery(undefined, { retry: 1 });

  const reportError = (message: string) => {
    setOperationError(message);
    toast.error(message);
  };

  const restoreMutation = trpc.trash.restore.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        toast.success(text("تم استعادة العنصر بنجاح", "Item restored successfully"));
        utils.trash.list.invalidate();
        utils.trash.stats.invalidate();
        if (data.itemType === "supplier_purchase") {
          void utils.supplierPurchases.invalidate();
          void utils.inventory.invalidate();
          void utils.inventoryMovements.invalidate();
          void utils.suppliers.invalidate();
          void utils.supplierPayments.accountStatement.invalidate();
          void utils.accounting.invalidate();
          void utils.reports.invalidate();
        }
      } else {
        reportError(data.message || text("فشل في استعادة العنصر", "Could not restore the item"));
      }
    },
    onError: err => reportError(err.data?.code && err.data.code !== "INTERNAL_SERVER_ERROR" ? err.message : text("حدث خطأ أثناء الاستعادة", "An error occurred while restoring the item")),
    onSettled: () => setIsRestoring(null),
  });

  const permanentDeleteMutation = trpc.trash.permanentDelete.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        toast.success(text("تم حذف العنصر نهائياً", "Item permanently deleted"));
        setDeleteTarget(null);
        utils.trash.list.invalidate();
        utils.trash.stats.invalidate();
      } else {
        reportError(text("فشل في حذف العنصر", "Could not delete the item"));
      }
    },
    onError: () => reportError(text("حدث خطأ أثناء الحذف", "An error occurred while deleting the item")),
    onSettled: () => setIsDeleting(null),
  });

  const emptyAllMutation = trpc.trash.emptyAll.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        toast.success(text("تم إفراغ سلة المحذوفات", "Trash emptied"));
        setEmptyOpen(false);
        utils.trash.list.invalidate();
        utils.trash.stats.invalidate();
      } else {
        reportError(text("فشل في إفراغ السلة", "Could not empty the trash"));
      }
    },
    onError: () => reportError(text("حدث خطأ أثناء الإفراغ", "An error occurred while emptying the trash")),
  });

  const items: any[] = Array.isArray(trashItems) ? trashItems : [];
  const listReady = Array.isArray(trashItems) && !isError && !isLoading;
  const operationPending = isRestoring !== null || isDeleting !== null || emptyAllMutation.isPending;
  const canAct = listReady && !isFetching && !operationPending;
  const hasFilters = Boolean(searchQuery) || filterType !== "all";

  const handleRestore = (trashId: string) => {
    if (!canAct) return;
    setOperationError(null);
    setIsRestoring(trashId);
    restoreMutation.mutate({ trashId, userId: "" });
  };
  const handlePermanentDelete = (trashId: string) => {
    if (!canAct) return;
    setOperationError(null);
    setIsDeleting(trashId);
    permanentDeleteMutation.mutate(trashId);
  };
  const handleEmptyAll = () => {
    if (!canAct) return;
    setOperationError(null);
    emptyAllMutation.mutate(undefined as any);
  };

  // Existing filter domain, matching and values are preserved.
  const filteredItems = items.filter((item: any) => {
    if (filterType !== "all" && item.itemType !== filterType) return false;
    if (searchQuery) {
      const searchLower = searchQuery.toLowerCase();
      const itemData = item.itemData;
      const searchableText = [
        itemData?.model, itemData?.color, itemData?.imei,
        itemData?.name, itemData?.description,
      ].filter(Boolean).join(" ").toLowerCase();
      return searchableText.includes(searchLower);
    }
    return true;
  });

  const getItemTypeInfo = (type: string) => {
    switch (type) {
      case "inventory":
        return { label: text("مخزون", "Inventory"), icon: Package };
      case "supplier_purchase":
        return { label: text("مشتريات", "Purchases"), icon: ShoppingBag };
      case "maintenance":
        return { label: text("صيانة", "Maintenance"), icon: Wrench };
      default:
        return { label: type, icon: Package };
    }
  };
  const getItemDisplayName = (item: any) => {
    const data = item.itemData;
    if (data?.model) return `${data.model} - ${data.color || ""}`;
    if (data?.name) return data.name;
    if (data?.description) return data.description;
    return item.originalId;
  };
  const renderItemDetails = (item: any) => {
    const data = item.itemData;
    return (
      <div className="flex flex-col gap-1 text-[var(--milon-muted)]">
        {data?.imei && <span>IMEI: <bdi dir="ltr" className="milon-v8-number">{data.imei}</bdi></span>}
        {item.itemType === "supplier_purchase" && ["USD", "IQD"].includes(data?.purchaseCurrency) && data?.priceOriginal != null && Number.isFinite(Number(data.priceOriginal)) && data.quantity > 0 && (
          <bdi dir="ltr" className="milon-v8-number text-[var(--milon-ink)]">{data.quantity} × {data.priceOriginal} = {(Number(data.priceOriginal) * data.quantity).toLocaleString("en-US", { maximumFractionDigits: 2 })} {data.purchaseCurrency}</bdi>
        )}
        {item.itemType !== "supplier_purchase" && data?.priceUSD !== undefined && data?.priceUSD !== null && (
          <bdi dir="ltr" className="milon-v8-number text-[var(--milon-ink)]">{data.priceUSD} USD</bdi>
        )}
        {data?.priceDinar !== undefined && data?.priceDinar !== null && (
          <bdi dir="ltr" className="milon-v8-number text-[var(--milon-ink)]">{Number(data.priceDinar).toLocaleString("en-US")} IQD</bdi>
        )}
      </div>
    );
  };
  const formatDate = (dateString: string | Date) => new Date(dateString).toLocaleDateString(
    displayLocale === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB",
    { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" },
  );
  const getDaysRemaining = (expiresAt: string | Date) => {
    const diffDays = Math.ceil((new Date(expiresAt).getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24));
    return diffDays > 0 ? text(uiCopy`${diffDays} يوم`, `${diffDays} days`) : text("منتهي", "Expired");
  };
  const renderExpiry = (item: any) => (
    <span className="counter-status milon-v8-status--warning">
      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
      {getDaysRemaining(item.expiresAt)}
    </span>
  );
  const statsAvailable = stats !== undefined && !statsLoading && !statsError;
  const totalLabel = statsAvailable ? String(stats.total) : text("غير متاح", "Unavailable");
  const summaryCards = [
    { label: text("الإجمالي", "Total"), value: stats?.total, icon: Trash2 },
    { label: text("المخزون", "Inventory"), value: stats?.inventory, icon: Package },
    { label: text("المشتريات", "Purchases"), value: stats?.purchases, icon: ShoppingBag },
    { label: text("الصيانة", "Maintenance"), value: stats?.maintenance, icon: Wrench },
  ];

  return (
    <div data-milon-page="Trash" data-launcher-page-pending={(!isError && isLoading) || undefined} dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language}>
      <CounterPage page="trash" className="milon-v8-page">
        <CounterPageHeader
          className="milon-v8-title"
          eyebrow={text("سجل الاستعادة", "Recovery register")}
          title={text("سلة المحذوفات", "Trash")}
          subtitle={text("استعادة العناصر المحذوفة خلال 30 يوم", "Restore deleted items within 30 days")}
          icon={Trash2}
          actions={
            <>
              <Button
                variant="outline"
                onClick={() => { utils.trash.list.invalidate(); utils.trash.stats.invalidate(); }}
                className="counter-action-secondary h-11 w-11 px-0"
                aria-label={text("تحديث قائمة المحذوفات", "Refresh trash list")}
                title={text("تحديث القائمة", "Refresh list")}
                disabled={operationPending || isFetching || statsFetching}
              >
                <RefreshCw className={`h-4 w-4 ${isFetching || statsFetching ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
              </Button>
              {items.length > 0 && (
                <AlertDialog open={emptyOpen} onOpenChange={(open) => {
                  if (operationPending) return;
                  setEmptyOpen(open);
                  if (open) setOperationError(null);
                }}>
                  <AlertDialogTrigger asChild>
                    <Button variant="outline" disabled={!canAct}
                      className="min-h-11 border-[var(--milon-danger)] bg-[var(--milon-surface)] text-[var(--milon-danger)] hover:bg-[var(--milon-hover)]">
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      {text("إفراغ السلة بالكامل", "Empty entire trash")}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language} className="bg-[var(--milon-surface)] border-[var(--milon-line)] rounded-2xl">
                    <AlertDialogHeader className="milon-v8-dialog-body">
                      <AlertDialogTitle>{text("تأكيد إفراغ السلة بالكامل", "Confirm emptying the entire trash")}</AlertDialogTitle>
                      <AlertDialogDescription className="space-y-3 text-base text-[var(--milon-muted)]">
                        <span className="block">{text("هل أنت متأكد من حذف جميع العناصر نهائياً؟ لا يمكن التراجع عن هذا الإجراء.", "Are you sure you want to permanently delete all items? This action cannot be undone.")}</span>
                        <span className="block">{text("إجمالي السلة: ", "Trash total: ")}<bdi className="milon-v8-number">{totalLabel}</bdi></span>
                        <span className="block">{text("يشمل الإفراغ السلة بالكامل، بما فيها العناصر خارج البحث أو فلتر النوع الحالي.", "This empties the entire trash, including items outside the current search or type filter.")}</span>
                      </AlertDialogDescription>
                      {operationError && <p role="alert" dir="auto" className="milon-v8-status--danger whitespace-normal break-words">{operationError}</p>}
                    </AlertDialogHeader>
                    <AlertDialogFooter className="milon-v8-dialog-footer gap-2">
                      <AlertDialogCancel disabled={operationPending}>{text("إلغاء", "Cancel")}</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={(event) => { event.preventDefault(); handleEmptyAll(); }}
                        disabled={!canAct}
                        aria-busy={emptyAllMutation.isPending}
                        className="border border-[var(--milon-danger)] bg-[var(--milon-surface)] text-[var(--milon-danger)] hover:bg-[var(--milon-hover)] rounded-xl">
                        {emptyAllMutation.isPending ? text("جارٍ إفراغ السلة…", "Emptying trash…") : text("حذف السلة بالكامل", "Delete entire trash")}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
            </>
          }
        />

        <section className="counter-summary milon-v8-panel grid grid-cols-2 gap-px p-0 md:grid-cols-4"
          aria-label={text("ملخص جميع العناصر المحذوفة، غير متأثر بالفلاتر", "Summary of all deleted items, unaffected by filters")}
          aria-busy={statsLoading || statsFetching}>
          {summaryCards.map(({ label, value, icon: Icon }) => (
            <div key={label} className="flex min-w-0 items-center gap-3 bg-[var(--milon-surface)] p-4">
              <div className="flex h-10 w-10 flex-none items-center justify-center rounded-xl border border-[var(--milon-line)] text-[var(--milon-muted)]">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-[var(--milon-muted)]">{label}</p>
                <p className="counter-num milon-v8-number text-2xl font-extrabold text-[var(--milon-ink)]">{statsAvailable ? value : "—"}</p>
              </div>
            </div>
          ))}
        </section>
        {statsError ? (
          <div role="status" className="milon-v8-state flex flex-wrap items-center gap-3">
            <p>{text("تعذر تحميل ملخص المحذوفات. الأعداد غير متاحة.", "Could not load the trash summary. Counts are unavailable.")}</p>
            <Button variant="outline" onClick={() => refetchStats()} disabled={statsFetching}>{text("إعادة تحميل الملخص", "Reload summary")}</Button>
          </div>
        ) : (statsLoading || !stats) ? (
          <p role="status" className="milon-v8-muted">{text("جارٍ تحميل ملخص المحذوفات…", "Loading trash summary…")}</p>
        ) : statsFetching ? (
          <p role="status" className="milon-v8-muted">{text("جارٍ تحديث الملخص؛ الأعداد من آخر قراءة ناجحة.", "Refreshing summary; counts are from the last successful read.")}</p>
        ) : null}

        <CounterToolbar className="milon-v8-toolbar" label={text("تصفية العناصر المحذوفة", "Filter deleted items")}>
          <div className="relative min-w-0 flex-1 md:max-w-xl">
            <label htmlFor="trash-search" className="sr-only">{text("بحث في المحذوفات", "Search deleted items")}</label>
            <Search className="absolute start-4 top-1/2 w-5 -translate-y-1/2 text-[var(--milon-muted)]" strokeWidth={1.75} aria-hidden="true" />
            <Input id="trash-search" placeholder={text("بحث في المحذوفات...", "Search deleted items…")}
              value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)}
              disabled={operationPending} className="min-h-12 ps-12 pe-4 text-base" dir={isRtl ? "rtl" : "ltr"} />
          </div>
          <Select value={filterType} onValueChange={setFilterType} disabled={operationPending} dir={isRtl ? "rtl" : "ltr"}>
            <SelectTrigger className="min-h-12 w-full text-base md:w-52" aria-label={text("نوع العنصر", "Item type")}>
              <Filter className="h-4 w-4 me-2" aria-hidden="true" />
              <SelectValue placeholder={text("نوع العنصر", "Item type")} />
            </SelectTrigger>
            <SelectContent className="bg-[var(--milon-surface)] border-[var(--milon-line)]" dir={isRtl ? "rtl" : "ltr"}>
              <SelectItem value="all">{text("الكل", "All")}</SelectItem>
              <SelectItem value="inventory">{text("المخزون", "Inventory")}</SelectItem>
              <SelectItem value="supplier_purchase">{text("المشتريات", "Purchases")}</SelectItem>
              <SelectItem value="maintenance">{text("الصيانة", "Maintenance")}</SelectItem>
            </SelectContent>
          </Select>
        </CounterToolbar>

        <CounterPanel className="milon-v8-panel" title={text("العناصر المحذوفة", "Deleted items")}
          actions={<p className="text-sm text-[var(--milon-muted)]">{text("يتم حذف العناصر تلقائياً بعد 30 يوم من تاريخ الحذف", "Items are automatically deleted 30 days after deletion")}</p>}>
          {operationError && !emptyOpen && !deleteTarget && <p role="alert" dir="auto" className="milon-v8-state milon-v8-status--danger">{operationError}</p>}
          <p role="status" aria-live="polite" className="mb-3 text-sm text-[var(--milon-muted)]">
            {operationPending ? (
              isRestoring ? text("جارٍ استعادة العنصر…", "Restoring item…") : isDeleting ? text("جارٍ حذف العنصر…", "Deleting item…") : text("جارٍ إفراغ السلة…", "Emptying trash…")
            ) : isFetching && items.length > 0 ? text("جارٍ التحديث؛ المعروض آخر قراءة ناجحة، والإجراءات تنتظر اكتمال القراءة.", "Refreshing; showing the last successful read. Actions wait for the read to finish.")
              : listReady ? text(uiCopy`المعروض ${filteredItems.length} من ${items.length} عنصر في القائمة المحملة`, `Showing ${filteredItems.length} of ${items.length} loaded items`) : ""}
          </p>
          {isError ? (
            <div role="alert" className="milon-v8-state flex min-h-48 flex-col items-center justify-center gap-3 px-4 py-8 text-center">
              <AlertTriangle className="h-6 w-6 text-[var(--milon-danger)]" aria-hidden="true" />
              <p className="font-bold">{text("تعذر تحميل المحذوفات", "Could not load deleted items")}</p>
              <p className="milon-v8-muted">{text("لا يمكن تأكيد أن السلة فارغة. أعد تحميل القائمة.", "The trash cannot be confirmed empty. Reload the list.")}</p>
              <Button variant="outline" onClick={() => refetch()} disabled={isFetching}>{text("إعادة تحميل القائمة", "Reload list")}</Button>
            </div>
          ) : isLoading || !Array.isArray(trashItems) ? (
            <div aria-busy="true">
              <p role="status" className="sr-only">{text("جارٍ تحميل المحذوفات…", "Loading deleted items…")}</p>
              <TableSkeleton rows={5} columns={6} />
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="milon-v8-state flex min-h-64 flex-col items-center justify-center border border-dashed border-[var(--milon-line)] px-4 py-12 text-center">
              <Trash2 className="h-6 w-6 text-[var(--milon-muted)]" strokeWidth={1.5} aria-hidden="true" />
              <p className="mt-4 text-lg font-extrabold">{hasFilters ? text("لا توجد نتائج مطابقة", "No matching results") : text("سلة المحذوفات فارغة", "Trash is empty")}</p>
              <p className="mt-1 text-base text-[var(--milon-muted)]">{hasFilters ? text("جرّب بحثاً أو نوعاً آخر. هذا لا يعني أن السلة فارغة.", "Try another search or type. This does not mean the trash is empty.") : text("لا توجد عناصر محذوفة", "There are no deleted items")}</p>
              {hasFilters && <Button className="mt-4" variant="outline" disabled={operationPending} onClick={() => { setSearchQuery(""); setFilterType("all"); }}>{text("مسح الفلاتر", "Clear filters")}</Button>}
            </div>
          ) : (
            <>
            <p id="trash-scroll-hint" className="mb-3 text-sm text-[var(--milon-muted)]">
              {text("مرّر أفقياً لعرض بقية التفاصيل وخيار الحذف النهائي. تبقى هوية العنصر واستعادته ظاهرتين.", "Scroll horizontally for more details and permanent deletion. Item identity and Restore stay visible.")}
            </p>
            <div className="counter-table-wrap milon-v8-scroll">
              <Table aria-label={text("العناصر المحذوفة", "Deleted items")} aria-describedby="trash-scroll-hint" dir={isRtl ? "rtl" : "ltr"} className="text-base">
                <TableHeader>
                  <TableRow>
                    <TableHead className="sticky start-0 z-10 w-56 min-w-56 max-w-56 whitespace-normal bg-[var(--milon-surface)] text-start">{text("العنصر والاستعادة", "Item and restore")}</TableHead>
                    <TableHead className="text-start">{text("النوع", "Type")}</TableHead>
                    <TableHead className="hidden text-start md:table-cell">{text("التفاصيل", "Details")}</TableHead>
                    <TableHead className="hidden text-start sm:table-cell">{text("تاريخ الحذف", "Deleted at")}</TableHead>
                    <TableHead className="hidden text-start sm:table-cell">{text("ينتهي خلال", "Expires in")}</TableHead>
                    <TableHead className="text-center">{text("الحذف النهائي", "Permanent deletion")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredItems.map((item: any) => {
                    const typeInfo = getItemTypeInfo(item.itemType);
                    const TypeIcon = typeInfo.icon;
                    const name = getItemDisplayName(item);
                    return (
                      <TableRow key={item.id}>
                        <TableCell className="sticky start-0 z-10 w-56 min-w-56 max-w-56 whitespace-normal bg-[var(--milon-surface)] align-top">
                          <p className="font-bold [overflow-wrap:anywhere]" dir="auto">{name}</p>
                          <p className="mt-1 text-sm text-[var(--milon-muted)] [overflow-wrap:anywhere]">{text("المرجع: ", "Reference: ")}<bdi className="milon-v8-number">{item.originalId}</bdi></p>
                          <Button size="sm" variant="outline" onClick={() => handleRestore(item.id)} disabled={!canAct}
                            aria-label={text(uiCopy`استعادة ${name}، المرجع ${item.originalId}`, `Restore ${name}, reference ${item.originalId}`)} aria-busy={isRestoring === item.id}
                            className="mt-3 min-h-11 w-full whitespace-normal border-[var(--milon-success)] bg-[var(--milon-surface)] text-[var(--milon-success)] hover:bg-[var(--milon-hover)]">
                            {isRestoring === item.id ? <Spinner className="h-4 w-4 shrink-0" aria-hidden="true" /> : <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />}
                            {isRestoring === item.id ? text("جارٍ الاستعادة…", "Restoring…") : text("استعادة", "Restore")}
                          </Button>
                          <div className="mt-2 md:hidden">{renderItemDetails(item)}</div>
                          <div className="mt-2 flex flex-col gap-2 text-sm sm:hidden">
                            <span>{text("تاريخ الحذف: ", "Deleted at: ")}<bdi className="milon-v8-number">{formatDate(item.deletedAt)}</bdi></span>
                            <span>{text("ينتهي خلال: ", "Expires in: ")}{renderExpiry(item)}</span>
                          </div>
                        </TableCell>
                        <TableCell className="align-top">
                          <Badge variant="secondary" className="counter-status milon-v8-status--neutral whitespace-normal">
                            <TypeIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{typeInfo.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="hidden whitespace-normal align-top md:table-cell">{renderItemDetails(item)}</TableCell>
                        <TableCell className="hidden align-top sm:table-cell"><bdi className="milon-v8-number">{formatDate(item.deletedAt)}</bdi></TableCell>
                        <TableCell className="hidden align-top sm:table-cell">{renderExpiry(item)}</TableCell>
                        <TableCell className="align-top">
                          <div className="flex flex-col items-stretch justify-center gap-2 whitespace-nowrap lg:flex-row">
                            <AlertDialog open={deleteTarget === item.id} onOpenChange={(open) => {
                              if (operationPending) return;
                              setDeleteTarget(open ? item.id : null);
                              if (open) setOperationError(null);
                            }}>
                              <AlertDialogTrigger asChild>
                                <Button size="sm" variant="outline" disabled={!canAct} aria-label={text(uiCopy`حذف ${name} نهائياً`, `Permanently delete ${name}`)}
                                  className="min-h-11 border-[var(--milon-danger)] bg-[var(--milon-surface)] text-[var(--milon-danger)] hover:bg-[var(--milon-hover)]">
                                  <X className="h-4 w-4" aria-hidden="true" />{text("حذف نهائي", "Delete permanently")}
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language} className="bg-[var(--milon-surface)] border-[var(--milon-line)] rounded-2xl">
                                <AlertDialogHeader className="milon-v8-dialog-body">
                                  <AlertDialogTitle className="flex items-center gap-2">
                                    <AlertTriangle className="h-5 w-5 shrink-0 text-[var(--milon-danger)]" aria-hidden="true" />{text("تأكيد الحذف النهائي", "Confirm permanent deletion")}
                                  </AlertDialogTitle>
                                  <AlertDialogDescription className="space-y-3 text-base text-[var(--milon-muted)]">
                                    <span className="block">{text("هل أنت متأكد من حذف هذا العنصر نهائياً؟ لا يمكن التراجع عن هذا الإجراء.", "Are you sure you want to permanently delete this item? This action cannot be undone.")}</span>
                                    <span className="block break-words font-bold text-[var(--milon-ink)]" dir="auto">{name}</span>
                                    <span className="block">{typeInfo.label} · {text("المرجع: ", "Reference: ")}<bdi className="milon-v8-number">{item.originalId}</bdi></span>
                                    {item.itemData?.imei && <span className="block">IMEI: <bdi dir="ltr" className="milon-v8-number">{item.itemData.imei}</bdi></span>}
                                  </AlertDialogDescription>
                                  {operationError && <p role="alert" dir="auto" className="milon-v8-status--danger whitespace-normal break-words">{operationError}</p>}
                                </AlertDialogHeader>
                                <AlertDialogFooter className="milon-v8-dialog-footer gap-2">
                                  <AlertDialogCancel disabled={operationPending}>{text("إلغاء", "Cancel")}</AlertDialogCancel>
                                  <AlertDialogAction onClick={(event) => { event.preventDefault(); handlePermanentDelete(item.id); }} disabled={!canAct} aria-busy={isDeleting === item.id}
                                    className="border border-[var(--milon-danger)] bg-[var(--milon-surface)] text-[var(--milon-danger)] hover:bg-[var(--milon-hover)] rounded-xl">
                                    {isDeleting === item.id ? text("جارٍ الحذف…", "Deleting…") : text("حذف نهائي", "Delete permanently")}
                                  </AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            </>
          )}
        </CounterPanel>
      </CounterPage>
    </div>
  );
}
