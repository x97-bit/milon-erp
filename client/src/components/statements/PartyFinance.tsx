import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { businessDate } from "@shared/businessDate";
import { words, type Lang } from "./words";

type Claim = { sourceType: "debt" | "supplier"; sourceId: string; side: "receivable" | "payable"; currency: "IQD" | "USD"; remaining: string };
type Target = Pick<Claim, "sourceType" | "sourceId" | "currency"> & { amount: string; expectedRemaining: string };
type Common = { partyId: string; requestId: string; effectiveDate: string; reason: string; approved: true };
type Pending = { kind: "allocate"; input: Common & { advanceId: string; targets: Target[] } } |
  { kind: "setoff"; input: Common & { receivable: Target; payable: Target } } |
  { kind: "reverse"; input: Common & { settlementId: string } } |
  { kind: "refund"; input: Common & { advanceId: string; amount: string } };
const claimKey = (c: Claim) => `${c.sourceType}:${c.sourceId}:${c.currency}`;
const target = (c: Claim, amount: string): Target => ({ sourceType: c.sourceType, sourceId: c.sourceId, currency: c.currency, expectedRemaining: c.remaining, amount });
function storageKey(partyId: string) {
  const store = sessionStorage.getItem("currentStoreId"), user = sessionStorage.getItem("authOpenId");
  if (!store || store === "default" || !user) throw Error("Missing session");
  return `xm-party-finance-v1:${JSON.stringify([store, user, partyId])}`;
}
export function PartyFinance({ partyId, lang, canWrite }: { partyId: string; lang: Lang; canWrite: boolean }) {
  const t = words(lang), api = trpc.useUtils();
  const balances = trpc.unified.financeBalances.useQuery({ partyId }, { retry: false });
  const claims = trpc.unified.financeClaims.useQuery({ partyId }, { retry: false });
  const allocate = trpc.unified.allocateAdvance.useMutation({ retry: false });
  const setoff = trpc.unified.setoff.useMutation({ retry: false });
  const reverse = trpc.unified.reverseAllocation.useMutation({ retry: false });
  const refund = trpc.unified.refundAdvance.useMutation({ retry: false });
  const [advanceId, setAdvanceId] = useState(""), [amounts, setAmounts] = useState<Record<string, string>>({});
  const [receivable, setReceivable] = useState(""), [payable, setPayable] = useState(""), [offsetAmount, setOffsetAmount] = useState("");
  const [reason, setReason] = useState(""), [approved, setApproved] = useState(false), [refundAmount, setRefundAmount] = useState("");
  const [pending, setPending] = useState<Pending | null>(null), [message, setMessage] = useState(""), [storageError, setStorageError] = useState(false), [busy, setBusy] = useState(false);
  const locked = useRef(false), active = useRef(partyId); active.current = partyId;
  useEffect(() => {
    setPending(null); setMessage(""); setAdvanceId(""); setAmounts({}); setApproved(false); setReason(""); setStorageError(false);
    try {
      const raw = localStorage.getItem(storageKey(partyId));
      if (raw) {
        const p = JSON.parse(raw) as Pending;
        if (!["allocate", "setoff", "reverse", "refund"].includes(p.kind) || p.input?.partyId !== partyId || typeof p.input.requestId !== "string" || p.input.approved !== true) throw Error("Invalid saved request");
        setPending(p);
      }
    } catch { setStorageError(true); }
  }, [partyId]);
  const unavailable = !canWrite || busy || !!pending || storageError || balances.isLoading || claims.isLoading || !!balances.error || !!claims.error;
  const advances = balances.data?.advances ?? [], items = claims.data?.items ?? [];
  const advance = advances.find(a => a.id === advanceId);
  const eligible = items.filter(c => advance && c.currency === advance.currency && c.side === (advance.direction === "in" ? "receivable" : "payable"));
  function common(): Common { return { partyId, requestId: crypto.randomUUID(), effectiveDate: businessDate(), reason: reason.trim(), approved: true }; }
  async function execute(p: Pending) {
    if (locked.current || !canWrite) return;
    const originalParty = partyId; let key: string;
    const currentScope = () => { try { return active.current === originalParty && storageKey(originalParty) === key; } catch { return false; } };
    try { key = storageKey(partyId); localStorage.setItem(key, JSON.stringify(p)); } catch { setStorageError(true); return; }
    locked.current = true; setBusy(true); setPending(p); setMessage("");
    try {
      const result = p.kind === "allocate" ? await allocate.mutateAsync(p.input) : p.kind === "setoff" ? await setoff.mutateAsync(p.input) : p.kind === "refund" ? await refund.mutateAsync(p.input) : await reverse.mutateAsync(p.input);
      // A failed local cleanup after commit is not an unknown financial result.
      let cleanupFailed = false;
      try { localStorage.removeItem(key); } catch { cleanupFailed = true; }
      if (!currentScope()) return;
      if (cleanupFailed) setStorageError(true);
      setPending(null); setApproved(false); setAmounts({}); setMessage(`${t("ثبتت العملية", "Operation committed", "کردار سەلمێنرا")} · ${result.id}${cleanupFailed ? t(" · تعذر تنظيف الطلب المحلي؛ لا تكرر العملية", " · Local cleanup failed; do not post again", " · پاککردنەوەی ناوخۆیی سەرنەکەوت؛ دووبارە تۆمار مەکە") : ""}`);
      await Promise.allSettled([balances.refetch(), claims.refetch(), api.unified.statement.invalidate(), api.partyBrowse.invalidate()]);
    } catch (error) {
      if (!currentScope()) return;
      const e = error as { message?: string; data?: { code?: string } };
      if (["BAD_REQUEST", "FORBIDDEN", "NOT_FOUND", "PRECONDITION_FAILED", "CONFLICT"].includes(e.data?.code ?? "")) {
        try { localStorage.removeItem(key); setPending(null); } catch { setStorageError(true); }
        setMessage(e.message ?? t("رفضت العملية", "Operation rejected", "کردار ڕەتکرایەوە"));
      } else setMessage(t("النتيجة غير محسومة؛ لا تكرر النقد. يمكن إعادة إرسال الطلب المحفوظ نفسه فقط.", "Outcome unknown; do not repeat cash. Only resend this exact saved request.", "ئەنجام نادیارە؛ نەقد دووبارە مەکەوە. تەنیا هەمان داواکاری پاشەکەوتکراو بنێرەوە."));
    } finally { locked.current = false; if (currentScope()) setBusy(false); }
  }
  const ready = !unavailable && approved && reason.trim().length >= 3;
  return <section className="party-vouchers" dir={lang === "en" ? "ltr" : "rtl"}>
    <h4>{t("المقدم والتخصيص الموثق", "Advances and documented allocations", "پێشەکی و تەرخانکردنی بەڵگەدار")}</h4>
    <p>{t("المقاصة والتخصيص لا يحركان النقد. المقدم المقبوض التزام للطرف، والمدفوع أصل عليه؛ العملات منفصلة. لا تسوية تلقائية من الصافي.", "Offset and allocation move no cash. Received advances are liabilities; paid advances are assets. Currencies stay separate; net display never settles claims.", "لێکدانەوە و تەرخانکردن نەقد ناجوڵێنن. پێشەکی وەرگیراو پابەندییە؛ پێشەکی دراو داراییە. دراوەکان جیان؛ خالص خۆکارانە قەرز ناداتەوە.")}</p>
    {(balances.error || claims.error || storageError) && <p role="alert">{t("تعذر التحقق من الأرصدة أو حفظ الطلب؛ الكتابة معطلة", "Balances or safe request storage unavailable; posting disabled", "باڵانس یان هەڵگرتنی پارێزراو بەردەست نییە؛ نووسین ناچالاکە")}</p>}
    {message && <p role="status">{message}</p>}
    {pending && <div role="status"><code dir="ltr">{pending.input.requestId}</code><p>{t("طلب محفوظ غير محسوم. لا تنشئ بديلاً.", "Unresolved saved request. Do not create a replacement.", "داواکاری پاشەکەوتکراو نادیارە؛ جێگرەوە دروست مەکە.")}</p><button disabled={busy || !canWrite} type="button" onClick={() => void execute(pending)}>{t("إعادة الطلب نفسه بالمفتاح نفسه", "Resend exact request with same key", "ناردنەوەی هەمان داواکاری بە هەمان کلیل")}</button></div>}
    <ul>{advances.map(a => <li key={a.id}><code>{a.id}</code> · {a.direction === "in" ? t("التزام مقدم للعميل", "Advance owed to customer", "پێشەکی لەسەرمان بۆ کڕیار") : t("مقدم مدفوع للطرف", "Advance paid to party", "پێشەکی دراو بە لایەن")} · <b dir="ltr">{a.remaining} / {a.amount} {a.currency}</b></li>)}</ul>
    {canWrite && <fieldset disabled={unavailable}>
      <label>{t("سبب موثق", "Documented reason", "هۆکاری بەڵگەدار")}<input minLength={3} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <label><input type="checkbox" checked={approved} onChange={e => setApproved(e.target.checked)} />{t("راجعت الطرف والعملة والمبلغ وأوافق صراحةً؛ لا مقاصة آلية", "I reviewed identity, currency and amount and explicitly approve; no automatic offset", "ناسنامە و دراو و بڕم پشکنیوە و بە ئاشکرا پەسەند دەکەم؛ بێ لێکدانەوەی خۆکار")}</label>
      <details><summary>{t("تخصيص مقدم أو رد غير المخصص", "Allocate advance or refund unallocated funds", "تەرخانکردنی پێشەکی یان گەڕاندنەوەی تەرخاننەکراو")}</summary>
        <label>{t("المقدم", "Advance", "پێشەکی")}<select value={advanceId} onChange={e => { setAdvanceId(e.target.value); setAmounts({}); }}><option value="">—</option>{advances.map(a => <option key={a.id} value={a.id}>{a.id} · {a.remaining} {a.currency}</option>)}</select></label>
        {eligible.map(c => <label key={claimKey(c)}><code>{claimKey(c)}</code> · {c.remaining}<input inputMode="decimal" value={amounts[claimKey(c)] ?? ""} onChange={e => setAmounts(previous => ({ ...previous, [claimKey(c)]: e.target.value }))} placeholder={t("مبلغ التخصيص", "Allocation amount", "بڕی تەرخانکردن")} /></label>)}
        <p>{t("تخصم المبالغ المدخلة من المقدم والمطالبات المحددة فقط؛ أثر النقد صفر.", "Entered amounts reduce only this advance and the specified claims; cash effect is zero.", "بڕە نووسراوەکان تەنیا لەم پێشەکییە و داواکارییە دیاریکراوەکان کەم دەبنەوە؛ کاریگەری نەقد سفرە.")}</p>
        <button type="button" disabled={!ready || !advance || !eligible.some(c => amounts[claimKey(c)]?.trim())} onClick={() => void execute({ kind: "allocate", input: { ...common(), advanceId, targets: eligible.filter(c => amounts[claimKey(c)]?.trim()).map(c => target(c, amounts[claimKey(c)])) } })}>{t("اعتماد التخصيص بلا نقد", "Approve allocation without cash", "پەسەندکردنی تەرخانکردن بێ نەقد")}</button>
        <label>{t("رد غير المخصص — يحرك النقد عكس المقدم", "Refund unallocated funds — opposite cash movement", "گەڕاندنەوەی تەرخاننەکراو — جوڵەی نەقدی پێچەوانە")}<input inputMode="decimal" value={refundAmount} onChange={e => setRefundAmount(e.target.value)} /></label>
        <button type="button" disabled={!ready || !advance || !refundAmount.trim()} onClick={() => void execute({ kind: "refund", input: { ...common(), advanceId, amount: refundAmount } })}>{t("تأكيد رد نقدي اليوم", "Confirm cash refund today", "پشتڕاستکردنەوەی گەڕاندنەوەی نەقدی ئەمڕۆ")}</button>
      </details>
      <details><summary>{t("مقاصة اختيارية بلا نقد", "Explicit optional offset without cash", "لێکدانەوەی هەڵبژاردەیی بێ نەقد")}</summary>
        <label>{t("مطالبة لنا", "Receivable claim", "داواکاری بۆمان")}<select value={receivable} onChange={e => setReceivable(e.target.value)}><option value="">—</option>{items.filter(c => c.side === "receivable").map(c => <option key={claimKey(c)} value={claimKey(c)}>{claimKey(c)} · {c.remaining}</option>)}</select></label>
        <label>{t("مطالبة علينا", "Payable claim", "داواکاری لەسەرمان")}<select value={payable} onChange={e => setPayable(e.target.value)}><option value="">—</option>{items.filter(c => c.side === "payable").map(c => <option key={claimKey(c)} value={claimKey(c)}>{claimKey(c)} · {c.remaining}</option>)}</select></label>
        <label>{t("مبلغ التخفيض المتساوي", "Equal reduction amount", "بڕی کەمکردنەوەی یەکسان")}<input inputMode="decimal" value={offsetAmount} onChange={e => setOffsetAmount(e.target.value)} /></label>
        <button type="button" disabled={!ready || !receivable || !payable || !offsetAmount.trim()} onClick={() => { const r = items.find(c => claimKey(c) === receivable), p = items.find(c => claimKey(c) === payable); if (r && p) void execute({ kind: "setoff", input: { ...common(), receivable: target(r, offsetAmount), payable: target(p, offsetAmount) } }); }}>{t("اعتماد تخفيض المطالبتين دون نقد", "Approve equal noncash reduction", "پەسەندکردنی کەمکردنەوەی یەکسان بێ نەقد")}</button>
      </details>
    </fieldset>}
    {(claims.data?.hasMore || balances.data?.hasMoreSettlements || balances.data?.hasMoreAdvances) && <p role="alert">{t("السجل أكبر من الصفحة المعروضة؛ راجع الكشف الكامل قبل التسوية", "History exceeds this page; review the full statement before settlement", "مێژوو لە لاپەڕەکە گەورەترە؛ پێش یەکلاکردنەوە کەشفی تەواو ببینە")}</p>}
    <h5>{t("تاريخ التخصيص والرد والعكس", "Allocation, refund and reversal history", "مێژووی تەرخانکردن و گەڕاندنەوە و پێچەوانە")}</h5>
    <ul>{balances.data?.settlements.map(s => <li key={s.id}><code>{s.id}</code> · {s.kind} · {s.amount} {s.currency} · {s.effectiveDate} {s.reversalOf && <code>↳ {s.reversalOf}</code>}
      {canWrite && ["advance_allocation", "setoff"].includes(s.kind) && !balances.data?.settlements.some(r => r.reversalOf === s.id) && <button type="button" disabled={!ready} onClick={() => void execute({ kind: "reverse", input: { ...common(), settlementId: s.id } })}>{t("عكس تخصيص موثق بلا نقد", "Reverse documented allocation without cash", "پێچەوانەکردنەوەی تەرخانکردنی بەڵگەدار بێ نەقد")}</button>}</li>)}</ul>
  </section>;
}
