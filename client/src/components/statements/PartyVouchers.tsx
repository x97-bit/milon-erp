import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { businessDate } from "@shared/businessDate";
import { words, type Lang } from "./words";
import "./vouchers.css";

type CreateRequest = { partyKey: string; idempotencyKey: string; direction: "in" | "out"; currency: "IQD" | "USD"; amount: string; effectiveDate: string; description: string };
type ReverseRequest = { partyKey: string; idempotencyKey: string; voucherId: string; effectiveDate: string; reason: string };
type Pending = { version: 1; operation: "create"; input: CreateRequest } | { version: 1; operation: "reverse"; input: ReverseRequest };
function pendingKey(partyKey: string): string | null {
  try { const store = sessionStorage.getItem("currentStoreId"), user = sessionStorage.getItem("authOpenId"); return store && user ? `xm-party-voucher-v1:${JSON.stringify([store, user, partyKey])}` : null; } catch { return null; }
}
export function validPending(value: unknown, partyKey: string): value is Pending {
  const v = value as Pending;
  if (!v || v.version !== 1 || !["create", "reverse"].includes(v.operation) || !v.input || v.input.partyKey !== partyKey || typeof v.input.idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{16,96}$/.test(v.input.idempotencyKey) || typeof v.input.effectiveDate !== "string") return false;
  if (v.operation === "create") return ["in", "out"].includes(v.input.direction) && ["IQD", "USD"].includes(v.input.currency) && typeof v.input.amount === "string" && typeof v.input.description === "string";
  return typeof v.input.voucherId === "string" && typeof v.input.reason === "string";
}
function newKey(): string { return crypto.randomUUID(); }

