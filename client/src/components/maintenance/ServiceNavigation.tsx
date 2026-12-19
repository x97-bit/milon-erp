import React, { type ComponentProps } from "react";
import { AlertDialogContent } from "@/components/ui/alert-dialog";
import { useDialogOpenerFallback } from "@/components/ui/dialog-focus";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** Programmatic service confirmations use the same context-aware fallback as Dialog. */
export function ServiceAlertDialogContent(props: ComponentProps<typeof AlertDialogContent>) {
  const focus = useDialogOpenerFallback({ modal: true, onOpenAutoFocus: props.onOpenAutoFocus, onCloseAutoFocus: props.onCloseAutoFocus });
  return <AlertDialogContent {...props} {...focus} />;
}

/** Required, short enumerations must not toggle a valid selection to an empty value. */
export function RequiredServiceSelect({ id, label, options, value, onValueChange, disabled, className }: {
  id: string; label: string; options: { value: string; label: string }[]; value: string;
  onValueChange: (value: string) => void; disabled?: boolean; className?: string;
}) {
  return <Select value={value} disabled={disabled} onValueChange={next => {
    if (options.some(option => option.value === next)) onValueChange(next);
  }}>
    <SelectTrigger id={id} aria-label={label} className={className}><SelectValue /></SelectTrigger>
    <SelectContent>{options.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
  </Select>;
}

export const serviceRepairStatuses: Record<string, readonly [string, string]> = {
  received: ["مستلم", "Received"],
  in_progress: ["قيد العمل", "In progress"],
  waiting_for_parts: ["بانتظار قطعة", "Waiting for part"],
  awaiting_approval: ["بانتظار الموافقة", "Awaiting approval"],
  qa_pending: ["بانتظار الفحص", "Awaiting inspection"],
  completed: ["جاهز للتسليم", "Ready for delivery"],
  delivered: ["تم التسليم", "Delivered"],
  cancelled: ["ملغي", "Cancelled"],
};

/** Unknown states retain their identity, never imply that work has started. */
export function serviceRepairStatus(status: string): readonly [string, string] {
  return serviceRepairStatuses[status] || [status, status];
}

export function validServiceRecordId(value: string | null): value is string {
  return Boolean(value && value.length <= 128 && /^[A-Za-z0-9_-]+$/.test(value));
}

export function warrantyRepairHref(id: string, claimId?: string) {
  const params = new URLSearchParams({ id, from: "warranty-claim" });
  if (claimId) params.set("claim", claimId);
  return `/maintenance?${params}`;
}

export function warrantyClaimsHref(claimId?: string | null) {
  const params = new URLSearchParams({ tab: "claims" });
  if (claimId && validServiceRecordId(claimId)) params.set("claim", claimId);
  return `/warranties?${params}`;
}
