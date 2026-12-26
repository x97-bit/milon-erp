import type { Dispatch, SetStateAction } from "react";
import type { useDisplayCopy } from "@/lib/displayCopy";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { canRunWarrantyAction, type WarrantyAction } from "@/pages/warrantyPermissions";
import type { useWarrantyData } from "./useWarrantyData";
import type { useWarrantyDialogState } from "./useWarrantyDialogState";

type WarrantyWorkflowProps = Pick<ReturnType<typeof useWarrantyData>, "refetchWarranties" | "refetchClaims" | "utils"> & Pick<ReturnType<typeof useWarrantyDialogState>, "setShowExtendDialog" | "setShowCreateWarranty" | "setShowVoidDialog" | "setVoidReason" | "setShowCreateClaim" | "setResolutionTarget" | "setResolutionForm"> & { uiCopy: ReturnType<typeof useDisplayCopy>; text: (ar: string, en: string) => string; permissions: Parameters<typeof canRunWarrantyAction>[0]; setSelectedWarranty: Dispatch<SetStateAction<any>> };

/** Mutation lifecycle and financial refresh effects, unchanged from the page. */
export function useWarrantyWorkflow({ uiCopy, text, permissions, refetchWarranties, refetchClaims, utils, setShowExtendDialog, setSelectedWarranty, setShowCreateWarranty, setShowVoidDialog, setVoidReason, setShowCreateClaim, setResolutionTarget, setResolutionForm }: WarrantyWorkflowProps) {
  const runAuthorizedWarrantyAction = (action: WarrantyAction, callback: () => void) => {
    if (!canRunWarrantyAction(permissions, action)) {
      toast.error(text("لا تملك الصلاحية المطلوبة لتنفيذ هذا الإجراء.", "You don't have the required permission to perform this action."));
      return;
    }
    callback();
  };

  const extendMutation = trpc.warranties.extend.useMutation({
    onSuccess: (data) => {
      toast.success(text(uiCopy`تم تمديد الكفالة حتى ${data.newEndDate}`, `Warranty extended until ${data.newEndDate}`));
      refetchWarranties();
      utils.warranties.stats.invalidate();
      setShowExtendDialog(false);
      setSelectedWarranty(null);
    },
    onError: (err) => toast.error(err.message),
  });

  // ============ MUTATIONS ============
  const createWarrantyMutation = trpc.warranties.create.useMutation({
    onSuccess: () => {
      toast.success(text("تم إنشاء الضمان بنجاح", "Warranty created successfully"));
      refetchWarranties();
      utils.warranties.stats.invalidate();
      setShowCreateWarranty(false);
    },
    onError: (err) => toast.error(err.message),
  });

  const voidWarrantyMutation = trpc.warranties.void.useMutation({
    onSuccess: () => {
      toast.success(text("تم إلغاء الضمان", "Warranty voided"));
      refetchWarranties();
      utils.warranties.stats.invalidate();
      setShowVoidDialog(false);
      setVoidReason("");
      setSelectedWarranty(null);
    },
    onError: (err) => toast.error(err.message),
  });

  const createClaimMutation = trpc.warranties.createClaim.useMutation({
    onSuccess: (data) => {
      toast.success(text(uiCopy`تم تسجيل المطالبة: ${data.claimNumber}`, `Claim registered: ${data.claimNumber}`));
      refetchClaims();
      refetchWarranties();
      setShowCreateClaim(false);
    },
    onError: (err) => toast.error(err.message),
  });

  const updateClaimMutation = trpc.warranties.updateClaim.useMutation({
    onSuccess: (data) => {
      if (data.maintenanceId) {
        toast.success(text("تم الموافقة وإنشاء طلب صيانة تلقائياً", "Claim approved and maintenance request created automatically"));
      } else {
        toast.success(text("تم تحديث المطالبة", "Claim updated"));
      }
      refetchClaims();
      refetchWarranties();
    },
    onError: (err) => toast.error(err.message),
  });

  const resolveClaimMutation = trpc.warranties.resolveClaim.useMutation({
    onSuccess: async (data) => {
      toast.success(data.resolution === "replaced" ? text("تم اعتماد الاستبدال وصرف الجهاز من المخزون", "Replacement confirmed and device issued from inventory") : text("تم اعتماد الاسترداد وربط أثره المالي", "Refund confirmed and financial impact linked"));
      setResolutionTarget(null);
      setResolutionForm({ resolution: "replaced", inventoryId: "", refundAmount: 0, refundPaymentMethod: "cash", refundReference: "", resolutionNotes: "", resolutionEvidence: "" });
      await Promise.all([refetchClaims(), refetchWarranties(), utils.warranties.costReport.invalidate(), utils.warranties.replacementInventoryOptions.invalidate()]);
    },
    onError: (err) => toast.error(err.message),
  });

  const syncMaintenanceMutation = trpc.warranties.syncMaintenanceStatus.useMutation({
    onSuccess: (data) => {
      if (data.synced) {
        toast.success(uiCopy`تم مزامنة الحالة: ${data.newStatus === "resolved" ? text("تم الإصلاح", "Repair completed") : text("قيد العمل", "Work in progress")}`);
        refetchClaims();
      } else {
        toast.info(text("لا يوجد تحديث جديد من الصيانة", "No new update from maintenance"));
      }
    },
    onError: (err) => toast.error(err.message),
  });

  return { runAuthorizedWarrantyAction, extendMutation, createWarrantyMutation, voidWarrantyMutation, createClaimMutation, updateClaimMutation, resolveClaimMutation, syncMaintenanceMutation };
}
