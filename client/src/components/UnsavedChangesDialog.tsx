import { useDisplayCopy } from "@/lib/displayCopy";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface UnsavedChangesDialogProps {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function UnsavedChangesDialog({ open, onConfirm, onCancel }: UnsavedChangesDialogProps) {
  const uiCopy = useDisplayCopy();
  return (
    <AlertDialog open={open} onOpenChange={(isOpen) => { if (!isOpen) onCancel(); }}>
      <AlertDialogContent dir="rtl" className="z-[250]">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-right">{uiCopy("تجاهل التغييرات؟")}</AlertDialogTitle>
          <AlertDialogDescription className="text-right">{uiCopy("لديك بيانات مدخلة لم يتم حفظها. هل أنت متأكد أنك تريد الإغلاق؟ سيتم فقدان جميع التغييرات.")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex-row-reverse gap-2">
          <AlertDialogCancel onClick={onCancel}>{uiCopy("متابعة التعديل")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >{uiCopy("تجاهل والإغلاق")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
