import * as React from "react";

type AutoFocusHandler = (event: Event) => void;
const dialogSelector = '[role="dialog"], [role="alertdialog"], [aria-modal="true"]';

// Geometry is intentional: a connected but hidden opener is not a safe fallback.
function isVisible(element: HTMLElement) {
  if (!element.isConnected || element.closest('[hidden], [inert], [aria-hidden="true"]')) {
    return false;
  }
  const view = element.ownerDocument.defaultView;
  if (!view || element.getClientRects().length === 0) return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = view.getComputedStyle(node);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse" ||
      style.opacity === "0"
    ) return false;
  }
  return true;
}

function isOpenDialog(element: HTMLElement) {
  return element.dataset.state !== "closed" && isVisible(element);
}

type Opening = {
  content: HTMLElement;
  opener: HTMLElement;
  parentDialog: HTMLElement | null;
  href: string;
};

/** Supplement modal Radix restoration, never its initial focus or trigger handling. */
export function useDialogOpenerFallback({
  modal,
  onOpenAutoFocus,
  onCloseAutoFocus,
}: {
  modal: boolean;
  onOpenAutoFocus?: AutoFocusHandler;
  onCloseAutoFocus?: AutoFocusHandler;
}) {
  const openingRef = React.useRef<Opening | null>(null);

  const handleOpenAutoFocus = React.useCallback((event: Event) => {
    const content = event.currentTarget;
    const active = content instanceof HTMLElement ? content.ownerDocument.activeElement : null;
    // Radix dispatches this before moving focus. Do not guess an opener from the DOM.
    openingRef.current = modal && content instanceof HTMLElement && active instanceof HTMLElement &&
      active !== active.ownerDocument.body && active !== active.ownerDocument.documentElement &&
      !content.contains(active) && !active.hasAttribute("data-radix-focus-guard")
      ? {
          content,
          opener: active,
          parentDialog: active.closest<HTMLElement>(dialogSelector),
          href: active.ownerDocument.location.href,
        }
      : null;
    onOpenAutoFocus?.(event);
  }, [modal, onOpenAutoFocus]);

  const handleCloseAutoFocus = React.useCallback((event: Event) => {
    const opening = openingRef.current;
    onCloseAutoFocus?.(event);
    // A consumer's preventDefault owns restoration, including deliberate handoffs.
    if (event.defaultPrevented) {
      if (openingRef.current === opening) openingRef.current = null;
      return;
    }
    if (!opening || opening.content !== event.currentTarget) return;

    // Radix's composed handler runs after ours and focuses its semantic trigger.
    // Wait for that synchronous work; never prevent or replace native handling.
    queueMicrotask(() => {
      if (openingRef.current !== opening) return; // A newer opening owns focus now.
      openingRef.current = null;
      const { content, opener, parentDialog, href } = opening;
      const doc = content.ownerDocument;
      const active = doc.activeElement;
      if (
        doc.location.href !== href ||
        opener.ownerDocument !== doc ||
        !isVisible(opener) ||
        opener.matches(":disabled") ||
        opener.closest<HTMLElement>(dialogSelector) !== parentDialog ||
        (parentDialog && !isOpenDialog(parentDialog)) ||
        (active && active !== doc.body && active !== doc.documentElement && !content.contains(active))
      ) return;

      // Do not jump out of a nested modal, a sibling handoff, or a custom modal.
      // Only the opener's still-open modal and its ancestors may remain active.
      const otherContext = Array.from(doc.querySelectorAll<HTMLElement>(dialogSelector)).some(
        dialog => dialog !== content && !content.contains(dialog) && isOpenDialog(dialog) &&
          (!parentDialog || (dialog !== parentDialog && !dialog.contains(parentDialog)))
      );
      if (otherContext) return;
      opener.focus({ preventScroll: true });
    });
  }, [onCloseAutoFocus]);

  return { onOpenAutoFocus: handleOpenAutoFocus, onCloseAutoFocus: handleCloseAutoFocus };
}
