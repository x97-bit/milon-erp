import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { useRenewalRequestsFeature } from "@/hooks/useRenewalRequestsFeature";
import { trpc } from "@/lib/trpc";
import { sessionChangeStamp, subscribeToSessionChanges } from "@/lib/sessionEvents";
import type { OwnerRequest } from "@shared/renewalRequests";
import { clearOwnerAttempt, guardOwnerAttemptPrivacy, ownerAttemptStorageKey, ownerCanRequestNextPeriod, ownerRequestFromResponse, persistOwnerAttempt, readOwnerAttempt, type OwnerAttempt } from "./OwnerRenewalHelpers";

type OwnerFeatureProps = {
  actorId: string;
  storeId: string;
  expiryOrigin: "paid" | "trial" | "unknown";
  endDate?: Date | string | null;
  disabled?: boolean;
  children: (capable: boolean) => ReactNode;
};

/** Lazy-mounted only for client opt-in + a server-confirmed expired owner scope. */
export default function OwnerRenewalFeature(props: OwnerFeatureProps) {
  const capable = useRenewalRequestsFeature();
  const [stamp] = useState(sessionChangeStamp);
  const [invalid, setInvalid] = useState(false);
  const scopeRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => subscribeToSessionChanges(() => {
    // Synchronous concealment precedes any queued React update or late RPC callback.
    if (scopeRef.current) scopeRef.current.hidden = true;
    setInvalid(true);
  }), []);
  if (invalid || stamp !== sessionChangeStamp()) return <>{props.children(false)}</>;
  return <>
    {capable && <div ref={scopeRef}><OwnerRenewalPanel key={JSON.stringify([props.actorId, props.storeId, stamp])} {...props} /></div>}
    {props.children(capable)}
  </>;
}

