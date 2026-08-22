import { ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";

export type SortDirection = "asc" | "desc" | null;

interface SortableHeaderProps {
  label: string;
  field: string;
  currentSortField: string | null;
  currentSortDirection: SortDirection;
  onSort: (field: string) => void;
  className?: string;
}

export function SortableHeader({
  label,
  field,
  currentSortField,
  currentSortDirection,
  onSort,
  className = "",
}: SortableHeaderProps) {
  const isActive = currentSortField === field;

  return (
    <button
      type="button"
      onClick={() => onSort(field)}
      className={`flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors cursor-pointer select-none group ${className}`}
    >
      <span>{label}</span>
      <span className="inline-flex">
        {isActive && currentSortDirection === "asc" ? (
          <ArrowUp className="w-3.5 h-3.5 text-primary" />
        ) : isActive && currentSortDirection === "desc" ? (
          <ArrowDown className="w-3.5 h-3.5 text-primary" />
        ) : (
          <ArrowUpDown className="w-3.5 h-3.5 opacity-0 group-hover:opacity-50 transition-opacity" />
        )}
      </span>
    </button>
  );
}

/**
 * Hook to manage sort state for a table
 */
import { useState, useCallback, useMemo } from "react";

export function useTableSort<T>(data: T[], defaultField?: string, defaultDirection?: SortDirection) {
  const [sortField, setSortField] = useState<string | null>(defaultField || null);
  const [sortDirection, setSortDirection] = useState<SortDirection>(defaultDirection || null);

  const handleSort = useCallback((field: string) => {
    if (sortField === field) {
      // Cycle: asc -> desc -> null
      if (sortDirection === "asc") {
        setSortDirection("desc");
      } else if (sortDirection === "desc") {
        setSortField(null);
        setSortDirection(null);
      } else {
        setSortDirection("asc");
      }
    } else {
      setSortField(field);
      setSortDirection("asc");
    }
  }, [sortField, sortDirection]);

  const sortedData = useMemo(() => {
    if (!sortField || !sortDirection) return data;

    return [...data].sort((a: any, b: any) => {
      let aVal = a[sortField];
      let bVal = b[sortField];

      // Handle nested fields (e.g., "supplier.name")
      if (sortField.includes(".")) {
        const parts = sortField.split(".");
        aVal = parts.reduce((obj, key) => obj?.[key], a);
        bVal = parts.reduce((obj, key) => obj?.[key], b);
      }

      // Handle null/undefined
      if (aVal == null && bVal == null) return 0;
      if (aVal == null) return sortDirection === "asc" ? 1 : -1;
      if (bVal == null) return sortDirection === "asc" ? -1 : 1;

      // Handle dates
      if (typeof aVal === "string" && /^\d{4}-\d{2}-\d{2}/.test(aVal)) {
        aVal = new Date(aVal).getTime();
        bVal = new Date(bVal).getTime();
      }

      // Handle numbers
      if (typeof aVal === "number" && typeof bVal === "number") {
        return sortDirection === "asc" ? aVal - bVal : bVal - aVal;
      }

      // Handle strings
      const aStr = String(aVal).toLowerCase();
      const bStr = String(bVal).toLowerCase();
      const comparison = aStr.localeCompare(bStr, "ar");
      return sortDirection === "asc" ? comparison : -comparison;
    });
  }, [data, sortField, sortDirection]);

  return {
    sortField,
    sortDirection,
    handleSort,
    sortedData,
  };
}
