import { useRef, type ReactNode } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";

/** Stock workspace popups share Radix's circular focus scope and opener restoration. */
export function StockDialog({ open, onClose, busy = false, titleId, className, dir, restoreFocusTo, children }: {
  open: boolean;
  onClose: () => void;
  busy?: boolean;
  titleId: string;
  className?: string;
  dir?: "rtl" | "ltr";
  restoreFocusTo?: () => HTMLElement | null;
  children: ReactNode;
}) {
  const opener = useRef<HTMLElement | null>(null);
  const openingHref = useRef("");
  const requestClose = () => { if (!busy) onClose(); };
  return (
    <Dialog open={open} onOpenChange={next => { if (!next) requestClose(); }}>
      <DialogContent
        showCloseButton={false}
        aria-labelledby={titleId}
        aria-describedby={undefined}
        className={className}
        dir={dir}
        onOpenAutoFocus={event => {
          const active = document.activeElement;
          opener.current = restoreFocusTo?.() || (active instanceof HTMLElement && active !== document.body && !(event.currentTarget as HTMLElement).contains(active) ? active : null);
          openingHref.current = window.location.href;
        }}
        onCloseAutoFocus={event => {
          const target = restoreFocusTo?.() || opener.current;
          const content = event.currentTarget as HTMLElement;
          const otherModal = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')).some(node =>
            node !== content && node.dataset.state !== "closed" && !content.contains(node) && !node.contains(target));
          if (!otherModal && target?.isConnected && window.location.href === openingHref.current && !target.matches(":disabled") && !target.closest("[hidden], [inert]")) {
            event.preventDefault(); target.focus({ preventScroll: true });
          }
        }}
        onEscapeKeyDown={event => { if (busy) event.preventDefault(); }}
        onPointerDownOutside={event => { event.preventDefault(); requestClose(); }}
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}
