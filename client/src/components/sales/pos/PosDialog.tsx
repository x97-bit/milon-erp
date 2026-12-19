import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
/**
 * Flat, Windows-style message box for the cashier screen, built on the shared
 * Radix dialog (focus trap, Esc, scroll lock and portal stay the same).
 */
import * as React from "react";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { PosIcon } from "./posIcons";

type PosDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
  bodyClassName?: string;
  /** Element focused when the dialog opens (default: Radix picks the first focusable). */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  /** Element focused after the dialog closes (default: the element that opened it). */
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  testId?: string;
};

export function PosDialog({
  open,
  onOpenChange,
  title,
  children,
  footer,
  wide = false,
  bodyClassName,
  initialFocusRef,
  returnFocusRef,
  testId,
}: PosDialogProps) {
  const { text, isRtl } = useWorkspaceLanguage();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir={isRtl ? "rtl" : "ltr"}
        showCloseButton={false}
        aria-describedby={undefined}
        data-testid={testId}
        data-milon-page="NewSale"
        className={cn("milon-pos-dialog pos-dlg", wide && "wide")}
        onOpenAutoFocus={(event) => {
          const target = initialFocusRef?.current;
          if (target) {
            event.preventDefault();
            target.focus();
          }
        }}
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef?.current;
          if (target) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <div className="dlg-title">
          <DialogTitle>{title}</DialogTitle>
          <DialogClose className="dlg-x" aria-label={text("إغلاق", "Close")}>
            <PosIcon name="close" size={18} />
          </DialogClose>
        </div>
        <div className={cn("dlg-body milon-v8-dialog-body", bodyClassName)}>{children}</div>
        {footer ? <div className="dlg-foot milon-v8-dialog-footer">{footer}</div> : null}
      </DialogContent>
    </Dialog>
  );
}
