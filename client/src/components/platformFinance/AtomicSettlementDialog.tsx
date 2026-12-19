import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import "./platformFinance.css";

type Review = { agentName: string; beneficiary: string; amount: string; currency: string; balanceBefore: string; balanceAfter: string; reviewToken: string; allocations: { commissionId: string; amount: string; remainingAfter: string }[] };
type PendingCommand = { agentId: string; amount: string; notes: string; requestKey: string; reviewToken: string };
const pendingStorageKey = (agentId: string) => `xm-settlement-pending-v2:${agentId}`;
function readPending(agentId: string): PendingCommand | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(pendingStorageKey(agentId)) ?? "null");
    return value?.agentId === agentId && typeof value.amount === "string" && typeof value.notes === "string" && typeof value.requestKey === "string" && typeof value.reviewToken === "string" ? value : null;
  } catch { return null; }
}
export function SettlementReviewFacts({ review }: { review: Review }) {
  const { text } = useWorkspaceLanguage();
  return <section className="rounded-xl border border-[var(--milon-line)] p-4" aria-label={text("مراجعة التسوية", "Settlement review")}>
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div><dt>{text("الوكيل المورّد", "Remitting agent")}</dt><dd className="font-bold"><bdi>{review.agentName}</bdi></dd></div>
      <div><dt>{text("المستفيد", "Beneficiary")}</dt><dd className="font-bold">{text("مالك المنصة / الإدارة", review.beneficiary)}</dd></div>
      <div><dt>{text("المبلغ المسجّل", "Recorded amount")}</dt><dd className="counter-num text-xl font-bold"><bdi dir="ltr">{review.amount} {review.currency}</bdi></dd></div>
      <div><dt>{text("الرصيد المتوقع بعد التأكيد", "Projected balance after confirmation")}</dt><dd className="counter-num text-xl font-bold"><bdi dir="ltr">{review.balanceAfter} {review.currency}</bdi></dd></div>
    </dl>
    <p className="mt-3 text-sm">{text("الرصيد قبل العملية", "Balance before")}: <bdi dir="ltr">{review.balanceBefore} {review.currency}</bdi></p>
    <ul className="mt-3 space-y-2 text-sm">{review.allocations.map(line => <li key={line.commissionId}><bdi>{line.commissionId}</bdi>: <bdi dir="ltr">{line.amount}</bdi> {text("مخصص؛ المتبقي", "allocated; remaining")} <bdi dir="ltr">{line.remainingAfter}</bdi></li>)}</ul>
  </section>;
}
export default function AtomicSettlementDialog({ agent, defaultAmount, onClose, onSaved }: { agent: { id: string; name: string }; defaultAmount: string; onClose: () => void; onSaved: () => void }) {
  const { text, isRtl } = useWorkspaceLanguage();
  const [pending, setPending] = useState<PendingCommand | null>(() => readPending(agent.id));
  const [amount, setAmount] = useState(() => pending?.amount ?? defaultAmount);
  const [notes, setNotes] = useState(() => pending?.notes ?? "");
  const [review, setReview] = useState<Review | null>(null);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const preview = trpc.superAdmin.finance.settlementReview.useMutation({ onSuccess: data => { setReview(data); setRequestKey(crypto.randomUUID()); setError(""); }, onError: e => setError(e.message) });
  const clearPending = () => { sessionStorage.removeItem(pendingStorageKey(agent.id)); setPending(null); };
  const commit = trpc.superAdmin.finance.settlementCommit.useMutation({ onSuccess: () => { clearPending(); onSaved(); }, onError: e => {
    setError(e.message);
    // Known domain rejection proves the transaction did not commit. Transport errors
    // do not: retain exactly the command until a same-key replay resolves it.
    if (["CONFLICT", "BAD_REQUEST", "PRECONDITION_FAILED", "NOT_FOUND"].includes(e.data?.code ?? "")) { clearPending(); setReview(null); }
  } });
  const busy = preview.isPending || commit.isPending;
  const send = () => {
    if (pending) { commit.mutate(pending); return; }
    if (!review) return;
    const command = { agentId: agent.id, amount, notes, requestKey, reviewToken: review.reviewToken };
    try { sessionStorage.setItem(pendingStorageKey(agent.id), JSON.stringify(command)); }
    catch { setError(text("تعذّر حفظ مفتاح إعادة المحاولة؛ لم تُرسل التسوية.", "Could not retain the retry key; settlement was not sent.")); return; }
    setPending(command); commit.mutate(command);
  };
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}><DialogContent dir={isRtl ? "rtl" : "ltr"} className="counter-system xm-finance-dialog max-h-[90dvh] overflow-y-auto sm:max-w-xl">
    <DialogTitle>{text("تسوية ذرّية موثّقة", "Atomic recorded settlement")}</DialogTitle>
    <DialogDescription>{text("تسجيل تسوية فقط؛ لا يرسل هذا الزر دفعة إلكترونية. تُحفظ الحصة والإيصال والرصيد معاً. لا يتغير ربح الوكيل.", "This records a settlement; it does not send an electronic payment. Allocations, receipt and balance save together. Agent earnings do not change.")}</DialogDescription>
    <Label htmlFor="atomic-amount">{text("المبلغ (IQD)، دون تقريب", "Amount (IQD), no rounding")}</Label>
    <Input id="atomic-amount" inputMode="decimal" dir="ltr" value={amount} disabled={busy || Boolean(pending)} onChange={e => { setAmount(e.target.value); setReview(null); }} />
    <Label htmlFor="atomic-notes">{text("ملاحظات", "Notes")}</Label><Input id="atomic-notes" value={notes} disabled={busy || Boolean(pending)} onChange={e => { setNotes(e.target.value); setReview(null); }} />
    <Button type="button" disabled={busy || !amount} variant="outline" className="min-h-11" onClick={() => pending ? send() : preview.mutate({ agentId: agent.id, amount, notes })}>{pending ? text("إعادة إرسال الأمر نفسه لاسترداد النتيجة", "Retry same command to recover result") : text("مراجعة المبلغ والمستفيد والرصيد", "Review amount, beneficiary and balance")}</Button>
    {review && <SettlementReviewFacts review={review} />}
    {pending && <p role="status" className="rounded-xl border p-3">{text("قد تكون التسوية حُفظت. لا تنشئ عملية أخرى؛ إعادة المحاولة تستخدم المفتاح نفسه حتى بعد إغلاق النافذة.", "The settlement may have saved. Do not create another operation; retry uses the same key even after closing this dialog.")}</p>}
    {error && <p role="alert" className="break-words rounded-xl border p-3 text-[var(--milon-danger)]">{error}</p>}
    <Button type="button" className="min-h-12" disabled={busy || (!review && !pending)} onClick={send}>{busy ? text("جارٍ الحفظ…", "Saving…") : pending ? text("استرداد نتيجة التسوية بالمفتاح نفسه", "Recover settlement with same key") : text("تأكيد التسوية المراجعة", "Confirm reviewed settlement")}</Button>
    <p className="text-sm text-muted-foreground">{text("عند التعارض يبقى المبلغ والملاحظات؛ أعد المراجعة. لا تُصحح فروقات السجل القديم تلقائياً.", "On conflict, amount and notes stay. Review again. Historical discrepancies are never corrected automatically.")}</p>
  </DialogContent></Dialog>;
}
