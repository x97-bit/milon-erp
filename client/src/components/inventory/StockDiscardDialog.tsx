import { useRef } from "react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

/** A separate modal scope keeps the covered draft out of the confirmation's Tab order. */
export function StockDiscardDialog({ open, onKeep, onDiscard, description }: {
  open: boolean;
  onKeep: () => void;
  onDiscard: () => void;
  description: string;
}) {
  const { text, isRtl } = useWorkspaceLanguage();
  const returnFocus = useRef<HTMLElement | null>(null);
  const safeButton = useRef<HTMLButtonElement | null>(null);
  return (
    <AlertDialog open={open} onOpenChange={next => { if (!next) onKeep(); }}>
      <AlertDialogContent className="z-[250] w-full max-w-sm rounded-2xl bg-card p-5" dir={isRtl ? "rtl" : "ltr"}
        onOpenAutoFocus={event => {
          returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          event.preventDefault();
          safeButton.current?.focus();
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true });
        }}>
        <AlertDialogTitle>{text("تجاهل البيانات المدخلة؟", "Discard the entered data?")}</AlertDialogTitle>
        <AlertDialogDescription>{description}</AlertDialogDescription>
        <AlertDialogFooter className="flex gap-2">
          <AlertDialogCancel ref={safeButton} className="h-11 flex-1" onClick={onKeep}>{text("متابعة الإدخال", "Keep editing")}</AlertDialogCancel>
          <AlertDialogAction className="h-11 flex-1 bg-destructive text-destructive-foreground" onClick={onDiscard}>{text("تجاهل", "Discard")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
