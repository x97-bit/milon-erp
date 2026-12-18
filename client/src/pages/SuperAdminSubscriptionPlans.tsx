import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/**
 * Subscription plan governance: presentation only. Agent pricing still uses
 * approved plans; proposals and reasoned decisions retain their server payloads.
 */
import { useEffect, useMemo, useState } from "react";
import { useSearch, useLocation } from "wouter";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { formatAdminDateTime } from "@/lib/adminDateFormat";
import { trpc } from "@/lib/trpc";
import VersionedPlanDialog from "@/components/platformFinance/VersionedPlanDialog";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertTriangle, BadgeCheck, ClipboardList, FilePenLine, Layers, Power, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";

type PlanForm = {
  name: string;
  annualAmountIQD: string;
  maxUsers: string;
  maxProducts: string;
  maxMonthlySales: string;
  storageQuotaMB: string;
  reason: string;
};
const emptyPlanForm: PlanForm = {
  name: "", annualAmountIQD: "", maxUsers: "", maxProducts: "", maxMonthlySales: "", storageQuotaMB: "", reason: "",
};
type Snapshot = {
  name?: string;
  annualAmountIQD?: number;
  maxUsers?: number;
  maxProducts?: number;
  maxMonthlySales?: number;
  storageQuotaMB?: number;
};
type ReasonAction =
  | { kind: "retire"; planId: string; planName: string }
  | { kind: "approve"; revisionId: string; planName: string; snapshot: Snapshot | null; currentSnapshot: Snapshot | null };

const num = (value: unknown) => Number(value ?? 0).toLocaleString("en-US");
const STATUS_STYLES: Record<string, { label: [string, string]; className: string }> = {
  approved: { label: ["معتمدة", "Approved"], className: "milon-v8-status--success" },
  retired: { label: ["موقفة", "Retired"], className: "milon-v8-status--neutral" },
  draft: { label: ["بانتظار الاعتماد", "Awaiting approval"], className: "milon-v8-status--warning" },
};
const statusStyle = (status: string) => STATUS_STYLES[status] ?? { label: ["حالة غير معروفة", "Unknown state"] as [string, string], className: "milon-v8-status--warning" };
const REVISION_LABELS: Record<string, [string, string]> = {
  created: ["إنشاء الخطة", "Plan created"], updated: ["تحديث", "Update"],
  proposed: ["اقتراح تعديل", "Proposed change"], approved: ["اعتماد", "Approval"], retired: ["إيقاف", "Retirement"],
};
function parseSnapshot(raw: unknown): Snapshot | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

function PlanFact({ label, value, emphasis }: { label: string; value: string; emphasis?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm font-semibold text-[var(--milon-muted)]">{label}</dt>
      <dd className={`counter-num milon-v8-number mt-1 break-words text-[var(--milon-ink)] ${emphasis ? "text-xl font-extrabold" : "text-base font-bold"}`}>
        <bdi dir="ltr">{value}</bdi>
      </dd>
    </div>
  );
}

/** A missing snapshot value is unavailable, never an invented zero. */
function SnapshotFacts({ snapshot, label }: { snapshot: Snapshot | null; label: string }) {
  const { text } = useWorkspaceLanguage();
  const unavailable = text("غير متاح", "Unavailable");
  const amount = (value: unknown, unit = "") => typeof value === "number" && Number.isFinite(value) ? `${num(value)}${unit}` : unavailable;
  return (
    <section className="min-w-0 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-3" aria-label={label}>
      <h3 className="mb-3 text-base font-bold text-[var(--milon-ink)]">{label}</h3>
      {!snapshot ? <p className="milon-v8-muted text-base">{text("تفاصيل اللقطة غير متاحة.", "Snapshot details are unavailable.")}</p> : (
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="min-w-0 sm:col-span-2">
            <dt className="text-sm font-semibold text-[var(--milon-muted)]">{text("الاسم", "Name")}</dt>
            <dd className="mt-1 break-words text-base font-bold"><bdi dir="auto">{typeof snapshot.name === "string" && snapshot.name ? snapshot.name : unavailable}</bdi></dd>
          </div>
          <PlanFact label={text("السعر السنوي", "Annual price")} value={amount(snapshot.annualAmountIQD, " IQD")} />
          <PlanFact label={text("المستخدمون", "Users")} value={amount(snapshot.maxUsers)} />
          <PlanFact label={text("المنتجات", "Products")} value={amount(snapshot.maxProducts)} />
          <PlanFact label={text("مبيعات شهرية", "Monthly sales")} value={amount(snapshot.maxMonthlySales)} />
          <PlanFact label={text("المساحة", "Storage")} value={amount(snapshot.storageQuotaMB, " MB")} />
        </dl>
      )}
    </section>
  );
}

