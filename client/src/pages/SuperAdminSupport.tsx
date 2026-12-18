import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * Super Admin Support Management Page
 * Manage all support tickets from all stores
 */
import { useEffect, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { formatAdminDate, formatAdminDateTime } from "@/lib/adminDateFormat";
import { trpc } from "@/lib/trpc";
import { useSupportDraftAccount } from "@/hooks/useSupportDraftAccount";
import { clearSentSupportDraft, selectSupportDraftTicket, writeSupportDraft, type SupportDraft } from "@/lib/supportDraftMemory";
import { sessionChangeStamp } from "@/lib/sessionEvents";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { toast } from "sonner";
import {
  LifeBuoy,
  ArrowRight,
  ArrowLeft,
  Send,
  Clock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  MessageSquare,
  Search,
  Store,
  RefreshCw,
} from "lucide-react";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";

type TicketStatus = "open" | "in_progress" | "resolved" | "closed";
type TicketPriority = "low" | "normal" | "high" | "urgent";

const STATUS_CONFIG: Record<TicketStatus, { ar: string; en: string; color: string; icon: React.ElementType }> = {
  open: { ar: "مفتوحة", en: "Open", color: "milon-v8-status--neutral", icon: AlertCircle },
  in_progress: { ar: "قيد المعالجة", en: "In progress", color: "milon-v8-status--warning", icon: Clock },
  resolved: { ar: "تم الحل", en: "Resolved", color: "milon-v8-status--success", icon: CheckCircle2 },
  closed: { ar: "مغلقة", en: "Closed", color: "milon-v8-status--neutral", icon: CheckCircle2 },
};

const PRIORITY_CONFIG: Record<TicketPriority, { ar: string; en: string; color: string }> = {
  low: { ar: "منخفضة", en: "Low", color: "milon-v8-status--neutral" },
  normal: { ar: "عادية", en: "Normal", color: "milon-v8-status--neutral" },
  high: { ar: "عالية", en: "High", color: "milon-v8-status--warning" },
  urgent: { ar: "عاجلة", en: "Urgent", color: "milon-v8-status--danger" },
};


const CATEGORY_OPTIONS = [
  { value: "technical", ar: "مشكلة تقنية", en: "Technical issue" },
  { value: "billing", ar: "الفواتير والاشتراك", en: "Billing and subscription" },
  { value: "feature_request", ar: "طلب ميزة جديدة", en: "Feature request" },
  { value: "general", ar: "استفسار عام", en: "General inquiry" },
];

export default function SuperAdminSupport() {
  const uiCopy = useDisplayCopy();
  const { language, isRtl, text } = useWorkspaceLanguage();
  const BackIcon = isRtl ? ArrowRight : ArrowLeft;
  const search = useSearch();
  const [, navigate] = useLocation();
  const link = new URLSearchParams(search);
  const linkedTicket = link.get("ticket")?.trim();
  const selectedTicketId = linkedTicket && linkedTicket.length <= 64 ? linkedTicket : null;
  const view = selectedTicketId ? "detail" : "list";
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | TicketStatus>("all");
  const [offset, setOffset] = useState(0);
  const limit = 50;
  const { verified, error: identityError, retry: retryIdentity } = useSupportDraftAccount();
  const [draftAccount, setDraftAccount] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, SupportDraft>>({});
  const ready = !!verified && draftAccount === verified.account;
  const replyMessage = ready && selectedTicketId ? replyDrafts[selectedTicketId]?.message || "" : "";
  const submittedReply = useRef<{ account: string; ticketId: string; requestId: string; stamp: string } | null>(null);
  const [replyRefreshError, setReplyRefreshError] = useState<{ ticketId: string; message: string } | null>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const lastOpenedTicket = useRef<string | null>(null);
  const listContexts = useRef(new Map<string, { account: string; search: string; status: "all" | TicketStatus; offset: number }>());
  const contextAccount = useRef<string | null>(null);

  useEffect(() => {
    if (!verified) {
      listContexts.current.clear();
      contextAccount.current = null;
      setDraftAccount(null);
      setReplyDrafts({});
      submittedReply.current = null;
      return;
    }
    if (contextAccount.current !== verified.account) {
      listContexts.current.clear();
      contextAccount.current = verified.account;
    }
    setReplyDrafts(verified.drafts);
    setDraftAccount(verified.account);
    setReplyRefreshError(null);
    submittedReply.current = null;
  }, [verified]);

  useEffect(() => {
    const params = new URLSearchParams(search);
    const context = listContexts.current.get(window.history.state?.adminSupportListKey);
    const ownContext = context?.account === verified?.account ? context : undefined;
    const status = ownContext?.status || params.get("status");
    setStatusFilter(status && ["all", "open", "in_progress", "resolved", "closed"].includes(status) ? status as "all" | TicketStatus : "all");
    setSearchQuery(ownContext?.search || "");
    const pageOffset = ownContext?.offset ?? Number(params.get("offset") || 0);
    setOffset(Number.isSafeInteger(pageOffset) && pageOffset >= 0 ? pageOffset : 0);
    if (verified) selectSupportDraftTicket(verified.account, selectedTicketId);
  }, [search, verified, selectedTicketId]);

  function listUrl() {
    const url = new URL(window.location.href);
    url.searchParams.delete("ticket");
    if (statusFilter !== "all") url.searchParams.set("status", statusFilter); else url.searchParams.delete("status");
    url.searchParams.delete("search");
    if (offset) url.searchParams.set("offset", String(offset)); else url.searchParams.delete("offset");
    return `${url.pathname}${url.search}${url.hash}`;
  }
  function openTicket(id: string) {
    const from = listUrl();
    const key = crypto.randomUUID();
    if (verified) listContexts.current.set(key, { account: verified.account, search: searchQuery, status: statusFilter, offset });
    while (listContexts.current.size > 20) listContexts.current.delete(listContexts.current.keys().next().value!);
    navigate(from, { replace: true, state: { ...window.history.state, adminSupportListKey: key } });
    const url = new URL(from, window.location.origin);
    url.searchParams.set("ticket", id);
    lastOpenedTicket.current = id;
    navigate(`${url.pathname}${url.search}${url.hash}`, { state: { adminSupportListKey: key, adminSupportDetail: true } });
    adminMarkReadMutation.mutate({ ticketId: id });
  }

  const { data: ticketsData, isLoading: loadingTickets, error: ticketsError, refetch: refetchTickets, isFetching: fetchingTickets } = trpc.support.adminList.useQuery(
    { status: statusFilter === "all" ? "all" : statusFilter, search: searchQuery || undefined, limit, offset },
    { enabled: ready },
  );
  const { data: ticketDetail, isLoading: loadingDetail, error: detailError, refetch: refetchDetail } = trpc.support.adminGetById.useQuery(
    { id: selectedTicketId! },
    { enabled: ready && !!selectedTicketId && view === "detail" }
  );

  const utils = trpc.useUtils();

  const replyMutation = trpc.support.adminReply.useMutation({
    retry: false,
    onSuccess: async (_data, variables) => {
      const sent = submittedReply.current;
      if (!sent || sent.stamp !== sessionChangeStamp()) return;
      toast.success(text("تم إرسال الرد", "Reply sent"));
      if (sent?.ticketId === variables.ticketId) {
        clearSentSupportDraft(sent.account, sent.ticketId, sent.requestId);
        setReplyDrafts((drafts) => {
          if (drafts[sent.ticketId]?.requestId !== sent.requestId) return drafts;
          const next = { ...drafts }; delete next[sent.ticketId]; return next;
        });
      }
      // The write is confirmed. A read failure must never turn into a resend.
      try {
        await utils.support.adminGetById.invalidate({ id: variables.ticketId }, { refetchType: "none" });
        await utils.support.adminGetById.fetch({ id: variables.ticketId });
        if (sent.stamp === sessionChangeStamp()) setReplyRefreshError(null);
      } catch (error) {
        if (sent.stamp === sessionChangeStamp()) setReplyRefreshError({ ticketId: variables.ticketId, message: error instanceof Error ? error.message : text("تعذر تحديث المحادثة", "Could not refresh conversation") });
      } finally { submittedReply.current = null; }
      if (sent.stamp === sessionChangeStamp()) await utils.support.adminList.invalidate();
    },
    onError: (err) => {
      if (submittedReply.current?.stamp !== sessionChangeStamp()) return;
      submittedReply.current = null;
      toast.error(err.message || text("حدث خطأ", "An error occurred"));
    },
  });

  const statusMutation = trpc.support.adminUpdateStatus.useMutation({
    onSuccess: (_data, variables) => {
      toast.success(text("تم تحديث الحالة", "Status updated"));
      utils.support.adminGetById.invalidate({ id: variables.ticketId });
      utils.support.adminList.invalidate();
    },
    onError: (err) => toast.error(err.message || text("تعذر تحديث الحالة", "Could not update status")),
  });

  const priorityMutation = trpc.support.adminUpdatePriority.useMutation({
    onSuccess: (_data, variables) => {
      toast.success(text("تم تحديث الأولوية", "Priority updated"));
      utils.support.adminGetById.invalidate({ id: variables.ticketId });
      utils.support.adminList.invalidate();
    },
    onError: (err) => toast.error(err.message || text("تعذر تحديث الأولوية", "Could not update priority")),
  });

  const adminMarkReadMutation = trpc.support.adminMarkRead.useMutation({
    onSuccess: () => utils.support.adminUnreadCount.invalidate(),
  });

  const pendingOperation = replyMutation.isPending || statusMutation.isPending || priorityMutation.isPending;
  useWorkspaceLeaveGuard(ready && (Object.values(replyDrafts).some(draft => !!draft.message.trim()) || pendingOperation), text("توجد مسودة رد أو عملية قيد التنفيذ. هل تريد مغادرة الدعم؟", "There is a reply draft or an operation in progress. Leave support?"), pendingOperation);

  // Only deliberate view changes move focus; reads never interrupt reply entry.
  useEffect(() => {
    const root = pageRef.current;
    if (!root) return;
    if (view === "list" && lastOpenedTicket.current) {
      const row = Array.from(root.querySelectorAll<HTMLButtonElement>("button[data-ticket-id]"))
        .find((button) => button.dataset.ticketId === lastOpenedTicket.current);
      if (row) {
        row.focus();
        return;
      }
    }
    if (view === "detail" || lastOpenedTicket.current) {
      const heading = root.querySelector<HTMLHeadingElement>("h1");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
    }
  }, [view, selectedTicketId]);

  function handleReply() {
    if (!ready || !verified || !replyMessage.trim() || !selectedTicketId || replyMutation.isPending || submittedReply.current) return;
    const draft = replyDrafts[selectedTicketId];
    if (!draft) return;
    submittedReply.current = { account: verified.account, ticketId: selectedTicketId, requestId: draft.requestId, stamp: sessionChangeStamp() };
    replyMutation.mutate({
      ticketId: selectedTicketId,
      message: replyMessage.trim(),
      requestId: draft.requestId,
    });
  }

  function returnToTickets() {
    if (window.history.state?.adminSupportDetail && listContexts.current.has(window.history.state.adminSupportListKey)) window.history.back();
    else navigate(listUrl(), { replace: true });
  }

  const tickets = ticketsData?.tickets || [];
  const totalCount = ticketsData?.total;
  const categoryLabel = (value: string) => {
    const category = CATEGORY_OPTIONS.find((option) => option.value === value);
    return category ? text(category.ar, category.en) : value;
  };
  const backButton = (
    <Button type="button" variant="outline" onClick={returnToTickets} className="counter-action-secondary min-h-12">
      <BackIcon className="h-5 w-5" aria-hidden="true" />
      {text("العودة إلى التذاكر", "Back to tickets")}
    </Button>
  );
  const rootProps = {
    ref: pageRef,
    dir: isRtl ? "rtl" as const : "ltr" as const,
    lang: language,
    "data-milon-page": "SuperAdminSupport",
    className: "milon-v8-page min-w-0",
  };

  if (!ready) return <div {...rootProps}><CounterPage page="super-admin-support"><CounterPanel title={text("التحقق من هوية الدعم", "Verifying support identity")} className="milon-v8-panel"><p role={identityError ? "alert" : "status"}>{identityError || text("جارٍ التحقق قبل استعادة المسودة…", "Verifying before restoring your draft…")}</p>{identityError && <Button type="button" onClick={retryIdentity}>{text("إعادة المحاولة", "Retry")}</Button>}</CounterPanel></CounterPage></div>;

  // Ticket Detail View
  if (view === "detail" && selectedTicketId) {
    const ticket = ticketDetail?.id === selectedTicketId ? ticketDetail : undefined;
    if (loadingDetail) {
      return (
        <div {...rootProps}>
          <CounterPage page="super-admin-support">
            <CounterPageHeader eyebrow={text("دعم النظام", "System support")} title={text("تحميل التذكرة", "Loading ticket")} icon={LifeBuoy} actions={backButton} />
            <CounterPanel className="milon-v8-panel">
              <div className="milon-v8-state flex min-h-[260px] flex-col items-center justify-center gap-3 text-center" role="status" aria-live="polite" aria-busy="true">
                <Loader2 className="h-7 w-7 animate-spin text-[var(--milon-action)]" aria-hidden="true" />
                <p className="text-base font-semibold">{text("جارٍ تحميل تفاصيل التذكرة…", "Loading ticket details…")}</p>
              </div>
            </CounterPanel>
          </CounterPage>
        </div>
      );
    }
    if (detailError && !ticket) {
      return (
        <div {...rootProps}>
          <CounterPage page="super-admin-support">
            <CounterPageHeader eyebrow={text("دعم النظام", "System support")} title={text("تعذر تحميل التذكرة", "Could not load ticket")} icon={LifeBuoy} actions={backButton} />
            <CounterPanel title={text("حالة التحميل", "Loading status")} className="milon-v8-panel">
              <div role="alert" className="milon-v8-state flex min-h-[220px] flex-col items-center justify-center text-center">
                <AlertCircle className="mb-3 h-8 w-8 text-[var(--milon-danger)]" aria-hidden="true" />
                <p className="text-[17px] font-bold">{text("تعذر تحميل التذكرة", "Could not load ticket")}</p>
                <p dir="auto" className="milon-v8-muted mt-1 max-w-xl break-words text-base">{detailError.message}</p>
                <Button type="button" onClick={() => refetchDetail()} className="counter-action-primary mt-5 min-h-12">
                  <RefreshCw className="h-5 w-5" aria-hidden="true" />
                  {text("إعادة المحاولة", "Retry")}
                </Button>
              </div>
            </CounterPanel>
          </CounterPage>
        </div>
      );
    }
    if (!ticket) {
      return (
        <div {...rootProps}>
          <CounterPage page="super-admin-support">
            <CounterPageHeader eyebrow={text("دعم النظام", "System support")} title={text("التذكرة غير موجودة", "Ticket not found")} icon={LifeBuoy} actions={backButton} />
            <CounterPanel className="milon-v8-panel">
              <div role="status" className="milon-v8-state flex min-h-[220px] flex-col items-center justify-center text-center">
                <MessageSquare className="mb-3 h-8 w-8 text-[var(--milon-muted)]" aria-hidden="true" />
                <p className="text-[17px] font-bold">{text("التذكرة غير موجودة", "Ticket not found")}</p>
              </div>
            </CounterPanel>
          </CounterPage>
        </div>
      );
    }

    const statusConf = STATUS_CONFIG[ticket.status as TicketStatus];
    const priorityConf = PRIORITY_CONFIG[ticket.priority as TicketPriority];
    const replyPendingHere = replyMutation.isPending && replyMutation.variables?.ticketId === selectedTicketId;
    const statusPendingHere = statusMutation.isPending && statusMutation.variables?.ticketId === selectedTicketId;
    const priorityPendingHere = priorityMutation.isPending && priorityMutation.variables?.ticketId === selectedTicketId;
    const replyErrorHere = replyMutation.error && replyMutation.variables?.ticketId === selectedTicketId;
    const statusErrorHere = statusMutation.error && statusMutation.variables?.ticketId === selectedTicketId;
    const priorityErrorHere = priorityMutation.error && priorityMutation.variables?.ticketId === selectedTicketId;

    return (
      <div {...rootProps}>
        <CounterPage page="super-admin-support">
          <CounterPageHeader
            eyebrow={text("دعم النظام · تفاصيل التذكرة", "System support · Ticket details")}
            title={<span dir="auto" className="break-words [overflow-wrap:anywhere]">{ticket.subject}</span>}
            icon={LifeBuoy}
            subtitle={
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <Store className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <bdi className="break-words [overflow-wrap:anywhere]">{ticket.storeName}</bdi>
                </span>
                <span aria-hidden="true">•</span>
                <bdi dir="ltr" className="counter-num milon-v8-number">{formatAdminDateTime(ticket.createdAt)}</bdi>
                <span aria-hidden="true">•</span>
                <span>{categoryLabel(ticket.category)}</span>
              </div>
            }
            actions={
              <>
                {backButton}
                <div className="flex w-full flex-wrap items-start gap-3 sm:w-auto">
                  <div className="min-w-[132px] flex-1 sm:flex-none" aria-busy={priorityPendingHere}>
                    <label htmlFor="support-ticket-priority" className="mb-1 block text-base font-semibold">{text("الأولوية", "Priority")}</label>
                    <Select value={ticket.priority} disabled={priorityMutation.isPending} onValueChange={(v) => priorityMutation.mutate({ ticketId: selectedTicketId!, priority: v as TicketPriority })}>
                      <SelectTrigger id="support-ticket-priority" aria-describedby="support-priority-feedback" className="min-h-12 w-full text-base sm:w-[148px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(PRIORITY_CONFIG).map(([value, config]) => <SelectItem key={value} value={value}>{text(config.ar, config.en)}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <p id="support-priority-feedback" role={priorityErrorHere ? "alert" : "status"} className={`mt-1 max-w-[240px] break-words text-base ${priorityErrorHere ? "text-[var(--milon-danger)]" : "milon-v8-muted"}`}>
                      {priorityPendingHere ? text("جارٍ تحديث الأولوية…", "Updating priority…") : priorityErrorHere ? text("تعذر تحديث الأولوية. لم يُؤكَّد التغيير.", "Could not update priority. The change is not confirmed.") : priorityMutation.isPending ? text("جارٍ تحديث أولوية تذكرة أخرى…", "Updating another ticket's priority…") : ""}
                    </p>
                  </div>
                  <div className="min-w-[148px] flex-1 sm:flex-none" aria-busy={statusPendingHere}>
                    <label htmlFor="support-ticket-status" className="mb-1 block text-base font-semibold">{text("الحالة", "Status")}</label>
                    <Select value={ticket.status} disabled={statusMutation.isPending} onValueChange={(v) => statusMutation.mutate({ ticketId: selectedTicketId!, status: v as TicketStatus })}>
                      <SelectTrigger id="support-ticket-status" aria-describedby="support-status-feedback" className="min-h-12 w-full text-base sm:w-[168px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(STATUS_CONFIG).map(([value, config]) => <SelectItem key={value} value={value}>{text(config.ar, config.en)}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <p id="support-status-feedback" role={statusErrorHere ? "alert" : "status"} className={`mt-1 max-w-[240px] break-words text-base ${statusErrorHere ? "text-[var(--milon-danger)]" : "milon-v8-muted"}`}>
                      {statusPendingHere ? text("جارٍ تحديث الحالة…", "Updating status…") : statusErrorHere ? text("تعذر تحديث الحالة. لم يُؤكَّد التغيير.", "Could not update status. The change is not confirmed.") : statusMutation.isPending ? text("جارٍ تحديث حالة تذكرة أخرى…", "Updating another ticket's status…") : ""}
                    </p>
                  </div>
                </div>
              </>
            }
          />

          {(detailError || replyRefreshError?.ticketId === selectedTicketId) && <CounterPanel title={text("حالة تحديث المحادثة", "Conversation refresh status")} className="milon-v8-panel"><p role="alert">{text("آخر قراءة محفوظة. إذا تأكد الإرسال فلا تعِد إرسال الرد. تعذر التحديث: ", "Last reading retained. Do not resend a confirmed reply. Refresh failed: ")}{detailError?.message || replyRefreshError?.message}</p><Button type="button" onClick={async () => { const result = await refetchDetail(); if (!result.error) setReplyRefreshError(null); }}>{text("إعادة قراءة التذكرة", "Reload ticket")}</Button></CounterPanel>}

          <CounterPanel
            title={text("سجل المراسلات", "Conversation")}
            className="milon-v8-panel"
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <span className={`counter-status ${priorityConf.color}`}><span className="sr-only">{text("الأولوية: ", "Priority: ")}</span>{text(priorityConf.ar, priorityConf.en)}</span>
                <span className={`counter-status ${statusConf.color}`}><span className="sr-only">{text("الحالة: ", "Status: ")}</span>{text(statusConf.ar, statusConf.en)}</span>
              </div>
            }
          >
            <div className="divide-y divide-[var(--milon-line)] border-y border-[var(--milon-line)]">
              {ticket.replies?.map((reply: any) => (
                <article key={reply.id} className={`min-w-0 p-4 ${reply.senderRole === "admin" ? "bg-[var(--milon-hover)]" : "bg-[var(--milon-surface)]"}`}>
                  <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <div aria-hidden="true" className="milon-v8-status--neutral flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-sm font-extrabold">
                        {reply.senderRole === "admin" ? text("د", "S") : text("م", "M")}
                      </div>
                      <bdi className="break-words text-base font-bold [overflow-wrap:anywhere]">
                        {reply.senderRole === "admin" ? text("فريق الدعم", "Support team") : reply.senderName || ticket.openedByName}
                      </bdi>
                    </div>
                    <bdi dir="ltr" className="counter-num milon-v8-number text-sm text-[var(--milon-muted)]">
                      {formatAdminDateTime(reply.createdAt)}
                    </bdi>
                  </div>
                  <p dir="auto" className="mt-3 whitespace-pre-wrap break-words text-base leading-7 [overflow-wrap:anywhere]">{reply.message}</p>
                  {reply.attachments && reply.attachments.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {reply.attachments.map((url: string, i: number) => (
                        <a key={i} href={url} target="_blank" rel="noopener noreferrer" aria-label={text(uiCopy`فتح المرفق ${i + 1} في علامة تبويب جديدة`, `Open attachment ${i + 1} in a new tab`)} className="rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]">
                          <img src={url} alt={text(uiCopy`مرفق ${i + 1}`, `Attachment ${i + 1}`)} className="h-20 w-20 rounded-xl border border-[var(--milon-line)] object-cover transition-opacity hover:opacity-80" />
                        </a>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          </CounterPanel>

          <CounterPanel title={text("إرسال رد", "Send a reply")} className="milon-v8-panel">
            <div className="pb-[env(safe-area-inset-bottom)]" aria-busy={replyPendingHere}>
              <label htmlFor="support-reply-message" className="mb-2 block text-base font-semibold">{text("نص الرد", "Reply message")}</label>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <Textarea
                  id="support-reply-message"
                  dir="auto"
                  aria-describedby="support-reply-feedback support-reply-draft-note"
                  value={replyMessage}
                  disabled={replyPendingHere}
                  onChange={(e) => { const draft = writeSupportDraft(verified!.account, selectedTicketId, e.target.value); if (draft) setReplyDrafts((drafts) => ({ ...drafts, [selectedTicketId]: draft })); }}
                  placeholder={text("اكتب ردك للعميل...", "Write your reply to the customer…")}
                  rows={3}
                  className="min-h-[112px] min-w-0 flex-1 resize-y text-base"
                />
                <Button type="button" onClick={handleReply} disabled={replyMutation.isPending || !replyMessage.trim()} className="counter-action-primary min-h-12 shrink-0">
                  {replyPendingHere ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Send className="h-5 w-5" aria-hidden="true" />}
                  {replyPendingHere ? text("جارٍ إرسال الرد…", "Sending reply…") : text("إرسال الرد", "Send reply")}
                </Button>
              </div>
              <p id="support-reply-draft-note" className="milon-v8-muted mt-2 text-base">{text("مسودة في الذاكرة لمدة 20 دقيقة للحساب والتذكرة نفسيهما بعد التحقق؛ تُمحى عند تغيير الحساب أو الخروج أو إعادة تحميل المتصفح.", "Memory-only draft for 20 minutes, restored only for the same verified account and ticket; cleared on account change, logout or browser reload.")}</p>
              <p id="support-reply-feedback" role={replyErrorHere ? "alert" : "status"} className={`mt-2 break-words text-base ${replyErrorHere ? "text-[var(--milon-danger)]" : "milon-v8-muted"}`}>
                {replyPendingHere ? text("بانتظار تأكيد إرسال الرد.", "Waiting for reply confirmation.") : replyErrorHere ? text("تعذر إرسال الرد. المسودة محفوظة هنا؛ راجع المحادثة قبل إعادة الإرسال.", "Could not send the reply. Your draft is kept here; check the conversation before sending again.") : replyMutation.isPending ? text("جارٍ إرسال رد لتذكرة أخرى؛ انتظر اكتماله قبل الإرسال.", "A reply to another ticket is being sent; wait before sending.") : ""}
                {replyErrorHere && <span dir="auto"> {replyMutation.error?.message}</span>}
              </p>
            </div>
          </CounterPanel>
        </CounterPage>
      </div>
    );
  }

  // Ticket List View (default)
  return (
    <div {...rootProps}>
      <CounterPage page="super-admin-support">
        <CounterPageHeader
          eyebrow={text("دعم النظام", "System support")}
          title={text("تذاكر الدعم", "Support tickets")}
          icon={LifeBuoy}
          subtitle={<span>{text("تذاكر جميع المتاجر", "Tickets from all stores")} · {ticketsData && !ticketsError ? <><bdi dir="ltr" className="counter-num milon-v8-number">{totalCount}</bdi> {text("تذكرة إجمالاً", "tickets in total")}</> : text("العدد غير متاح بعد", "Count not available yet")}</span>}
          actions={
            <Button type="button" variant="outline" onClick={() => refetchTickets()} disabled={fetchingTickets} className="counter-action-secondary min-h-12">
              <RefreshCw className={`h-5 w-5 ${fetchingTickets ? "animate-spin" : ""}`} aria-hidden="true" />
              {fetchingTickets ? text("جارٍ التحديث…", "Refreshing…") : text("تحديث", "Refresh")}
            </Button>
          }
        />

        <CounterToolbar label={text("أدوات تذاكر الدعم", "Support ticket tools")} className="milon-v8-toolbar">
          <div className="min-w-0 flex-1 sm:max-w-md">
            <label htmlFor="support-ticket-search" className="mb-1 block text-base font-semibold">{text("بحث في التذاكر", "Search tickets")}</label>
            <div className="relative">
              <Search className="absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--milon-muted)]" aria-hidden="true" />
              <Input id="support-ticket-search" value={searchQuery} onChange={(e) => { setSearchQuery(e.target.value); setOffset(0); }} placeholder={text("بحث بالموضوع أو اسم المتجر...", "Search by subject or store name…")} className="min-h-12 ps-10 text-base" />
            </div>
          </div>
          <div className="w-full sm:w-[180px]">
            <label htmlFor="support-status-filter" className="mb-1 block text-base font-semibold">{text("تصفية حسب الحالة", "Filter by status")}</label>
            <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v as "all" | TicketStatus); setOffset(0); }}>
              <SelectTrigger id="support-status-filter" className="min-h-12 w-full text-base"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{text("الكل", "All")}</SelectItem>
                {Object.entries(STATUS_CONFIG).map(([value, config]) => <SelectItem key={value} value={value}>{text(config.ar, config.en)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </CounterToolbar>
        <p role="status" aria-live="polite" className="milon-v8-muted text-base">
          {fetchingTickets ? text("جارٍ تحميل التذاكر؛ تبقى أدوات البحث متاحة.", "Loading tickets; search tools remain available.") : ticketsData && !ticketsError ? <>{text("المعروض: ", "Shown: ")}<bdi dir="ltr" className="milon-v8-number">{tickets.length}</bdi></> : ""}
        </p>

        <nav aria-label={text("صفحات تذاكر الدعم", "Support ticket pages")} className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" disabled={offset === 0 || fetchingTickets} onClick={() => setOffset(Math.max(0, offset - limit))}>{text("السابق", "Previous")}</Button>
          <span role="status">{text("الصفحة ", "Page ")}{Math.floor(offset / limit) + 1}{ticketsData && !ticketsError ? ` / ${Math.max(1, Math.ceil(ticketsData.total / limit))}` : ""}</span>
          <Button type="button" variant="outline" disabled={fetchingTickets || !!ticketsError || !ticketsData || offset + limit >= ticketsData.total} onClick={() => setOffset(offset + limit)}>{text("التالي", "Next")}</Button>
        </nav>

        {ticketsError ? (
          <CounterPanel title={text("تعذر تحميل تذاكر الدعم", "Could not load support tickets")} className="milon-v8-panel">
            <div role="alert" className="milon-v8-state flex min-h-[250px] flex-col items-center justify-center text-center">
              <AlertCircle className="mb-3 h-8 w-8 text-[var(--milon-danger)]" aria-hidden="true" />
              <p className="text-[17px] font-bold">{text("تعذر تحميل تذاكر الدعم", "Could not load support tickets")}</p>
              <p dir="auto" className="milon-v8-muted mt-1 max-w-xl break-words text-base">{ticketsError.message}</p>
              <Button type="button" onClick={() => refetchTickets()} className="counter-action-primary mt-5 min-h-12">
                <RefreshCw className="h-5 w-5" aria-hidden="true" />{text("إعادة المحاولة", "Retry")}
              </Button>
            </div>
          </CounterPanel>
        ) : loadingTickets ? (
          <CounterPanel title={text("سجل التذاكر", "Ticket list")} className="milon-v8-panel">
            <div className="border-y border-[var(--milon-line)]" aria-busy="true" aria-label={text("جارٍ تحميل سجل التذاكر", "Loading ticket list")}>
              {[0, 1, 2].map((i) => <div key={i} aria-hidden="true" className="h-[78px] animate-pulse border-b border-[var(--milon-line)] bg-[var(--milon-hover)] last:border-b-0" />)}
            </div>
          </CounterPanel>
        ) : tickets.length === 0 ? (
          <CounterPanel title={text("سجل التذاكر", "Ticket list")} className="milon-v8-panel">
            <div role="status" className="milon-v8-state flex min-h-[280px] flex-col items-center justify-center text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-hover)] text-[var(--milon-muted)]">
                <MessageSquare className="h-6 w-6" aria-hidden="true" />
              </div>
              <p className="text-[17px] font-bold">{searchQuery || statusFilter !== "all" ? text("لا توجد نتائج مطابقة", "No matching results") : text("لا توجد تذاكر", "No tickets")}</p>
              <p className="milon-v8-muted mt-1 max-w-lg text-base">{searchQuery || statusFilter !== "all" ? text("لا توجد نتائج مطابقة للبحث أو الحالة المختارة.", "No results match your search or selected status.") : text("ستظهر هنا تذاكر الدعم التي يفتحها أصحاب المتاجر.", "Support tickets opened by store owners will appear here.")}</p>
              {(searchQuery || statusFilter !== "all") && <Button type="button" variant="outline" className="counter-action-secondary mt-4 min-h-12" onClick={() => { setSearchQuery(""); setStatusFilter("all"); setOffset(0); }}>{text("مسح البحث والفلاتر", "Clear search and filters")}</Button>}
            </div>
          </CounterPanel>
        ) : (
          <CounterPanel title={text("سجل التذاكر", "Ticket list")} className="milon-v8-panel" actions={<span className="counter-status milon-v8-status--neutral"><bdi dir="ltr" className="counter-num milon-v8-number">{totalCount}</bdi>&nbsp;{text("تذكرة", "tickets")}</span>}>
            <div className="min-w-0">
              <div aria-hidden="true" className="hidden grid-cols-[minmax(240px,1fr)_145px_110px_130px] items-center gap-3 border-b border-[var(--milon-line)] bg-[var(--milon-header)] px-4 py-3 text-sm font-extrabold text-[var(--milon-ink)] lg:grid">
                <span>{text("الموضوع والمتجر", "Subject and store")}</span><span>{text("الحالة", "Status")}</span><span>{text("الأولوية", "Priority")}</span><span>{text("تاريخ الفتح", "Opened on")}</span>
              </div>
              <ul aria-label={text("تذاكر الدعم", "Support tickets")} className="min-w-0">
                {tickets.map((ticket: any) => {
                  const statusConf = STATUS_CONFIG[ticket.status as TicketStatus];
                  const priorityConf = PRIORITY_CONFIG[ticket.priority as TicketPriority];
                  const StatusIcon = statusConf.icon;
                  return (
                    <li key={ticket.id} className="min-w-0 border-b border-[var(--milon-line)] last:border-b-0">
                      <button
                        type="button"
                        data-ticket-id={ticket.id}
                        onClick={() => openTicket(ticket.id)}
                        className="grid min-h-[78px] w-full min-w-0 grid-cols-2 items-center gap-x-3 gap-y-3 bg-[var(--milon-surface)] px-4 py-4 text-start transition-colors hover:bg-[var(--milon-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--milon-focus)] lg:grid-cols-[minmax(240px,1fr)_145px_110px_130px]"
                      >
                        <span className="col-span-2 flex min-w-0 items-center gap-3 lg:col-span-1">
                          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${statusConf.color}`}><StatusIcon className="h-5 w-5" aria-hidden="true" /></span>
                          <span className="min-w-0">
                            <bdi className="block break-words text-base font-bold [overflow-wrap:anywhere]">{ticket.subject}</bdi>
                            <span className="milon-v8-muted mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-base">
                              <Store className="h-4 w-4 shrink-0" aria-hidden="true" />
                              <bdi className="break-words [overflow-wrap:anywhere]">{ticket.storeName}</bdi>
                              <span aria-hidden="true">•</span><span>{categoryLabel(ticket.category)}</span>
                            </span>
                          </span>
                        </span>
                        <span><span className="sr-only">{text("الحالة: ", "Status: ")}</span><span className={`counter-status ${statusConf.color}`}>{text(statusConf.ar, statusConf.en)}</span></span>
                        <span><span className="sr-only">{text("الأولوية: ", "Priority: ")}</span><span className={`counter-status ${priorityConf.color}`}>{text(priorityConf.ar, priorityConf.en)}</span></span>
                        <span className="milon-v8-muted col-span-2 text-base lg:col-span-1"><span className="me-2 lg:sr-only">{text("تاريخ الفتح: ", "Opened on: ")}</span><bdi dir="ltr" className="counter-num milon-v8-number">{formatAdminDate(ticket.createdAt)}</bdi></span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </CounterPanel>
        )}
      </CounterPage>
    </div>
  );
}
