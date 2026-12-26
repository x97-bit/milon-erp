import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import SupplierAccountStatement from "@/pages/SupplierAccountStatement";

/** Read-only review: the purchase form stays mounted, including pending identities. */
export function SupplierStatementReview({ supplierId, onClose }: { supplierId: string | null; onClose: () => void }) {
  const { permissions } = usePermissions();
  const { text, isRtl } = useWorkspaceLanguage();
  return <Dialog open={!!supplierId && permissions.purchasesView === true} onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent dir={isRtl ? "rtl" : "ltr"} className="w-[calc(100%_-_2rem)] max-w-5xl max-h-[90dvh] overflow-y-auto" aria-describedby="supplier-review-description">
      <DialogTitle>{text("مراجعة الكشف مع إبقاء مسودة الشراء", "Review statement and keep purchase draft")}</DialogTitle>
      <DialogDescription id="supplier-review-description">{text("للقراءة فقط؛ الرجوع لا يحفظ الشراء ولا يغيّر بياناته.", "Read only; returning does not save or change the purchase.")}</DialogDescription>
      {supplierId && permissions.purchasesView === true && <SupplierAccountStatement supplierId={supplierId} onBack={onClose} readOnly />}
    </DialogContent>
  </Dialog>;
}
