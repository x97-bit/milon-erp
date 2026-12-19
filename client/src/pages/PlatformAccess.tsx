import { useDisplayCopy } from "@/lib/displayCopy";
import { createContext, useContext, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { subscribeToSessionChanges, sessionChangeStamp, ACCOUNT_SWITCH_LOGIN } from "@/lib/sessionEvents";
import { cancelAndClearSessionQueryCache } from "@/lib/sessionQueryCache";
import "@/styles/workspace.css";
import "@/styles/counter-system.css";
import { formatAdminDateTime } from "@/lib/adminDateFormat";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

type Template = "platform_support" | "operations_monitor" | "subscriptions_officer";
const labels: Record<Template, string> = { platform_support: "دعم المنصة", operations_monitor: "مراقب العمليات", subscriptions_officer: "مسؤول الاشتراكات" };
const capabilities: Record<Template, string> = { platform_support: "قراءة التذكرة المسندة والرد فقط", operations_monitor: "قراءة الصحة وملخص النسخ فقط", subscriptions_officer: "قراءة الاشتراك والطلبات واقتراح خطة فقط" };
type Grant = { id: string; storeId: string; ticketId: string | null; template: string; expiresAt: Date | string };
type Access = { enabled: boolean; owner: boolean; actorId?: string; grants: Grant[] };
type Drafts = Record<string, Record<string, any>>;
const DraftContext = createContext<{ drafts: Drafts; setDrafts: Dispatch<SetStateAction<Drafts>> } | null>(null);
function useDraftField<T>(scope: string, field: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const context = useContext(DraftContext)!;
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const value = (context.drafts[scope]?.[field] ?? initial) as T;
  return [value, next => { if (!alive.current) return; context.setDrafts(current => ({ ...current, [scope]: { ...current[scope], [field]: typeof next === "function" ? (next as (value: T) => T)((current[scope]?.[field] ?? initial) as T) : next } })); }];
}
function accessScope(access: Access) {
  // An unidentifiable actor cannot retain a sensitive draft across verification.
  if (!access.actorId) return null;
  return JSON.stringify([access.actorId, access.owner, access.enabled, access.grants.map(g => [g.id, g.storeId, g.ticketId, g.template, String(g.expiresAt)]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))]);
}
const fresh = { staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: true } as const;