export function PartyVouchers({ lang, partyKey, name }: { lang: Lang; partyKey: string; name: string }) {
  const t = words(lang);
  const [direction, setDirection] = useState<"in" | "out">("in"), [currency, setCurrency] = useState<"IQD" | "USD">("IQD");
  const [amount, setAmount] = useState(""), [description, setDescription] = useState(""), [effectiveDate, setEffectiveDate] = useState(businessDate());
  const [from, setFrom] = useState(""), [to, setTo] = useState(""), [asOf, setAsOf] = useState(""), [offset, setOffset] = useState(0);
  const [pending, setPending] = useState<Pending | null>(null), [storageError, setStorageError] = useState(false), [ready, setReady] = useState(false);
  const [notFound, setNotFound] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [reverseId, setReverseId] = useState<string | null>(null), [reason, setReason] = useState("");
  const activeParty = useRef(partyKey); activeParty.current = partyKey;
  const inFlight = useRef(false);
  const storage = pendingKey(partyKey);
  const api = trpc.useUtils();
  const access = trpc.partyVouchers.permissions.useQuery({ partyKey }, { retry: false });
  const filters = { partyKey, ...(from ? { from } : {}), ...(to ? { to } : {}), ...(asOf ? { asOf } : {}) };
  const history = trpc.partyVouchers.history.useQuery({ ...filters, offset, limit: 20 }, { retry: false });
  const reconciliation = trpc.partyVouchers.reconciliation.useQuery(filters, { retry: false });
  const create = trpc.partyVouchers.create.useMutation({ retry: false });
  const reverse = trpc.partyVouchers.reverse.useMutation({ retry: false });
  const canWrite = access.data?.canWrite === true;
  useEffect(() => {
    setReady(false); setMessage(""); setPending(null); setNotFound(false); setStorageError(false); setReverseId(null); setBusy(false); setOffset(0);
    setAmount(""); setDescription(""); setFrom(""); setTo(""); setAsOf("");
    try {
      if (!storage) throw new Error("No storage scope");
      const raw = localStorage.getItem(storage);
      if (raw) { const restored: unknown = JSON.parse(raw); if (!validPending(restored, partyKey)) throw new Error("Invalid saved request"); setPending(restored); }
    } catch { setStorageError(true); }
    setReady(true);
  }, [partyKey, storage]);
  async function refresh() { await Promise.all([history.refetch(), reconciliation.refetch(), access.refetch()]); }
  function clearPending(p: Pending) {
    const key = pendingKey(p.input.partyKey);
    if (key) localStorage.removeItem(key);
    if (activeParty.current === p.input.partyKey) { setPending(null); setNotFound(false); }
  }
  async function submitExact(p: Pending) {
    if (inFlight.current) return;
    const key = pendingKey(p.input.partyKey);
    if (!key) { setStorageError(true); return; }
    // Persist BEFORE sending. Failure means no request is sent and no duplicate-risk operation begins.
    try { localStorage.setItem(key, JSON.stringify(p)); } catch { setStorageError(true); return; }
    inFlight.current = true;
    setPending(p); setBusy(true); setNotFound(false); setMessage("");
    try {
      const result = p.operation === "create" ? await create.mutateAsync(p.input) : await reverse.mutateAsync(p.input);
      clearPending(p);
      if (activeParty.current === p.input.partyKey) { setAmount(""); setDescription(""); setReverseId(null); setReason(""); setMessage(`${t("تم تسجيل السند", "Voucher recorded", "پسووڵە تۆمارکرا")} · ${result.voucher.id}`); await refresh(); }
    } catch (error: unknown) {
      if (activeParty.current !== p.input.partyKey) return;
      const e = error as { message?: string; data?: { code?: string } };
      const definite = ["BAD_REQUEST", "FORBIDDEN", "NOT_FOUND", "PRECONDITION_FAILED", "CONFLICT"].includes(e.data?.code || "");
      if (definite) { try { clearPending(p); } catch { setStorageError(true); } }
      setMessage(definite ? (e.message || t("رُفض الطلب", "Request rejected", "داواکاری ڕەتکرایەوە")) : t("نتيجة غير مؤكدة. افحص حالة الطلب؛ لا تنشئ سنداً آخر.", "Outcome unknown. Check request status; do not create a replacement voucher.", "ئەنجام نادیارە. دۆخی داواکاری بپشکنە؛ پسووڵەی جێگرەوە دروست مەکە."));
    } finally { inFlight.current = false; if (activeParty.current === p.input.partyKey) setBusy(false); }
  }
  async function checkStatus() {
    if (!pending || inFlight.current) return; const p = pending;
    inFlight.current = true;
    setBusy(true); setNotFound(false);
    try {
      const result = await api.partyVouchers.status.fetch({ partyKey: p.input.partyKey, idempotencyKey: p.input.idempotencyKey }, { retry: false, staleTime: 0 });
      if (activeParty.current !== p.input.partyKey) return;
      if (result.state === "committed") { clearPending(p); setMessage(`${t("السند مثبت", "Voucher committed", "پسووڵە سەلمێنرا")} · ${result.voucher.id}`); setReverseId(null); setReason(""); setAmount(""); setDescription(""); await refresh(); }
      else { setNotFound(true); setMessage(t("لم يُعثر على طلب مثبت. يمكنك إعادة إرسال الطلب نفسه بالمفتاح نفسه فقط.", "No committed request found. You may explicitly resend the same request with the same key only.", "داواکارییەکی سەلمێنرا نەدۆزرایەوە. تەنیا هەمان داواکاری بە هەمان کلیل دووبارە بنێرەوە.")); }
    } catch { setMessage(t("تعذر التأكد. أبقِ الطلب معلّقاً ولا تكرر الدفع.", "Unable to confirm. Keep this request pending; do not repeat the payment.", "دڵنیابوونەوە نەکرا. داواکاری هەڵپەسێردراو بهێڵەوە؛ پارەدان دووبارە مەکەوە.")); }
    finally { inFlight.current = false; if (activeParty.current === p.input.partyKey) setBusy(false); }
  }
  const disabled = !ready || !canWrite || busy || !!pending || storageError;
  const title = t("السندات النقدية", "Cash vouchers", "پسووڵە نقدییەکان");
  const fieldId = `pv-${partyKey.replace(/[^A-Za-z0-9_-]/g, "-")}`;
  return <section className="party-vouchers" dir={lang === "en" ? "ltr" : "rtl"} aria-label={title}>
    <header className="pv-header"><div><h3>{title}</h3><p>{name}</p></div><button type="button" onClick={() => void refresh()} disabled={busy}>{t("تحديث", "Refresh", "نوێکردنەوە")}</button></header>
    <p className="pv-notice">{t("قبض أو صرف نقدي يدوي جديد، مسدد فوراً. ليس تسديد دين أو بيعاً؛ لا تسجّل حركة مبيعات قائمة مرة ثانية. الدينار والدولار منفصلان.", "New, fully settled manual cash receipt or cash out only. Not a debt settlement or a sale; never re-book an existing sale. IQD and USD remain separate.", "تەنیا وەرگرتن یان دەرکردنی نوێی نەقدی و دەستی کە دەستبەجێ تسویە دەکرێت. دانەوەی قەرز یان فرۆشتن نییە؛ فرۆشتنی پێشوو دووبارە تۆمار مەکە. دینار و دۆلار جیاوازن.")}</p>
    {(access.error || history.error || reconciliation.error) && <p className="pv-error" role="alert">{t("تعذر تحميل الصلاحيات أو السجل. لا تُعرض البيانات القديمة كحالة مؤكدة.", "Permissions or history could not load. Stale data is not a confirmed status.", "دەسەڵات یان مێژوو بار نەکرا. داتای کۆن دۆخی دڵنیا نییە.")}</p>}
    {storageError && <p className="pv-error" role="alert">{t("تعذر حفظ الطلب محلياً بأمان. التسجيل معطّل؛ تحقق من التخزين وهوية المتجر قبل المتابعة.", "Safe request storage unavailable. Posting is disabled; check storage and store identity before continuing.", "هەڵگرتنی پارێزراوی داواکاری بەردەست نییە. تۆمارکردن ناچالاکە؛ هەڵگرتن و ناسنامەی فرۆشگا بپشکنە.")}</p>}
    {pending && <div className="pv-pending" role="status"><strong>{t("طلب غير محسوم", "Unresolved request", "داواکاری نادیار")}</strong><code dir="ltr">{pending.input.idempotencyKey}</code><p>{t("لا تُعد الدفع الفعلي. التحقق لا يكتب أي حركة.", "Do not repeat the physical payment. Checking status writes no cash movement.", "پارەدانی ڕاستەقینە دووبارە مەکەوە. پشکنین هیچ جوڵەی نەقدی نانووسێت.")}</p><button type="button" disabled={busy} onClick={() => void checkStatus()}>{t("فحص الحالة", "Check status", "پشکنینی دۆخ")}</button>{notFound && canWrite && <button type="button" disabled={busy} onClick={() => void submitExact(pending)}>{t("إعادة إرسال الطلب نفسه", "Resend identical request", "ناردنەوەی هەمان داواکاری")}</button>}</div>}
    {message && <p className="pv-message" role="status">{message}</p>}
    {!access.isLoading && !canWrite && !access.error && <p className="pv-notice">{t("عرض فقط — يتطلب التسجيل صلاحية إدارة الحسابات.", "Read only — posting requires accounting management permission.", "تەنیا بینین — تۆمارکردن دەسەڵاتی بەڕێوەبردنی ژمێریاری دەوێت.")}</p>}
    {canWrite && <form className="pv-form" onSubmit={(e) => { e.preventDefault(); if (!disabled) void submitExact({ version: 1, operation: "create", input: { partyKey, idempotencyKey: newKey(), direction, currency, amount, effectiveDate, description } }); }}>
      <fieldset disabled={disabled}><legend>{t("سند جديد", "New voucher", "پسووڵەی نوێ")}</legend><div className="pv-fields">
        <label htmlFor={`${fieldId}-direction`}>{t("النوع", "Type", "جۆر")}<select id={`${fieldId}-direction`} value={direction} onChange={(e) => setDirection(e.target.value as "in" | "out")}><option value="in">{t("قبض نقدي", "Cash receipt", "وەرگرتنی نەقد")}</option><option value="out">{t("صرف نقدي", "Cash out", "دەرکردنی نەقد")}</option></select></label>
        <label htmlFor={`${fieldId}-currency`}>{t("العملة", "Currency", "دراو")}<select id={`${fieldId}-currency`} value={currency} onChange={(e) => { setCurrency(e.target.value as "IQD" | "USD"); setAmount(""); }}><option>IQD</option><option>USD</option></select></label>
        <label htmlFor={`${fieldId}-amount`}>{t("المبلغ", "Amount", "بڕ")}<input id={`${fieldId}-amount`} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode={currency === "IQD" ? "numeric" : "decimal"} pattern={currency === "IQD" ? "[1-9][0-9]*" : "(0|[1-9][0-9]*)([.][0-9]{1,2})?"} maxLength={24} placeholder={currency === "IQD" ? "1000" : "10.25"} dir="ltr" required /></label>
        <label htmlFor={`${fieldId}-date`}>{t("تاريخ بغداد (اليوم فقط)", "Baghdad date (today only)", "بەرواری بەغدا (تەنیا ئەمڕۆ)")}<input id={`${fieldId}-date`} type="date" value={effectiveDate} min={access.data?.today || businessDate()} max={access.data?.today || businessDate()} onChange={(e) => setEffectiveDate(e.target.value)} required /></label>
        <label className="pv-wide" htmlFor={`${fieldId}-description`}>{t("البيان", "Description", "ڕوونکردنەوە")}<input id={`${fieldId}-description`} value={description} onChange={(e) => setDescription(e.target.value)} minLength={3} maxLength={500} required /></label>
      </div><button className="pv-primary" type="submit">{busy ? t("جارٍ التسجيل…", "Posting…", "تۆمار دەکرێت…") : t("تسجيل سند نقدي", "Post cash voucher", "تۆمارکردنی پسووڵەی نەقد")}</button><small>{t("يتطلب قاصة اليوم المفتوحة وفترة محاسبية مفتوحة؛ الصرف لا يتجاوز رصيد العملة.", "Requires today's open till and an open accounting period; cash out cannot exceed that currency's balance.", "قاسەی کراوەی ئەمڕۆ و ماوەی ژمێریاریی کراوە پێویستە؛ دەرکردن لە باڵانسی دراو زیاتر نابێت.")}</small></fieldset>
    </form>}
    <div className="pv-filters"><label>{t("من", "From", "لە")}<input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setOffset(0); }} /></label><label>{t("إلى", "To", "بۆ")}<input type="date" value={to} onChange={(e) => { setTo(e.target.value); setOffset(0); }} /></label><label>{t("حتى تاريخ", "As of", "تا بەروار")}<input type="date" value={asOf} onChange={(e) => { setAsOf(e.target.value); setOffset(0); }} /></label></div>
    {reconciliation.data && !reconciliation.error && <div className="pv-reconcile"><strong>{reconciliation.data.matched ? t("النقد واليومية متطابقان", "Cash and journal reconcile", "نەقد و ڕۆژنامە یەکسانن") : t("اختلاف أدلة — راجع المحاسب", "Evidence mismatch — review with accountant", "جیاوازی بەڵگە — لەگەڵ ژمێریار بپشکنە")}</strong><p>{t("صافي السند / النقد / اليومية", "Net voucher / cash / journal", "خالصی پسووڵە / نەقد / ڕۆژنامە")}</p>{(["IQD", "USD"] as const).map((c) => <p key={c} dir="ltr"><b>{c}</b> {reconciliation.data!.totals[c].voucher} / {reconciliation.data!.totals[c].cash} / {reconciliation.data!.totals[c].journal}</p>)}</div>}
    <h4>{t("سجل السندات", "Voucher history", "مێژووی پسووڵەکان")}</h4>
    {history.isLoading && <p role="status">{t("جارٍ التحميل…", "Loading…", "بار دەکرێت…")}</p>}
    {history.data && !history.error && <><div className="pv-table-scroll"><table><caption>{t("أدلة نقدية مستقلة — لا تغيّر الدين", "Independent cash evidence — does not change debt", "بەڵگەی سەربەخۆی نەقدی — قەرز ناگۆڕێت")}</caption><thead><tr><th>{t("التاريخ / الرقم", "Date / ID", "بەروار / ژمارە")}</th><th>{t("النوع / المبلغ", "Type / amount", "جۆر / بڕ")}</th><th>{t("البيان / الأدلة", "Description / evidence", "ڕوونکردنەوە / بەڵگە")}</th><th>{t("الحالة", "Status", "دۆخ")}</th></tr></thead><tbody>{history.data.rows.map((v) => <tr key={v.id}><td><time>{v.effectiveDate}</time><code dir="ltr">{v.id}</code><small>{v.userId}</small></td><td>{v.kind === "reversal" ? t("عكس", "Reversal", "پێچەوانە") : v.direction === "in" ? t("قبض", "Receipt", "وەرگرتن") : t("صرف", "Payment", "پارەدان")}<strong dir="ltr">{v.direction === "in" ? "+" : "−"}{v.amount} {v.currency}</strong>{v.reversalOf && <small dir="ltr">↳ {v.reversalOf}</small>}</td><td>{v.description}<small>{t("القاصة", "Till", "قاسە")}: <code dir="ltr">{v.sessionId}</code></small><small>{t("النقد", "Cash", "نەقد")}: <code dir="ltr">{v.cashTransactionId}</code></small><small>{t("اليومية", "Journal", "ڕۆژنامە")}: <code dir="ltr">{v.journalEntryId}</code> · #{v.journalSequence}</small></td><td>{v.issues.length > 0 ? <span className="pv-error">{t("اختلاف الأدلة", "Evidence mismatch", "جیاوازی بەڵگە")}</span> : v.reversal ? t("معكوس", "Reversed", "پێچەوانەکراو") : t("مثبت", "Committed", "سەلمێنرا")}{v.reversal && <small dir="ltr">{v.reversal.id} · {v.reversal.effectiveDate}</small>}{canWrite && v.kind !== "reversal" && !v.reversal && v.issues.length === 0 && <button type="button" disabled={disabled} onClick={() => { setReverseId(v.id); setReason(""); }}>{t("عكس موثق", "Audited reversal", "پێچەوانەی بەڵگەدار")}</button>}</td></tr>)}</tbody></table></div>{history.data.rows.length === 0 && <p>{t("لا توجد سندات في هذه الفترة", "No vouchers in this period", "لە ئەم ماوەیە پسووڵە نییە")}</p>}<nav className="pv-pagination" aria-label={t("صفحات السندات", "Voucher pages", "لاپەڕەکانی پسووڵە")}><button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>{t("السابق", "Previous", "پێشوو")}</button><span>{Math.floor(offset / 20) + 1}</span><button type="button" disabled={!history.data.hasMore} onClick={() => setOffset(offset + 20)}>{t("التالي", "Next", "دواتر")}</button></nav></>}
    {reverseId && canWrite && <form className="pv-reversal" onSubmit={(e) => { e.preventDefault(); if (!disabled) void submitExact({ version: 1, operation: "reverse", input: { partyKey, voucherId: reverseId, idempotencyKey: newKey(), effectiveDate: access.data?.today || businessDate(), reason } }); }}><h4>{t("تأكيد عكس نقدي اليوم", "Confirm cash reversal today", "پشتڕاستکردنەوەی پێچەوانەی نەقدی ئەمڕۆ")}</h4><code dir="ltr">{reverseId}</code><p>{t("يحفظ الأصل ويكتب حركة نقدية ويومية معاكسة مرة واحدة. يجب تنفيذ النقد فعلياً؛ لا حذف.", "Preserves the original and posts one opposite cash and journal movement. Physical cash must actually move; nothing is deleted.", "ئەسڵەکە دەپارێزێت و یەک جوڵەی پێچەوانەی نەقد و ڕۆژنامە تۆمار دەکات. نەقد دەبێت بەڕاستی بجوڵێت؛ هیچ شتێک ناسڕدرێتەوە.")}</p><label>{t("سبب العكس", "Reversal reason", "هۆکاری پێچەوانە")}<input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={500} disabled={disabled} /></label><button type="submit" disabled={disabled}>{t("تأكيد العكس", "Confirm reversal", "پشتڕاستکردنەوەی پێچەوانە")}</button><button type="button" disabled={busy || !!pending} onClick={() => setReverseId(null)}>{t("إلغاء", "Cancel", "پاشگەزبوونەوە")}</button></form>}
  </section>;
}