function OwnerRenewalPanel({ actorId, storeId, expiryOrigin, endDate, disabled }: OwnerFeatureProps) {
  const { language, isRtl, text, locale: dateLanguage } = useWorkspaceLanguage();
  const client = trpc.useUtils().client;
  const storageKey = ownerAttemptStorageKey(actorId, storeId);
  const [initial] = useState(() => readOwnerAttempt(storageKey));
  const [attempt, setAttempt] = useState<OwnerAttempt | null>(initial.attempt);
  const attemptRef = useRef(initial.attempt);
  const [storageUnavailable, setStorageUnavailable] = useState(initial.unavailable);
  const [request, setRequest] = useState<OwnerRequest | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<"idle" | "loading" | "accepted" | "failed" | "rejected" | "uncertain" | "storage">(initial.attempt ? "uncertain" : initial.unavailable ? "storage" : "idle");
  const [message, setMessage] = useState(initial.attempt?.operation === "reply" ? initial.attempt.input.message : "");
  const live = useRef(false);
  const lock = useRef(false);
  const generation = useRef(0);
  const controllers = useRef(new Set<AbortController>());
  const [stamp] = useState(sessionChangeStamp);
  const panelRef = useRef<HTMLElement>(null);
  const isCurrent = () => live.current && stamp === sessionChangeStamp();
  const actionClass = "h-auto min-h-12 w-full whitespace-normal rounded-xl py-3 text-base font-semibold";

  useLayoutEffect(() => {
    guardOwnerAttemptPrivacy(storageKey);
    live.current = true;
    if (panelRef.current && stamp === sessionChangeStamp()) panelRef.current.hidden = false;
    const stop = () => {
      live.current = false;
      generation.current += 1;
      lock.current = false;
      controllers.current.forEach(controller => controller.abort());
      if (panelRef.current) panelRef.current.hidden = true;
    };
    const unsubscribe = subscribeToSessionChanges(stop);
    return () => { stop(); unsubscribe(); };
  }, []);

  const withRead = async () => {
    if (!isCurrent() || lock.current || disabled) return;
    lock.current = true;
    const serial = ++generation.current;
    const controller = new AbortController();
    controllers.current.add(controller);
    setBusy(true);
    setFeedback("loading");
    const current = () => isCurrent() && serial === generation.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error("Owner read timed out")); }, 15_000);
      });
      const answer = await Promise.race([client.renewals.mine.query(undefined, { signal: controller.signal }), timeout]);
      if (!current()) return;
      if (!answer || !("request" in answer)) throw new Error("Invalid owner read");
      setRequest(answer.request === null ? null : ownerRequestFromResponse(answer.request));
      setLoaded(true);
      setFeedback(attemptRef.current ? "uncertain" : storageUnavailable ? "storage" : "idle");
    } catch (error) {
      if (current()) {
        const code = (error as { data?: { code?: string } } | null)?.data?.code;
        if (code && ["FORBIDDEN", "NOT_FOUND", "UNAUTHORIZED"].includes(code)) {
          setRequest(null);
          setMessage("");
          setLoaded(false);
        }
        setFeedback(attemptRef.current ? "uncertain" : "failed");
      }
    } finally {
      clearTimeout(timer);
      controllers.current.delete(controller);
      if (current()) { lock.current = false; setBusy(false); }
    }
  };

  useEffect(() => { void withRead(); }, [client, storageKey]);

  const send = async (pending: OwnerAttempt) => {
    if (!isCurrent() || lock.current || disabled) return;
    const retryingUnconfirmedAttempt = attemptRef.current?.input.key === pending.input.key;
    // Persist the exact command BEFORE sending. No automatic replay, even on remount.
    if (!persistOwnerAttempt(storageKey, pending)) {
      setStorageUnavailable(true);
      setFeedback("storage");
      return;
    }
    attemptRef.current = pending;
    setAttempt(pending);
    lock.current = true;
    const serial = ++generation.current;
    const controller = new AbortController();
    controllers.current.add(controller);
    const current = () => isCurrent() && serial === generation.current;
    setBusy(true);
    setFeedback("loading");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error("Owner command timed out")); }, 15_000);
      });
      const result = await Promise.race([
        pending.operation === "submit"
          ? client.renewals.submit.mutate(pending.input, { signal: controller.signal })
          : client.renewals.reply.mutate(pending.input, { signal: controller.signal }),
        timeout,
      ]);
      if (!current()) return;
      const accepted = ownerRequestFromResponse(result);
      setRequest(accepted);
      setLoaded(true);
      clearOwnerAttempt(storageKey, pending.input.key);
      attemptRef.current = null;
      setAttempt(null);
      setMessage("");
      setFeedback("accepted");
    } catch (error) {
      if (!current()) return;
      const code = (error as { data?: { code?: string } } | null)?.data?.code;
      if (!retryingUnconfirmedAttempt && code && ["BAD_REQUEST", "CONFLICT", "PRECONDITION_FAILED", "FORBIDDEN", "NOT_FOUND", "UNAUTHORIZED"].includes(code)) {
        // These explicit contract refusals precede acceptance. Require a fresh
        // read before any deliberate new command (especially stale reply version).
        clearOwnerAttempt(storageKey, pending.input.key);
        attemptRef.current = null;
        setAttempt(null);
        setLoaded(false);
        setFeedback("rejected");
        if (["FORBIDDEN", "NOT_FOUND", "UNAUTHORIZED"].includes(code)) { setRequest(null); setMessage(""); }
      } else {
        // Transport/internal errors may follow a committed command: retain key/payload.
        setFeedback("uncertain");
        if (code && ["FORBIDDEN", "NOT_FOUND", "UNAUTHORIZED"].includes(code)) { setRequest(null); setMessage(""); setLoaded(false); }
      }
    } finally {
      clearTimeout(timer);
      controllers.current.delete(controller);
      if (current()) { lock.current = false; setBusy(false); }
    }
  };
  const start = (operation: "submit" | "reply") => {
    if (!isCurrent() || lock.current || disabled || attemptRef.current || storageUnavailable || !loaded) return;
    if (operation === "reply" && (!request || request.status !== "needs_owner" || !message.trim())) return;
    if (operation === "submit" && request && !ownerCanRequestNextPeriod(request, endDate)) return;
    try {
      const key = crypto.randomUUID();
      void send(operation === "submit" ? { operation, input: { key } } : {
        operation, input: { id: request!.id, version: request!.version, key, message: message.trim() },
      });
    } catch { setFeedback("storage"); }
  };

  const statusLabel = request ? {
    received: text("مستلم", "Received"), review: text("قيد المراجعة", "Under review"),
    needs_owner: text("نحتاج معلومة منك", "Information needed"), activated: text("مفعّل", "Activated"), closed: text("مغلق بدون تفعيل", "Closed without activation"),
  }[request.status] : "";
  const next = request?.status === "needs_owner" ? text("راجع السبب وأرسل المعلومة المطلوبة ضمن هذا الطلب.", "Review the reason and reply with the requested information.")
    : request?.status === "activated" ? text("تحقق من التفعيل لقراءة حالة الوصول الحالية. حالة الطلب وحدها لا تفتح مساحة العمل.", "Verify activation to read your current access. The request status alone does not open your workspace.")
    : request?.status === "closed" ? text("راجع سبب الإغلاق. إذا تحتاج متابعة جديدة، أرسل طلباً جديداً أو تواصل مع ميلون.", "Review the closure reason. If you need another review, send a new request or contact Milon.")
    : text("انتظر مراجعة ميلون أو الوكيل المسؤول، وتابع الحالة من هنا. الإرسال لا يؤكد دفعاً أو تفعيل الاشتراك.", "Wait for Milon or the responsible agent to review your request. Track it here. Submission does not confirm payment or activation.");
  const feedbackText = feedback === "loading" ? text("جارٍ الاتصال…", "Contacting the service…")
    : feedback === "accepted" ? text("أكد الخادم استلام العملية. الحالة الحالية موضّحة أدناه.", "The server confirmed your submission. The current status is shown below.")
    : feedback === "uncertain" ? text("لم يصل تأكيد لهذه المحاولة. قد تكون وصلت. تابع طلبي أو أعد نفس المحاولة بأمان؛ لا ترسل طلباً جديداً.", "Confirmation for this attempt did not arrive. It may have been received. Track your request or retry the same attempt; do not send a new one.")
    : feedback === "failed" ? text("تعذر قراءة طلبك. أعد متابعة الحالة أو استخدم واتساب.", "Couldn't read your request. Try tracking again or use WhatsApp.")
    : feedback === "rejected" ? text("لم يقبل الخادم هذه المحاولة. حدّث حالة الطلب قبل إرسال محاولة جديدة، أو تواصل عبر واتساب.", "The server did not accept this attempt. Refresh the request status before a new attempt, or contact via WhatsApp.")
    : feedback === "storage" ? text("تعذر حفظ مفتاح إعادة المحاولة بأمان في هذه النافذة. تابع الحالة أو استخدم واتساب؛ لم نرسل محاولة جديدة.", "Couldn't safely store a retry key in this tab. Track your request or use WhatsApp; no new attempt was sent.") : "";
  const canSubmit = loaded && !attempt && !storageUnavailable && (!request || ownerCanRequestNextPeriod(request, endDate));
  const submitLabel = request ? text("أرسل طلباً جديداً", "Send a new request")
    : expiryOrigin === "trial" ? text("اطلب تفعيل الاشتراك", "Request subscription activation")
    : expiryOrigin === "paid" ? text("اطلب تجديد الاشتراك", "Request subscription renewal")
    : text("اطلب مراجعة الوصول", "Request access review");

  return <section ref={panelRef} data-testid="owner-renewal-panel" dir={isRtl ? "rtl" : "ltr"} aria-labelledby="owner-renewal-heading" className="mb-6 min-w-0 space-y-4 rounded-xl border border-[var(--milon-line)] p-4 text-base [overflow-wrap:anywhere]">
    <h2 id="owner-renewal-heading" className="text-lg font-semibold">{text("طلب التفعيل أو التجديد", "Activation or renewal request")}</h2>
    {expiryOrigin === "unknown" && !request && <p className="leading-relaxed text-[var(--milon-muted)]">{text("يراجع ميلون نوع الوصول وخيارات التفعيل قبل أي إجراء على الاشتراك.", "Milon reviews your access type and activation options before any subscription action.")}</p>}
    <p data-testid="owner-renewal-feedback" role="status" aria-live="polite" aria-atomic="true" className="leading-relaxed text-[var(--milon-muted)]">{feedbackText}</p>
    {request && <>
      <dl className="min-w-0 space-y-3">
        <div><dt className="text-[var(--milon-muted)]">{text("رقم المتابعة", "Reference")}</dt><dd data-testid="owner-renewal-reference" className="font-semibold"><bdi dir="auto">{request.reference}</bdi></dd></div>
        <div><dt className="text-[var(--milon-muted)]">{text("حالة الطلب", "Request status")}</dt><dd data-testid="owner-renewal-status" data-status={request.status} className="font-semibold">{statusLabel}</dd></div>
        <div><dt className="text-[var(--milon-muted)]">{text("آخر تحديث — توقيت بغداد", "Last update — Baghdad time")}</dt><dd><time data-testid="owner-renewal-updated" dateTime={request.updatedAt}><bdi>{new Date(request.updatedAt).toLocaleString(dateLanguage === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB", { timeZone: "Asia/Baghdad", dateStyle: "medium", timeStyle: "short" })}</bdi></time></dd></div>
        {request.status === "activated" && request.endDate && <div><dt className="text-[var(--milon-muted)]">{text("تاريخ انتهاء الاشتراك بعد التفعيل — توقيت بغداد", "Subscription expiry after activation — Baghdad time")}</dt><dd><time data-testid="owner-renewal-activated-end" dateTime={request.endDate}><bdi>{new Date(request.endDate).toLocaleString(dateLanguage === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB", { timeZone: "Asia/Baghdad", dateStyle: "medium", timeStyle: "short" })}</bdi></time></dd></div>}
      </dl>
      {request.publicReason && <div><p className="text-[var(--milon-muted)]">{text("السبب أو المعلومة المطلوبة", "Reason or information requested")}</p><p data-testid="owner-renewal-reason" className="whitespace-pre-wrap leading-relaxed"><bdi dir="auto">{request.publicReason}</bdi></p></div>}
      <p data-testid="owner-renewal-next" className="leading-relaxed text-[var(--milon-muted)]">{next}</p>
      {request.status === "needs_owner" && <div className="space-y-3">
        <label htmlFor="owner-renewal-reply-message" className="block font-medium">{text("ردك على الطلب", "Your reply")}</label>
        <textarea id="owner-renewal-reply-message" data-testid="owner-renewal-reply-message" dir="auto" maxLength={2000} rows={4} value={message} onChange={event => setMessage(event.target.value)} disabled={busy || !!attempt || disabled || storageUnavailable} className="w-full min-w-0 rounded-lg border border-[var(--milon-line)] bg-[var(--milon-surface)] p-3 text-[var(--milon-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)]" />
        <Button data-testid="owner-renewal-reply" type="button" className={actionClass} onClick={() => start("reply")} disabled={busy || !loaded || !!attempt || disabled || storageUnavailable || !message.trim()}>{text("أرسل الرد", "Send reply")}</Button>
      </div>}
    </>}
    {attempt && <Button data-testid="owner-renewal-retry" type="button" className={actionClass} disabled={busy || disabled} onClick={() => { if (attemptRef.current) void send(attemptRef.current); }}>{text("أعد نفس المحاولة", "Retry the same attempt")}</Button>}
    {canSubmit && <Button data-testid="owner-renewal-submit" type="button" className={`${actionClass} bg-[var(--milon-action)] text-[var(--milon-action-ink)]`} disabled={busy || disabled} onClick={() => start("submit")}>{submitLabel}</Button>}
    <Button data-testid="owner-renewal-track" type="button" variant="outline" className={actionClass} disabled={busy || disabled} onClick={() => void withRead()}>{request || attempt ? text("متابعة طلبي", "Track my request") : text("تحقق من وجود طلب", "Check for an existing request")}</Button>
  </section>;
}
