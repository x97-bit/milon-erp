import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import "./platformFinance.css";

const fields = ["name", "annualAmountIQD", "maxUsers", "maxProducts", "maxMonthlySales", "storageQuotaMB"] as const;
const labels = { name: ["اسم الخطة", "Plan name"], annualAmountIQD: ["السعر السنوي IQD", "Annual price IQD"], maxUsers: ["المستخدمون", "Users"], maxProducts: ["المنتجات", "Products"], maxMonthlySales: ["المبيعات الشهرية", "Monthly sales"], storageQuotaMB: ["المساحة MB", "Storage MB"] };
export default function VersionedPlanDialog({ plan, proposalId, onClose, onSaved }: { plan: { id: string; name: string; annualAmountIQD: number; maxUsers: number; maxProducts: number; maxMonthlySales: number; storageQuotaMB: number }; proposalId?: string; onClose: () => void; onSaved: () => void }) {
  const { text, isRtl } = useWorkspaceLanguage();
  const review = trpc.superAdmin.finance.planReview.useQuery({ planId: plan.id });
  const [draft, setDraft] = useState(() => Object.fromEntries(fields.map(field => [field, String(plan[field])])) as Record<typeof fields[number], string>);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const done = () => { setError(""); setNotice(text("تم تسجيل القرار؛ الأسعار والحالة أدناه من الخادم.", "Decision recorded; the price and state below are from the server.")); setRequestKey(crypto.randomUUID()); void review.refetch(); onSaved(); };
  const reject = (e: { message: string }) => { setError(e.message); void review.refetch(); };
  const propose = trpc.superAdmin.finance.planPropose.useMutation({ onSuccess: done, onError: reject });
  const approve = trpc.superAdmin.finance.planApprove.useMutation({ onSuccess: done, onError: reject });
  const suspend = trpc.superAdmin.finance.planSuspend.useMutation({ onSuccess: done, onError: reject });
  const reactivate = trpc.superAdmin.finance.planReactivate.useMutation({ onSuccess: done, onError: reject });
  const busy = propose.isPending || approve.isPending || suspend.isPending || reactivate.isPending;
  const data = review.data;
  const lifecycle = data && { planId: plan.id, requestKey, baseVersion: data.version, baseHash: data.hash, reason };
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}><DialogContent dir={isRtl ? "rtl" : "ltr"} className="counter-system xm-finance-dialog max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
    <DialogTitle>{text("مراجعة سعر بإصدار محدد", "Version-bound pricing review")}</DialogTitle>
    <DialogDescription>{text("الاعتماد يتحقق من السعر والحالة داخل المعاملة. يبقى الاقتراح عند التعارض. إعادة تفعيل خطة موقوفة قرار منفصل.", "Approval checks price and state inside the transaction. Conflicts retain the proposal. Reactivating a suspended plan is a separate decision.")}</DialogDescription>
    {review.isLoading && <p role="status">{text("جارٍ تحميل المراجعة…", "Loading review…")}</p>}
    {review.error && <p role="alert">{review.error.message}</p>}
    {data && <p className="rounded-xl border p-3">{text("السعر الحالي / الحالة / الإصدار", "Current price / state / version")}: <bdi dir="ltr">{data.snapshot.annualAmountIQD} IQD / {data.snapshot.status} / v{data.version}</bdi></p>}
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{fields.map(field => <div key={field}><Label htmlFor={`v2-${field}`}>{text(labels[field][0], labels[field][1])}</Label><Input id={`v2-${field}`} value={draft[field]} disabled={busy} onChange={e => { setDraft(old => ({ ...old, [field]: e.target.value })); setRequestKey(crypto.randomUUID()); }} /></div>)}</div>
    <Label htmlFor="v2-reason">{text("سبب قابل للتدقيق", "Auditable reason")}</Label><Input id="v2-reason" value={reason} disabled={busy} onChange={e => { setReason(e.target.value); setRequestKey(crypto.randomUUID()); }} />
    {error && <p role="alert" className="break-words rounded-xl border p-3 text-[var(--milon-danger)]">{error}</p>}{notice && <p role="status">{notice}</p>}
    <Button disabled={busy || !data || reason.length < 4} className="min-h-11" onClick={() => { if (data) propose.mutate({ planId: plan.id, requestKey, baseVersion: data.version, baseHash: data.hash, name: draft.name, annualAmountIQD: Number(draft.annualAmountIQD), maxUsers: Number(draft.maxUsers), maxProducts: Number(draft.maxProducts), maxMonthlySales: Number(draft.maxMonthlySales), storageQuotaMB: Number(draft.storageQuotaMB), reason }); }}>{text("حفظ اقتراح من هذه المراجعة", "Save proposal from this review")}</Button>
    {proposalId && data && !data.proposals.some(p => p.id === proposalId && p.status === "pending") && <p role="alert">{text("الاقتراح المرتبط غير متاح أو لم يعد معلقاً؛ لم يُفتح اقتراح آخر.", "Linked proposal unavailable or no longer pending; no other proposal was opened.")}</p>}
    {data?.proposals.filter(p => p.status === "pending" && (!proposalId || p.id === proposalId)).map(proposal => <section key={proposal.id} data-finance-proposal={proposal.id} className="space-y-3 rounded-xl border p-3"><p>{text("اقتراح محفوظ؛ الإصدار المراجع", "Saved proposal; reviewed version")} <bdi dir="ltr">v{proposal.baseVersion}</bdi></p><pre dir="ltr" className="whitespace-pre-wrap break-words text-sm">{proposal.draft}</pre><Button disabled={busy || reason.length < 4 || !data || proposal.baseHash !== data.hash || proposal.baseVersion !== data.version} className="min-h-11" onClick={() => approve.mutate({ proposalId: proposal.id, requestKey, baseVersion: proposal.baseVersion, baseHash: proposal.baseHash, reason })}>{text("اعتماد هذا السعر فقط", "Approve this price only")}</Button>{(proposal.baseHash !== data.hash || proposal.baseVersion !== data.version) && <p role="alert">{text("تعارض: الاقتراح محفوظ؛ يلزم اقتراح جديد ومراجعة جديدة.", "Conflict: draft retained; a new proposal and fresh review are required.")}</p>}</section>)}
    <div className="flex flex-wrap gap-3"><Button variant="outline" className="min-h-11" disabled={busy || !lifecycle || reason.length < 4 || data?.snapshot.status === "retired"} onClick={() => { if (lifecycle) suspend.mutate(lifecycle); }}>{text("إيقاف منفصل", "Separate suspension")}</Button><Button variant="outline" className="min-h-11" disabled={busy || !lifecycle || reason.length < 4 || data?.snapshot.status !== "retired"} onClick={() => { if (lifecycle && window.confirm(text("إعادة تفعيل هذه الخطة قرار منفصل. هل تؤكد؟", "Reactivation is a separate decision. Confirm?"))) reactivate.mutate(lifecycle); }}>{text("إعادة تفعيل — قرار مستقل", "Reactivate — separate decision")}</Button></div>
    <Button variant="ghost" className="min-h-11" disabled={busy || review.isFetching} onClick={() => { void review.refetch(); }}>{text("تحديث المراجعة دون حذف المسودة", "Refresh review without deleting draft")}</Button>
  </DialogContent></Dialog>;
}
