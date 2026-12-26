import { useRef, useState } from "react";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { trpc } from "@/lib/trpc";
import { businessDate } from "@shared/businessDate";
import { toast } from "sonner";
import { Wrench } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

// Mounted only for a selected, purchase-linked phone. The native procedure owns
// store scoping, permission enforcement, and the atomic maintenance transition.
export function InventoryMaintenanceDialog({
  purchaseId,
  canSend,
  onClose,
}: {
  purchaseId: string;
  canSend: boolean;
  onClose: () => void;
}) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const utils = trpc.useUtils();
  const sendToMaintenance =
    trpc.supplierPurchases.sendToMaintenance.useMutation();
  const maintenanceOpenerRef = useRef<HTMLElement | null>(null);
  const inFlight = useRef(false);
  const [isSending, setIsSending] = useState(false);
  const [maintenanceForm, setMaintenanceForm] = useState({
    description: "",
    technicianName: "",
  });
  const isBusy = isSending || sendToMaintenance.isPending;

  const handleSend = async () => {
    if (!canSend) {
      toast.error(
        uiCopy("يتطلب إرسال الجهاز للصيانة صلاحية إدارة المخزون وإدارة المشتريات")
      );
      return;
    }
    if (inFlight.current || isBusy) return;
    inFlight.current = true;
    setIsSending(true);
    try {
      // A free-text technician name is a note, never an employee assignment.
      const description = [
        maintenanceForm.description.trim(),
        maintenanceForm.technicianName.trim()
          ? `ملاحظة الفني: ${maintenanceForm.technicianName.trim()}`
          : "",
      ]
        .filter(Boolean)
        .join("\n");
      const result = await sendToMaintenance.mutateAsync({
        purchaseId,
        maintenanceDate: businessDate(),
        description: description || undefined,
      });
      if (!result?.maintenanceId)
        throw new Error(
          "تعذر تأكيد إنشاء سجل الصيانة؛ حدّث القائمة قبل المحاولة مجدداً"
        );
      const refreshed = await Promise.allSettled([
        utils.maintenance.list.invalidate(),
        utils.inventory.invalidate(),
        utils.supplierPurchases.invalidate(),
      ]);
      toast.success(uiCopy("تم إرسال الجهاز للصيانة"));
      if (refreshed.some(result => result.status === "rejected")) {
        toast.error(
          uiCopy("تم إنشاء سجل الصيانة، لكن تعذر تحديث بعض القوائم؛ يرجى تحديث الصفحة")
        );
      }
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : uiCopy("تعذر إرسال الجهاز للصيانة")
      );
    } finally {
      inFlight.current = false;
      setIsSending(false);
    }
  };

  return (
    <AlertDialog
      open={canSend}
      onOpenChange={open => {
        if (!open && !inFlight.current) onClose();
      }}
    >
      <AlertDialogContent onOpenAutoFocus={() => { maintenanceOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }} onCloseAutoFocus={event => { if (maintenanceOpenerRef.current?.isConnected) { event.preventDefault(); maintenanceOpenerRef.current.focus(); } }} className="counter-system pearl-inventory-modal border border-[#DCE1E7] bg-white shadow-none">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-[1.1875rem] font-extrabold text-[#18283E]">
            {text("إرسال للصيانة", "Send to maintenance")}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-[0.9375rem] text-[#5D6A7A]">
            {text(
              "سيتم إرسال هذا العنصر إلى قسم الصيانة",
              "This item will be sent to the maintenance workspace"
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-4 py-4">
          <div>
            <Label
              htmlFor="inventory-maintenance-description"
              className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
            >
              {text("وصف المشكلة", "Issue description")}
            </Label>
            <Input
              id="inventory-maintenance-description"
              value={maintenanceForm.description}
              disabled={isBusy}
              onChange={e =>
                setMaintenanceForm({
                  ...maintenanceForm,
                  description: e.target.value,
                })
              }
              placeholder={text(
                "وصف المشكلة أو الصيانة المطلوبة...",
                "Describe the issue or required maintenance…"
              )}
              className="h-12 border-[#DCE1E7] bg-white"
            />
          </div>
          <div>
            <Label
              htmlFor="inventory-maintenance-technician-note"
              className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
            >
              {text("اسم الفني (ملاحظة فقط)", "Technician name (note only)")}
            </Label>
            <Input
              id="inventory-maintenance-technician-note"
              value={maintenanceForm.technicianName}
              disabled={isBusy}
              onChange={e =>
                setMaintenanceForm({
                  ...maintenanceForm,
                  technicianName: e.target.value,
                })
              }
              placeholder={text("اسم الفني المسؤول...", "Technician name…")}
              className="h-12 border-[#DCE1E7] bg-white"
            />
            <p className="mt-2 text-xs text-[#5D6A7A]">
              {text(
                "التكليف الرسمي للفني يتم من قسم الصيانة.",
                "Assign the technician officially in the maintenance workspace."
              )}
            </p>
          </div>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel
            disabled={isBusy}
            className="counter-action-secondary h-11 px-5 text-[0.9375rem]"
          >
            {text("إلغاء", "Cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={!canSend || isBusy}
            onClick={event => {
              event.preventDefault();
              void handleSend();
            }}
            className="h-11 border border-[#18283E] bg-[#18283E] px-5 text-[0.9375rem] font-bold text-white hover:bg-[#18283E]"
          >
            <Wrench className="me-2 h-4 w-4" aria-hidden="true" />
            {isBusy
              ? text("جاري الإرسال...", "Sending…")
              : text("إرسال للصيانة", "Send to maintenance")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
