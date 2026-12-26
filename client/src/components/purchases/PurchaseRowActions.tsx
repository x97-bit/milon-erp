import React from "react";
import { Ban, Edit, MoreHorizontal, Printer, Trash2, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

interface PurchaseRowActionsProps {
  name: string;
  documentActions?: readonly { kind: string; label: string; onSelect: () => void }[];
  onActionOpen?: (opener: HTMLButtonElement) => void;
  canManage?: boolean;
  canSendToMaintenance: boolean;
  canDelete: boolean;
  onEdit: () => void;
  onMaintenance: () => void;
  onDelete: () => void;
  /** Customer purchases: print the signed ownership receipt. */
  onPrintReceipt?: () => void;
  /** Customer purchases: documented void with a reason (replaces delete). */
  onVoid?: () => void;
  /** Customer purchases are never deleted; they are voided with a reason. */
  isCustomerPurchase?: boolean;
}

export function PurchaseRowActions({
  name,
  documentActions = [],
  onActionOpen,
  canManage = false,
  canSendToMaintenance,
  canDelete: canDeleteInput,
  onEdit,
  onMaintenance,
  onDelete,
  onPrintReceipt,
  onVoid,
  isCustomerPurchase = false,
}: PurchaseRowActionsProps) {
  const { text, isRtl } = useWorkspaceLanguage();
  const sourceActions = isCustomerPurchase ? [] : documentActions;
  const canDelete = canManage && canDeleteInput && !isCustomerPurchase;
  canSendToMaintenance = canManage && canSendToMaintenance;
  onVoid = canManage ? onVoid : undefined;
  return (
    <div
      className="pearl05-row-actions flex flex-wrap items-center gap-2"
      dir={isRtl ? "rtl" : "ltr"}
    >
      {canManage && <Button
        type="button"
        variant="outline"
        className="counter-action-secondary min-h-11 gap-1.5 rounded-lg px-3"
        onFocus={event => onActionOpen?.(event.currentTarget)}
        onClick={() => { if (canManage) onEdit(); }}
        aria-label={`${text("تعديل سعر", "Edit price for")} ${name}`}
      >
        <Edit className="h-4 w-4" aria-hidden="true" />{" "}
        {text("تعديل السعر", "Edit price")}
      </Button>}
      {(canSendToMaintenance || canDelete || onPrintReceipt || onVoid || sourceActions.length > 0) && (
        <DropdownMenu dir={isRtl ? "rtl" : "ltr"}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="counter-action-secondary min-h-11 gap-1.5 rounded-lg px-3"
              onFocus={event => onActionOpen?.(event.currentTarget)}
              aria-label={`${text("إجراءات", "Actions for")} ${name}`}
            >
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />{" "}
              {text("الإجراءات", "Actions")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            data-milon-page="SupplierPurchases"
            className="pearl05 pearl05-action-menu milon-v8-panel min-w-44 max-w-[calc(100vw-2rem)] rounded-xl p-1.5 bg-[var(--milon-surface)] text-[var(--milon-ink)] border-[var(--milon-line)]"
          >
            {canSendToMaintenance && (
              <DropdownMenuItem
                onSelect={() => { if (canManage) onMaintenance(); }}
                className="min-h-11 gap-2 rounded-lg"
              >
                <Wrench aria-hidden="true" />
                {text("إرسال للصيانة", "Send to maintenance")}
              </DropdownMenuItem>
            )}
            {sourceActions.map(action => (
              <DropdownMenuItem key={action.kind} className="min-h-11 gap-2 rounded-lg" onSelect={action.onSelect}>
                {action.label}
              </DropdownMenuItem>
            ))}
            {onPrintReceipt && (
              <DropdownMenuItem
                onSelect={onPrintReceipt}
                className="min-h-11 gap-2 rounded-lg"
              >
                <Printer aria-hidden="true" />
                {text("طباعة إيصال الشراء", "Print purchase receipt")}
              </DropdownMenuItem>
            )}
            {(canSendToMaintenance || onPrintReceipt) && (canDelete || onVoid) && (
              <div className="my-1 h-px bg-border" role="separator" />
            )}
            {onVoid && (
              <DropdownMenuItem
                variant="destructive"
                onSelect={onVoid}
                className="pearl05-danger min-h-11 gap-2 rounded-lg break-words whitespace-normal"
              >
                <Ban aria-hidden="true" />
                {text("إلغاء الشراء", "Void purchase")}
              </DropdownMenuItem>
            )}
            {canDelete && (
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => { if (canManage) onDelete(); }}
                className="pearl05-danger min-h-11 gap-2 rounded-lg break-words whitespace-normal"
              >
                <Trash2 aria-hidden="true" />
                {text("حذف", "Delete")} {name}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
