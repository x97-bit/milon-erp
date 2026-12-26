import React, { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Input } from "@/components/ui/input";

export function useCancellationPartConfirmation(id: string | null) {
  const parts = trpc.externalMaintenance.cancellationParts.useQuery({ id: id || "" }, { enabled: Boolean(id), staleTime: 0 });
  const [confirmed, setConfirmed] = useState<Record<string, { checked: boolean; reference: string }>>({});
  useEffect(() => { setConfirmed({}); }, [id]);
  // Key the confirmation to this exact repair and consumed row, never to a name or quantity.
  const key = (partId: string) => `${id}\0${partId}`;
  const rows = parts.data || [];
  const ready = Boolean(id && parts.isSuccess && !parts.isFetching && rows.every(part => confirmed[key(part.partId)]?.checked && confirmed[key(part.partId)]?.reference.trim().length >= 3));
  return { parts, confirmed, key, ready, setConfirmed, returnedParts: rows.map(part => ({ partId: part.partId, quantity: part.quantity, confirmationReference: confirmed[key(part.partId)]?.reference.trim() || "" })) };
}

export function MaintenanceCancellationParts({ review }: { review: ReturnType<typeof useCancellationPartConfirmation> }) {
  const { text } = useWorkspaceLanguage();
  if (review.parts.isError) return <p role="alert">{text("تعذر التحقق من القطع المستهلكة؛ الإلغاء غير متاح حتى تحميل سجلها.", "Consumed parts could not be verified; cancellation is unavailable until their history loads.")}</p>;
  if (!review.parts.isSuccess || review.parts.isFetching) return <p role="status">{text("جارٍ التحقق من تاريخ القطع…", "Checking consumed part history…")}</p>;
  return <div className="mt-3 space-y-3">
    <p className="text-sm text-muted-foreground">{text("رد الودائع بالقناة الأصلية أولاً. الإلغاء لا يسلّم الجهاز ولا يسوّي ديوناً أخرى ولا يضيف رسوم تشخيص. القطعة التالفة أو الباقية في الجهاز ليست مرتجع مخزون؛ راجع معالجة معتمدة منفصلة.", "Refund deposits through their original channel first. Cancellation does not release custody, settle other debts or add diagnosis fees. Damaged parts or parts remaining in the device are not stock returns; use a separately approved disposition.")}</p>
    {(review.parts.data || []).map(part => {
      const key = review.key(part.partId), value = review.confirmed[key] || { checked: false, reference: "" };
      return <div key={part.partId} className="rounded-lg border p-3">
        <label className="flex items-center gap-2"><input type="checkbox" checked={value.checked} onChange={event => review.setConfirmed(previous => ({ ...previous, [key]: { ...value, checked: event.target.checked } }))} />{text("استُرجعت فعلياً وصالحة للمخزون", "Physically returned and fit for stock")}: {part.partName} · {part.quantity}</label>
        <Input className="mt-2" aria-label={text("مرجع استرجاع القطعة", "Part return confirmation reference") + ` ${part.partId}`} minLength={3} maxLength={255} value={value.reference} placeholder={text("مرجع محضر الاسترجاع أو الإقرار", "Return document / acknowledgment reference")} onChange={event => review.setConfirmed(previous => ({ ...previous, [key]: { ...value, reference: event.target.value } }))} />
      </div>;
    })}
  </div>;
}
