/**
 * SkeletonLoaders - Lightweight CSS-only skeleton components
 * No framer-motion delays - instant rendering with shimmer animation
 */

import { Skeleton } from "@/components/ui/skeleton";

// Base skeleton component with shimmer effect (uses shadcn Skeleton)
function SkeletonBase({ className = "" }: { className?: string }) {
  return <Skeleton className={className} />;
}

// Table skeleton loader
export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex gap-4 p-4 bg-secondary/50 rounded-lg">
        {[1, 2, 3, 4, 5].map((i) => (
          <SkeletonBase key={i} className="h-4 flex-1" />
        ))}
      </div>
      {/* Rows */}
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex gap-4 p-4 border border-border rounded-lg"
        >
          {[1, 2, 3, 4, 5].map((j) => (
            <SkeletonBase key={j} className="h-4 flex-1" />
          ))}
        </div>
      ))}
    </div>
  );
}

// Stats card skeleton
export function StatCardSkeleton() {
  return (
    <div className="p-6 bg-card rounded-xl border border-border">
      <div className="flex items-center justify-between mb-4">
        <SkeletonBase className="h-4 w-24" />
        <SkeletonBase className="h-10 w-10 rounded-full" />
      </div>
      <SkeletonBase className="h-8 w-32 mb-2" />
      <SkeletonBase className="h-3 w-20" />
    </div>
  );
}

// Stats grid skeleton
export function StatsGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {Array.from({ length: count }).map((_, i) => (
        <StatCardSkeleton key={i} />
      ))}
    </div>
  );
}

// Form skeleton
export function FormSkeleton() {
  return (
    <div className="space-y-4 p-6 bg-card rounded-xl border border-border">
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className="space-y-2">
          <SkeletonBase className="h-4 w-20" />
          <SkeletonBase className="h-10 w-full rounded-lg" />
        </div>
      ))}
      <SkeletonBase className="h-10 w-full rounded-lg mt-6" />
    </div>
  );
}

// Page header skeleton
export function PageHeaderSkeleton() {
  return (
    <div className="mb-6">
      <SkeletonBase className="h-8 w-48 mb-2" />
      <SkeletonBase className="h-4 w-64" />
    </div>
  );
}

// Full page loading skeleton
export function PageSkeleton() {
  return (
    <div className="p-6 space-y-6 animate-in fade-in duration-150">
      <PageHeaderSkeleton />
      <StatsGridSkeleton count={4} />
      <TableSkeleton rows={5} />
    </div>
  );
}

// Card skeleton
export function CardSkeleton({ className = "" }: { className?: string }) {
  return (
    <div className={`p-4 bg-card rounded-xl border border-border ${className}`}>
      <SkeletonBase className="h-4 w-3/4 mb-3" />
      <SkeletonBase className="h-3 w-1/2 mb-2" />
      <SkeletonBase className="h-3 w-2/3" />
    </div>
  );
}

// List item skeleton
export function ListItemSkeleton() {
  return (
    <div className="flex items-center gap-4 p-4 border-b border-border">
      <SkeletonBase className="h-12 w-12 rounded-full" />
      <div className="flex-1 space-y-2">
        <SkeletonBase className="h-4 w-1/3" />
        <SkeletonBase className="h-3 w-1/2" />
      </div>
      <SkeletonBase className="h-8 w-20 rounded-lg" />
    </div>
  );
}

// Export all
export { SkeletonBase };
