import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
/* Sales registry presentation; callbacks and amounts belong to the existing page. */
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Trash2,
  Package,
  Pencil,
  Printer,
  ChevronDown,
  ChevronUp,
  Layers,
  RotateCcw,
  Eye,
} from "lucide-react";
import type { SalesEntry, SaleItem } from "@/types/sales";
import { useState, Fragment } from "react";
import { MobileSaleCard } from "@/components/MobileSaleCard";
import { SaleVoidDialog } from "@/components/SaleVoidDialog";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { canReturnSaleItem } from "@/lib/saleReturnQuantity";
import { SalePaymentTags1221, SalePaymentTotals1221 } from "@/components/sales/SalePaymentDisplay1221";
import { saleCustomerDisplayName } from "@/hooks/useSalesStore";

interface SalesTableProps {
  entries: SalesEntry[];
  onDelete: (id: string, reason: string) => Promise<void>;
  onBulkDelete?: (ids: string[]) => void;
  onEdit: (entry: SalesEntry) => void;
  onPrintInvoice?: (entry: SalesEntry) => void;
  onEditItem?: (saleId: string, itemIndex: number, item: SaleItem) => void;
  onDeleteItem?: (saleId: string, itemIndex: number) => void;
  onReturnExchange?: (
    entry: SalesEntry,
    itemIndex: number,
    item: SaleItem
  ) => void | undefined;
  isLoading: boolean;
  hideSearch?: boolean;
  hasActiveFilters?: boolean;
  onResetFilters?: () => void;
  selectedIds?: string[];
  onSelectionChange?: (ids: string[]) => void;
  canEditSale?: boolean;
  canDeleteSale?: boolean;
  canReturnOrExchange?: boolean;
  /** Read-only context selection is independent of bulk cancellation selection. */
  reviewedId?: string;
  onReview?: (entry: SalesEntry) => void;
}

function formatDate(dateString: string, language: "ar" | "en" | "ckb"): string {
  if (!dateString) return "-";
  try {
    return new Date(dateString).toLocaleDateString(
      language === "en" ? "en-US" : language === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : "ar-IQ-u-nu-latn",
      {
        month: "short",
        day: "numeric",
        year: "numeric",
      }
    );
  } catch {
    return dateString;
  }
}

