/* Phone registry presentation. No record or financial mutation is owned here. */
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Trash2,
  Pencil,
  Printer,
  ChevronDown,
  ChevronUp,
  Layers,
  RotateCcw,
  Eye,
} from "lucide-react";
import type { SalesEntry, SaleItem } from "@/types/sales";
import { useState } from "react";
import { SaleVoidDialog } from "@/components/SaleVoidDialog";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { canReturnSaleItem } from "@/lib/saleReturnQuantity";
import { SalePaymentTags1221, SalePaymentTotals1221 } from "@/components/sales/SalePaymentDisplay1221";
import { saleCustomerDisplayName } from "@/hooks/useSalesStore";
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

interface MobileSaleCardProps {
  entry: SalesEntry;
  onDelete: (id: string, reason: string) => Promise<void>;
  onEdit: (entry: SalesEntry) => void;
  onPrintInvoice?: (entry: SalesEntry) => void;
  onEditItem?: (saleId: string, itemIndex: number, item: SaleItem) => void;
  onDeleteItem?: (saleId: string, itemIndex: number) => void;
  onReturnExchange?: (
    entry: SalesEntry,
    itemIndex: number,
    item: SaleItem
  ) => void;
  isSelected: boolean;
  onSelectionChange?: (id: string, checked: boolean) => void;
  canEditSale?: boolean;
  canDeleteSale?: boolean;
  canReturnOrExchange?: boolean;
  isReviewed?: boolean;
  onReview?: (entry: SalesEntry) => void;
}
function formatDate(dateString: string, language: "ar" | "en" | "ckb"): string {
  if (!dateString) return "-";
  try {
    return new Date(dateString).toLocaleDateString(
      language === "en" ? "en-US" : language === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : "ar-IQ-u-nu-latn",
      { month: "short", day: "numeric" }
    );
  } catch {
    return dateString;
  }
}
export function MobileSaleCard({
  entry,
  onDelete,
  onEdit,
  onPrintInvoice,
  onEditItem,
  onDeleteItem,
  onReturnExchange,
  isSelected,
  onSelectionChange,
  canEditSale = true,
  canDeleteSale = true,
  canReturnOrExchange = true,
  isReviewed = false,
  onReview,
}: MobileSaleCardProps) {
  const { text, language, locale: dateLanguage } = useWorkspaceLanguage();
  const [expanded, setExpanded] = useState(false);
  const hasMultipleItems = entry.items && entry.items.length > 1;
  const itemCount = entry.items?.length || 1;
  return (
    <article
      className="pearl-sales-mobile-card"
      data-state={isSelected ? "selected" : undefined}
      data-reviewed={isReviewed ? "true" : undefined}
      data-row-status={entry.status}
    >
      <header className="pearl-sales-mobile-header">
        {onSelectionChange && (
          <Checkbox
            checked={isSelected}
            onCheckedChange={checked => onSelectionChange(entry.id, !!checked)}
            aria-label={`${text("تحديد الفاتورة", "Select invoice")} ${entry.invoiceNumber || entry.id}`}
          />
        )}
        <div>
          <strong>
            <bdi dir="ltr">{entry.invoiceNumber || entry.id}</bdi>
          </strong>
          <span>{formatDate(entry.saleDate, dateLanguage ?? language)}</span>
        </div>
        <div className="pearl-sales-mobile-amount">
          <bdi dir="ltr">
            {entry.priceDinar.toLocaleString("en-US")} <small>IQD</small>
          </bdi>
        </div>
      </header>
      <SalePaymentTags1221 entry={entry} locale={dateLanguage ?? language} />
      <SalePaymentTotals1221 entry={entry} locale={dateLanguage ?? language} />
      {entry.status === "voided" && (
        <span className="pearl-sales-tag is-danger">
          {text("فاتورة ملغاة", "Voided invoice")}
        </span>
      )}
      <dl className="pearl-sales-mobile-parties">
        <div>
          <dt>{text("الزبون", "Customer")}</dt>
          <dd>{saleCustomerDisplayName(entry, dateLanguage ?? language) || "—"}</dd>
        </div>
        <div>
          <dt>{text("البائع", "Seller")}</dt>
          <dd>{entry.sellerName}</dd>
        </div>
      </dl>
      {hasMultipleItems ? (
        <button
          type="button"
          className="pearl-sales-expand"
          aria-expanded={expanded}
          aria-controls={`pearl-mobile-items-${entry.id}`}
          onClick={() => setExpanded(!expanded)}
        >
          <Layers aria-hidden="true" />
          {itemCount} {text("عناصر", "items")}
          {expanded ? (
            <ChevronUp aria-hidden="true" />
          ) : (
            <ChevronDown aria-hidden="true" />
          )}
        </button>
      ) : (
        <div className="pearl-sales-item-name">
          <strong>{entry.item}</strong>
          {(entry.color || entry.imei) && (
            <small>
              {entry.color} {entry.imei && <bdi dir="ltr">{entry.imei}</bdi>}
            </small>
          )}
        </div>
      )}
      <dl className="pearl-sales-mobile-financial">
        {entry.discountAmount && entry.discountAmount > 0 ? (
          <div>
            <dt>{text("الخصم", "Discount")}</dt>
            <dd className="pearl-sales-discount">
              <bdi dir="ltr">
                -{entry.discountAmount.toLocaleString("en-US")} IQD
                {entry.discountType === "percentage" &&
                  ` (${entry.discountValue}%)`}
              </bdi>
            </dd>
          </div>
        ) : null}
        {entry.profit != null && (
          <div>
            <dt>{text("الربح", "Profit")}</dt>
            <dd
              className={
                entry.profit > 0 ? "pearl-sales-profit" : entry.profit < 0 ? "pearl-sales-loss" : undefined
              }
            >
              <bdi dir="ltr">
                {entry.profit > 0 ? "+" : ""}
                {entry.profit.toLocaleString("en-US")} IQD
              </bdi>
            </dd>
          </div>
        )}
      </dl>
      {hasMultipleItems && expanded && (
        <ul
          className="pearl-sales-mobile-items"
          id={`pearl-mobile-items-${entry.id}`}
        >
          {entry.items?.map((item, itemIndex) => (
            <li
              key={item.inventoryId || itemIndex}
              data-item-status={item.status}
            >
              <div className="pearl-sales-item-name">
                <strong>{item.name || item.model || "-"}</strong>
                {item.status === "returned" && (
                  <span className="pearl-sales-tag is-warning">
                    {text("مرتجع", "Returned")}
                  </span>
                )}
                <small>
                  {item.color} {item.imei && <bdi dir="ltr">{item.imei}</bdi>}
                </small>
              </div>
              <div className="pearl-sales-mobile-item-price">
                <span>
                  {text("الكمية", "Quantity")}:{" "}
                  <bdi dir="ltr">{item.quantity || 1}</bdi>
                </span>
                <bdi dir="ltr">
                  {item.priceDinar.toLocaleString("en-US")} IQD
                </bdi>
              </div>
              {item.status !== "returned" && (
                <div className="pearl-sales-row-actions">
                  {canReturnOrExchange && onReturnExchange && entry.status !== "voided" && canReturnSaleItem(item) && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="pearl-sales-icon-action"
                      onClick={() => onReturnExchange(entry, itemIndex, item)}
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
                      onClick={() => onEditItem(entry.id, itemIndex, item)}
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
                          aria-label={`${text("حذف", "Delete")} ${item.name || item.model || text("العنصر", "item")}`}
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent
                        className="pearl-sales-item-dialog milon-v8-panel"
                        dir={language === "ar" ? "rtl" : "ltr"}
                      >
                        <AlertDialogHeader>
                          <AlertDialogTitle>
                            {text("حذف العنصر", "Delete item")}
                          </AlertDialogTitle>
                          <AlertDialogDescription>
                            {text("هل تريد حذف", "Delete")}{" "}
                            <bdi>
                              {item.name ||
                                item.model ||
                                text("العنصر", "item")}
                            </bdi>{" "}
                            {text("من الفاتورة", "from invoice")}{" "}
                            <bdi dir="ltr">
                              {entry.invoiceNumber || entry.id}
                            </bdi>
                            {text("؟", "?")}{" "}
                            {text(
                              "سيتم تحديث الإجمالي تلقائياً.",
                              "The total will update automatically."
                            )}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter className="milon-v8-dialog-footer">
                          <AlertDialogCancel>
                            {text("إلغاء", "Cancel")}
                          </AlertDialogCancel>
                          <AlertDialogAction
                            className="pearl-sales-danger-action"
                            onClick={() => onDeleteItem(entry.id, itemIndex)}
                          >
                            {text("حذف", "Delete")}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <footer className="pearl-sales-mobile-actions">
        {onReview && (
          <Button
            variant="outline"
            className="pearl-sales-review-action"
            onClick={() => onReview(entry)}
            aria-pressed={isReviewed}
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
                const firstActiveIndex = entry.items!.findIndex(
                  canReturnSaleItem
                );
                if (firstActiveItem)
                  onReturnExchange(entry, firstActiveIndex, firstActiveItem);
              }}
              aria-label={`${text("إرجاع أو تبديل الفاتورة", "Return or exchange invoice")} ${entry.invoiceNumber || ""}`}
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
            aria-label={`${text("عرض وطباعة الفاتورة", "View and print invoice")} ${entry.invoiceNumber || ""}`}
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
            aria-label={`${text("تعديل الفاتورة", "Edit invoice")} ${entry.invoiceNumber || ""}`}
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
              >
                <Trash2 aria-hidden="true" />
              </Button>
            }
          />
        )}
      </footer>
    </article>
  );
}
