import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PaginationData } from "@/components/DataPagination";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

export function PurchasePagination({ pagination, onPageChange }: {
  pagination: PaginationData;
  onPageChange: (page: number) => void;
}) {
  const { text, isRtl } = useWorkspaceLanguage();
  const { page, limit, total, totalPages, hasNext, hasPrev } = pagination;
  if (total === 0) return null;
  return (
    <nav aria-label={text("صفحات المشتريات", "Purchase pages")} dir={isRtl ? "rtl" : "ltr"}
      className="flex items-center justify-between px-4 py-3 border-t border-border/50 bg-muted/30 rounded-b-xl">
      <p className="text-sm text-muted-foreground">
        {text("عرض", "Showing")} {(page - 1) * limit + 1} - {Math.min(page * limit, total)} {text("من", "of")} {total}
      </p>
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={!hasPrev}
          aria-label={text("الصفحة السابقة", "Previous page")}
          onClick={() => { if (hasPrev) onPageChange(page - 1); }}
          className="rounded-lg border-border/50 h-8 w-8 p-0">
          {isRtl ? <ChevronRight className="w-4 h-4" aria-hidden="true" /> : <ChevronLeft className="w-4 h-4" aria-hidden="true" />}
        </Button>
        <span className="text-sm text-foreground font-medium px-2 min-w-[60px] text-center" aria-live="polite">{page} / {totalPages}</span>
        <Button type="button" variant="outline" size="sm" disabled={!hasNext}
          aria-label={text("الصفحة التالية", "Next page")}
          onClick={() => { if (hasNext) onPageChange(page + 1); }}
          className="rounded-lg border-border/50 h-8 w-8 p-0">
          {isRtl ? <ChevronLeft className="w-4 h-4" aria-hidden="true" /> : <ChevronRight className="w-4 h-4" aria-hidden="true" />}
        </Button>
      </div>
      <div />
    </nav>
  );
}
