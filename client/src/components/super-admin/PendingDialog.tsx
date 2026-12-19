import { useDisplayCopy } from "@/lib/displayCopy";
import type { ComponentProps } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";

/** Keep the operation's own dialog mounted until its server result arrives. */
export function PendingDialog({ pending, onOpenChange, ...props }: ComponentProps<typeof Dialog> & { pending: boolean }) {
  return <Dialog {...props} onOpenChange={open => { if (!pending) onOpenChange?.(open); }} />;
}

export function PendingDialogContent({ pending, children, ...props }: ComponentProps<typeof DialogContent> & { pending: boolean }) {
  const uiCopy = useDisplayCopy();
  return <DialogContent {...props} showCloseButton={!pending} onEscapeKeyDown={event => { if (pending) event.preventDefault(); props.onEscapeKeyDown?.(event); }} onInteractOutside={event => { if (pending) event.preventDefault(); props.onInteractOutside?.(event); }} aria-busy={pending}>
    {pending && <p role="status">{uiCopy("جارٍ تنفيذ الطلب؛ انتظر النتيجة قبل الإغلاق. / Request in progress; wait for the result before closing.")}</p>}
    <fieldset disabled={pending} className="contents">{children}</fieldset>
  </DialogContent>;
}
