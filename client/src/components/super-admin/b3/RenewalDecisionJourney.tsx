import { useDisplayLocale } from "@/lib/displayCopy";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { RENEWAL_REQUESTS_CLIENT } from "@/hooks/useRenewalRequestsFeature";
import { OperatorDetail } from "@/components/renewals/OperatorDetail";
import { baghdadBounds, filterDays, operatorKey, type OperatorApi } from "@/components/renewals/operatorSupport";
import { statusLabels } from "@/components/renewals/operatorPresentation";
import { ageHours, confirmedRead, renewalFilter, renewalHref } from "./decisionModel";

export function RenewalDecisionJourney() {
  const { text } = useWorkspaceLanguage();
  const { client } = trpc.useUtils();
  const [identity, setIdentity] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [restricted, setRestricted] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setIdentity(null); setFailed(false); setRestricted(false);
    const timeout = setTimeout(() => { controller.abort(); if (active) setFailed(true); }, 15_000);
    void client.users.me.query(undefined, { signal: controller.signal }).then(account => {
      if (!active) return;
      clearTimeout(timeout);
      if (account?.role === "admin" && account.openId) setIdentity(account.openId);
      else if (account?.openId && account.role !== "admin") setRestricted(true);
      else setFailed(true);
    }).catch(() => { if (active) { clearTimeout(timeout); setFailed(true); } });
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [client, attempt]);
  if (!RENEWAL_REQUESTS_CLIENT) return <section className="xm-b3-decisions"><h2>{text("طلبات التجديد غير مفعلة", "Renewal requests are disabled")}</h2><Link className="xm-b3-control" href="/super-admin">{text("العودة إلى اليوم", "Back to today")}</Link></section>;
  // A verified non-operator is not a network error. Do not query renewal records or offer a futile retry.
  if (restricted) return <section className="xm-b3-decisions"><p role="alert">{text("إدارة طلبات التجديد تتطلب حساباً بدور مدير النظام. لا يمكن لهذا الحساب عرض الطلبات أو البتّ فيها.", "Renewal requests require the system administrator role. This account cannot view or decide requests.")}</p><Link className="xm-b3-control" href="/super-admin">{text("العودة إلى اليوم", "Back to today")}</Link></section>;
  if (!identity) return <section className="xm-b3-decisions"><p role={failed ? "alert" : "status"} aria-busy={!failed}>{failed ? text("تعذر تأكيد حساب الطلبات؛ لا تُعرض بيانات محفوظة.", "The request account could not be confirmed; no cached data is shown.") : text("جارٍ التحقق من حساب الطلبات…", "Verifying the request account…")}</p>{failed && <button className="xm-b3-control" onClick={() => setAttempt(a => a + 1)}>{text("إعادة التحقق", "Verify again")}</button>}<Link className="xm-b3-control" href="/super-admin">{text("العودة إلى اليوم", "Back to today")}</Link></section>;
  return <IsolatedJourney key={identity} identity={identity} />;
}
function IsolatedJourney({ identity }: { identity: string }) {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false }, mutations: { retry: false } } }));
  useEffect(() => () => { void queryClient.cancelQueries(); queryClient.clear(); }, [queryClient]);
  return <QueryClientProvider client={queryClient}><Journey identity={identity} /></QueryClientProvider>;
}
function Journey({ identity }: { identity: string }) {
  const displayLocale = useDisplayLocale();
  const { text, language } = useWorkspaceLanguage();
  const search = useSearch();
  const [, navigate] = useLocation();
  const { client } = trpc.useUtils();
  const filter = useMemo(() => renewalFilter(search), [search]);
  const p = new URLSearchParams(search);
  const request = p.get("request"), cursor = p.get("cursor") || undefined;
  const days = filterDays(filter);
  const [draft, setDraft] = useState({ ...days, status: filter.status });
  const [invalid, setInvalid] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const lastOpened = useRef<string | null>(null);
  const capability = trpc.renewals.enabled.useQuery(undefined, { retry: false, staleTime: 0, gcTime: 0 });
  const enabled = confirmedRead(capability) === "ready" && capability.data === true;
  const api = useMemo<OperatorApi>(() => ({ queue: (f, signal) => client.renewals.queue.query(f, { signal }), detail: (id, signal) => client.renewals.detail.query({ id }, { signal }), decide: decision => client.renewals.decide.mutate(decision) }), [client]);
  const queue = useQuery({ queryKey: operatorKey(identity, "b3-queue", { ...filter, cursor }), queryFn: ({ signal }) => api.queue({ ...filter, cursor }, signal), enabled: enabled && !request, retry: false, staleTime: 0, gcTime: 0 });
  useEffect(() => { setDraft({ ...filterDays(filter), status: filter.status }); }, [filter]);
  const previousRequest = useRef(request);
  const restoreRow = useRef(false);
  useEffect(() => {
    if (previousRequest.current === request) return;
    restoreRow.current = !request && !!previousRequest.current && !!lastOpened.current;
    previousRequest.current = request;
    title.current?.focus();
  }, [request]);
  useEffect(() => {
    if (!restoreRow.current || request) return;
    const row = document.getElementById(`xm-b3-request-${lastOpened.current}`);
    if (!row) return;
    restoreRow.current = false;
    if (document.activeElement === title.current || document.activeElement === document.body) row.focus();
  }, [request, queue.data, queue.isFetching]);
  const listUrl = renewalHref(filter, undefined, cursor);
  return <section className="xm-b3-journey" data-testid="b3-renewal-journey" lang={displayLocale ?? language}>
    <header className="xm-b3-heading"><div><p className="xm-b3-eyebrow">{text("اليوم / طلبات التجديد", "Today / Renewal requests")}</p><h1 ref={title} tabIndex={-1}>{request ? text("مراجعة طلب التجديد", "Review renewal request") : text("طلبات تجديد بانتظارك", "Renewal requests awaiting you")}</h1><p className="xm-b3-muted"><bdi dir="ltr">{days.start} — {days.end}</bdi> · {text(...statusLabels[filter.status])} · {text("أيام بغداد كاملة", "Complete Baghdad days")}</p></div><Link className="xm-b3-control" href={request ? listUrl : "/super-admin"}>{request ? text("العودة إلى الطلبات بنفس الفلاتر", "Back to requests with the same filters") : text("العودة إلى اليوم", "Back to today")}</Link></header>
    {confirmedRead(capability) !== "ready" ? <p role={capability.error ? "alert" : "status"}>{capability.error ? text("تعذر التحقق من الميزة؛ لا عدد مؤكد.", "Could not verify feature availability; no count is confirmed.") : text("جارٍ التحقق من الميزة…", "Verifying feature availability…")}</p> : !enabled ? <p role="status">{text("الميزة غير مفعلة من الخادم؛ لا يمكن قراءة الطلب أو تنفيذ إجراء.", "The feature is disabled on the server; the request cannot be read or acted on.")}</p> : request ? <OperatorDetail key={request} id={request} identity={identity} role="admin" api={api} /> : <>
      <form className="xm-b3-filters" onSubmit={e => { e.preventDefault(); try { const range = baghdadBounds(draft.start, draft.end); setInvalid(false); navigate(renewalHref({ ...range, status: draft.status, limit: 20 })); } catch { setInvalid(true); } }}>
        <label>{text("من يوم · بغداد", "From day · Baghdad")}<input type="date" value={draft.start} onChange={e => setDraft({ ...draft, start: e.target.value })} /></label>
        <label>{text("إلى يوم · شامل", "Through day · Inclusive")}<input type="date" value={draft.end} onChange={e => setDraft({ ...draft, end: e.target.value })} /></label>
        <label>{text("الحالة", "Status")}<select value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value as typeof draft.status })}>{Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{text(...label)}</option>)}</select></label>
        <button type="submit" className="xm-b3-control">{text("تطبيق الفلاتر", "Apply filters")}</button>
      </form>
      {invalid && <p role="alert">{text("اختر فترة صحيحة، البداية لا تتجاوز النهاية.", "Choose a valid period; the start must not follow the end.")}</p>}
      {confirmedRead(queue) !== "ready" ? <div role={queue.error ? "alert" : "status"} aria-live="polite" aria-busy={queue.isFetching}><p>{queue.error ? text("تعذر التحقق من الطلبات؛ لا تعني هذه الحالة أن العدد صفر.", "Could not verify requests; this does not mean the count is zero.") : text("جارٍ قراءة الطلبات…", "Reading requests…")}</p>{queue.error && <button type="button" className="xm-b3-control" disabled={queue.isFetching} onClick={() => queue.refetch()}>{text("إعادة القراءة", "Read again")}</button>}</div> : <>
        <p role="status">{text("طلبات مطابقة مؤكدة: ", "Confirmed matching requests: ")}<bdi dir="ltr">{queue.data?.total}</bdi></p>
        <ul className="xm-b3-list">{queue.data?.items.map(item => <li key={item.id}><div><h2><bdi>{item.storeName}</bdi></h2><p><bdi dir="ltr">{item.reference}</bdi> · {text(...statusLabels[item.status])}</p><p className="xm-b3-muted">{text("سبب الظهور: مطابق للفترة والحالة المختارة", "Reason shown: matches selected period and status")} · {ageHours(item.createdAt) === null ? text("مدة غير متاحة", "Duration unavailable") : <><bdi dir="ltr">{ageHours(item.createdAt)}</bdi> {text("ساعة انتظار", "hours waiting")}</>}</p></div><Link id={`xm-b3-request-${item.id}`} className="xm-b3-control" href={renewalHref(filter, item.id, cursor)} onClick={() => { lastOpened.current = item.id; }}>{text("فتح الطلب", "Open request")}</Link></li>)}</ul>
        {queue.data?.items.length === 0 && <p>{text("لا توجد نتائج مطابقة في القراءة المؤكدة.", "No matching results in this confirmed reading.")}</p>}
        {queue.data?.nextCursor && <Link className="xm-b3-control" href={renewalHref(filter, undefined, queue.data.nextCursor)}>{text("الصفحة التالية", "Next page")}</Link>}
        {cursor && <Link className="xm-b3-control" href={renewalHref(filter)}>{text("أول صفحة بنفس الفلاتر", "First page with the same filters")}</Link>}
      </>}
    </>}
  </section>;
}
