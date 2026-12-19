import { canOfferInventoryMaintenance } from "@/lib/stockNavigation";
import { Hash, MoreHorizontal, Pencil, Trash2, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { InventoryItem } from "@/types/inventory";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

export function InventoryRowActions({
  item,
  onActionOpen,
  onCount,
  onMaintenance,
  onEdit,
  onDelete,
}: {
  item: InventoryItem;
  onActionOpen?: (opener: HTMLButtonElement) => void;
  onCount: () => void;
  onMaintenance: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { text, isRtl } = useWorkspaceLanguage();
  const name = item.name || item.model || text("العنصر", "item");
  return (
    <div
      className="pearl-inventory-actions flex flex-wrap items-center justify-end gap-2"
      data-inventory-actions
    >
      <Button
        type="button"
        variant="outline"
        onFocus={event => onActionOpen?.(event.currentTarget)}
        onClick={onEdit}
        className="min-h-11 gap-1.5 rounded-xl px-3 text-sm"
        aria-label={`${text("تعديل", "Edit")} ${name}`}
      >
        <Pencil className="h-4 w-4" aria-hidden="true" />
        {text("تعديل", "Edit")}
      </Button>
      <DropdownMenu dir={isRtl ? "rtl" : "ltr"}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 gap-1.5 rounded-xl px-3 text-sm"
            onFocus={event => onActionOpen?.(event.currentTarget)}
            aria-label={`${text("إجراءات", "Actions")} ${name}`}
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            {text("إجراءات", "Actions")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="pearl-inventory-menu max-w-[calc(100vw-2rem)] min-w-44 rounded-xl bg-[var(--milon-surface)] p-1.5 text-[var(--milon-ink)]"
        >
          {item.status === "in_stock" && item.productType !== "phone" && !item.imei && (
            <DropdownMenuItem
              onSelect={onCount}
              className="min-h-11 gap-2 rounded-lg"
            >
              <Hash aria-hidden="true" />
              {text("جرد فعلي", "Physical count")}
            </DropdownMenuItem>
          )}
          {canOfferInventoryMaintenance(item) && (
              <DropdownMenuItem
                onSelect={onMaintenance}
                className="min-h-11 gap-2 rounded-lg"
              >
                <Wrench aria-hidden="true" />
                {text("إرسال للصيانة", "Send to maintenance")}
              </DropdownMenuItem>
            )}
          <DropdownMenuItem
            variant="destructive"
            onSelect={onDelete}
            className="min-h-11 gap-2 rounded-lg break-words"
          >
            <Trash2 aria-hidden="true" />
            {text("حذف", "Delete")} {name}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
