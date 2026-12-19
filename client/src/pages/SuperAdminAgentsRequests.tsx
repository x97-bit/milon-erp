import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { formatAdminDate } from "@/lib/adminDateFormat";

export function AgentAssignedRequests({ agentId }: { agentId: string }) {
  const { text } = useWorkspaceLanguage();
  const [offset, setOffset] = useState(0);
  const query = trpc.superAdmin.agentAssignedRequests.useQuery({ agentId, offset, limit: 20 });
  const result = query.data;
  const states: Record<string, string> = { received: text("تم الاستلام", "Received"), review: text("قيد المراجعة", "Under review"), needs_owner: text("مطلوب إجراء من صاحب المتجر", "Action needed from owner"), activated: text("تم التفعيل", "Activated"), closed: text("أُغلق دون تفعيل", "Closed without activation") };
  const kinds: Record<string, string> = { activation: text("تفعيل", "Activation"), renewal: text("تجديد", "Renewal"), access: text("خيارات الوصول", "Access options") };
  return <section className="mt-6 min-w-0" aria-label={text("طلبات الوكيل المسندة", "Agent assigned requests")} aria-busy={query.isFetching}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="text-lg font-extrabold">{text("الطلبات المسندة المفتوحة", "Open assigned requests")}</h3><Button type="button" variant="outline" className="min-h-11" disabled={query.isFetching} onClick={() => { void query.refetch(); }}>{text("تحديث الطلبات", "Refresh requests")}</Button></div>
    <p className="mb-3 text-sm text-muted-foreground">{text("عرض متابعة فقط. لا يسجل الطلب دفعة أو عمولة؛ يظهر هنا الإسناد الصحيح والنشط فقط.", "Tracking only. A request records no payment or commission; only currently valid assignments appear here.")}</p>
    {query.isError && <div role="alert" className="mb-3 text-[var(--milon-danger)]">{result ? text("تعذّر تحديث الطلبات؛ المعروض آخر قراءة ناجحة.", "Could not refresh requests; showing the last successful read.") : text("تعذّر تحميل الطلبات المسندة. أعد المحاولة.", "Could not load assigned requests. Retry.")}</div>}
    {query.isLoading && !result && <p role="status">{text("جارٍ تحميل الطلبات المسندة…", "Loading assigned requests…")}</p>}
    {result?.enabled === false && <p role="status">{text("ميزة الطلبات معطّلة؛ السجل المالي متاح بشكل مستقل.", "Requests are disabled; the financial ledger remains independently available.")}</p>}
    {result?.enabled && <>
      <p role="status" className="mb-2 text-sm">{text("إجمالي الطلبات المفتوحة المسندة:", "Total open assigned requests:")} <bdi>{result.total}</bdi></p>
      {result.items.length ? <div className="counter-table-wrap max-w-full" role="region" tabIndex={0} aria-label={text("جدول الطلبات المسندة", "Assigned requests table")}><table className="w-full min-w-[600px] text-start text-base"><caption className="sr-only">{text("طلبات مفتوحة مسندة، وليست قيودًا مالية", "Open assigned requests, not financial ledger entries")}</caption><thead><tr>{[text("رقم المتابعة", "Tracking number"), text("المتجر والنوع", "Store and type"), text("الحالة والخطوة التالية", "Status and next step"), text("آخر تحديث", "Last updated")].map(label => <th key={label} scope="col" className="px-3 py-3 text-start">{label}</th>)}</tr></thead><tbody>{result.items.map((request: any) => <tr key={request.id} className="border-t border-[var(--counter-grid)]"><td className="px-3 py-3"><bdi dir="ltr">{request.reference}</bdi></td><td className="px-3 py-3"><bdi>{request.storeName}</bdi><p className="text-sm">{kinds[request.kind] ?? text("نوع غير معروف", "Unknown type")}</p></td><td className="px-3 py-3">{states[request.status] ?? text("حالة غير معروفة", "Unknown status")}<p className="text-sm text-muted-foreground">{request.status === "needs_owner" ? text("بانتظار استكمال صاحب المتجر", "Awaiting owner information") : text("متابعة الوكيل المكلّف", "Assigned agent follow-up")}</p></td><td className="px-3 py-3"><bdi dir="ltr">{formatAdminDate(request.updatedAt)}</bdi></td></tr>)}</tbody></table></div> : !query.isError && <p role="status">{text("لا توجد طلبات مفتوحة مسندة لهذا الوكيل.", "No open requests assigned to this agent.")}</p>}
      <div className="mt-3 flex flex-wrap gap-2"><Button type="button" variant="outline" className="min-h-11" disabled={offset === 0 || query.isFetching} onClick={() => setOffset(Math.max(0, offset - 20))}>{text("السابق", "Previous")}</Button><Button type="button" variant="outline" className="min-h-11" disabled={result.nextOffset === null || query.isFetching} onClick={() => { if (result.nextOffset !== null) setOffset(result.nextOffset); }}>{text("التالي", "Next")}</Button></div>
    </>}
  </section>;
}
