import React from "react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { ServiceAlertDialogContent } from "./ServiceNavigation";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

export function ServiceUnsavedChangesDialog({ open, onConfirm, onCancel }: { open: boolean; onConfirm: () => void; onCancel: () => void }) {
  const { text, isRtl } = useWorkspaceLanguage();
  return <AlertDialog open={open} onOpenChange={next => { if (!next) onCancel(); }}>
    <ServiceAlertDialogContent dir={isRtl ? "rtl" : "ltr"} className="z-[250]">
      <AlertDialogHeader>
        <AlertDialogTitle>{text("تجاهل التغييرات؟", "Discard changes?")}</AlertDialogTitle>
        <AlertDialogDescription>{text("لديك بيانات لم يتم حفظها. الإغلاق يتجاهل هذه التغييرات.", "You have unsaved data. Closing discards these changes.")}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel onClick={onCancel}>{text("متابعة التعديل", "Continue editing")}</AlertDialogCancel>
        <AlertDialogAction onClick={onConfirm}>{text("تجاهل والإغلاق", "Discard and close")}</AlertDialogAction>
      </AlertDialogFooter>
    </ServiceAlertDialogContent>
  </AlertDialog>;
}
