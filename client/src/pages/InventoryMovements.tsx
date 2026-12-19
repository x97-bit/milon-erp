/**
 * Inventory Movements Log - Track all inventory in/out movements
 */

import { useState, useMemo } from "react";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import { trpc } from "@/lib/trpc";
import {
  ArrowDownCircle,
  ArrowUpCircle,
  RefreshCw,
  Package,
  Calendar,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Link } from "wouter";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-04-inventory.css";

// Movement type labels
const MOVEMENT_TYPE_LABELS: Record<
  string,
  { label: string; color: string; icon: any }
> = {
  in: {
    label: "دخول",
    color:
      "milon-v8-status--success border-[var(--milon-line)] bg-[var(--milon-hover)] text-[var(--milon-success)]",
    icon: ArrowDownCircle,
  },
  out: {
    label: "خروج",
    color:
      "milon-v8-status--danger border-[var(--milon-line)] bg-[var(--milon-hover)] text-[var(--milon-danger)]",
    icon: ArrowUpCircle,
  },
  adjustment: {
    label: "تعديل",
    color:
      "milon-v8-status--neutral border-[var(--milon-line)] bg-[var(--milon-hover)] text-[var(--milon-ink)]",
    icon: RefreshCw,
  },
  maintenance_in: {
    label: "دخول صيانة",
    color:
      "milon-v8-status--warning border-[var(--milon-line)] bg-[var(--milon-hover)] text-[var(--milon-warning)]",
    icon: ArrowDownCircle,
  },
  maintenance_out: {
    label: "خروج صيانة",
    color:
      "milon-v8-status--warning border-[var(--milon-line)] bg-[var(--milon-hover)] text-[var(--milon-warning)]",
    icon: ArrowUpCircle,
  },
};