export function SalesTable({
  entries,
  onDelete,
  onEdit,
  onPrintInvoice,
  onEditItem,
  onDeleteItem,
  onReturnExchange,
  isLoading,
  hasActiveFilters = false,
  onResetFilters,
  selectedIds = [],
  onSelectionChange,
  canEditSale = true,
  canDeleteSale = true,
  canReturnOrExchange = true,
  reviewedId,
  onReview,
}: SalesTableProps) {
  const uiCopy = useDisplayCopy();
  const { text, language, locale: dateLanguage, isRtl } = useWorkspaceLanguage();
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const toggleRowExpansion = (id: string) => {
    const newExpanded = new Set(expandedRows);
    if (newExpanded.has(id)) newExpanded.delete(id);
    else newExpanded.add(id);
    setExpandedRows(newExpanded);
  };
  const handleSelectAll = (checked: boolean) => {
    if (onSelectionChange)
      onSelectionChange(checked ? entries.map(e => e.id) : []);
  };
  const handleSelectOne = (id: string, checked: boolean) => {
    if (onSelectionChange)
      onSelectionChange(
        checked ? [...selectedIds, id] : selectedIds.filter(i => i !== id)
      );
  };
  const isAllSelected =
    entries.length > 0 && selectedIds.length === entries.length;
  const isSomeSelected =
    selectedIds.length > 0 && selectedIds.length < entries.length;

  if (isLoading)
    return (
      <div className="pearl-sales-empty" role="status">
        <Spinner size={28} aria-hidden="true" />
        <p>{text("جاري تحميل سجل المبيعات…", "Loading sales registry…")}</p>
      </div>
    );
  if (entries.length === 0)
    return (
      <div className="pearl-sales-empty">
        <Package aria-hidden="true" />
        <h3>
          {hasActiveFilters
            ? text("لا توجد نتائج مطابقة", "No matching invoices")
            : text("لا توجد فواتير نشطة", "No active invoices")}
        </h3>
        <p>
          {hasActiveFilters
            ? text(
                "جرّب تغيير بحث الصفحة الحالية أو نوع البيع أو التاريخ.",
                "Try changing the current page search, sale type or date."
              )
            : text(
                "ستظهر الفواتير المنشورة هنا عند تسجيل بيع جديد.",
                "Posted invoices appear here after a new sale is recorded."
              )}
        </p>
        {hasActiveFilters && onResetFilters && (
          <Button
            type="button"
            variant="outline"
            onClick={onResetFilters}
            className="counter-action-secondary"
          >
            {text("مسح الفلاتر", "Clear filters")}
          </Button>
        )}
      </div>
    );

  return (
    <>
      <div className="pearl-sales-mobile-list md:hidden">
        {onSelectionChange && (
          <label className="pearl-sales-mobile-select-all">
            <Checkbox
              checked={isSomeSelected ? "indeterminate" : isAllSelected}
              onCheckedChange={checked => handleSelectAll(checked === true)}
            />
            {text(
              "تحديد فواتير الصفحة الظاهرة",
              "Select visible page invoices"
            )}
          </label>
        )}
        {entries.map(entry => (
          <MobileSaleCard
            key={entry.id}
            entry={entry}
            onDelete={onDelete}
            onEdit={onEdit}
            onPrintInvoice={onPrintInvoice}
            onEditItem={onEditItem}
            onDeleteItem={onDeleteItem}
            onReturnExchange={onReturnExchange}
            canEditSale={canEditSale}
            canDeleteSale={canDeleteSale}
            canReturnOrExchange={canReturnOrExchange}
            isSelected={selectedIds.includes(entry.id)}
            onSelectionChange={onSelectionChange ? handleSelectOne : undefined}
            isReviewed={reviewedId === entry.id}
            onReview={onReview}
          />
        ))}
      </div>
      <div className="hidden md:block pearl-sales-desktop-table">
        <div
          className="counter-data-scroll pearl-sales-table-scroll"
          data-counter-table-scroll
          tabIndex={0}
          role="region"
          aria-label={text(
            "جدول فواتير المبيعات — قابل للتمرير",
            "Sales invoice table — scrollable"
          )}
        >
          <table
            className="counter-data-table pearl-sales-table"
            data-counter-table
            aria-label={text("فواتير المبيعات", "Sales invoices")}
          >
            <thead>
              <tr>
                {onSelectionChange && (
                  <th scope="col" className="pearl-sales-selection-cell">
                    <Checkbox
                      checked={isSomeSelected ? "indeterminate" : isAllSelected}
                      onCheckedChange={checked =>
                        handleSelectAll(checked === true)
                      }
                      aria-label={text(
                        "تحديد فواتير الصفحة الظاهرة",
                        "Select visible page invoices"
                      )}
                    />
                  </th>
                )}
                <th scope="col">
                  {text("الفاتورة / التاريخ", "Invoice / Date")}
                </th>
                <th scope="col">{text("البائع", "Seller")}</th>
                <th scope="col">{text("الزبون", "Customer")}</th>
                <th scope="col">{text("العناصر", "Items")}</th>
                <th scope="col">{text("السعر", "Amount")}</th>
                <th scope="col">{text("الخصم", "Discount")}</th>
                <th scope="col">{text("الربح", "Profit")}</th>
                <th scope="col" data-counter-actions-column>
                  {text("الإجراءات", "Actions")}
                </th>
              </tr>
            </thead>
            <tbody>
              {entries.map(entry => {
                const hasMultipleItems = entry.items && entry.items.length > 1;
                const isExpanded = expandedRows.has(entry.id);
                const itemCount = entry.items?.length || 1;
                return (
                  <Fragment key={entry.id}>
                    <tr
                      onClick={() =>
                        hasMultipleItems && toggleRowExpansion(entry.id)
                      }
                      data-state={
                        selectedIds.includes(entry.id) ? "selected" : undefined
                      }
                      data-row-status={entry.status}
                      data-reviewed={
                        reviewedId === entry.id ? "true" : undefined
                      }
                    >
                      {onSelectionChange && (
                        <td
                          className="pearl-sales-selection-cell"
                          onClick={e => e.stopPropagation()}
                        >
                          <Checkbox
                            checked={selectedIds.includes(entry.id)}
                            onCheckedChange={checked =>
                              handleSelectOne(entry.id, !!checked)
                            }
                            aria-label={`${text("تحديد الفاتورة", "Select invoice")} ${entry.invoiceNumber || entry.id}`}
                          />
                        </td>
                      )}
                      <td className="pearl-sales-invoice-cell">
                        <strong>
                          <bdi dir="ltr">{entry.invoiceNumber || entry.id}</bdi>
                        </strong>
                        <span className="counter-date">
                          <bdi>{formatDate(entry.saleDate, dateLanguage ?? language)}</bdi>
                        </span>
                        {entry.status === "voided" && (
                          <span className="pearl-sales-tag is-danger">
                            {text("فاتورة ملغاة", "Voided invoice")}
                          </span>
                        )}
                      </td>
                      <td>{entry.sellerName}</td>
                      <td>{saleCustomerDisplayName(entry, dateLanguage ?? language)}</td>
                      <td>
                        {hasMultipleItems ? (
                          <button
                            type="button"
                            className="pearl-sales-expand"
                            aria-expanded={isExpanded}
                            aria-controls={`pearl-sale-items-${entry.id}`}
                            onClick={e => {
                              e.stopPropagation();
                              toggleRowExpansion(entry.id);
                            }}
                          >
                            <Layers aria-hidden="true" />
                            <span>
                              {itemCount} {text("عناصر", "items")}
                            </span>
                            {isExpanded ? (
                              <ChevronUp aria-hidden="true" />
                            ) : (
                              <ChevronDown aria-hidden="true" />
                            )}
                          </button>
                        ) : (
                          <div className="pearl-sales-item-name">
                            <strong>{entry.item}</strong>
                            <small>
                              {entry.color}{" "}
                              {entry.imei && <bdi dir="ltr">{entry.imei}</bdi>}
                            </small>
                          </div>
                        )}
                      </td>
                      <td className="counter-num">
                        <bdi dir="ltr">
                          {entry.priceDinar.toLocaleString("en-US")} IQD
                        </bdi>
                        <SalePaymentTags1221 entry={entry} locale={dateLanguage ?? language} />
                        <SalePaymentTotals1221 entry={entry} locale={dateLanguage ?? language} />
                      </td>
                      <td className="counter-num">
                        {entry.discountAmount && entry.discountAmount > 0 ? (
                          <span className="pearl-sales-discount">
                            <bdi dir="ltr">
                              -{entry.discountAmount.toLocaleString("en-US")}{" "}
                              IQD
                              {entry.discountType === "percentage" && (
                                <small> ({entry.discountValue}%)</small>
                              )}
                            </bdi>
                          </span>
                        ) : (
                          <span className="pearl-sales-muted">-</span>
                        )}
                      </td>
                      <td className="counter-num">
                        {entry.profit != null && entry.profit !== 0 ? (
                          <span
                            className={
                              entry.profit > 0
                                ? "pearl-sales-profit"
                                : "pearl-sales-loss"
                            }
                          >
                            <bdi dir="ltr">
                              {entry.profit > 0 ? "+" : ""}
                              {entry.profit.toLocaleString("en-US")} IQD
                            </bdi>
                          </span>
                        ) : (
                          <span className="pearl-sales-muted">-</span>
                        )}
                      </td>
                      <td
                        data-counter-actions-column
                        onClick={e => e.stopPropagation()}
                      >
                        <div
                          className="pearl-sales-row-actions"
                          data-table-actions
                        >
                          {onReview && (
                            <Button
                              variant="outline"
                              onClick={() => onReview(entry)}
                              aria-pressed={reviewedId === entry.id}
                              className="pearl-sales-review-action"
                            >
                              <Eye aria-hidden="true" />
                              {text("مراجعة", "Review")}
                            </Button>
                          )}
                          {canReturnOrExchange &&
                            entry.status !== "voided" &&
                            onReturnExchange &&
                            entry.items &&
                            entry.items.some(canReturnSaleItem) && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="pearl-sales-icon-action"
                                onClick={() => {
                                  const firstActiveItem = entry.items!.find(
                                    canReturnSaleItem
                                  );
                                  const firstActiveIndex =
                                    entry.items!.findIndex(
                                      canReturnSaleItem
                                    );
                                  if (firstActiveItem)
                                    onReturnExchange(
                                      entry,
                                      firstActiveIndex,
                                      firstActiveItem
                                    );
                                }}
                                aria-label={`${text("إرجاع أو تبديل الفاتورة", "Return or exchange invoice")} ${entry.invoiceNumber || ""}`.trim()}
                                title={text(
                                  "إرجاع / تبديل",
                                  "Return / exchange"
                                )}
                              >
                                <RotateCcw aria-hidden="true" />
                              </Button>
                            )}
                          {onPrintInvoice && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="pearl-sales-icon-action"
                              onClick={() => onPrintInvoice(entry)}
                              aria-label={`${text("عرض وطباعة الفاتورة", "View and print invoice")} ${entry.invoiceNumber || ""}`.trim()}
                              title={text("عرض وطباعة", "View and print")}
                            >
                              <Printer aria-hidden="true" />
                            </Button>
                          )}
                          {canEditSale && entry.status !== "voided" && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="pearl-sales-icon-action"
                              onClick={() => onEdit(entry)}
                              aria-label={`${text("تعديل الفاتورة", "Edit invoice")} ${entry.invoiceNumber || ""}`.trim()}
                              title={text("تعديل", "Edit")}
                            >
                              <Pencil aria-hidden="true" />
                            </Button>
                          )}
                          {canDeleteSale && entry.status !== "voided" && (
                            <SaleVoidDialog
                              invoiceNumber={entry.invoiceNumber}
                              onConfirm={reason => onDelete(entry.id, reason)}
                              trigger={
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="pearl-sales-icon-action is-danger"
                                  aria-label={`${text("إلغاء الفاتورة", "Void invoice")} ${entry.invoiceNumber || ""}`.trim()}
                                  title={text("إلغاء الفاتورة", "Void invoice")}
                                >
                                  <Trash2 aria-hidden="true" />
                                </Button>
                              }
                            />
                          )}
                        </div>
                      </td>
                    </tr>
                    {hasMultipleItems && isExpanded && (
                      <tr
                        className="pearl-sales-expanded-row"
                        id={`pearl-sale-items-${entry.id}`}
                      >
                        <td colSpan={onSelectionChange ? 9 : 8}>
                          <table
                            className="pearl-sales-items-table"
                            aria-label={`${text("عناصر الفاتورة", "Invoice items")} ${entry.invoiceNumber || ""}`}
                          >
                            <thead>
                              <tr>
                                <th scope="col">{text("المنتج", "Product")}</th>
                                <th scope="col">
                                  {text("التفاصيل", "Details")}
                                </th>
                                <th scope="col">
                                  {text("الكمية", "Quantity")}
                                </th>
                                <th scope="col">{text("السعر", "Price")}</th>
                                <th scope="col">
                                  {text("الإجراءات", "Actions")}
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {entry.items?.map((item, itemIndex) => (
                                <tr
                                  key={item.inventoryId || itemIndex}
                                  data-item-status={item.status}
                                >
                                  <td>
                                    {item.name || item.model || "-"}
                                    {item.status === "returned" && (
                                      <span className="pearl-sales-tag is-warning">
                                        {text("مرتجع", "Returned")}
                                      </span>
                                    )}
                                  </td>
                                  <td>
                                    {item.color}{" "}
                                    {item.imei && (
                                      <bdi dir="ltr">{item.imei}</bdi>
                                    )}
                                  </td>
                                  <td>
                                    <bdi dir="ltr">
                                      {item.quantity && item.quantity > 1
                                        ? item.quantity
                                        : 1}
                                    </bdi>
                                  </td>
                                  <td className="counter-num">
                                    <bdi dir="ltr">
                                      {item.priceDinar.toLocaleString("en-US")}{" "}
                                      IQD
                                    </bdi>
                                  </td>
                                  <td>
                                    <div className="pearl-sales-row-actions">
                                      {canReturnOrExchange &&
                                        onReturnExchange &&
                                        entry.status !== "voided" &&
                                        canReturnSaleItem(item) && (
                                          <Button
                                            variant="ghost"
                                            size="icon"
                                            className="pearl-sales-icon-action"
                                            onClick={e => {
                                              e.stopPropagation();
                                              onReturnExchange(
                                                entry,
                                                itemIndex,
                                                item
                                              );
                                            }}
                                            aria-label={`${text("إرجاع أو تبديل", "Return or exchange")} ${item.name || item.model || text("العنصر", "item")}`}
                                          >
                                            <RotateCcw aria-hidden="true" />
                                          </Button>
                                        )}
                                      {canEditSale && onEditItem && (
                                        <Button
                                          variant="ghost"
                                          size="icon"
                                          className="pearl-sales-icon-action"
                                          onClick={e => {
                                            e.stopPropagation();
                                            onEditItem(
                                              entry.id,
                                              itemIndex,
                                              item
                                            );
                                          }}
                                          aria-label={`${text("تعديل", "Edit")} ${item.name || item.model || text("العنصر", "item")}`}
                                        >
                                          <Pencil aria-hidden="true" />
                                        </Button>
                                      )}
                                      {canDeleteSale && onDeleteItem && (
                                        <AlertDialog>
                                          <AlertDialogTrigger asChild>
                                            <Button
                                              variant="ghost"
                                              size="icon"
                                              className="pearl-sales-icon-action is-danger"
                                              onClick={e => e.stopPropagation()}
                                              aria-label={`${text("حذف", "Delete")} ${item.name || item.model || text("العنصر", "item")}`}
                                            >
                                              <Trash2 aria-hidden="true" />
                                            </Button>
                                          </AlertDialogTrigger>
                                          <AlertDialogContent
                                            className="pearl-sales-item-dialog milon-v8-panel"
                                            dir={isRtl ? "rtl" : "ltr"}
                                          >
                                            <AlertDialogHeader>
                                              <AlertDialogTitle>
                                                {text(
                                                  "حذف العنصر",
                                                  "Delete item"
                                                )}
                                              </AlertDialogTitle>
                                              <AlertDialogDescription>
                                                {text(
                                                  uiCopy`هل تريد حذف "${item.name || item.model || "—"}" من الفاتورة ${entry.invoiceNumber || entry.id}؟ سيتم تحديث الإجمالي تلقائياً.`,
                                                  `Delete "${item.name || item.model || "—"}" from invoice ${entry.invoiceNumber || entry.id}? The total will update automatically.`
                                                )}
                                              </AlertDialogDescription>
                                            </AlertDialogHeader>
                                            <AlertDialogFooter>
                                              <AlertDialogCancel>
                                                {text("إلغاء", "Cancel")}
                                              </AlertDialogCancel>
                                              <AlertDialogAction
                                                className="pearl-sales-danger-action"
                                                onClick={e => {
                                                  e.stopPropagation();
                                                  onDeleteItem(
                                                    entry.id,
                                                    itemIndex
                                                  );
                                                }}
                                              >
                                                {text("حذف", "Delete")}
                                              </AlertDialogAction>
                                            </AlertDialogFooter>
                                          </AlertDialogContent>
                                        </AlertDialog>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
