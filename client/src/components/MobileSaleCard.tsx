/**
 * Mobile compact card view for a single sales entry
 * Shown on screens < md breakpoint instead of the table
 */

import { Button } from "@/components/ui/button";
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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Trash2,
  Pencil,
  Printer,
  ChevronDown,
  ChevronUp,
  Layers,
  RotateCcw,
  Calendar,
  User,
  Users,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import type { SalesEntry, SaleItem } from "@/types/sales";
import { useState } from "react";

interface MobileSaleCardProps {
  entry: SalesEntry;
  onDelete: (id: string) => void;
  onEdit: (entry: SalesEntry) => void;
  onPrintInvoice?: (entry: SalesEntry) => void;
  onEditItem?: (saleId: string, itemIndex: number, item: SaleItem) => void;
  onDeleteItem?: (saleId: string, itemIndex: number) => void;
  onReturnExchange?: (entry: SalesEntry, itemIndex: number, item: SaleItem) => void;
  isSelected: boolean;
  onSelectionChange?: (id: string, checked: boolean) => void;
}

function formatDate(dateString: string): string {
  if (!dateString) return "-";
  try {
    const date = new Date(dateString);
    return date.toLocaleDateString("ar-IQ", {
      month: "short",
      day: "numeric",
    });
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
}: MobileSaleCardProps) {
  const [expanded, setExpanded] = useState(false);
  const hasMultipleItems = entry.items && entry.items.length > 1;
  const itemCount = entry.items?.length || 1;

  return (
    <div
      className={`clean-card p-3.5 transition-all duration-150 ${
        isSelected ? "ring-1 ring-primary/50 bg-primary/5" : ""
      }`}
    >
      {/* Top Row: Checkbox + Date + Price */}
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex items-center gap-2.5">
          {onSelectionChange && (
            <Checkbox
              checked={isSelected}
              onCheckedChange={(checked) => onSelectionChange(entry.id, !!checked)}
              className="border-border data-[state=checked]:bg-primary data-[state=checked]:border-primary mt-0.5"
            />
          )}
          <div>
            <div className="flex items-center gap-1.5 text-muted-foreground text-[11px]">
              <Calendar className="w-3 h-3" />
              <span>{formatDate(entry.saleDate)}</span>
            </div>
            {/* Item name or count */}
            <div className="mt-1">
              {hasMultipleItems ? (
                <button
                  onClick={() => setExpanded(!expanded)}
                  className="flex items-center gap-1.5"
                >
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-primary/10 text-primary">
                    <Layers className="w-3 h-3" />
                    {itemCount} عناصر
                  </span>
                  {expanded ? (
                    <ChevronUp className="w-3.5 h-3.5 text-muted-foreground" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
                  )}
                </button>
              ) : (
                <p className="text-[13px] text-foreground font-medium leading-tight">
                  {entry.item}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Price */}
        <div className="text-left shrink-0">
          <p className="text-[14px] font-semibold text-foreground">
            {entry.priceDinar.toLocaleString()}
          </p>
          <p className="text-[10px] text-muted-foreground">IQD</p>
        </div>
      </div>

      {/* Middle Row: Seller + Customer + Profit */}
      <div className="flex items-center gap-3 text-[11px] text-muted-foreground mb-2.5 pr-7">
        <span className="flex items-center gap-1">
          <User className="w-3 h-3" />
          {entry.sellerName}
        </span>
        {entry.customerName && (
          <span className="flex items-center gap-1">
            <Users className="w-3 h-3" />
            {entry.customerName}
          </span>
        )}
        {entry.profit != null && entry.profit !== 0 && (
          <span className={`font-medium ${entry.profit > 0 ? "text-primary" : "text-red-500"}`}>
            {entry.profit > 0 ? "+" : ""}{entry.profit.toLocaleString()}
          </span>
        )}
      </div>

      {/* Single item details */}
      {!hasMultipleItems && (entry.color || entry.imei) && (
        <p className="text-[11px] text-muted-foreground mb-2.5 pr-7">
          {entry.color && entry.imei ? `${entry.color} • ${entry.imei}` : entry.color || entry.imei}
        </p>
      )}

      {/* Discount badge */}
      {entry.discountAmount && entry.discountAmount > 0 && (
        <div className="mb-2.5 pr-7">
          <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-red-500/10 text-red-500">
            خصم: -{entry.discountAmount.toLocaleString()} IQD
            {entry.discountType === "percentage" && ` (${entry.discountValue}%)`}
          </span>
        </div>
      )}

      {/* Expanded Items */}
      <AnimatePresence>
        {hasMultipleItems && expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.15 }}
            className="overflow-hidden"
          >
            <div className="border-t border-border/40 pt-2.5 mt-1 mb-2.5 space-y-2">
              {entry.items?.map((item, itemIndex) => (
                <div
                  key={item.inventoryId || itemIndex}
                  className={`flex items-center justify-between gap-2 py-1.5 px-2 rounded-md bg-muted/30 ${
                    item.status === "returned" ? "opacity-60" : ""
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="text-[12px] font-medium text-foreground truncate">
                        {item.name || item.model || "-"}
                      </p>
                      {item.status === "returned" && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[9px] font-medium bg-amber-900/30 text-amber-400">
                          مرتجع
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-muted-foreground truncate">
                      {item.color ? item.color : ""}{item.imei ? ` • ${item.imei}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[12px] font-medium text-foreground">
                      {item.priceDinar.toLocaleString()}
                    </span>
                    {/* Item actions */}
                    {item.status !== "returned" && (
                      <div className="flex items-center gap-0.5 mr-1">
                        {onReturnExchange && (
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => onReturnExchange(entry, itemIndex, item)}
                            className="h-6 w-6 text-muted-foreground hover:text-amber-500 rounded"
                          >
                            <RotateCcw className="h-3 w-3" />
                          </Button>
                        )}
                        {onEditItem && (
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => onEditItem(entry.id, itemIndex, item)}
                            className="h-6 w-6 text-muted-foreground hover:text-primary rounded"
                          >
                            <Pencil className="h-3 w-3" />
                          </Button>
                        )}
                        {onDeleteItem && (
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => onDeleteItem(entry.id, itemIndex)}
                            className="h-6 w-6 text-muted-foreground hover:text-destructive rounded"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom Row: Actions */}
      <div className="flex items-center justify-end gap-1 border-t border-border/30 pt-2">
        {onReturnExchange && entry.items && entry.items.some(i => i.status !== "returned") && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => {
              const firstActiveItem = entry.items!.find(i => i.status !== "returned");
              const firstActiveIndex = entry.items!.findIndex(i => i.status !== "returned");
              if (firstActiveItem) onReturnExchange(entry, firstActiveIndex, firstActiveItem);
            }}
            className="h-8 w-8 text-muted-foreground hover:text-amber-500 hover:bg-amber-500/10 rounded-lg"
          >
            <RotateCcw className="h-4 w-4" />
          </Button>
        )}
        {onPrintInvoice && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onPrintInvoice(entry)}
            className="h-8 w-8 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-lg"
          >
            <Printer className="h-4 w-4" />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => onEdit(entry)}
          className="h-8 w-8 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-lg"
        >
          <Pencil className="h-4 w-4" />
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent className="bg-card border border-border rounded-lg shadow-lg max-w-sm">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-[17px] font-semibold text-foreground text-center">
                حذف الفاتورة
              </AlertDialogTitle>
              <AlertDialogDescription className="text-[15px] text-muted-foreground text-center">
                هل أنت متأكد من حذف هذه الفاتورة؟
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="flex-row gap-3 sm:justify-center mt-2">
              <AlertDialogCancel className="flex-1 m-0 bg-background hover:bg-muted text-foreground border-0 rounded-lg h-11 text-[15px] font-medium">
                إلغاء
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={() => onDelete(entry.id)}
                className="flex-1 m-0 bg-destructive hover:bg-destructive text-white border-0 rounded-lg h-11 text-[15px] font-medium"
              >
                حذف
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
