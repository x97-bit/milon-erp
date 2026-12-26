import { useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { toast } from "sonner";

type Shipment = { id: string; companyId: string; version: number; state: string; collectedDinar: number; settledDinar: number };
type Intent = { requestId: string; id: string; version: number; companyId: string; eventDate: string; reason: string };
function scope(id: string) {
  const user = sessionStorage.getItem("authOpenId"), store = sessionStorage.getItem("currentStoreId");
  if (!user || !store) throw new Error("تعذر تأكيد هوية المتجر والمستخدم");
  return `xm:shipping:1:${encodeURIComponent(store)}:${encodeURIComponent(user)}:${encodeURIComponent(id)}`;
}

/** Financial claim transfer: retain the exact intent on an uncertain response. */
export function DeliveryCarrierChange({ shipment, companies, eventDate, reason, canManage, refreshing, onCommitted }: {
  shipment: Shipment; companies: readonly { id: string; name: string; isActive?: boolean | null }[];
  eventDate: string; reason: string; canManage: boolean; refreshing: boolean; onCommitted: () => Promise<void>;
}) {
  const { text } = useWorkspaceLanguage();
  const [saved] = useState(() => {
    try {
      const key = scope(shipment.id), raw = localStorage.getItem(key);
      if (!raw) return { key, intent: null as Intent | null, blocked: false };
      const value = JSON.parse(raw) as Intent;
      if (value.id !== shipment.id || !/^[a-zA-Z0-9][a-zA-Z0-9:_-]{7,127}$/.test(value.requestId) || !Number.isInteger(value.version) || value.version <= 0 ||
        typeof value.companyId !== "string" || !value.companyId || typeof value.reason !== "string" || value.reason.trim().length < 3 || !/^\d{4}-\d{2}-\d{2}$/.test(value.eventDate)) throw new Error("invalid pending intent");
      return { key, intent: value, blocked: false };
    } catch { return { key: "", intent: null as Intent | null, blocked: true }; }
  });
  const [companyId, setCompanyId] = useState(saved.intent?.companyId || "");
  const [uncertain, setUncertain] = useState(!!saved.intent);
  const [committed, setCommitted] = useState(false);
  const intent = useRef<Intent | null>(saved.intent);
  const busy = useRef(false);
  const mutation = trpc.delivery.reassignShipment.useMutation();
  const eligible = ["pending_assignment", "assigned", "failed"].includes(shipment.state) && shipment.collectedDinar === 0 && shipment.settledDinar === 0;
  const valid = companyId && companyId !== shipment.companyId && reason.trim().length >= 3 && /^\d{4}-\d{2}-\d{2}$/.test(eventDate);
  const submit = async () => {
    if (!canManage || saved.blocked || busy.current || committed || (!intent.current && (!eligible || !valid || refreshing))) return;
    busy.current = true;
    try {
      if (scope(shipment.id) !== saved.key) throw new Error("تغيرت جلسة المستخدم أو المتجر؛ لم تُرسل العملية");
      intent.current ??= { requestId: crypto.randomUUID(), id: shipment.id, version: shipment.version, companyId, eventDate, reason: reason.trim() };
      const encoded = JSON.stringify(intent.current);
      const reserve = () => {
        if (scope(shipment.id) !== saved.key) throw new Error("تغيرت الجلسة؛ لم تُرسل العملية");
        const existing = localStorage.getItem(saved.key);
        if (existing && existing !== encoded) throw new Error("يوجد طلب آخر محفوظ؛ لم يُستبدل مرجعه");
        localStorage.setItem(saved.key, encoded);
        if (localStorage.getItem(saved.key) !== encoded) throw new Error("تعذر حفظ مرجع العملية؛ لم تُرسل");
      };
      if (navigator.locks) await navigator.locks.request(saved.key, reserve); else reserve();
      await mutation.mutateAsync(intent.current);
      if (scope(shipment.id) !== saved.key) throw new Error("تغيرت الجلسة؛ احتُفظ بمرجع العملية للمستخدم الأصلي");
      // The command committed. A failed refresh must never offer a second transfer.
      setCommitted(true); setUncertain(false);
      try { localStorage.removeItem(saved.key); } catch { /* A retained committed intent replays safely. */ }
      toast.success(text("تم تبديل الناقل مع حفظ أصل المطالبة", "Carrier changed; original claim preserved"));
      try { await onCommitted(); } catch { toast.error(text("تم التبديل؛ تعذر تحديث العرض. أعد القراءة ولا تكرر العملية.", "Carrier changed; refresh failed. Reload, do not repeat the operation.")); }
    } catch {
      setUncertain(true);
      toast.error(text("لم تتأكد نتيجة تبديل الناقل. إعادة التحقق تستخدم نفس المرجع والطلب فقط.", "Carrier change outcome is uncertain. Verification retries only the same reference and intent."));
    } finally { busy.current = false; }
  };
  if (!canManage) return null;
  return <div className="space-y-2 rounded border p-3">
    <p>{text("تبديل الناقل قبل التحصيل فقط؛ تبقى الفاتورة والحركات الأصلية محفوظة، ولا تُنسب تسوية قديمة غير موزعة تلقائياً.", "Change carrier only before collection. Original invoice and movements remain preserved; legacy unallocated settlements are never inferred.")}</p>
    {saved.blocked && <p role="alert">{text("تعذر قراءة هوية العملية المحفوظة؛ لم تُرسل عملية جديدة. راجع الجلسة والسجل.", "Could not read the saved operation identity; no new operation sent. Review session and history.")}</p>}
    {!eligible && !uncertain && <p role="status">{text("الشحنة غير مؤهلة لتبديل الناقل", "Shipment is not eligible for carrier change")}</p>}
    <label className="block">{text("الناقل البديل", "Replacement carrier")}<select className="min-h-11 w-full border p-2" value={companyId} disabled={mutation.isPending || uncertain || committed || !eligible} onChange={e => setCompanyId(e.target.value)}>
      <option value="">—</option>{companies.filter(c => c.id !== shipment.companyId && c.isActive !== false).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select></label>
    {uncertain && <p role="alert">{text("احتُفظ بالطلب الأصلي؛ لا يُنشأ مرجع جديد عند إعادة التحقق.", "Original request retained; verification creates no new reference.")}</p>}
    {committed && <p role="status">{text("تم الاعتماد؛ حدّث السجل قبل إجراء آخر", "Committed; refresh the register before another action")}</p>}
    <Button type="button" variant="outline" disabled={saved.blocked || mutation.isPending || committed || (!uncertain && (!eligible || !valid || refreshing))} onClick={() => void submit()}>{uncertain ? text("إعادة التحقق بنفس المرجع", "Verify with the same reference") : text("تبديل الناقل", "Change carrier")}</Button>
  </div>;
}
