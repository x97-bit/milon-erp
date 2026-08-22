/**
 * TableSkeleton - Lightweight skeleton loading component for tables
 * Uses CSS-only shimmer animation for instant rendering (no motion delays)
 */

import { Skeleton } from "@/components/ui/skeleton";

interface TableSkeletonProps {
  /** Number of rows to display */
  rows?: number;
  /** Number of columns to display */
  columns?: number;
  /** Whether to show a header row */
  showHeader?: boolean;
  /** Whether to show stats cards above the table */
  showStats?: number;
  /** Custom column widths (array of tailwind width classes) */
  columnWidths?: string[];
}

export function TableSkeleton({
  rows = 5,
  columns = 6,
  showHeader = true,
  showStats = 0,
  columnWidths,
}: TableSkeletonProps) {
  const getColumnWidth = (index: number) => {
    if (columnWidths && columnWidths[index]) return columnWidths[index];
    const widths = ["w-24", "w-32", "w-20", "w-28", "w-16", "w-36", "w-24", "w-20"];
    return widths[index % widths.length];
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-150">
      {/* Stats Cards Skeleton */}
      {showStats > 0 && (
        <div className={`grid grid-cols-2 md:grid-cols-${Math.min(showStats, 4)} gap-4`}>
          {Array.from({ length: showStats }).map((_, i) => (
            <div
              key={`stat-${i}`}
              className="bg-card border border-border rounded-xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-8 w-8 rounded-lg" />
              </div>
              <Skeleton className="h-7 w-20" />
            </div>
          ))}
        </div>
      )}

      {/* Table Skeleton */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        {/* Header */}
        {showHeader && (
          <div className="border-b border-border px-4 py-3 flex items-center gap-4">
            {Array.from({ length: columns }).map((_, i) => (
              <Skeleton
                key={`header-${i}`}
                className={`h-4 ${getColumnWidth(i)}`}
              />
            ))}
          </div>
        )}

        {/* Rows */}
        <div className="divide-y divide-border">
          {Array.from({ length: rows }).map((_, rowIndex) => (
            <div
              key={`row-${rowIndex}`}
              className="px-4 py-3.5 flex items-center gap-4"
            >
              {Array.from({ length: columns }).map((_, colIndex) => (
                <Skeleton
                  key={`cell-${rowIndex}-${colIndex}`}
                  className={`h-4 ${getColumnWidth(colIndex)} ${
                    colIndex === 0 ? "rounded-md" : ""
                  }`}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * PageSkeleton - Full page skeleton with title, search, and table
 */
export function PageSkeleton({
  stats = 4,
  rows = 6,
  columns = 5,
}: {
  stats?: number;
  rows?: number;
  columns?: number;
}) {
  return (
    <div className="space-y-6 p-6 animate-in fade-in duration-150">
      {/* Page Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-2">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-4 w-48" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-20 rounded-lg" />
          <Skeleton className="h-9 w-24 rounded-lg" />
        </div>
      </div>

      {/* Stats */}
      {stats > 0 && (
        <div className={`grid grid-cols-2 md:grid-cols-4 gap-4`}>
          {Array.from({ length: stats }).map((_, i) => (
            <div
              key={`stat-${i}`}
              className="bg-card border border-border rounded-xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-8 w-8 rounded-lg" />
              </div>
              <Skeleton className="h-7 w-24" />
            </div>
          ))}
        </div>
      )}

      {/* Search Bar */}
      <Skeleton className="h-10 w-full max-w-md rounded-lg" />

      {/* Table */}
      <TableSkeleton rows={rows} columns={columns} />
    </div>
  );
}