export default function SuperAdminSubscriptionPlans() {
  const displayLocale = useDisplayLocale();
  const uiCopy = useDisplayCopy();
  const { text, language, isRtl } = useWorkspaceLanguage();
  const dir = isRtl ? "rtl" : "ltr";
  const [awaitingPage, setAwaitingPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const search = useSearch();
  const [, navigate] = useLocation();
  const query = useMemo(() => new URLSearchParams(search), [search]);
  const linkedV2 = query.get("workflow") === "v2";
  const linkedPlan = query.get("plan");
  const linkedRevision = query.get(linkedV2 ? "proposal" : "revision");
  const catalog = trpc.superAdmin.listSubscriptionPlanCatalog.useQuery();
  const awaiting = trpc.superAdmin.awaitingSubscriptionPlanDecisions.useQuery({ page: awaitingPage, pageSize: 20, ...(linkedRevision ? { revisionId: linkedRevision } : {}), ...(linkedV2 ? { workflow: "v2" as const, ...(linkedPlan ? { planId: linkedPlan } : {}) } : {}) });
  const history = trpc.superAdmin.subscriptionPlanDecisionLog.useQuery({ page: historyPage, pageSize: 20 });
  const { data, isLoading, error } = catalog;
  const isFetching = catalog.isFetching || awaiting.isFetching || history.isFetching;
  const refetch = () => Promise.all([catalog.refetch(), awaiting.refetch(), history.refetch()]);
  const [editingPlan, setEditingPlan] = useState<any | null>(null);
  const [financePlan, setFinancePlan] = useState<NonNullable<typeof catalog.data>["plans"][number] | null>(null);
  const financeFlags = trpc.superAdmin.finance.flags.useQuery();
  const financeLink = useMemo(() => linkedV2 && linkedRevision && linkedPlan ? { proposalId: linkedRevision, planId: linkedPlan } : null, [linkedV2, linkedRevision, linkedPlan]);
  const [financeLinkError, setFinanceLinkError] = useState("");
  const [form, setForm] = useState<PlanForm>(emptyPlanForm);
  const [reasonAction, setReasonAction] = useState<ReasonAction | null>(null);
  const [reasonText, setReasonText] = useState("");
  const [proposalAttempted, setProposalAttempted] = useState(false);
  const [reasonAttempted, setReasonAttempted] = useState(false);
  const [proposalError, setProposalError] = useState("");
  const [reasonError, setReasonError] = useState("");

  const linkedFinancePlan = financeLink && financeFlags.data?.planApprovals ? catalog.data?.plans.find(plan => plan.id === financeLink.planId) : null;
  const visibleFinancePlan = financeLink ? linkedFinancePlan : financePlan;
  useEffect(() => { setAwaitingPage(1); setFinancePlan(null); setFinanceLinkError(""); }, [search]);
  useEffect(() => {
    if (!financeLink || !financeFlags.data || !catalog.data) return;
    if (!financeFlags.data.planApprovals) { setFinanceLinkError(text("مسار الاعتماد بالإصدار متوقف؛ لم يُفتح اقتراح آخر.", "Versioned approval is OFF; no other proposal was opened.")); return; }
    if (!linkedFinancePlan) setFinanceLinkError(text("الخطة المرتبطة غير متاحة؛ لم يُفتح اقتراح آخر.", "Linked plan unavailable; no other proposal was opened."));
  }, [financeLink, financeFlags.data, catalog.data, linkedFinancePlan, text]);

  useEffect(() => {
    setProposalAttempted(false);
    setProposalError("");
    if (!editingPlan) { setForm(emptyPlanForm); return; }
    setForm({
      name: editingPlan.name, annualAmountIQD: String(editingPlan.annualAmountIQD), maxUsers: String(editingPlan.maxUsers),
      maxProducts: String(editingPlan.maxProducts), maxMonthlySales: String(editingPlan.maxMonthlySales),
      storageQuotaMB: String(editingPlan.storageQuotaMB), reason: "",
    });
  }, [editingPlan]);
  useEffect(() => { setReasonText(""); setReasonAttempted(false); setReasonError(""); }, [reasonAction]);

  const proposeMutation = trpc.superAdmin.proposeSubscriptionPlanUpdate.useMutation({
    onSuccess: () => { toast.success(text("تم حفظ الاقتراح بانتظار الاعتماد", "Proposal saved, awaiting approval")); setEditingPlan(null); refetch(); },
    onError: (error) => { setProposalError(error.message); toast.error(error.message); },
  });
  const approveMutation = trpc.superAdmin.approveSubscriptionPlan.useMutation({
    onSuccess: () => { toast.success(text("تم اعتماد تعديل الخطة", "Plan change approved")); setReasonAction(null); refetch(); },
    onError: (error) => { setReasonError(error.message); toast.error(error.message); },
  });
  const retireMutation = trpc.superAdmin.retireSubscriptionPlan.useMutation({
    onSuccess: () => { toast.success(text("تم إيقاف الخطة", "Plan retired")); setReasonAction(null); refetch(); },
    onError: (error) => { setReasonError(error.message); toast.error(error.message); },
  });
  const reasonPending = approveMutation.isPending || retireMutation.isPending;
  useWorkspaceLeaveGuard(Boolean(editingPlan && (form.name !== editingPlan.name || form.annualAmountIQD !== String(editingPlan.annualAmountIQD) || form.maxUsers !== String(editingPlan.maxUsers) || form.maxProducts !== String(editingPlan.maxProducts) || form.maxMonthlySales !== String(editingPlan.maxMonthlySales) || form.storageQuotaMB !== String(editingPlan.storageQuotaMB) || form.reason)) || Boolean(reasonAction && reasonText) || proposeMutation.isPending || reasonPending, text("يوجد اقتراح أو سبب قرار غير محفوظ. هل تريد المغادرة؟", "There is an unsaved proposal or decision reason. Leave this page?"), proposeMutation.isPending || reasonPending);
  const numericFields = [
    { field: "annualAmountIQD", id: "plan-annual-amount", label: text("السعر السنوي (د.ع)", "Annual price (IQD)") },
    { field: "maxUsers", id: "plan-users", label: text("حد المستخدمين", "User limit") },
    { field: "maxProducts", id: "plan-products", label: text("حد المنتجات", "Product limit") },
    { field: "maxMonthlySales", id: "plan-sales", label: text("حد المبيعات الشهرية", "Monthly sales limit") },
    { field: "storageQuotaMB", id: "plan-storage", label: text("المساحة (MB)", "Storage (MB)") },
  ] as const;
  const positiveInteger = (value: string) => Number.isInteger(Number(value)) && Number(value) > 0;
  const nameInvalid = proposalAttempted && !form.name.trim();
  const proposalReasonInvalid = proposalAttempted && form.reason.trim().length < 4;
  const reasonInvalid = reasonAttempted && reasonText.trim().length < 4;
  const numericHint = text("عدد صحيح موجب.", "A positive whole number.");
  const reasonHint = text("سبب يمكن تدقيقه لاحقاً (4 أحرف على الأقل).", "An auditable reason (at least 4 characters).");
  const updateForm = (field: keyof PlanForm, value: string) => setForm((current) => ({ ...current, [field]: value }));
  const submitProposal = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingPlan || proposeMutation.isPending) return;
    setProposalAttempted(true);
    const numericValues = [form.annualAmountIQD, form.maxUsers, form.maxProducts, form.maxMonthlySales, form.storageQuotaMB].map(Number);
    if (!form.name.trim() || form.reason.trim().length < 4 || numericValues.some((value) => !Number.isInteger(value) || value <= 0)) {
      toast.error(text("أدخل حقولاً صحيحة وسبباً واضحاً لا يقل عن 4 أحرف", "Enter valid fields and a clear reason of at least 4 characters"));
      const invalidId = !form.name.trim() ? "plan-name" : numericFields.find(({ field }) => !positiveInteger(form[field]))?.id ?? "plan-reason";
      event.currentTarget.querySelector<HTMLElement>(`#${invalidId}`)?.focus();
      return;
    }
    setProposalError("");
    proposeMutation.mutate({
      planId: editingPlan.id, name: form.name.trim(), annualAmountIQD: numericValues[0], maxUsers: numericValues[1],
      maxProducts: numericValues[2], maxMonthlySales: numericValues[3], storageQuotaMB: numericValues[4], reason: form.reason.trim(),
    });
  };
  const submitReason = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reasonAction || reasonPending) return;
    setReasonAttempted(true);
    const reason = reasonText.trim();
    if (reason.length < 4) {
      toast.error(text("اكتب سبباً واضحاً لا يقل عن 4 أحرف", "Enter a clear reason of at least 4 characters"));
      event.currentTarget.querySelector<HTMLElement>("#plan-action-reason")?.focus();
      return;
    }
    setReasonError("");
    if (reasonAction.kind === "retire") retireMutation.mutate({ planId: reasonAction.planId, reason });
    else approveMutation.mutate({ revisionId: reasonAction.revisionId, reason });
  };

  const plans = (data?.plans || []) as any[];
  const planById = useMemo(() => new Map(plans.map((plan) => [plan.id, plan])), [plans]);
  const isPendingRevision = (revision: any) => revision.action === "proposed" && !revision.processedAt;
  const pendingRevisions = (awaiting.data?.items || []) as any[];
  const historicalRevisions = (history.data?.items || []) as any[];

  const header = (
    <CounterPageHeader
      className="milon-v8-title"
      eyebrow={text("إدارة المنصة / الاشتراكات", "Platform administration / Subscriptions")}
      icon={Layers}
      title={text("حوكمة خطط الاشتراك", "Subscription plan governance")}
      subtitle={text("تُقرأ أسعار الوكلاء وحدودهم من الخطة المعتمدة فقط، وكل تعديل يتطلب اقتراحاً ثم اعتماداً مع سبب مسجل.", "Agent prices and limits use only the approved plan. Every change requires a proposal, then approval with a recorded reason.")}
      actions={(
        <>
          <span className="counter-status milon-v8-status--neutral">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {text("مصدر التسعير الخادمي", "Server pricing source")}
          </span>
          <Button type="button" variant="outline" onClick={() => refetch()} disabled={isFetching} className="counter-action-secondary h-11 px-4">
            <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
            {isFetching ? text("جارٍ التحديث…", "Refreshing…") : text("تحديث", "Refresh")}
          </Button>
        </>
      )}
    />
  );

  // Keep an open, rejected or in-flight draft mounted even if a background read fails.
  if (error && !data && !awaiting.data && !history.data && !editingPlan && !reasonAction) {
    return (
      <div dir={dir} lang={displayLocale ?? language} data-milon-page="SuperAdminSubscriptionPlans" className="milon-v8-page">
        <CounterPage page="super-admin-subscription-plans">
          {header}
          <CounterPanel className="milon-v8-panel text-center">
            <div role="alert" className="milon-v8-state flex flex-col items-center justify-center px-3 py-8 sm:py-12">
              <span className="milon-v8-status--danger mb-4 flex h-12 w-12 items-center justify-center rounded-xl border">
                <AlertTriangle className="h-6 w-6" aria-hidden="true" />
              </span>
              <p className="text-lg font-extrabold text-[var(--milon-ink)]">{text("تعذر تحميل خطط الاشتراك", "Unable to load subscription plans")}</p>
              <p dir="auto" className="mt-1 max-w-md break-words text-base leading-7 text-[var(--milon-muted)]">{error.message}</p>
              <Button type="button" onClick={() => refetch()} disabled={isFetching} className="counter-action-primary mt-5 h-12 px-5">
                <RefreshCw className="h-4 w-4" aria-hidden="true" />{text("إعادة المحاولة", "Retry")}
              </Button>
            </div>
          </CounterPanel>
        </CounterPage>
      </div>
    );
  }

  const renderRevision = (revision: any) => {
    const snapshot = parseSnapshot(revision.snapshot);
    const pending = isPendingRevision(revision);
    const current = "currentPlan" in revision ? revision.currentPlan : planById.get(revision.planId);
    const actionLabel = REVISION_LABELS[revision.action];
    const label = revision.action === "proposed" && revision.processedAt
      ? text("اقتراح تمت معالجته", "Processed proposal") : actionLabel ? text(...actionLabel) : revision.action;
    const planName = ((revision.action === "proposed" || revision.action === "approved") && typeof snapshot?.name === "string" && snapshot.name)
      || current?.name || text("خطة", "Plan");
    return (
      <li key={revision.id} className="grid min-w-0 gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
        <div className="min-w-0 space-y-3">
          <p className="break-words text-base font-extrabold text-[var(--milon-ink)]">
            {label} <span className="font-medium text-[var(--milon-muted)]">· <bdi dir="auto">{planName}</bdi></span>
          </p>
          {(revision.action === "proposed" || revision.action === "approved") && (
            <SnapshotFacts snapshot={snapshot} label={text("لقطة المراجعة", "Revision snapshot")} />
          )}
          {pending && <dl className="grid grid-cols-1 gap-3 rounded-xl border border-[var(--milon-line)] p-3 sm:grid-cols-3" aria-label={text("مقارنة السعر", "Price comparison")}>
            <PlanFact label={text("السعر الساري الآن", "Effective price now")} value={typeof current?.effectiveAnnualAmountIQD === "number" ? `${num(current.effectiveAnnualAmountIQD)} IQD` : text("غير سارٍ أو غير متاح", "Not effective or unavailable")} />
            <PlanFact label={text("السعر المقترح", "Proposed price")} value={typeof snapshot?.annualAmountIQD === "number" && Number.isFinite(snapshot.annualAmountIQD) ? `${num(snapshot.annualAmountIQD)} IQD` : text("غير متاح", "Unavailable")} />
            <PlanFact label={text("الفرق عن السعر الساري", "Difference from effective price")} value={typeof current?.effectiveAnnualAmountIQD === "number" && typeof snapshot?.annualAmountIQD === "number" && Number.isFinite(snapshot.annualAmountIQD) ? `${num(snapshot.annualAmountIQD - current.effectiveAnnualAmountIQD)} IQD` : text("غير متاح", "Unavailable")} />
          </dl>}
          {pending && current?.status !== "approved" && <p className="milon-v8-status--warning rounded-xl border p-3">{text("الخطة غير معتمدة حالياً. اعتماد السعر لا يعيد تفعيل خطة موقفة؛ إعادة التفعيل قرار منفصل.", "This plan is not currently approved. Price approval does not reactivate a retired plan; reactivation is a separate decision.")}</p>}
          <p className="break-words text-base text-[var(--milon-muted)]">{text(pending ? "اقترحه:" : "سجّله:", pending ? "Proposed by:" : "Recorded by:")} <bdi dir="auto">{revision.changedBy || text("غير متاح", "Unavailable")}</bdi></p>
          <p className="break-words text-base leading-7 text-[var(--milon-muted)]">
            <bdi dir="auto">{revision.reason || text("دون سبب مسجل", "No recorded reason")}</bdi>{" · "}
            <bdi dir="ltr" className="counter-num">{formatAdminDateTime(revision.createdAt)}</bdi>
          </p>
        </div>
        {pending && (
          <Button
            type="button" disabled={(linkedV2 && !financeFlags.data?.planApprovals) || reasonPending || awaiting.isFetching || Boolean(awaiting.error) || !current || !financeFlags.data || (!financeFlags.data.planApprovals && current.status !== "approved")}
            onClick={() => financeFlags.data?.planApprovals && current ? setFinancePlan(current) : setReasonAction({ kind: "approve", revisionId: revision.id, planName, snapshot, currentSnapshot: current ? { name: current.name, annualAmountIQD: current.annualAmountIQD, maxUsers: current.maxUsers, maxProducts: current.maxProducts, maxMonthlySales: current.maxMonthlySales, storageQuotaMB: current.storageQuotaMB } : null })}
            className="counter-action-primary h-12 shrink-0 self-start px-4"
          >
            <BadgeCheck className="h-4 w-4" aria-hidden="true" />{text("اعتماد", "Approve")}
          </Button>
        )}
      </li>
    );
  };
  const renderReadStatus = (query: { isLoading: boolean; isFetching: boolean; error: { message: string } | null; data?: { readAt: Date | string }; refetch: () => unknown }) => <>
    {query.error && <div role="alert" className="milon-v8-status--danger rounded-xl border p-3">
      <p>{text("تعذر التحقق من هذه القائمة. ليست قراءة فارغة مؤكدة.", "Unable to verify this list. This is not a confirmed empty result.")}</p>
      <Button type="button" variant="outline" disabled={query.isFetching} onClick={() => query.refetch()} className="counter-action-secondary mt-2 h-11">{text("إعادة المحاولة", "Retry")}</Button>
    </div>}
    {query.isFetching && <p role="status">{text("جارٍ قراءة القائمة…", "Reading the list…")}</p>}
    {query.data && <p className="text-sm text-[var(--milon-muted)]">{text("آخر قراءة ناجحة:", "Last successful read:")} <bdi dir="ltr">{formatAdminDateTime(query.data.readAt)}</bdi></p>}
  </>;
  const renderPager = (page: number, setPage: (value: number) => void, hasMore: boolean, fetching: boolean, failed: boolean, label: string) => <nav aria-label={label} className="mt-3 flex flex-wrap items-center gap-3">
    <Button type="button" variant="outline" className="counter-action-secondary h-11" disabled={fetching || page === 1} onClick={() => setPage(page - 1)}>{text("السابق", "Previous")}</Button>
    <span role="status">{text("الصفحة", "Page")} <bdi dir="ltr">{page}</bdi></span>
    <Button type="button" variant="outline" className="counter-action-secondary h-11" disabled={fetching || failed || !hasMore} onClick={() => setPage(page + 1)}>{text("التالي", "Next")}</Button>
  </nav>;

  return (
    <div dir={dir} lang={displayLocale ?? language} data-milon-page="SuperAdminSubscriptionPlans" className="milon-v8-page">
      <CounterPage page="super-admin-subscription-plans">
        {header}
        {error && (
          <div role="alert" className="milon-v8-state milon-v8-status--danger rounded-xl border p-4">
            <p>{text("تعذر تحديث القراءة؛ المعروض آخر بيانات متاحة. لم تُغلق المسودة.", "The read could not refresh; the last available data remains displayed. The draft has not been closed.")}</p>
            <p dir="auto" className="mt-1 break-words">{error.message}</p>
            <Button type="button" variant="outline" disabled={isFetching} onClick={() => refetch()} className="counter-action-secondary mt-3 h-11">{text("إعادة المحاولة", "Retry")}</Button>
          </div>
        )}
        {!isLoading && isFetching && <p role="status" className="milon-v8-muted text-base">{text("جارٍ تحديث القراءة؛ تبقى البيانات الحالية ظاهرة.", "Refreshing the read; current data remains visible.")}</p>}

        <section aria-labelledby="plans-heading">
          <CounterPanel className="milon-v8-panel" title={<span id="plans-heading">{text("الخطط الحالية وحالتها", "Current plans and state")}</span>}>
            {isLoading ? (
              <div className="grid gap-3 md:grid-cols-2" aria-busy="true" aria-label={text("جارٍ تحميل الخطط", "Loading plans")}>
                {[0, 1].map((i) => <div key={i} className="h-60 animate-pulse rounded-xl border border-[var(--milon-line)] bg-[var(--milon-hover)] motion-reduce:animate-none" />)}
              </div>
            ) : plans.length === 0 && !error ? (
              <div className="milon-v8-state flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--milon-line)] px-5 py-10 text-center">
                <Layers className="mb-3 h-8 w-8 text-[var(--milon-muted)]" aria-hidden="true" />
                <p className="text-base font-extrabold text-[var(--milon-ink)]">{text("لا توجد خطط اشتراك مسجلة", "No subscription plans are registered")}</p>
                <p className="mt-1 max-w-lg text-base leading-7 text-[var(--milon-muted)]">
                  {text("لا يمكن للوكلاء إصدار عروض أسعار أو اشتراكات قبل وجود خطة معتمدة. تُنشأ الخطة الأساسية من إعداد قاعدة البيانات، ثم تُدار تعديلاتها من هذه الصفحة.", "Agents cannot issue quotations or subscriptions without an approved plan. The base plan is created through database setup; its changes are then managed on this page.")}
                </p>
              </div>
            ) : (
              <div className="grid gap-4 xl:grid-cols-2">
                {plans.map((plan) => {
                  const status = statusStyle(plan.status);
                  return (
                    <article key={plan.id} className="flex min-w-0 flex-col rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)]">
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--milon-line)] px-4 py-3">
                        <div className="min-w-0 flex-1">
                          <h3 className="break-words text-lg font-extrabold text-[var(--milon-ink)]"><bdi dir="auto">{plan.name}</bdi></h3>
                          <p className="mt-1 break-words text-sm text-[var(--milon-muted)]">
                            {text("المفتاح الداخلي:", "Internal key:")} <bdi dir="ltr" className="font-mono font-semibold text-[var(--milon-ink)]">{plan.planKey}</bdi>
                          </p>
                        </div>
                        <span className={`counter-status ${status.className}`}>{text(...status.label)}</span>
                      </div>
                      <dl className="grid grid-cols-1 gap-4 px-4 py-4 sm:grid-cols-3">
                        <div className="min-w-0 border-b border-[var(--milon-line)] pb-3 sm:col-span-3">
                          <PlanFact label={text("السعر السنوي المسجل", "Recorded annual price")} value={`${num(plan.annualAmountIQD)} IQD`} emphasis />
                          <p className="mt-2 text-base">{text("السعر الساري:", "Effective price:")} <bdi dir="ltr">{typeof plan.effectiveAnnualAmountIQD === "number" ? `${num(plan.effectiveAnnualAmountIQD)} IQD` : text("غير سارٍ أو غير متاح", "Not effective or unavailable")}</bdi></p>
                        </div>
                        <PlanFact label={text("المستخدمون", "Users")} value={num(plan.maxUsers)} />
                        <PlanFact label={text("المنتجات", "Products")} value={num(plan.maxProducts)} />
                        <PlanFact label={text("مبيعات شهرية", "Monthly sales")} value={num(plan.maxMonthlySales)} />
                        <PlanFact label={text("المساحة", "Storage")} value={`${num(plan.storageQuotaMB)} MB`} />
                        <PlanFact label={text("سارية منذ", "Effective since")} value={formatAdminDateTime(plan.effectiveFrom)} />
                      </dl>
                      <CounterToolbar label={text(uiCopy`إجراءات خطة ${plan.name}`, `Actions for plan ${plan.name}`)} className="milon-v8-toolbar mt-auto border-x-0 border-b-0 px-4 py-3">
                        <Button type="button" variant="outline" disabled={!financeFlags.data} onClick={() => financeFlags.data?.planApprovals ? setFinancePlan(plan) : setEditingPlan(plan)} className="counter-action-secondary h-11 px-4">
                          <FilePenLine className="h-4 w-4" aria-hidden="true" />{text("اقتراح تعديل", "Propose a change")}
                        </Button>
                        {plan.status !== "retired" && (
                          <Button type="button" variant="ghost" disabled={!financeFlags.data} className="milon-v8-status--danger h-11 border px-4" onClick={() => financeFlags.data?.planApprovals ? setFinancePlan(plan) : setReasonAction({ kind: "retire", planId: plan.id, planName: plan.name })}>
                            <Power className="h-4 w-4" aria-hidden="true" />{text("إيقاف الخطة", "Retire plan")}
                          </Button>
                        )}
                      </CounterToolbar>
                    </article>
                  );
                })}
              </div>
            )}
          </CounterPanel>
        </section>

        <section aria-labelledby="pending-revisions-heading">
          <CounterPanel className="milon-v8-panel" title={<span id="pending-revisions-heading" className="inline-flex items-center gap-2"><ClipboardList className="h-5 w-5" aria-hidden="true" />{text("تحتاج قراراً", "Awaiting a decision")}</span>}>
            {(linkedRevision || linkedV2) && <div className="mb-3 flex flex-wrap items-center gap-3"><p>{text("الاقتراح المرتبط:", "Linked proposal:")} <bdi dir="ltr">{linkedRevision || text("غير متاح", "Unavailable")}</bdi></p><Button type="button" variant="outline" className="counter-action-secondary h-11" onClick={() => { const url = new URL(window.location.href); for (const key of ["revision", "proposal", "plan", "workflow"]) url.searchParams.delete(key); navigate(`${url.pathname}${url.search}${url.hash}`); }}>{text("العودة إلى القائمة", "Back to list")}</Button></div>}
            {renderReadStatus(awaiting)}
            {pendingRevisions.length > 0 && <ul className="divide-y divide-[var(--milon-line)] rounded-xl border border-[var(--milon-line)]">{pendingRevisions.map(renderRevision)}</ul>}
            {awaiting.data && !awaiting.error && pendingRevisions.length === 0 && <p className="milon-v8-state py-5">{linkedRevision || linkedV2 ? text("هذا الاقتراح لم يعد بانتظار القرار أو غير متاح. لم يُفتح اقتراح آخر.", "This proposal is no longer awaiting a decision or is unavailable. No other proposal was opened.") : awaitingPage === 1 ? text("لا توجد اقتراحات بانتظار القرار.", "No proposals await a decision.") : text("لا توجد نتائج في هذه الصفحة؛ ارجع للسابق.", "No results on this page; go back to the previous page.")}</p>}
            {renderPager(awaitingPage, setAwaitingPage, Boolean(awaiting.data?.hasMore), awaiting.isFetching, Boolean(awaiting.error), text("تصفح الاقتراحات المعلقة", "Awaiting proposals pagination"))}
          </CounterPanel>
        </section>

        <section aria-labelledby="history-revisions-heading">
          <CounterPanel className="milon-v8-panel" title={<span id="history-revisions-heading">{text("سجل القرارات والمراجعات المعالجة", "Decision and processed revision log")}</span>}>
            {renderReadStatus(history)}
            {historicalRevisions.length > 0 && <ul className="divide-y divide-[var(--milon-line)] rounded-xl border border-[var(--milon-line)]">{historicalRevisions.map(renderRevision)}</ul>}
            {history.data && !history.error && historicalRevisions.length === 0 && <p className="milon-v8-state py-5">{historyPage === 1 ? text("لا توجد قرارات مسجلة بعد.", "No decisions have been recorded yet.") : text("لا توجد نتائج في هذه الصفحة؛ ارجع للسابق.", "No results on this page; go back to the previous page.")}</p>}
            {renderPager(historyPage, setHistoryPage, Boolean(history.data?.hasMore), history.isFetching, Boolean(history.error), text("تصفح سجل القرارات", "Decision log pagination"))}
          </CounterPanel>
        </section>

        <Dialog open={Boolean(editingPlan)} onOpenChange={(open) => { if (!open && !proposeMutation.isPending) setEditingPlan(null); }}>
          <DialogContent dir={dir} lang={displayLocale ?? language} className="counter-system flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-2xl border-[var(--milon-line)] bg-[var(--milon-surface)] p-4 sm:max-w-2xl">
            {editingPlan && (
              <form onSubmit={submitProposal} aria-label={text("اقتراح تعديل خطة الاشتراك", "Propose a subscription plan change")} aria-busy={proposeMutation.isPending} className="flex min-h-0 flex-col gap-4">
                <DialogHeader className="shrink-0 border-b border-[var(--milon-line)] pb-4 text-start sm:text-start">
                  <DialogTitle className="break-words text-xl font-extrabold text-[var(--milon-ink)]">{text("اقتراح تعديل", "Propose a change to")} <bdi dir="auto">{editingPlan.name}</bdi></DialogTitle>
                  <DialogDescription className="text-base leading-7 text-[var(--milon-muted)]">{text("لن يتغير السعر الساري حتى اعتماد الاقتراح.", "The current price will not change until the proposal is approved.")}</DialogDescription>
                </DialogHeader>
                <div className="milon-v8-dialog-body min-h-0 space-y-4 overflow-y-auto">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="plan-name" className="font-bold">{text("الاسم", "Name")}</Label>
                      <Input id="plan-name" name="planName" dir="auto" readOnly={proposeMutation.isPending} aria-invalid={nameInvalid} aria-describedby={nameInvalid ? "plan-name-error" : undefined} value={form.name} onChange={(event) => updateForm("name", event.target.value)} className="h-12 text-base" />
                      {nameInvalid && <p id="plan-name-error" className="text-base text-[var(--milon-danger)]">{text("أدخل اسم الخطة.", "Enter the plan name.")}</p>}
                    </div>
                    {numericFields.map(({ field, id, label }) => {
                      const invalid = proposalAttempted && !positiveInteger(form[field]);
                      return <div key={field} className="space-y-1.5">
                        <Label htmlFor={id} className="font-bold">{label}</Label>
                        <Input id={id} name={field} dir="ltr" className="h-12 text-base" inputMode="numeric" readOnly={proposeMutation.isPending} aria-invalid={invalid} aria-describedby={`${id}-hint${invalid ? ` ${id}-error` : ""}`} value={form[field]} onChange={(event) => updateForm(field, event.target.value)} />
                        <p id={`${id}-hint`} className="text-sm text-[var(--milon-muted)]">{numericHint}</p>
                        {invalid && <p id={`${id}-error`} className="text-base text-[var(--milon-danger)]">{text("أدخل عدداً صحيحاً أكبر من صفر.", "Enter a whole number greater than zero.")}</p>}
                      </div>;
                    })}
                  </div>
                  <div className="rounded-xl border border-[var(--milon-line)] p-3">
                    <Label htmlFor="plan-reason" className="font-bold">{text("سبب التعديل", "Reason for the change")}</Label>
                    <Textarea id="plan-reason" name="reason" dir="auto" rows={3} readOnly={proposeMutation.isPending} aria-invalid={proposalReasonInvalid} aria-describedby={`plan-reason-hint${proposalReasonInvalid ? " plan-reason-error" : ""}`} value={form.reason} onChange={(event) => updateForm("reason", event.target.value)} className="mt-2 text-base" />
                    <p id="plan-reason-hint" className="mt-2 text-sm text-[var(--milon-muted)]">{reasonHint}</p>
                    {proposalReasonInvalid && <p id="plan-reason-error" className="mt-1 text-base text-[var(--milon-danger)]">{text("اكتب سبباً من 4 أحرف على الأقل.", "Enter a reason of at least 4 characters.")}</p>}
                  </div>
                  {proposalError && <p role="alert" dir="auto" className="milon-v8-status--danger break-words rounded-xl border p-3">{proposalError}</p>}
                  {proposeMutation.isPending && <p role="status" className="text-base text-[var(--milon-muted)]">{text("جارٍ حفظ الاقتراح؛ انتظر نتيجة الخادم.", "Saving the proposal; waiting for the server result.")}</p>}
                </div>
                <DialogFooter className="milon-v8-dialog-footer shrink-0 gap-2 border-t border-[var(--milon-line)] pt-4 sm:justify-start">
                  <Button type="submit" disabled={proposeMutation.isPending} className="counter-action-primary h-12 px-5">{proposeMutation.isPending ? text("جاري الحفظ…", "Saving…") : text("حفظ الاقتراح", "Save proposal")}</Button>
                  <Button type="button" variant="outline" onClick={() => setEditingPlan(null)} disabled={proposeMutation.isPending} className="counter-action-secondary h-11 px-5">{text("إلغاء", "Cancel")}</Button>
                </DialogFooter>
              </form>
            )}
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(reasonAction)} onOpenChange={(open) => { if (!open && !reasonPending) setReasonAction(null); }}>
          <DialogContent dir={dir} lang={displayLocale ?? language} className="counter-system flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-2xl border-[var(--milon-line)] bg-[var(--milon-surface)] p-4 sm:max-w-2xl">
            {reasonAction && (
              <form onSubmit={submitReason} aria-busy={reasonPending} className="flex min-h-0 flex-col gap-4">
                <DialogHeader className="shrink-0 border-b border-[var(--milon-line)] pb-4 text-start sm:text-start">
                  <DialogTitle className="break-words text-xl font-extrabold text-[var(--milon-ink)]">{reasonAction.kind === "retire" ? text("إيقاف خطة", "Retire plan") : text("اعتماد تعديل", "Approve change to")} <bdi dir="auto">{reasonAction.planName}</bdi></DialogTitle>
                  <DialogDescription className="text-base leading-7 text-[var(--milon-muted)]">
                    {reasonAction.kind === "retire"
                      ? text("بعد الإيقاف لن يتمكن الوكلاء من إصدار اشتراكات جديدة بهذه الخطة. يُسجل السبب في سجل المراجعات.", "After retirement, agents cannot issue new subscriptions under this plan. The reason is recorded in the revision log.")
                      : text("يصبح السعر والحدود المقترحة سارية فوراً للوكلاء. يُسجل السبب في سجل المراجعات.", "The proposed price and limits take effect immediately for agents. The reason is recorded in the revision log.")}
                  </DialogDescription>
                </DialogHeader>
                <div className="milon-v8-dialog-body min-h-0 space-y-4 overflow-y-auto">
                  {reasonAction.kind === "approve" && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SnapshotFacts snapshot={reasonAction.currentSnapshot} label={text("القراءة الحالية للخطة", "Current plan read")} />
                    <SnapshotFacts snapshot={reasonAction.snapshot} label={text("الاقتراح الذي سيُعتمد", "Proposal to approve")} />
                  </div>}
                  <div className="rounded-xl border border-[var(--milon-line)] p-3">
                    <Label htmlFor="plan-action-reason" className="font-bold">{text("السبب", "Reason")}</Label>
                    <Textarea id="plan-action-reason" dir="auto" rows={3} autoFocus readOnly={reasonPending} aria-invalid={reasonInvalid} aria-describedby={`plan-action-reason-hint${reasonInvalid ? " plan-action-reason-error" : ""}`} value={reasonText} onChange={(event) => setReasonText(event.target.value)} className="mt-2 text-base" />
                    <p id="plan-action-reason-hint" className="mt-2 text-sm text-[var(--milon-muted)]">{reasonHint}</p>
                    {reasonInvalid && <p id="plan-action-reason-error" className="mt-1 text-base text-[var(--milon-danger)]">{text("اكتب سبباً من 4 أحرف على الأقل.", "Enter a reason of at least 4 characters.")}</p>}
                  </div>
                  {reasonError && <p role="alert" dir="auto" className="milon-v8-status--danger break-words rounded-xl border p-3">{reasonError}</p>}
                  {reasonPending && <p role="status" className="text-base text-[var(--milon-muted)]">{text("جارٍ تنفيذ القرار؛ انتظر نتيجة الخادم.", "Processing the decision; waiting for the server result.")}</p>}
                </div>
                <DialogFooter className="milon-v8-dialog-footer shrink-0 gap-2 border-t border-[var(--milon-line)] pt-4 sm:justify-start">
                  <Button type="submit" disabled={reasonPending || reasonText.trim().length < 4} className={`h-12 px-5 ${reasonAction.kind === "retire" ? "bg-[var(--milon-danger)] text-[var(--milon-surface)] hover:bg-[var(--milon-danger)]" : "counter-action-primary"}`}>
                    {reasonPending ? text("جاري التنفيذ…", "Processing…") : reasonAction.kind === "retire" ? text("إيقاف الخطة", "Retire plan") : text("اعتماد", "Approve")}
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setReasonAction(null)} disabled={reasonPending} className="counter-action-secondary h-11 px-5">{text("إلغاء", "Cancel")}</Button>
                </DialogFooter>
              </form>
            )}
          </DialogContent>
        </Dialog>
        {financeLinkError && <p role="alert" className="rounded-xl border p-3">{financeLinkError}</p>}
        {visibleFinancePlan && <VersionedPlanDialog key={`${visibleFinancePlan.id}:${financeLink?.proposalId || "local"}`} plan={visibleFinancePlan} proposalId={financeLink?.proposalId} onClose={() => { setFinancePlan(null); if (financeLink) { const url = new URL(window.location.href); for (const field of ["proposal", "plan", "workflow"]) url.searchParams.delete(field); navigate(`${url.pathname}${url.search}${url.hash}`); } }} onSaved={() => { void refetch(); }} />}
      </CounterPage>
    </div>
  );
}
