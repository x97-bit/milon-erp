import type { ComponentProps } from "react";
import { SortableHeader as ExistingSortableHeader } from "@/components/SortableHeader";
import "@/styles/ux14-targets.css";

export { useTableSort } from "@/components/SortableHeader";

/** UX-14: enlarge only the inventory/purchases header button, not its row or icons. */
export function SortableHeader({
  className = "",
  ...props
}: ComponentProps<typeof ExistingSortableHeader>) {
  return (
    <ExistingSortableHeader
      {...props}
      className={`xm-ux14-sort-target ${className}`}
    />
  );
}