export default function InventoryMovements() {
  const { text } = useWorkspaceLanguage();
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const {
    data: movements = [],
    isLoading,
    isFetching: movementsRefreshing,
    isError: movementsError,
    refetch: retryMovements,
  } = trpc.inventoryMovements.list.useQuery({
    limit: 100,
    movementType: typeFilter !== "all" ? typeFilter : undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  });

  const {
    data: stats,
    isLoading: statsLoading,
    isFetching: statsRefreshing,
    isError: statsError,
    refetch: retryStats,
  } = trpc.inventoryMovements.stats.useQuery(undefined);

  // Filter by search
  const filteredMovements = useMemo(() => {
    if (!searchQuery) return movements;
    const q = searchQuery.toLowerCase();
    return movements.filter(
      (m: any) =>
        m.productName?.toLowerCase().includes(q) ||
        m.imei?.toLowerCase().includes(q) ||
        m.source?.toLowerCase().includes(q) ||
        m.destination?.toLowerCase().includes(q) ||
        m.performedBy?.toLowerCase().includes(q) ||
        m.notes?.toLowerCase().includes(q)
    );
  }, [movements, searchQuery]);

  return (
    <div data-milon-page="InventoryMovements" className="min-w-0">
      <CounterPage
        page="inventory-movements"
        className="inventory-movements-counter pearl-inventory-movements milon-v8-page"
      >
        <CounterPageHeader
          eyebrow={text("المخزون", "Inventory")}
          title={text("سجل حركات المخزون", "Inventory movement history")}
          subtitle={text(
            "تتبع جميع حركات الدخول والخروج",
            "Track incoming and outgoing movements"
          )}
          icon={Package}
          actions={
            <Button
              variant="outline"
              asChild
              className="counter-action-secondary"
            >
              <Link href="/inventory">{text("المخزون", "Inventory")}</Link>
            </Button>
          }
        />

        {statsError ? (
          <div className="[&_[data-operational-query-state]]:rounded-[12px] [&_[data-operational-query-state]]:border-[var(--counter-line)] [&_[data-operational-query-state]]:bg-[var(--counter-panel)]">
            <OperationalQueryState
              kind="error"
              compact
              title={text(
                "تعذر تحميل مؤشرات الحركات",
                "Could not load movement indicators"
              )}
              description={text(
                "مؤشرات الأسبوع غير متاحة حالياً، ولا يعني ذلك أن الحركة صفر.",
                "Weekly indicators are currently unavailable; this does not mean movements are zero."
              )}
              onRetry={() => {
                void retryStats();
              }}
            />
          </div>
        ) : statsLoading || statsRefreshing ? (
          <div className="[&_[data-operational-query-state]]:rounded-[12px] [&_[data-operational-query-state]]:border-[var(--counter-line)] [&_[data-operational-query-state]]:bg-[var(--counter-panel)]">
            <OperationalQueryState
              kind="loading"
              compact
              title={text(
                "جارٍ تحميل مؤشرات الأسبوع",
                "Loading weekly indicators"
              )}
            />
          </div>
        ) : (
          <section
            aria-label={text(
              "مؤشرات حركة المخزون",
              "Inventory movement indicators"
            )}
            className="grid grid-cols-1 gap-3 sm:grid-cols-2"
          >
            <CounterPanel className="pearl-inventory-movement-stat">
              <div className="flex items-center justify-between gap-6">
                <div>
                  <p className="text-sm font-bold text-[var(--counter-muted)]">
                    {text("دخول (آخر 7 أيام)", "Incoming (last 7 days)")}
                  </p>
                  <p className="counter-num milon-v8-number mt-1 text-[28px] font-extrabold leading-none text-[var(--counter-text)]">
                    {stats?.weeklyIn ?? "—"}
                  </p>
                </div>
                <span className="flex h-11 w-11 shrink-0 items-center justify-center border border-[var(--milon-line)] bg-[var(--milon-hover)] text-[var(--milon-success)]">
                  <ArrowDownCircle
                    className="h-6 w-6"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </span>
              </div>
            </CounterPanel>
            <CounterPanel className="pearl-inventory-movement-stat">
              <div className="flex items-center justify-between gap-6">
                <div>
                  <p className="text-sm font-bold text-[var(--counter-muted)]">
                    {text("خروج (آخر 7 أيام)", "Outgoing (last 7 days)")}
                  </p>
                  <p className="counter-num milon-v8-number mt-1 text-[28px] font-extrabold leading-none text-[var(--counter-text)]">
                    {stats?.weeklyOut ?? "—"}
                  </p>
                </div>
                <span className="flex h-11 w-11 shrink-0 items-center justify-center border border-[var(--milon-line)] bg-[var(--milon-hover)] text-[var(--milon-danger)]">
                  <ArrowUpCircle
                    className="h-6 w-6"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </span>
              </div>
            </CounterPanel>
          </section>
        )}

        <CounterToolbar
          label={text("فلاتر سجل حركة المخزون", "Inventory movement filters")}
          className="pearl-inventory-movement-filters milon-v8-toolbar items-end"
        >
          <div className="pearl-inventory-movement-search">
            <label
              htmlFor="pearl-movement-search"
              className="pearl-inventory-field-label"
            >
              {text("البحث في السجل", "Search this log")}
            </label>
            <div className="pearl-inventory-search-field">
              <Search
                className="pearl-inventory-search-icon"
                aria-hidden="true"
              />
              <Input
                id="pearl-movement-search"
                type="text"
                aria-label={text(
                  "بحث في حركات المخزون",
                  "Search inventory movements"
                )}
                aria-describedby="pearl-movement-search-scope"
                placeholder={text(
                  "بحث بالمنتج، IMEI، الملاحظات...",
                  "Product, IMEI, notes…"
                )}
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="pearl-inventory-search-input"
              />
            </div>
            <p
              id="pearl-movement-search-scope"
              className="milon-v8-muted mt-2 text-base leading-6"
            >
              {text(
                "البحث داخل الحركات المحمّلة فقط؛ حد الاستعلام 100 حركة.",
                "Search covers loaded movements only; the query limit is 100 movements."
              )}
            </p>
          </div>
          <div className="min-w-0">
            <label
              htmlFor="pearl-movement-type"
              className="pearl-inventory-field-label"
            >
              {text("نوع الحركة", "Movement type")}
            </label>
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger
                id="pearl-movement-type"
                aria-label={text("نوع الحركة", "Movement type")}
                className="pearl-inventory-movement-type min-h-12 border-[var(--counter-line)] bg-[var(--counter-panel)] text-base"
              >
                <SelectValue
                  placeholder={text("نوع الحركة", "Movement type")}
                />
              </SelectTrigger>
              <SelectContent className="pearl-inventory-menu">
                <SelectItem value="all">{text("الكل", "All")}</SelectItem>
                <SelectItem value="in">{text("دخول", "In")}</SelectItem>
                <SelectItem value="out">{text("خروج", "Out")}</SelectItem>
                <SelectItem value="adjustment">
                  {text("تعديل", "Adjustment")}
                </SelectItem>
                <SelectItem value="maintenance_in">
                  {text("دخول صيانة", "Maintenance in")}
                </SelectItem>
                <SelectItem value="maintenance_out">
                  {text("خروج صيانة", "Maintenance out")}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <fieldset className="min-w-0 w-full sm:w-auto">
            <legend className="pearl-inventory-field-label">
              {text("الفترة", "Date range")}
            </legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label
                  htmlFor="pearl-movement-date-from"
                  className="pearl-inventory-field-label"
                >
                  {text("من", "From")}
                </label>
                <Input
                  id="pearl-movement-date-from"
                  type="date"
                  aria-label={text("من تاريخ", "From date")}
                  value={dateFrom}
                  onChange={e => setDateFrom(e.target.value)}
                  className="min-h-12 w-full min-w-0 border-[var(--counter-line)] bg-[var(--counter-panel)] text-base sm:w-[160px]"
                  placeholder={text("من", "From")}
                />
              </div>
              <div className="min-w-0">
                <label
                  htmlFor="pearl-movement-date-to"
                  className="pearl-inventory-field-label"
                >
                  {text("إلى", "To")}
                </label>
                <Input
                  id="pearl-movement-date-to"
                  type="date"
                  aria-label={text("إلى تاريخ", "To date")}
                  value={dateTo}
                  onChange={e => setDateTo(e.target.value)}
                  className="min-h-12 w-full min-w-0 border-[var(--counter-line)] bg-[var(--counter-panel)] text-base sm:w-[160px]"
                  placeholder={text("إلى", "To")}
                />
              </div>
            </div>
          </fieldset>
          {(typeFilter !== "all" || dateFrom || dateTo || searchQuery) && (
            <Button
              variant="outline"
              onClick={() => {
                setTypeFilter("all");
                setDateFrom("");
                setDateTo("");
                setSearchQuery("");
              }}
              className="counter-action-secondary"
            >
              {text("مسح الفلاتر", "Clear filters")}
            </Button>
          )}
        </CounterToolbar>

        <p className="pearl-inventory-movement-scope">
          {text(
            "مؤشرات آخر 7 أيام مستقلة عن المرشحات.",
            "Last-7-day indicators are independent of these filters."
          )}
        </p>
        <CounterPanel
          title={
            <span id="pearl-movement-history-title">
              {text("سجل الحركات", "Movement history")}
            </span>
          }
          actions={
            !movementsError && !isLoading && !movementsRefreshing ? (
              <div className="milon-v8-muted flex flex-wrap items-center gap-x-3 gap-y-1 text-base">
                <span>
                  {text("المطابق:", "Matched:")}{" "}
                  <bdi className="milon-v8-number">
                    {filteredMovements.length}
                  </bdi>{" "}
                  {text("من", "of")}{" "}
                  <bdi className="milon-v8-number">{movements.length}</bdi>{" "}
                  {text("حركة محمّلة", "loaded movements")}
                </span>
                {movements.length >= 100 && (
                  <span className="text-[var(--milon-warning)]">
                    {text("تم بلوغ حد العرض", "Display limit reached")}
                  </span>
                )}
              </div>
            ) : null
          }
          className="pearl-inventory-movement-results milon-v8-panel [&_.counter-panel-body]:min-h-[24rem] [&_.counter-panel-body]:p-0"
        >
          {movementsError ? (
            <div className="p-4 [&_[data-operational-query-state]]:rounded-[12px] [&_[data-operational-query-state]]:border-[var(--counter-line)] [&_[data-operational-query-state]]:bg-[var(--counter-panel)]">
              <OperationalQueryState
                kind="error"
                title={text(
                  "تعذر تحميل سجل حركات المخزون",
                  "Could not load inventory movement history"
                )}
                description={text(
                  "لم نعرض السجل على أنه فارغ. أعد المحاولة بعد التحقق من الاتصال بالخادم.",
                  "The history is not shown as empty. Check your connection and retry."
                )}
                onRetry={() => {
                  void retryMovements();
                }}
              />
            </div>
          ) : isLoading || movementsRefreshing ? (
            <div className="p-4">
              <OperationalQueryState
                kind="loading"
                compact
                title={text(
                  "جارٍ تحديث سجل الحركات",
                  "Updating movement history"
                )}
                description={text(
                  "البحث والمرشحات متاحان أثناء التحديث؛ ننتظر تأكيد النتائج.",
                  "Search and filters remain available while updating; old rows are not shown."
                )}
              />
            </div>
          ) : filteredMovements.length === 0 ? (
            <div className="p-10 text-center">
              <Package
                className="mx-auto mb-3 h-11 w-11 text-[var(--counter-muted)]"
                aria-hidden="true"
              />
              <p className="font-bold text-[var(--counter-text)]">
                {typeFilter !== "all" || dateFrom || dateTo || searchQuery
                  ? text(
                      "لا توجد حركات مطابقة للفلاتر",
                      "No movements match these filters"
                    )
                  : text("لا توجد حركات مسجلة", "No movements registered")}
              </p>
              <p className="mt-1 text-sm leading-6 text-[var(--counter-muted)]">
                {typeFilter !== "all" || dateFrom || dateTo || searchQuery
                  ? text(
                      "غيّر معايير البحث أو امسح الفلاتر لعرض بقية الحركات.",
                      "Change search criteria or clear filters to see other movements."
                    )
                  : text(
                      "ستظهر الحركات هنا عند إضافة أو بيع منتجات.",
                      "Movements appear here when products are added or sold."
                    )}
              </p>
            </div>
          ) : (
            <div
              className="pearl-inventory-movement-table-wrap milon-v8-scroll overflow-x-auto"
              role="region"
              aria-labelledby="pearl-movement-history-title"
              tabIndex={0}
            >
              <p className="milon-v8-muted hidden px-4 py-3 text-base md:block">
                {text(
                  "يمكن تمرير السجل أفقياً لعرض جميع الأعمدة عند الحاجة.",
                  "Scroll horizontally to view all columns when needed."
                )}
              </p>
              <table className="pearl-inventory-movement-table w-full min-w-[900px] text-[17px]">
                <caption className="sr-only">
                  {text(
                    "الحركات المطابقة ضمن السجل المحمّل، بحد 100 حركة.",
                    "Matching movements in the loaded history, limited to 100 movements."
                  )}
                </caption>
                <thead>
                  <tr className="border-b border-[var(--counter-line)] bg-[var(--counter-bar)]">
                    <th
                      scope="col"
                      className="px-4 py-3.5 text-start font-extrabold text-[var(--counter-text)]"
                    >
                      {text("التاريخ", "Date")}
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3.5 text-start font-extrabold text-[var(--counter-text)]"
                    >
                      {text("النوع", "Type")}
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3.5 text-start font-extrabold text-[var(--counter-text)]"
                    >
                      {text("المنتج", "Product")}
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3.5 text-center font-extrabold text-[var(--counter-text)]"
                    >
                      {text("الكمية", "Quantity")}
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3.5 text-start font-extrabold text-[var(--counter-text)]"
                    >
                      {text("المصدر", "Source")}
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3.5 text-start font-extrabold text-[var(--counter-text)]"
                    >
                      {text("الوجهة", "Destination")}
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3.5 text-start font-extrabold text-[var(--counter-text)]"
                    >
                      {text("بواسطة", "Performed by")}
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3.5 text-start font-extrabold text-[var(--counter-text)]"
                    >
                      {text("ملاحظات", "Notes")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMovements.map((movement: any) => {
                    const typeInfo = MOVEMENT_TYPE_LABELS[
                      movement.movementType
                    ] || {
                      label: movement.movementType,
                      color:
                        "border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--counter-muted)]",
                      icon: Package,
                    };
                    const TypeIcon = typeInfo.icon;
                    // Display direction only; keep adjustment/count signs and stored quantities.
                    const displayQuantity =
                      movement.movementType === "out"
                        ? -Math.abs(movement.quantity)
                        : movement.movementType === "in"
                          ? Math.abs(movement.quantity)
                          : movement.quantity;
                    return (
                      <tr
                        key={movement.id}
                        className="border-b border-[var(--counter-grid)] last:border-b-0 hover:bg-[var(--counter-hover)]"
                      >
                        <td
                          data-label={text("التاريخ", "Date")}
                          className="whitespace-nowrap px-4 py-3 text-[var(--counter-muted)]"
                        >
                          <div className="flex min-w-0 items-start gap-1.5">
                            <Calendar
                              className="mt-1 h-3.5 w-3.5 shrink-0 text-[var(--counter-muted)]"
                              aria-hidden="true"
                            />
                            <bdi
                              dir="ltr"
                              className="counter-num milon-v8-number"
                              style={{
                                whiteSpace: "normal",
                                overflowWrap: "anywhere",
                              }}
                            >
                              {movement.movementDate}
                            </bdi>
                          </div>
                        </td>
                        <td
                          data-label={text("النوع", "Type")}
                          className="px-4 py-3"
                        >
                          <span
                            className={`counter-status border ${typeInfo.color}`}
                          >
                            <TypeIcon
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            {text(
                              typeInfo.label,
                              (
                                {
                                  in: "In",
                                  out: "Out",
                                  adjustment: "Adjustment",
                                  maintenance_in: "Maintenance in",
                                  maintenance_out: "Maintenance out",
                                } as Record<string, string>
                              )[movement.movementType] || typeInfo.label
                            )}
                          </span>
                        </td>
                        <td
                          data-label={text("المنتج", "Product")}
                          className="px-4 py-3"
                        >
                          <div>
                            <span className="font-bold text-[var(--counter-text)]">
                              <bdi dir="auto">{movement.productName}</bdi>
                            </span>
                            {movement.imei && (
                              <span className="mt-0.5 block text-xs text-[var(--counter-muted)]">
                                IMEI:{" "}
                                <bdi
                                  dir="ltr"
                                  className="counter-num milon-v8-number"
                                  style={{
                                    whiteSpace: "normal",
                                    overflowWrap: "anywhere",
                                  }}
                                >
                                  {movement.imei}
                                </bdi>
                              </span>
                            )}
                          </div>
                        </td>
                        <td
                          data-label={text("الكمية", "Quantity")}
                          className="px-4 py-3 text-center"
                        >
                          <bdi
                            dir="ltr"
                            className={`counter-num milon-v8-number font-extrabold ${displayQuantity > 0 ? "text-[var(--milon-success)]" : displayQuantity < 0 ? "text-[var(--milon-danger)]" : "text-[var(--milon-ink)]"}`}
                          >
                            {displayQuantity > 0
                              ? `+${displayQuantity}`
                              : displayQuantity}
                          </bdi>
                        </td>
                        <td
                          data-label={text("المصدر", "Source")}
                          className="px-4 py-3 text-xs text-[var(--counter-muted)]"
                        >
                          <bdi dir="auto">{movement.source || "-"}</bdi>
                        </td>
                        <td
                          data-label={text("الوجهة", "Destination")}
                          className="px-4 py-3 text-xs text-[var(--counter-muted)]"
                        >
                          <bdi dir="auto">{movement.destination || "-"}</bdi>
                        </td>
                        <td
                          data-label={text("بواسطة", "Performed by")}
                          className="px-4 py-3 text-xs text-[var(--counter-muted)]"
                        >
                          <bdi dir="auto">{movement.performedBy || "-"}</bdi>
                        </td>
                        <td
                          data-label={text("ملاحظات", "Notes")}
                          className="pearl-inventory-movement-notes px-4 py-3 text-[var(--counter-muted)]"
                        >
                          <bdi dir="auto">{movement.notes || "-"}</bdi>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CounterPanel>
      </CounterPage>
    </div>
  );
}