export default function PlatformAccess() {
  const uiCopy = useDisplayCopy();
  const { client } = trpc.useUtils();
  const queryClient = useQueryClient();
  const [access, setAccess] = useState<Access | null>(null);
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Drafts>({});
  useWorkspaceLeaveGuard(Object.values(drafts).some(fields => Object.entries(fields).some(([field, value]) => !["template", "preview", "verifiedPerson", "verifiedStore"].includes(field) && Boolean(value))), "لديك مسودة غير محفوظة. هل تريد مغادرة الصفحة؟");
  const scope = useRef<string | null>(null);
  const focusId = useRef<string | null>(null);
  const rememberFocus = () => {
    if (document.activeElement instanceof HTMLElement && document.activeElement.closest("[data-platform-workspace]")) focusId.current = document.activeElement.id || "platform-access-title";
  };
  useEffect(() => {
    if (!access?.enabled || !focusId.current) return;
    const id = focusId.current;
    focusId.current = null;
    const frame = requestAnimationFrame(() => (document.getElementById(id) ?? document.getElementById("platform-access-title"))?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [access]);
  const retry = useRef<() => void>(() => {});
  useEffect(() => {
    let disposed = false, serial = 0;
    let controller: AbortController | undefined;
    const verify = async () => {
      const current = ++serial, stamp = sessionChangeStamp();
      controller?.abort(); controller = new AbortController();
      rememberFocus(); setAccess(null); setError("");
      try {
        await cancelAndClearSessionQueryCache(queryClient);
        if (disposed || current !== serial || stamp !== sessionChangeStamp()) return;
        const result = await client.platformDelegation.access.query(undefined, { signal: controller.signal });
        if (disposed || current !== serial || stamp !== sessionChangeStamp()) return;
        const nextScope = accessScope(result);
        if (!result.enabled || !nextScope || nextScope !== scope.current) {
          setDrafts({}); focusId.current = "platform-access-title";
        }
        scope.current = nextScope;
        setAccess(result);
      } catch (e) {
        if (!disposed && current === serial) {
          setDrafts({}); scope.current = null; focusId.current = null;
          setError(e instanceof Error ? e.message : "تعذر التحقق من الجلسة");
        }
      }
    };
    retry.current = () => void verify();
    const hide = () => { ++serial; controller?.abort(); rememberFocus(); setAccess(null); };
    const visible = () => document.visibilityState === "hidden" ? hide() : void verify();
    const unsubscribe = subscribeToSessionChanges(() => { setDrafts({}); scope.current = null; focusId.current = null; void verify(); });
    window.addEventListener("focus", retry.current); window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", visible);
    void verify();
    return () => { disposed = true; controller?.abort(); unsubscribe(); window.removeEventListener("focus", retry.current); window.removeEventListener("pagehide", hide); document.removeEventListener("visibilitychange", visible); };
  }, [client, queryClient]);
  return <main dir="rtl" className="min-h-screen bg-background p-4 md:p-8 text-foreground">
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-5">
        <div><p className="text-sm text-muted-foreground">{uiCopy("مساحة مستقلة · صلاحيات محدودة")}</p><h1 id="platform-access-title" tabIndex={-1} className="text-2xl font-bold">{uiCopy("من لديه وصول؟")}</h1></div>
        <div className="flex gap-3"><Link href="/dashboard" className="underline">{uiCopy("المتجر")}</Link><Link href={ACCOUNT_SWITCH_LOGIN} className="underline">{uiCopy("تبديل الحساب")}</Link></div>
      </header>
      <p className="text-muted-foreground">{uiCopy("تفويض المنصة منفصل عن صلاحيات المتجر. لا يمنح اعتماد أسعار أو تسويات مالية أو استعادة نسخ.")}</p>
      {error && <div role="alert" className="rounded-lg border border-destructive p-4"><p>{error}</p><Button onClick={() => retry.current()}>{uiCopy("إعادة التحقق")}</Button></div>}
      {!access && !error && <p role="status">{uiCopy("جاري التحقق من الجلسة والصلاحيات...")}</p>}
      {access && !access.enabled && <Card><CardContent className="pt-6">{uiCopy("ميزة التفويض متوقفة. لا تُقرأ جداول التفويض ولا تتأثر شاشة الاشتراك الأساسية.")}</CardContent></Card>}
      {access?.enabled && <DraftContext.Provider value={{ drafts, setDrafts }}><div data-platform-workspace>
        {access.owner ? <OwnerAccess /> : <DelegateAccess grants={access.grants} />}
      </div></DraftContext.Provider>}
    </div>
  </main>;
}

function OwnerAccess() {
  const uiCopy = useDisplayCopy();
  const who = trpc.platformDelegation.whoHasAccess.useQuery(undefined, fresh);
  const utils = trpc.useUtils();
  const [verifiedPerson, setVerifiedPerson] = useDraftField("owner", "verifiedPerson", ""), [verifiedStore, setVerifiedStore] = useDraftField("owner", "verifiedStore", "");
  const [previewPending, setPreviewPending] = useState(false);
  const [delegateId, setDelegateId] = useDraftField("owner", "delegateId", ""), [storeId, setStoreId] = useDraftField("owner", "storeId", ""), [ticketId, setTicketId] = useDraftField("owner", "ticketId", "");
  const [template, setTemplate] = useDraftField<Template>("owner", "template", "platform_support"), [expires, setExpires] = useDraftField("owner", "expires", ""), [reason, setReason] = useDraftField("owner", "reason", "");
  const [preview, setPreview] = useDraftField("owner", "preview", false), [feedback, setFeedback] = useState("");
  const grant = trpc.platformDelegation.grant.useMutation({ onSuccess: async () => { setPreview(false); setFeedback("تم حفظ التفويض وسجل السبب."); await utils.platformDelegation.whoHasAccess.invalidate(); }, onError: e => setFeedback(e.message) });
  const revoke = trpc.platformDelegation.revoke.useMutation({ onSuccess: async () => { setFeedback("تم السحب؛ الطلب التالي للمفوض مرفوض."); await utils.platformDelegation.whoHasAccess.invalidate(); }, onError: e => setFeedback(e.message) });
  const field = (label: string, value: string, change: (value: string) => void, type = "text") => <label className="block space-y-2"><span>{label}</span><Input id={`platform-owner-${label}`} type={type} value={value} onChange={e => change(e.target.value)} required /></label>;
  const valid = delegateId.trim() && storeId.trim() && expires && reason.trim() && (template !== "platform_support" || ticketId.trim());
  return <div className="space-y-6">
    <Card><CardHeader><CardTitle>{uiCopy("تفويض محدود جديد")}</CardTitle></CardHeader><CardContent>
      <form className="grid gap-4 md:grid-cols-2" onSubmit={async e => { e.preventDefault(); if (!valid) return; setPreviewPending(true); try {
        const person = await utils.client.platformDelegation.previewGrant.query({ delegateId: delegateId.trim(), storeId: storeId.trim(), template, ...(template === "platform_support" ? { ticketId: ticketId.trim() } : {}), expiresAt: new Date(expires), reason });
        setVerifiedPerson(person.person); setVerifiedStore(person.storeName); setPreview(true);
      } catch (error) { setFeedback(error instanceof Error ? error.message : "تعذر التحقق من الشخص والنطاق"); } finally { setPreviewPending(false); } }}>
        {field("معرف الشخص الثابت (openId)", delegateId, setDelegateId)}{field("معرف المتجر", storeId, setStoreId)}
        <label className="space-y-2"><span>{uiCopy("القالب")}</span><select id="platform-owner-template" value={template} onChange={e => setTemplate(e.target.value as Template)} className="h-11 w-full rounded-md border bg-background px-3">{Object.entries(labels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
        {field("ينتهي في (التوقيت المحلي)", expires, setExpires, "datetime-local")}
        {template === "platform_support" && field("معرف التذكرة المسندة فقط", ticketId, setTicketId)}
        {field("سبب المنح أو السحب", reason, setReason)}
        <p className="text-sm text-muted-foreground md:col-span-2">{capabilities[template]}{uiCopy(" · انتهاء إلزامي حتى 30 يوماً. لا صلاحيات إدارة مالية.")}</p>
        <Button id="platform-owner-review" type="submit" disabled={!valid || grant.isPending || previewPending}>{uiCopy("مراجعة قبل التأكيد")}</Button>
      </form>
    </CardContent></Card>
    {feedback && <p role="status">{feedback}</p>}
    {who.error && <p role="alert">{who.error.message}</p>}
    <section aria-label={uiCopy("قائمة الوصول")} className="space-y-3"><h2 className="text-xl font-semibold">{uiCopy("الأشخاص والنطاق والانتهاء")}</h2>
      {who.isPending && <p role="status">{uiCopy("تحميل القائمة...")}</p>}
      {who.data?.length === 0 && <p>{uiCopy("لا تفويضات محفوظة.")}</p>}
      {who.data?.map((row: any) => <Card key={row.id}><CardContent className="flex flex-wrap justify-between gap-3 pt-6">
        <div className="min-w-0 space-y-1"><h3 className="font-semibold break-all">{row.person || row.username || row.delegateId}</h3><p>{labels[row.template as Template] || row.template}</p><p className="break-all">{uiCopy("المتجر: ")}{row.storeId}{row.ticketId ? uiCopy` · التذكرة: ${row.ticketId}` : ""}</p><p>{uiCopy("الانتهاء: ")}{formatAdminDateTime(row.expiresAt)} · {row.revokedAt ? uiCopy("مسحوب") : new Date(row.expiresAt) <= new Date() ? uiCopy("منتهٍ") : uiCopy("نشط")}</p><p className="text-sm text-muted-foreground">{row.reason}</p></div>
        <Button variant="destructive" disabled={Boolean(row.revokedAt) || !reason.trim() || revoke.isPending} onClick={() => { if (window.confirm(uiCopy`سحب ${row.person || row.delegateId} من ${row.storeId}؟ السبب: ${reason}`)) revoke.mutate({ grantId: row.id, reason }); }}>{uiCopy("سحب الوصول")}</Button>
      </CardContent></Card>)}
    </section>
    <Dialog open={preview} onOpenChange={setPreview}><DialogContent dir="rtl"><DialogHeader><DialogTitle>{uiCopy("تأكيد الشخص والقدرة والنطاق")}</DialogTitle><DialogDescription>{uiCopy("يتحقق الخادم من الحساب والمتجر والتذكرة والانتهاء قبل الحفظ.")}</DialogDescription></DialogHeader>
      <dl className="space-y-2 break-all"><dt>{uiCopy("الشخص")}</dt><dd>{verifiedPerson} · {delegateId}</dd><dt>{uiCopy("القدرة")}</dt><dd>{labels[template]} · {capabilities[template]}</dd><dt>{uiCopy("النطاق")}</dt><dd>{verifiedStore} · {storeId}{template === "platform_support" ? ` / ${ticketId}` : ""}</dd><dt>{uiCopy("الانتهاء")}</dt><dd>{expires}</dd><dt>{uiCopy("السبب")}</dt><dd>{reason}</dd></dl>
      <Button id="platform-owner-confirm" disabled={grant.isPending} onClick={() => grant.mutate({ delegateId: delegateId.trim(), storeId: storeId.trim(), template, ...(template === "platform_support" ? { ticketId: ticketId.trim() } : {}), expiresAt: new Date(expires), reason })}>{uiCopy("تأكيد المنح المحدود")}</Button>
    </DialogContent></Dialog>
  </div>;
}

function DelegateAccess({ grants }: { grants: Grant[] }) {
  const uiCopy = useDisplayCopy();
  return <section className="space-y-4"><h2 className="text-xl font-semibold">{uiCopy("وصولك الحالي")}</h2>
    {!grants.length && <p role="alert">{uiCopy("لا يوجد تفويض نشط. لا وصول عابر للمتاجر.")}</p>}
    {grants.map(g => <Card key={g.id}><CardHeader><CardTitle>{labels[g.template as Template] || g.template}</CardTitle><p className="break-all">{uiCopy("المتجر: ")}{g.storeId}{uiCopy(" · حتى ")}{formatAdminDateTime(g.expiresAt)}</p></CardHeader><CardContent>
      {g.template === "platform_support" && g.ticketId && <SupportScope grant={g} />}
      {g.template === "operations_monitor" && <OperationsScope grant={g} />}
      {g.template === "subscriptions_officer" && <SubscriptionScope grant={g} />}
    </CardContent></Card>)}
  </section>;
}
function SupportScope({ grant }: { grant: Grant }) {
  const uiCopy = useDisplayCopy();
  const input = { grantId: grant.id, storeId: grant.storeId, ticketId: grant.ticketId! };
  const query = trpc.platformDelegation.ticket.useQuery(input, fresh);
  const [message, setMessage] = useDraftField(grant.id, "message", ""), [reason, setReason] = useDraftField(grant.id, "reason", "");
  const reply = trpc.platformDelegation.reply.useMutation({ onSuccess: () => { setMessage(""); void query.refetch(); } });
  if (query.error) return <p role="alert">{query.error.message}</p>;
  return <div className="space-y-3"><p>{query.data?.ticket.subject}</p>{query.data?.replies.map((r: any) => <p key={r.id}>{r.senderName}: {r.message}</p>)}
    <label className="block">{uiCopy("الرد")}<Input id={`platform-${grant.id}-message`} value={message} onChange={e => setMessage(e.target.value)} /></label><label className="block">{uiCopy("السبب")}<Input id={`platform-${grant.id}-reason`} value={reason} onChange={e => setReason(e.target.value)} /></label>
    <Button disabled={!message.trim() || !reason.trim() || reply.isPending} onClick={() => reply.mutate({ ...input, message, reason })}>{uiCopy("حفظ الرد")}</Button>{reply.error && <p role="alert">{reply.error.message}</p>}
  </div>;
}
function OperationsScope({ grant }: { grant: Grant }) {
  const uiCopy = useDisplayCopy();
  const query = trpc.platformDelegation.operations.useQuery({ grantId: grant.id, storeId: grant.storeId }, fresh);
  if (query.error) return <p role="alert">{query.error.message}</p>;
  return <div className="space-y-2"><p>{uiCopy("قراءة فقط · لا استعادة أو حظر أو تنزيل.")}</p><p>{uiCopy("الخدمة: ")}{query.data?.service || uiCopy("تحميل...")}</p><p>{uiCopy("آخر نسخة: ")}{query.data?.backup.status || uiCopy("تحميل...")}</p></div>;
}
function SubscriptionScope({ grant }: { grant: Grant }) {
  const uiCopy = useDisplayCopy();
  const input = { grantId: grant.id, storeId: grant.storeId };
  const query = trpc.platformDelegation.subscription.useQuery(input, fresh);
  const [subscriptionId, setSubscriptionId] = useDraftField(grant.id, "subscriptionId", ""), [proposedPlanId, setPlan] = useDraftField(grant.id, "proposedPlanId", ""), [reason, setReason] = useDraftField(grant.id, "reason", "");
  const proposal = trpc.platformDelegation.propose.useMutation({ onSuccess: () => void query.refetch() });
  if (query.error) return <p role="alert">{query.error.message}</p>;
  return <div className="space-y-3"><p>{uiCopy("اقتراح فقط؛ لا تعديل للاشتراك أو السعر.")}</p>{query.data?.subscriptions.map((s: any) => <p key={s.id}>{s.id}: {s.plan} · {s.status}</p>)}
    {query.data?.requests.map((r: any) => <p key={r.id}>{uiCopy("طلب ")}{r.reference}: {r.status}</p>)}
    <label className="block">{uiCopy("معرف الاشتراك")}<Input id={`platform-${grant.id}-subscription`} value={subscriptionId} onChange={e => setSubscriptionId(e.target.value)} /></label><label className="block">{uiCopy("معرف الخطة المعتمدة")}<Input id={`platform-${grant.id}-plan`} value={proposedPlanId} onChange={e => setPlan(e.target.value)} /></label><label className="block">{uiCopy("سبب الاقتراح")}<Input id={`platform-${grant.id}-reason`} value={reason} onChange={e => setReason(e.target.value)} /></label>
    <Button disabled={!subscriptionId || !proposedPlanId || !reason.trim() || proposal.isPending} onClick={() => proposal.mutate({ ...input, subscriptionId, proposedPlanId, reason })}>{uiCopy("حفظ اقتراح غير منفذ")}</Button>
    {proposal.error && <p role="alert">{proposal.error.message}</p>}{proposal.isSuccess && <p role="status">{uiCopy("تم حفظ الاقتراح فقط.")}</p>}
  </div>;
}
