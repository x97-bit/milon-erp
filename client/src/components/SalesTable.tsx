/*
 * Sales table with multi-item support and per-item edit/delete
 * DAN ERP dark teal theme
 */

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
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Trash2, Package, Pencil, Printer, ChevronDown, ChevronUp, Layers, RotateCcw } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import type { SalesEntry, SaleItem } from "@/types/sales";
import { useState, Fragment } from "react";
import { MobileSaleCard } from "@/components/MobileSaleCard";

interface SalesTableProps {
  entries: SalesEntry[];
  onDelete: (id: string) => void;
  onBulkDelete?: (ids: string[]) => void;
  onEdit: (entry: SalesEntry) => void;
  onPrintInvoice?: (entry: SalesEntry) => void;
  onEditItem?: (saleId: string, itemIndex: number, item: SaleItem) => void;
  onDeleteItem?: (saleId: string, itemIndex: number) => void;
  onReturnExchange?: (entry: SalesEntry, itemIndex: number, item: SaleItem) => void | undefined;
  isLoading: boolean;
  hideSearch?: boolean;
  selectedIds?: string[];
  onSelectionChange?: (ids: string[]) => void;
}

function formatDate(dateString: string): string {
  if (!dateString) return "-";
  try {
    const date = new Date(dateString);
    return date.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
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
  selectedIds = [],
  onSelectionChange,
}: SalesTableProps) {
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());

  const toggleRowExpansion = (id: string) => {
    const newExpanded = new Set(expandedRows);
    if (newExpanded.has(id)) {
      newExpanded.delete(id);
    } else {
      newExpanded.add(id);
    }
    setExpandedRows(newExpanded);
  };

  const handleSelectAll = (checked: boolean) => {
    if (onSelectionChange) {
      onSelectionChange(checked ? entries.map((e) => e.id) : []);
    }
  };

  const handleSelectOne = (id: string, checked: boolean) => {
    if (onSelectionChange) {
      if (checked) {
        onSelectionChange([...selectedIds, id]);
      } else {
        onSelectionChange(selectedIds.filter((i) => i !== id));
      }
    }
  };

  const isAllSelected = entries.length > 0 && selectedIds.length === entries.length;
  const isSomeSelected = selectedIds.length > 0 && selectedIds.length < entries.length;

  if (isLoading) {
    return (
      <div className="rounded-lg p-16">
        <div className="flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.25, 0.1, 0.25, 1] }}
        className="rounded-lg p-16"
      >
        <div className="flex flex-col items-center justify-center text-center">
          <div className="w-16 h-16 rounded-2xl bg-background flex items-center justify-center mb-5">
            <Package className="w-7 h-7 text-muted-foreground" strokeWidth={1.5} />
          </div>
          <h3 className="text-[17px] font-semibold text-foreground mb-1.5 tracking-tight">لا توجد مبيعات</h3>
          <p className="text-[15px] text-muted-foreground">انتقل لتبويب "بيع جديد" لإنشاء أول عملية</p>
        </div>
      </motion.div>
    );
  }

  return (
    <>
      {/* Mobile Card View - shown on small screens */}
      <div className="md:hidden space-y-2.5">
        {entries.map((entry) => (
          <MobileSaleCard
            key={entry.id}
            entry={entry}
            onDelete={onDelete}
            onEdit={onEdit}
            onPrintInvoice={onPrintInvoice}
            onEditItem={onEditItem}
            onDeleteItem={onDeleteItem}
            onReturnExchange={onReturnExchange}
            isSelected={selectedIds.includes(entry.id)}
            onSelectionChange={onSelectionChange ? (id, checked) => handleSelectOne(id, checked) : undefined}
          />
        ))}
      </div>

      {/* Desktop Table View - shown on md+ screens */}
      <div className="hidden md:block rounded-lg overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-border">
              {onSelectionChange && (
                <th className="w-12 px-4 py-4">
                  <Checkbox
                    checked={isAllSelected}
                    ref={(el) => {
                      if (el) (el as any).indeterminate = isSomeSelected;
                    }}
                    onCheckedChange={handleSelectAll}
                    className="border-border data-[state=checked]:bg-primary data-[state=checked]:border-primary"
                  />
                </th>
              )}
              <th className="text-right px-4 py-4 text-[14px] font-semibold text-muted-foreground tracking-wide">التاريخ</th>
              <th className="text-right px-4 py-4 text-[14px] font-semibold text-muted-foreground tracking-wide hidden lg:table-cell">البائع</th>
              <th className="text-right px-4 py-4 text-[14px] font-semibold text-muted-foreground tracking-wide hidden xl:table-cell">الزبون</th>
              <th className="text-right px-4 py-4 text-[14px] font-semibold text-muted-foreground tracking-wide">العناصر</th>
              <th className="text-right px-4 py-4 text-[14px] font-semibold text-muted-foreground tracking-wide">السعر</th>
              <th className="text-right px-4 py-4 text-[14px] font-semibold text-muted-foreground tracking-wide hidden lg:table-cell">الخصم</th>
              <th className="text-right px-4 py-4 text-[14px] font-semibold text-muted-foreground tracking-wide">الربح</th>
              <th className="text-center px-4 py-4 text-[14px] font-semibold text-muted-foreground tracking-wide">الإجراءات</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry, index) => {
              const hasMultipleItems = entry.items && entry.items.length > 1;
              const isExpanded = expandedRows.has(entry.id);
              const itemCount = entry.items?.length || 1;

              return (
                <Fragment key={entry.id}>
                  <tr
                    className={`border-b border-border/30 hover:bg-accent/50 transition-colors duration-150 group ${
                      selectedIds.includes(entry.id) ? "bg-primary/5" : index % 2 === 0 ? "" : "bg-muted/30"
                    } ${hasMultipleItems ? "cursor-pointer" : ""}`}
                    onClick={() => hasMultipleItems && toggleRowExpansion(entry.id)}
                  >
                    {onSelectionChange && (
                      <td className="px-5 py-4" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={selectedIds.includes(entry.id)}
                          onCheckedChange={(checked) => handleSelectOne(entry.id, !!checked)}
                          className="border-border data-[state=checked]:bg-primary data-[state=checked]:border-primary"
                        />
                      </td>
                    )}
                    <td className="px-4 py-3 text-foreground text-[15px]">{formatDate(entry.saleDate)}</td>
                    <td className="px-4 py-3 text-foreground text-[15px] font-medium hidden lg:table-cell">{entry.sellerName}</td>
                    <td className="px-4 py-3 text-foreground text-[15px] hidden xl:table-cell">{entry.customerName}</td>
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2">
                        {hasMultipleItems ? (
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <div className="flex items-center gap-2">
                                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-primary/10 text-primary">
                                    <Layers className="w-3 h-3" strokeWidth={2} />
                                    {itemCount} عناصر
                                  </span>
                                  {isExpanded ? (
                                    <ChevronUp className="w-4 h-4 text-muted-foreground" />
                                  ) : (
                                    <ChevronDown className="w-4 h-4 text-muted-foreground" />
                                  )}
                                </div>
                              </TooltipTrigger>
                              <TooltipContent className="bg-foreground text-white border-0 rounded-lg px-3 py-2">
                                <p className="text-[12px]">{isExpanded ? "اضغط للطي" : "اضغط للتوسيع"}</p>
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        ) : (
                          <div>
                            <p className="text-[15px] text-foreground">{entry.item}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {entry.color && entry.imei ? `${entry.color} • ${entry.imei}` : entry.color || entry.imei || ""}
                            </p>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right text-[15px] font-medium text-foreground">
                      {entry.priceDinar.toLocaleString()} IQD
                    </td>
                    <td className="px-4 py-3 text-right text-[15px] font-medium hidden lg:table-cell">
                      {entry.discountAmount && entry.discountAmount > 0 ? (
                        <span className="text-red-500">
                          -{entry.discountAmount.toLocaleString()} IQD
                          {entry.discountType === "percentage" && (
                            <span className="text-[10px] text-muted-foreground mr-1">({entry.discountValue}%)</span>
                          )}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right text-[15px] font-medium">
                      {entry.profit != null && entry.profit !== 0 ? (
                        <span className={entry.profit > 0 ? "text-primary" : "text-red-500"}>
                          {entry.profit > 0 ? "+" : ""}{entry.profit.toLocaleString()} IQD
                        </span>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-center gap-0.5 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity duration-200">
                        {onReturnExchange && entry.items && entry.items.some(i => i.status !== "returned") && (
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => {
                                    const firstActiveItem = entry.items!.find(i => i.status !== "returned");
                                    const firstActiveIndex = entry.items!.findIndex(i => i.status !== "returned");
                                    if (firstActiveItem) onReturnExchange(entry, firstActiveIndex, firstActiveItem);
                                  }}
                                  className="h-10 w-10 text-muted-foreground hover:text-amber-500 hover:bg-amber-500/8 rounded-lg transition-colors"
                                >
                                  <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent className="bg-foreground text-white border-0 rounded-lg px-2 py-1">
                                <p className="text-[11px]">إرجاع/تبديل</p>
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        )}
                        {onPrintInvoice && (
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => onPrintInvoice(entry)}
                            className="h-10 w-10 text-muted-foreground hover:text-primary hover:bg-primary/8 rounded-lg transition-colors"
                          >
                            <Printer className="h-4 w-4" strokeWidth={1.75} />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onEdit(entry)}
                          className="h-10 w-10 text-muted-foreground hover:text-primary hover:bg-primary/8 rounded-lg transition-colors"
                        >
                          <Pencil className="h-4 w-4" strokeWidth={1.75} />
                        </Button>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-10 w-10 text-muted-foreground hover:text-destructive hover:bg-destructive/8 rounded-lg transition-colors"
                            >
                              <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent className="bg-card border border-border rounded-lg shadow-lg max-w-sm">
                            <AlertDialogHeader>
                              <AlertDialogTitle className="text-[17px] font-semibold text-foreground text-center">
                                حذف الفاتورة
                              </AlertDialogTitle>
                              <AlertDialogDescription className="text-[15px] text-muted-foreground text-center">
                                هل أنت متأكد من حذف هذه الفاتورة؟ لا يمكن التراجع عن هذا الإجراء.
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
                    </td>
                  </tr>

                  {/* Expanded Items with Edit/Delete buttons */}
                  <AnimatePresence>
                    {hasMultipleItems && isExpanded && (
                      <motion.tr
                        key={`${entry.id}-expanded`}
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.2 }}
                        className="bg-background/50"
                      >
                        <td colSpan={onSelectionChange ? 9 : 8} className="p-0">
                          <div className="px-6 py-3">
                            <table className="w-full">
                              <thead>
                                <tr className="text-[11px] uppercase text-muted-foreground">
                                  <th className="text-right py-2 font-medium">المنتج</th>
                                  <th className="text-right py-2 font-medium">التفاصيل</th>
                                  <th className="text-right py-2 font-medium">الكمية</th>
                                  <th className="text-right py-2 font-medium">السعر</th>
                                  <th className="text-center py-2 font-medium w-24">الإجراءات</th>
                                </tr>
                              </thead>
                              <tbody>
                                {entry.items?.map((item, itemIndex) => (
                                  <tr
                                    key={item.inventoryId || itemIndex}
                                    className={`border-t border-border group/item hover:bg-muted/50 transition-colors ${item.status === "returned" ? "opacity-60" : ""}`}
                                  >
                                    <td className="py-2 text-[15px] text-foreground font-medium">
                                      <div className="flex items-center gap-2">
                                        {item.name || item.model || "-"}
                                        {item.status === "returned" && (
                                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">
                                            مرتجع
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-2 text-[12px] text-muted-foreground">
                                      {item.color ? `${item.color}` : ""}{item.imei ? ` • ${item.imei}` : ""}
                                    </td>
                                    <td className="py-2 text-[15px] text-foreground">
                                      {item.quantity && item.quantity > 1 ? item.quantity : 1}
                                    </td>
                                    <td className="py-2 text-[15px] text-foreground text-right">
                                      {item.priceDinar.toLocaleString()} IQD
                                    </td>
                                    <td className="py-2 text-center">
                                      <div className="flex items-center justify-center gap-1">
                                        {onReturnExchange && item.status !== "returned" && (
                                          <TooltipProvider>
                                            <Tooltip>
                                              <TooltipTrigger asChild>
                                                <Button
                                                  variant="ghost"
                                                  size="icon"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    onReturnExchange(entry, itemIndex, item);
                                                  }}
                                                  className="h-7 w-7 text-muted-foreground hover:text-amber-500 hover:bg-amber-500/10 rounded-md transition-colors"
                                                >
                                                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
                                                </Button>
                                              </TooltipTrigger>
                                              <TooltipContent className="bg-foreground text-white border-0 rounded-lg px-2 py-1">
                                                <p className="text-[11px]">إرجاع/تبديل</p>
                                              </TooltipContent>
                                            </Tooltip>
                                          </TooltipProvider>
                                        )}
                                        {onEditItem && (
                                          <TooltipProvider>
                                            <Tooltip>
                                              <TooltipTrigger asChild>
                                                <Button
                                                  variant="ghost"
                                                  size="icon"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    onEditItem(entry.id, itemIndex, item);
                                                  }}
                                                  className="h-7 w-7 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-md transition-colors"
                                                >
                                                  <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                                                </Button>
                                              </TooltipTrigger>
                                              <TooltipContent className="bg-foreground text-white border-0 rounded-lg px-2 py-1">
                                                <p className="text-[11px]">تعديل</p>
                                              </TooltipContent>
                                            </Tooltip>
                                          </TooltipProvider>
                                        )}
                                        {onDeleteItem && (
                                          <AlertDialog>
                                            <TooltipProvider>
                                              <Tooltip>
                                                <TooltipTrigger asChild>
                                                  <AlertDialogTrigger asChild>
                                                    <Button
                                                      variant="ghost"
                                                      size="icon"
                                                      onClick={(e) => e.stopPropagation()}
                                                      className="h-7 w-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-md transition-colors"
                                                    >
                                                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                                                    </Button>
                                                  </AlertDialogTrigger>
                                                </TooltipTrigger>
                                                <TooltipContent className="bg-foreground text-white border-0 rounded-lg px-2 py-1">
                                                  <p className="text-[11px]">حذف</p>
                                                </TooltipContent>
                                              </Tooltip>
                                            </TooltipProvider>
                                            <AlertDialogContent className="bg-card border border-border rounded-lg shadow-lg max-w-sm">
                                              <AlertDialogHeader>
                                                <AlertDialogTitle className="text-[17px] font-semibold text-foreground text-center">
                                                  حذف العنصر
                                                </AlertDialogTitle>
                                                <AlertDialogDescription className="text-[15px] text-muted-foreground text-center">
                                                  هل تريد حذف "{item.model}" من هذه الفاتورة؟ سيتم تحديث الإجمالي تلقائياً.
                                                </AlertDialogDescription>
                                              </AlertDialogHeader>
                                              <AlertDialogFooter className="flex-row gap-3 sm:justify-center mt-2">
                                                <AlertDialogCancel className="flex-1 m-0 bg-background hover:bg-muted text-foreground border-0 rounded-lg h-11 text-[15px] font-medium">
                                                  إلغاء
                                                </AlertDialogCancel>
                                                <AlertDialogAction
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    onDeleteItem(entry.id, itemIndex);
                                                  }}
                                                  className="flex-1 m-0 bg-destructive hover:bg-destructive text-white border-0 rounded-lg h-11 text-[15px] font-medium"
                                                >
                                                  حذف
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
                          </div>
                        </td>
                      </motion.tr>
                    )}
                  </AnimatePresence>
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
