import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/**
 * Milon ERP: Reusable Pagination Component
 * 
 * Provides a consistent pagination UI across all list pages.
 * Supports RTL layout, Arabic labels, and responsive design.
 */

import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface PaginationData {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

interface DataPaginationProps {
  pagination: PaginationData;
  onPageChange: (page: number) => void;
  onLimitChange?: (limit: number) => void;
  showLimitSelector?: boolean;
  limitOptions?: number[];
}

export function DataPagination({
  pagination,
  onPageChange,
  onLimitChange,
  showLimitSelector = true,
  limitOptions = [25, 50, 100],
}: DataPaginationProps) {
  const uiCopy = useDisplayCopy();
  const locale = useDisplayLocale();
  const previousLabel = locale === "en" ? "Previous page" : uiCopy("الصفحة السابقة");
  const nextLabel = locale === "en" ? "Next page" : uiCopy("الصفحة التالية");
  const { page, limit, total, totalPages, hasNext, hasPrev } = pagination;

  if (total === 0) return null;

  const startItem = (page - 1) * limit + 1;
  const endItem = Math.min(page * limit, total);

  return (
    <div className="flex items-center justify-between px-4 py-3 border-t border-border/50 bg-muted/30 rounded-b-xl" dir="rtl">
      {/* Right side: Item range info */}
      <p className="text-sm text-muted-foreground">{uiCopy("عرض ")}{startItem} - {endItem}{uiCopy(" من ")}{total}
      </p>

      {/* Center: Page controls */}
      <div className="flex items-center gap-2">
        <Button
          type="button"
          aria-label={previousLabel}
          title={previousLabel}
          variant="outline"
          size="sm"
          disabled={!hasPrev}
          onClick={() => onPageChange(page - 1)}
          className="rounded-lg border-border/50 h-8 w-8 p-0"
        >
          <ChevronRight aria-hidden="true" className="w-4 h-4" />
        </Button>
        <span role="status" aria-live="polite" aria-atomic="true" className="text-sm text-foreground font-medium px-2 min-w-[60px] text-center">
          <span className="sr-only">{locale === "en" ? "Page " : `${uiCopy("الصفحة")} `}</span>
          {page} / {totalPages}
        </span>
        <Button
          type="button"
          aria-label={nextLabel}
          title={nextLabel}
          variant="outline"
          size="sm"
          disabled={!hasNext}
          onClick={() => onPageChange(page + 1)}
          className="rounded-lg border-border/50 h-8 w-8 p-0"
        >
          <ChevronLeft aria-hidden="true" className="w-4 h-4" />
        </Button>
      </div>

      {/* Left side: Limit selector */}
      {showLimitSelector && onLimitChange ? (
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{uiCopy("لكل صفحة:")}</span>
          <Select
            value={String(limit)}
            onValueChange={(val) => {
              onLimitChange(Number(val));
              onPageChange(1); // Reset to page 1 when limit changes
            }}
          >
            <SelectTrigger aria-label={locale === "en" ? "Items per page" : uiCopy("لكل صفحة:")} className="h-8 w-[70px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {limitOptions.map((opt) => (
                <SelectItem key={opt} value={String(opt)}>
                  {opt}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <div />
      )}
    </div>
  );
}
