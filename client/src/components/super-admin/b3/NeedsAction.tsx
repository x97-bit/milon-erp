import { Link } from "wouter";
import { ClipboardCheck, DatabaseBackup, FileCheck2, LifeBuoy, type LucideIcon } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { RENEWAL_REQUESTS_CLIENT } from "@/hooks/useRenewalRequestsFeature";
import { initialOperatorFilter } from "@/components/renewals/operatorSupport";
import { useState, type ReactNode } from "react";
import { ageHours, confirmedRead, proposalHref, renewalHref, ticketHref, versionedProposalHref } from "./decisionModel";

function DecisionRow({ title, icon: Icon, children, action }: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  action?: ReactNode;
}) {
  return <section className="xm-b3-read xm-admin-decision-row" aria-label={title}>
    <span className="xm-admin-decision-bullet" aria-hidden="true"><Icon strokeWidth={1.7} /></span>
    <div className="xm-admin-decision-body"><h3>{title}</h3>{children}</div>
    {action && <div className="xm-admin-decision-action">{action}</div>}
  </section>;
}

function DecisionRead({ title, icon, query, children, action }: {
  title: string;
  icon: LucideIcon;
  query: { data?: unknown; error?: unknown; isFetching?: boolean; isLoading?: boolean; refetch: () => unknown };
  children: ReactNode;
  action?: ReactNode;
}) {
  const { text } = useWorkspaceLanguage();
  const state = confirmedRead(query);
  return <DecisionRow title={title} icon={icon} action={state === "ready" ? action : null}>
    {state === "ready" ? children : <div role={state === "unverified" ? "alert" : "status"} aria-live="polite" aria-busy={state === "loading"}>
      <p>{state === "loading" ? text("جارٍ التحقق من البيانات…", "Verifying data…") : text("تعذر التحقق؛ لا تعني هذه الحالة عدم وجود طلبات.", "Could not verify; this does not mean there are no requests.")}</p>
      {state === "unverified" && <button type="button" className="xm-b3-control" onClick={() => query.refetch()}>{text("إعادة القراءة", "Read again")}</button>}
    </div>}
  </DecisionRow>;
}
function WaitingTime({ value }: { value: string | Date | null | undefined }) {
  const { text } = useWorkspaceLanguage();
  const age = ageHours(value);
  return <span className="xm-b3-muted">{age === null ? text("وقت الانتظار غير متاح", "Waiting time unavailable") : <>{text("منذ ", "Waiting ")}<bdi dir="ltr">{age}</bdi>{text(" ساعة", " hours")}</>}</span>;
}
function RenewalAction() {
  const { text } = useWorkspaceLanguage();
  const [filter] = useState(() => initialOperatorFilter());
  const capability = trpc.renewals.enabled.useQuery(undefined, { enabled: RENEWAL_REQUESTS_CLIENT, retry: false, staleTime: 0, gcTime: 0 });
  const enabled = RENEWAL_REQUESTS_CLIENT && confirmedRead(capability) === "ready" && capability.data === true;
  const queue = trpc.renewals.queue.useQuery(filter, { enabled, retry: false, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  if (!RENEWAL_REQUESTS_CLIENT) return <DecisionRow title={text("طلبات تجديد بانتظارك", "Renewal requests awaiting you")} icon={ClipboardCheck}><p className="xm-b3-muted">{text("ميزة طلبات التجديد غير مفعلة في إعداد العميل؛ لا توجد قراءة للعدد.", "Renewal requests are disabled in this client configuration; no count was read.")}</p></DecisionRow>;
  if (confirmedRead(capability) !== "ready") return <DecisionRead title={text("طلبات تجديد بانتظارك", "Renewal requests awaiting you")} icon={ClipboardCheck} query={capability}>{null}</DecisionRead>;
  if (!enabled) return <DecisionRow title={text("طلبات تجديد بانتظارك", "Renewal requests awaiting you")} icon={ClipboardCheck}><p className="xm-b3-muted">{text("الميزة غير مفعلة من الخادم؛ لا يوجد عدد مؤكد.", "The server has not enabled the feature; no count is confirmed.")}</p></DecisionRow>;
  return <DecisionRead title={text("طلبات تجديد بانتظارك", "Renewal requests awaiting you")} icon={ClipboardCheck} query={queue}
    action={<Link className="xm-b3-control xm-b3-primary" href={renewalHref(filter)} data-testid="b3-renewal-alert">{text("مراجعة الطلبات", "Review requests")}</Link>}>
    <p>{text("طلبات تحتاج إجراء مدير النظام خلال آخر 30 يومًا: ", "Requests needing admin action in the last 30 days: ")}<bdi dir="ltr">{queue.data?.total}</bdi></p>
    {queue.data?.items[0] && <p className="xm-b3-muted"><bdi>{queue.data.items[0].storeName}</bdi> · <WaitingTime value={queue.data.items[0].createdAt} /></p>}
  </DecisionRead>;
}

/** Read-only decision entry points. Mutations remain in their real service-backed detail views. */
export function NeedsAction() {
  const { text } = useWorkspaceLanguage();
  const tickets = trpc.superAdmin.waitingTicketDecision.useQuery(undefined, { retry: false, staleTime: 0, refetchOnWindowFocus: false });
  const proposals = trpc.superAdmin.pendingPriceDecision.useQuery(undefined, { retry: false, staleTime: 0, refetchOnWindowFocus: false });
  const backup = trpc.superAdmin.backupMonitoring.useQuery(undefined, { retry: false, staleTime: 0, refetchOnWindowFocus: false });
  const waiting = tickets.data?.first;
  const pending = proposals.data?.first;
  const drill = backup.data?.restoreDrill;
  return <section className="xm-b3-decisions xm-admin-decisions" aria-labelledby="xm-b3-needs-title" data-testid="b3-needs-action">
    <header className="xm-b3-heading"><div><p className="xm-b3-eyebrow">{text("اليوم", "Today")}</p><h2 id="xm-b3-needs-title">{text("يحتاج إجراء منك", "Needs your action")}</h2><p className="xm-b3-muted">{text("ابدأ بالسبب والسجل، ثم راقب المؤشرات أدناه.", "Start with the reason and record, then monitor the metrics below.")}</p></div></header>
    <div className="xm-b3-decision-grid xm-admin-decision-list">
      <RenewalAction />
      <DecisionRead title={text("تذكرة تنتظر ردك", "Ticket awaiting your reply")} icon={LifeBuoy} query={tickets}
        action={waiting ? <Link className="xm-b3-control" href={ticketHref(waiting.id)}>{text("فتح التذكرة", "Open ticket")}</Link> : null}>
        {waiting ? <><p><bdi>{waiting.subject}</bdi></p><p className="xm-b3-muted">{text("آخر رسالة فعلية من المتجر، والتذكرة ما زالت مفتوحة.", "The actual latest message is from the store and the ticket is still open.")} · <WaitingTime value={waiting.waitingSince} /></p><p className="xm-b3-muted">{text("إجمالي التذاكر المنتظرة: ", "Total waiting tickets: ")}<bdi dir="ltr">{tickets.data?.total}</bdi></p></> : <p className="xm-b3-muted">{text("لا توجد تذكرة تنتظر رد المدير في القراءة المؤكدة الكاملة.", "No ticket is awaiting an admin reply in this complete confirmed reading.")}</p>}
      </DecisionRead>
      <DecisionRead title={text("اقتراح سعر يحتاج اعتمادًا", "Price proposal needs approval")} icon={FileCheck2} query={proposals}
        action={pending ? <Link className="xm-b3-control" href={pending.workflow === "v2" ? versionedProposalHref(pending.id, pending.planId) : proposalHref(pending.id)}>{text("مراجعة الاقتراح", "Review proposal")}</Link> : null}>
        {pending ? <><p>{text("اقتراحات لم تُعالج: ", "Unprocessed proposals: ")}<bdi dir="ltr">{proposals.data?.total}</bdi></p><p className="xm-b3-muted">{text("مراجعة السعر والحدود قبل الاعتماد", "Review price and limits before approval")} · <WaitingTime value={pending.createdAt} /></p></> : <p className="xm-b3-muted">{text("لا توجد اقتراحات غير معالجة في القراءة المؤكدة الكاملة.", "No unprocessed proposals in this complete confirmed reading.")}</p>}
        {proposals.data?.v2Enabled && <p className="xm-b3-muted">{text("يشمل اقتراحات التسعير ذات النسخة الثانية.", "Includes versioned V2 pricing proposals.")}</p>}
      </DecisionRead>
      <DecisionRead title={text("حالة تمرين الاستعادة", "Restore drill status")} icon={DatabaseBackup} query={backup}
        action={!drill?.ok ? <Link className="xm-b3-control" href="/super-admin/backups#restore-drill">{text("فحص الحالة", "Check status")}</Link> : null}>
        <p>{drill?.ok ? text("تمرين استعادة ناجح وحديث حسب الخادم.", "A recent successful restore drill is confirmed by the server.") : drill?.status === "stale" ? text("آخر تمرين ناجح قديم؛ يحتاج مراجعة التشغيل.", "The last successful drill is stale; operations review is needed.") : text("لم يؤكد الخادم تمرين استعادة ناجحًا وحديثًا.", "The server has not confirmed a recent successful restore drill.")}</p>
        <p className="xm-b3-muted"><WaitingTime value={backup.data?.lastRestoreDrill?.restoreDrillAt} /> · {text("وجود نسخة وحده لا يثبت قابلية الاستعادة.", "A backup alone does not establish recoverability.")}</p>
      </DecisionRead>
    </div>
  </section>;
}
