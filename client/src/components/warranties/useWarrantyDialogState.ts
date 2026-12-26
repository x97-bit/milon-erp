import { useState } from "react";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";

/** The page owns this hook: opening/closing presentation never remounts draft state. */
export function useWarrantyDialogState() {
  const { text } = useWorkspaceLanguage();
  const [showCreateClaim, setShowCreateClaim] = useState(false);
  const [showCreateWarranty, setShowCreateWarranty] = useState(false);
  const [showVoidDialog, setShowVoidDialog] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [resolutionTarget, setResolutionTarget] = useState<any>(null);
  const [decisionTarget, setDecisionTarget] = useState<{ claim: any; decision: "approved" | "rejected" } | null>(null);
  const [resolutionForm, setResolutionForm] = useState({
    resolution: "replaced" as "replaced" | "refunded",
    inventoryId: "",
    refundAmount: 0,
    refundPaymentMethod: "cash" as "cash" | "electronic",
    refundReference: "",
    resolutionNotes: "",
    resolutionEvidence: "",
  });
  const [showExtendDialog, setShowExtendDialog] = useState(false);
  const [extendDays, setExtendDays] = useState(30);
  const [extendReason, setExtendReason] = useState("");
  useWorkspaceLeaveGuard(Boolean((showExtendDialog && extendReason.trim()) || (showVoidDialog && voidReason.trim()) || (resolutionTarget && (resolutionForm.resolutionNotes.trim() || resolutionForm.resolutionEvidence.trim()))), text("لديك تغييرات ضمان غير محفوظة. مغادرة الصفحة؟", "You have unsaved warranty changes. Leave this page?"));
  return { showCreateClaim, setShowCreateClaim, showCreateWarranty, setShowCreateWarranty, showVoidDialog, setShowVoidDialog, voidReason, setVoidReason, resolutionTarget, setResolutionTarget, decisionTarget, setDecisionTarget, resolutionForm, setResolutionForm, showExtendDialog, setShowExtendDialog, extendDays, setExtendDays, extendReason, setExtendReason };
}
