import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/** Support tickets: presentation and ticket-local drafts; server contracts remain unchanged. */
import { useState, useRef, useEffect, type ReactNode, type ElementType } from "react";
import { useLocation, useSearch } from "wouter";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { validServiceRecordId } from "@/components/maintenance/ServiceNavigation";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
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
import { Badge } from "@/components/ui/badge";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import { toast } from "sonner";
import {
  imageUploadMessage,
  MAX_UPLOAD_FILE_BYTES,
  uploadImage,
} from "@/lib/uploadImage";
import {
  LifeBuoy,
  Plus,
  ArrowRight,
  Send,
  Paperclip,
  Clock,
  CheckCircle2,
  AlertCircle,
  MessageSquare,
  Search,
  X,
  Image as ImageIcon,
} from "lucide-react";

type TicketStatus = "open" | "in_progress" | "resolved" | "closed";
type TicketPriority = "low" | "normal" | "high" | "urgent";
type ReplyDraft = { message: string; attachments: string[] };

const STATUS_CONFIG: Record<
  TicketStatus,
  { ar: string; en: string; color: string; icon: ElementType }
> = {
  open: {
    ar: "مفتوحة",
    en: "Open",
    color: "milon-v8-status--neutral",
    icon: AlertCircle,
  },
  in_progress: {
    ar: "قيد المعالجة",
    en: "In progress",
    color: "milon-v8-status--warning",
    icon: Clock,
  },
  resolved: {
    ar: "تم الحل",
    en: "Resolved",
    color: "milon-v8-status--success",
    icon: CheckCircle2,
  },
  closed: {
    ar: "مغلقة",
    en: "Closed",
    color: "milon-v8-status--neutral",
    icon: CheckCircle2,
  },
};
const PRIORITY_CONFIG: Record<
  TicketPriority,
  { ar: string; en: string; color: string }
> = {
  low: { ar: "منخفضة", en: "Low", color: "milon-v8-status--neutral" },
  normal: { ar: "عادية", en: "Normal", color: "milon-v8-status--neutral" },
  high: { ar: "عالية", en: "High", color: "milon-v8-status--warning" },
  urgent: { ar: "عاجلة", en: "Urgent", color: "milon-v8-status--danger" },
};
const CATEGORY_OPTIONS = [
  { value: "technical", ar: "مشكلة تقنية", en: "Technical issue" },
  {
    value: "billing",
    ar: "الفواتير والاشتراك",
    en: "Billing and subscription",
  },
  { value: "feature_request", ar: "طلب ميزة جديدة", en: "Feature request" },
  { value: "general", ar: "استفسار عام", en: "General enquiry" },
];

// CounterPage does not forward arbitrary DOM props; keep its API intact.
function SupportPage({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const displayLocale = useDisplayLocale();
  const { language, isRtl } = useWorkspaceLanguage();
  return (
    <div
      data-milon-page="Support"
      tabIndex={-1}
      lang={displayLocale ?? language}
      dir={isRtl ? "rtl" : "ltr"}
      className="milon-v8-page min-w-0"
    >
      <CounterPage page="support" className={className}>
        {children}
      </CounterPage>
    </div>
  );
}

export default function Support() {
  const uiCopy = useDisplayCopy();
  const { language, isRtl, text, locale: dateLanguage } = useWorkspaceLanguage();
  const dateLocale = dateLanguage === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB";
  const [, navigate] = useLocation();
  const query = useSearch();
  const params = new URLSearchParams(query);
  const ticketParam = params.get("ticket");
  const selectedTicketId = validServiceRecordId(ticketParam) ? ticketParam : null;
  const view = ticketParam !== null ? "detail" : params.get("view") === "create" ? "create" : "list";
  const returnTarget = useRef<string | null>(null);
  const previousView = useRef(view);
  const setView = (next: "list" | "create") => {
    navigate(next === "create" ? "/support?view=create" : "/support", next === "list" ? { replace: true } : undefined);
  };
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | TicketStatus>("all");
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<
    "technical" | "billing" | "feature_request" | "general"
  >("technical");
  const [priority, setPriority] = useState<TicketPriority>("normal");
  const [message, setMessage] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const uploadingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const replyFileInputRef = useRef<HTMLInputElement>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, ReplyDraft>>(
    {}
  );
  const replyDraft = selectedTicketId
    ? replyDrafts[selectedTicketId]
    : undefined;
  const replyMessage = replyDraft?.message ?? "";
  const replyAttachments = replyDraft?.attachments ?? [];
  const dirty = Boolean(subject.trim() || message.trim() || attachments.length || Object.values(replyDrafts).some(draft => draft.message.trim() || draft.attachments.length));
  useWorkspaceLeaveGuard(dirty, text("لديك مسودة دعم غير مرسلة. مغادرة الصفحة؟", "You have an unsent support draft. Leave this page?"));

  function updateReplyDraft(
    ticketId: string,
    update: (draft: ReplyDraft) => ReplyDraft
  ) {
    setReplyDrafts(prev => ({
      ...prev,
      [ticketId]: update(prev[ticketId] ?? { message: "", attachments: [] }),
    }));
  }

  const {
    data: ticketsData,
    isLoading: loadingTickets,
    error: listError,
    refetch: refetchTickets,
    isFetching: fetchingTickets,
  } = trpc.support.list.useQuery({
    status: statusFilter === "all" ? "all" : statusFilter,
    search: searchQuery || undefined,
  });
  const {
    data: ticketDetail,
    isLoading: loadingDetail,
    error: detailError,
    refetch: refetchDetail,
    isFetching: fetchingDetail,
  } = trpc.support.getById.useQuery(
    { id: selectedTicketId || "" },
    { enabled: !!selectedTicketId && view === "detail", refetchOnMount: "always" }
  );
  useEffect(() => {
    const page = document.querySelector<HTMLElement>('[data-milon-page="Support"]');
    if (!page) return;
    if (view === "list" && previousView.current !== "list") {
      const target = Array.from(page.querySelectorAll<HTMLElement>("[data-support-return]")).find(node => node.dataset.supportReturn === returnTarget.current);
      (target || page.querySelector<HTMLElement>('[data-support-return="create"]') || page).focus();
    } else if (view !== "list" && (previousView.current !== view || !loadingDetail)) {
      const heading = page.querySelector<HTMLElement>("h1");
      if (heading) heading.tabIndex = -1;
      (heading || page).focus();
    }
    previousView.current = view;
  }, [view, selectedTicketId, loadingDetail, loadingTickets]);
  const utils = trpc.useUtils();
  const markReadMutation = trpc.support.markRead.useMutation({
    onSuccess: () => utils.support.unreadCount.invalidate(),
  });
  const lastReadTicket = useRef<string | null>(null);
  useEffect(() => {
    if (view !== "detail") {
      lastReadTicket.current = null;
      return;
    }
    // A URL (or a list row) is only a request, never proof of ticket access.
    // Both notification deep links and list navigation mark only loaded details.
    if (!selectedTicketId || loadingDetail || fetchingDetail || detailError || ticketDetail?.id !== selectedTicketId || lastReadTicket.current === selectedTicketId) return;
    lastReadTicket.current = selectedTicketId;
    markReadMutation.mutate({ ticketId: selectedTicketId });
  }, [view, selectedTicketId, loadingDetail, fetchingDetail, detailError, ticketDetail, markReadMutation.mutate]);
  const createMutation = trpc.support.create.useMutation({
    onSuccess: () => {
      toast.success(text("تم إنشاء التذكرة بنجاح", "Support ticket created"));
      utils.support.list.invalidate();
      resetCreateForm();
      setView("list");
    },
    onError: err =>
      toast.error(err.message || text("حدث خطأ", "Something went wrong")),
  });
  const replyMutation = trpc.support.reply.useMutation({
    onSuccess: (_result, variables) => {
      toast.success(text("تم إرسال الرد", "Reply sent"));
      utils.support.getById.invalidate({ id: variables.ticketId });
      utils.support.list.invalidate();
      // Only the submitted ticket is cleared; another ticket's draft is untouched.
      setReplyDrafts(prev => {
        const next = { ...prev };
        delete next[variables.ticketId];
        return next;
      });
    },
    onError: err =>
      toast.error(err.message || text("حدث خطأ", "Something went wrong")),
  });
  const closeMutation = trpc.support.close.useMutation({
    onSuccess: (_result, variables) => {
      toast.success(text("تم إغلاق التذكرة", "Ticket closed"));
      utils.support.getById.invalidate({ id: variables.ticketId });
      utils.support.list.invalidate();
    },
    onError: err =>
      toast.error(
        err.message || text("تعذر إغلاق التذكرة", "Could not close the ticket")
      ),
  });
  const reopenMutation = trpc.support.reopen.useMutation({
    onSuccess: (_result, variables) => {
      toast.success(text("تم إعادة فتح التذكرة", "Ticket reopened"));
      utils.support.getById.invalidate({ id: variables.ticketId });
      utils.support.list.invalidate();
    },
    onError: err =>
      toast.error(
        err.message ||
          text("تعذر إعادة فتح التذكرة", "Could not reopen the ticket")
      ),
  });
  const createBusy = createMutation.isPending;
  const replyBusy = replyMutation.isPending || closeMutation.isPending;
  const backArrow = `h-5 w-5 ${isRtl ? "" : "rotate-180"}`;
  const uploadHint = text(
    "صور JPG أو PNG أو WEBP أو GIF، بحد أقصى 3.5 ميجابايت للصورة.",
    "JPG, PNG, WEBP or GIF images, up to 3.5 MB per image."
  );
  const uploadStatus = uploading ? (
    <p role="status" className="milon-v8-muted flex items-center gap-2 text-sm">
      <Spinner className="h-4 w-4" aria-hidden="true" />
      {text(
        "جارٍ رفع الصور؛ انتظر اكتمال الرفع قبل الإرسال.",
        "Uploading images; wait for the upload to finish before sending."
      )}
    </p>
  ) : null;

  function resetCreateForm() {
    setSubject("");
    setCategory("technical");
    setPriority("normal");
    setMessage("");
    setAttachments([]);
  }
  async function handleFileUpload(
    e: React.ChangeEvent<HTMLInputElement>,
    target: "create" | "reply"
  ) {
    const input = e.currentTarget;
    const files = input.files;
    const ticketId = selectedTicketId;
    if (
      !files?.length ||
      uploadingRef.current ||
      (target === "create" ? createBusy : replyBusy || !ticketId)
    )
      return;
    uploadingRef.current = true;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        if (file.size > MAX_UPLOAD_FILE_BYTES) {
          toast.error(
            text(
              "حجم الملف يجب أن لا يتجاوز 3.5 ميجابايت",
              "The file must not exceed 3.5 MB"
            )
          );
          continue;
        }
        try {
          const data = await uploadImage(file, file.name);
          if (target === "create") setAttachments(prev => [...prev, data.url]);
          else if (ticketId)
            updateReplyDraft(ticketId, draft => ({
              ...draft,
              attachments: [...draft.attachments, data.url],
            }));
        } catch (error) {
          toast.error(
            text(
              imageUploadMessage(error),
              "Could not upload the image. Check the file type, size and connection, then try again."
            )
          );
        }
      }
    } catch {
      toast.error(text("حدث خطأ أثناء رفع الملف", "Could not upload the file"));
    } finally {
      uploadingRef.current = false;
      setUploading(false);
      input.value = "";
    }
  }
  function handleCreate() {
    if (uploadingRef.current || createBusy) return;
    if (!subject.trim() || !message.trim()) {
      toast.error(
        text(
          "يرجى ملء الموضوع والرسالة",
          "Please fill in the subject and message"
        )
      );
      return;
    }
    createMutation.mutate({
      subject: subject.trim(),
      category,
      priority,
      message: message.trim(),
      attachments: attachments.length > 0 ? attachments : undefined,
    });
  }
  function handleReply() {
    if (
      uploadingRef.current ||
      replyBusy ||
      !replyMessage.trim() ||
      !selectedTicketId
    )
      return;
    replyMutation.mutate({
      ticketId: selectedTicketId,
      message: replyMessage.trim(),
      attachments: replyAttachments.length > 0 ? replyAttachments : undefined,
    });
  }
  const tickets = ticketsData || [];
  const hasFilters = searchQuery.length > 0 || statusFilter !== "all";
  const categoryLabel = (value: string) => {
    const option = CATEGORY_OPTIONS.find(c => c.value === value);
    return option ? text(option.ar, option.en) : value;
  };

  if (view === "create")
    return (
      <SupportPage className="mx-auto max-w-4xl space-y-4">
        <CounterPageHeader
          className="[&_.counter-heading-icon]:text-[#3A8A84]"
          eyebrow={text("الدعم الفني", "Support")}
          icon={LifeBuoy}
          title={text("تذكرة دعم جديدة", "New support ticket")}
          subtitle={text(
            "سجّل تفاصيل المشكلة ليتابعها فريق الدعم بدقة.",
            "Describe the issue so the support team can follow up accurately."
          )}
          actions={
            <Button
              variant="outline"
              onClick={() => setView("list")}
              disabled={createBusy || uploading}
              className="counter-action-secondary min-h-11 gap-2"
            >
              <ArrowRight className={backArrow} aria-hidden="true" />
              {text("العودة إلى التذاكر", "Back to tickets")}
            </Button>
          }
        />
        <CounterPanel
          title={text("تفاصيل التذكرة", "Ticket details")}
          className="milon-v8-panel"
        >
          <div className="space-y-5" aria-busy={createBusy}>
            <div>
              <label
                htmlFor="support-subject"
                className="mb-2 block text-base font-bold text-[var(--milon-ink)]"
              >
                {text("الموضوع", "Subject")}
              </label>
              <Input
                id="support-subject"
                dir="auto"
                value={subject}
                onChange={e => setSubject(e.target.value)}
                disabled={createBusy}
                placeholder={text(
                  "اكتب موضوع التذكرة...",
                  "Enter the ticket subject..."
                )}
                className="min-h-12 text-base"
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="support-category"
                  className="mb-2 block text-base font-bold text-[var(--milon-ink)]"
                >
                  {text("التصنيف", "Category")}
                </label>
                <Select
                  value={category}
                  disabled={createBusy}
                  onValueChange={v => setCategory(v as typeof category)}
                >
                  <SelectTrigger
                    id="support-category"
                    className="min-h-12 w-full text-base"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORY_OPTIONS.map(opt => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {text(opt.ar, opt.en)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label
                  htmlFor="support-priority"
                  className="mb-2 block text-base font-bold text-[var(--milon-ink)]"
                >
                  {text("الأولوية", "Priority")}
                </label>
                <Select
                  value={priority}
                  disabled={createBusy}
                  onValueChange={v => setPriority(v as TicketPriority)}
                >
                  <SelectTrigger
                    id="support-priority"
                    className="min-h-12 w-full text-base"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(PRIORITY_CONFIG).map(([value, conf]) => (
                      <SelectItem key={value} value={value}>
                        {text(conf.ar, conf.en)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <label
                htmlFor="support-message"
                className="mb-2 block text-base font-bold text-[var(--milon-ink)]"
              >
                {text("الرسالة", "Message")}
              </label>
              <Textarea
                id="support-message"
                dir="auto"
                value={message}
                onChange={e => setMessage(e.target.value)}
                disabled={createBusy}
                placeholder={text(
                  "اشرح مشكلتك بالتفصيل...",
                  "Describe your issue in detail..."
                )}
                rows={5}
                className="resize-none text-base"
              />
            </div>
            <div className="border-t border-[var(--milon-line)] pt-4">
              <p className="mb-2 text-base font-bold text-[var(--milon-ink)]">
                {text("المرفقات", "Attachments")}
              </p>
              <p
                id="support-create-upload-hint"
                className="milon-v8-muted mb-3 text-sm"
              >
                {uploadHint}
              </p>
              {attachments.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-3">
                  {attachments.map((url, i) => (
                    <div key={i} className="flex items-center gap-1">
                      <img
                        src={url}
                        alt={text(uiCopy`المرفق ${i + 1}`, `Attachment ${i + 1}`)}
                        className="h-16 w-16 rounded-lg border border-[var(--milon-line)] object-cover"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        disabled={createBusy || uploading}
                        onClick={() =>
                          setAttachments(prev =>
                            prev.filter((_, idx) => idx !== i)
                          )
                        }
                        aria-label={text(
                          uiCopy`حذف المرفق ${i + 1}`,
                          `Remove attachment ${i + 1}`
                        )}
                        className="min-h-11 min-w-11 text-[var(--milon-danger)]"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                disabled={createBusy || uploading}
                onChange={e => handleFileUpload(e, "create")}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || createBusy}
                aria-describedby="support-create-upload-hint"
                className="counter-action-secondary min-h-11 gap-2"
              >
                {uploading ? (
                  <Spinner className="h-4 w-4"
                    aria-hidden="true"
                  />
                ) : (
                  <Paperclip className="h-4 w-4" aria-hidden="true" />
                )}
                {text("إرفاق صورة", "Attach an image")}
              </Button>
              <div className="mt-2">{uploadStatus}</div>
            </div>
            {createMutation.error && (
              <p
                role="alert"
                className="milon-v8-status--danger rounded-lg border p-3"
              >
                {createMutation.error.message ||
                  text(
                    "تعذر إرسال التذكرة؛ المسودة محفوظة هنا.",
                    "Could not send the ticket; your draft remains here."
                  )}
              </p>
            )}
            <div className="flex justify-end border-t border-[var(--milon-line)] pt-4">
              <Button
                onClick={handleCreate}
                disabled={
                  createBusy || uploading || !subject.trim() || !message.trim()
                }
                className="counter-action-primary min-h-12 w-full gap-2 sm:w-auto sm:min-w-52"
              >
                {createBusy ? (
                  <Spinner className="h-4 w-4"
                    aria-hidden="true"
                  />
                ) : (
                  <Send className="h-4 w-4" aria-hidden="true" />
                )}
                {createBusy
                  ? text("جارٍ إرسال التذكرة", "Sending ticket")
                  : text("إرسال التذكرة", "Send ticket")}
              </Button>
            </div>
          </div>
        </CounterPanel>
      </SupportPage>
    );

  if (view === "detail") {
    const ticket = ticketDetail?.id === selectedTicketId ? ticketDetail : null;
    if (selectedTicketId && (loadingDetail || fetchingDetail))
      return (
        <SupportPage className="mx-auto max-w-5xl">
          <Button variant="outline" className="counter-action-secondary min-h-11" onClick={() => setView("list")}>{text("العودة إلى التذاكر", "Back to tickets")}</Button>
          <CounterPanel className="milon-v8-panel">
            <div
              className="flex min-h-56 items-center justify-center gap-3"
              role="status"
            >
              <Spinner className="h-7 w-7"
                aria-hidden="true"
              />
              {text("جارٍ تحميل التذكرة", "Loading ticket")}
            </div>
          </CounterPanel>
        </SupportPage>
      );
    if (detailError || !ticket)
      return (
        <SupportPage className="mx-auto max-w-5xl">
          <CounterPanel
            title={text("التذكرة", "Ticket")}
            className="milon-v8-panel"
          >
            <div className="milon-v8-state py-10 text-center">
              <p
                role={detailError ? "alert" : "status"}
                className="font-bold text-[var(--milon-ink)]"
              >
                {detailError
                  ? text("تعذر تحميل التذكرة", "Could not load the ticket")
                  : text("التذكرة غير موجودة", "Ticket not found")}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-3">
                {detailError && (
                  <Button
                    variant="outline"
                    disabled={fetchingDetail}
                    onClick={() => void refetchDetail()}
                    className="counter-action-secondary min-h-11"
                  >
                    {text("إعادة المحاولة", "Retry")}
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={() => setView("list")}
                  className="counter-action-secondary min-h-11"
                >
                  {text("العودة إلى التذاكر", "Back to tickets")}
                </Button>
              </div>
            </div>
          </CounterPanel>
        </SupportPage>
      );
    const statusConf = STATUS_CONFIG[ticket.status as TicketStatus];
    const priorityConf = PRIORITY_CONFIG[ticket.priority as TicketPriority];
    const isClosed = ticket.status === "closed" || ticket.status === "resolved";
    const actionError =
      (closeMutation.variables?.ticketId === selectedTicketId
        ? closeMutation.error
        : null) ||
      (reopenMutation.variables?.ticketId === selectedTicketId
        ? reopenMutation.error
        : null);
    return (
      <SupportPage className="mx-auto max-w-5xl space-y-4">
        <CounterPageHeader
          eyebrow={categoryLabel(ticket.category)}
          title={
            <span dir="auto" className="[overflow-wrap:anywhere]">
              {ticket.subject}
            </span>
          }
          subtitle={
            <span className="counter-num">
              {new Date(ticket.createdAt).toLocaleDateString(dateLocale)}
            </span>
          }
          actions={
            <>
              <Badge className={`counter-status border ${priorityConf.color}`}>
                {text(priorityConf.ar, priorityConf.en)}
              </Badge>
              <Badge className={`counter-status border ${statusConf.color}`}>
                {text(statusConf.ar, statusConf.en)}
              </Badge>
              <Button
                variant="outline"
                size="icon"
                onClick={() => {
                  setView("list");
                }}
                className="counter-action-secondary min-h-11 min-w-11"
                aria-label={text("العودة إلى التذاكر", "Back to tickets")}
              >
                <ArrowRight className={backArrow} aria-hidden="true" />
              </Button>
            </>
          }
        />
        <CounterPanel
          title={text("المراسلات", "Conversation")}
          className="milon-v8-panel"
        >
          <div className="divide-y divide-[var(--milon-line)] rounded-xl border border-[var(--milon-line)]">
            {ticket.replies?.map((reply: any) => (
              <div
                key={reply.id}
                className={`p-4 ${reply.senderRole === "admin" ? "bg-[var(--milon-header)]" : "bg-[var(--milon-surface)]"}`}
              >
                <div className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <div
                      aria-hidden="true"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--milon-line)] bg-[var(--milon-hover)] text-xs font-extrabold text-[var(--milon-ink)]"
                    >
                      {reply.senderRole === "admin"
                        ? text("د", "S")
                        : text("أ", "Y")}
                    </div>
                    <span
                      dir="auto"
                      className="text-base font-bold text-[var(--milon-ink)] [overflow-wrap:anywhere]"
                    >
                      {reply.senderRole === "admin"
                        ? text("فريق الدعم", "Support team")
                        : reply.senderName || text("أنت", "You")}
                    </span>
                  </div>
                  <span className="counter-num milon-v8-muted text-sm">
                    {new Date(reply.createdAt).toLocaleDateString(dateLocale)}{" "}
                    {new Date(reply.createdAt).toLocaleTimeString(dateLocale, {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                <p
                  dir="auto"
                  className="whitespace-pre-wrap text-base leading-7 text-[var(--milon-ink)] [overflow-wrap:anywhere]"
                >
                  {reply.message}
                </p>
                {reply.attachments && reply.attachments.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-3">
                    {reply.attachments.map((url: string, i: number) => (
                      <a
                        key={i}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={text(
                          uiCopy`فتح المرفق ${i + 1} في نافذة جديدة`,
                          `Open attachment ${i + 1} in a new window`
                        )}
                        className="block rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]"
                      >
                        <img
                          src={url}
                          alt=""
                          className="h-20 w-20 rounded-lg border border-[var(--milon-line)] object-cover transition-opacity hover:opacity-80"
                        />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </CounterPanel>
        {!isClosed ? (
          <CounterPanel
            title={text("إضافة رد", "Add a reply")}
            className="milon-v8-panel"
          >
            <div className="space-y-3" aria-busy={replyBusy}>
              <label
                htmlFor="support-reply"
                className="block text-base font-bold text-[var(--milon-ink)]"
              >
                {text("الرد", "Reply")}
              </label>
              <Textarea
                id="support-reply"
                dir="auto"
                value={replyMessage}
                onChange={e => {
                  const value = e.target.value;
                  updateReplyDraft(ticket.id, draft => ({
                    ...draft,
                    message: value,
                  }));
                }}
                disabled={replyBusy}
                placeholder={text("اكتب ردك...", "Write your reply...")}
                rows={3}
                className="resize-none text-base"
              />
              <p
                id="support-reply-upload-hint"
                className="milon-v8-muted text-sm"
              >
                {uploadHint}
              </p>
              <input
                ref={replyFileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                disabled={uploading || replyBusy}
                onChange={e => handleFileUpload(e, "reply")}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => replyFileInputRef.current?.click()}
                disabled={uploading || replyBusy}
                aria-describedby="support-reply-upload-hint"
                className="counter-action-secondary min-h-11 gap-2"
              >
                {uploading ? (
                  <Spinner className="h-4 w-4"
                    aria-hidden="true"
                  />
                ) : (
                  <ImageIcon className="h-4 w-4" aria-hidden="true" />
                )}
                {text("إرفاق صورة بالرد", "Attach an image to the reply")}
              </Button>
              {uploadStatus}
              {replyAttachments.length > 0 && (
                <div className="flex flex-wrap gap-3">
                  {replyAttachments.map((url, i) => (
                    <div key={i} className="flex items-center gap-1">
                      <img
                        src={url}
                        alt={text(uiCopy`المرفق ${i + 1}`, `Attachment ${i + 1}`)}
                        className="h-16 w-16 rounded-lg border border-[var(--milon-line)] object-cover"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        disabled={uploading || replyBusy}
                        onClick={() =>
                          updateReplyDraft(ticket.id, draft => ({
                            ...draft,
                            attachments: draft.attachments.filter(
                              (_, idx) => idx !== i
                            ),
                          }))
                        }
                        aria-label={text(
                          uiCopy`حذف المرفق ${i + 1}`,
                          `Remove attachment ${i + 1}`
                        )}
                        className="min-h-11 min-w-11 text-[var(--milon-danger)]"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              {replyMutation.error &&
                replyMutation.variables?.ticketId === selectedTicketId && (
                  <p
                    role="alert"
                    className="milon-v8-status--danger rounded-lg border p-3"
                  >
                    {replyMutation.error.message ||
                      text(
                        "تعذر إرسال الرد؛ المسودة محفوظة هنا.",
                        "Could not send the reply; your draft remains here."
                      )}
                  </p>
                )}
              {actionError && (
                <p
                  role="alert"
                  className="milon-v8-status--danger rounded-lg border p-3"
                >
                  {actionError.message ||
                    text(
                      "تعذر تحديث حالة التذكرة",
                      "Could not update ticket status"
                    )}
                </p>
              )}
              <div className="flex flex-col-reverse justify-between gap-3 border-t border-[var(--milon-line)] pt-4 sm:flex-row sm:items-center">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    closeMutation.mutate({ ticketId: ticket.id })
                  }
                  disabled={replyBusy || uploading}
                  className="counter-action-secondary min-h-11"
                >
                  {closeMutation.isPending
                    ? text("جارٍ إغلاق التذكرة", "Closing ticket")
                    : text("إغلاق التذكرة", "Close ticket")}
                </Button>
                <Button
                  onClick={handleReply}
                  disabled={replyBusy || uploading || !replyMessage.trim()}
                  className="counter-action-primary min-h-12 gap-2"
                >
                  {replyMutation.isPending ? (
                    <Spinner className="h-4 w-4"
                      aria-hidden="true"
                    />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden="true" />
                  )}
                  {replyMutation.isPending
                    ? text("جارٍ إرسال الرد", "Sending reply")
                    : text("إرسال الرد", "Send reply")}
                </Button>
              </div>
            </div>
          </CounterPanel>
        ) : (
          <CounterPanel
            title={text("حالة التذكرة", "Ticket status")}
            className="milon-v8-panel"
          >
            {actionError && (
              <p
                role="alert"
                className="milon-v8-status--danger mb-3 rounded-lg border p-3"
              >
                {actionError.message ||
                  text(
                    "تعذر تحديث حالة التذكرة",
                    "Could not update ticket status"
                  )}
              </p>
            )}
            <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
              <p className="milon-v8-muted text-base">
                {ticket.status === "resolved"
                  ? text(
                      "تم حل هذه التذكرة؛ أعد فتحها للمتابعة.",
                      "This ticket is resolved; reopen it to continue."
                    )
                  : text(
                      "هذه التذكرة مغلقة ولا يمكن إضافة رد جديد.",
                      "This ticket is closed and cannot receive new replies."
                    )}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  reopenMutation.mutate({ ticketId: ticket.id })
                }
                disabled={reopenMutation.isPending}
                className="counter-action-secondary min-h-11"
              >
                {reopenMutation.isPending
                  ? text("جارٍ إعادة الفتح", "Reopening ticket")
                  : text("إعادة فتح التذكرة", "Reopen ticket")}
              </Button>
            </div>
          </CounterPanel>
        )}
      </SupportPage>
    );
  }

  return (
    <SupportPage className="space-y-4">
      <CounterPageHeader
        className="[&_.counter-heading-icon]:text-[#3A8A84]"
        eyebrow={text("مركز المساعدة", "Help centre")}
        icon={LifeBuoy}
        title={text("الدعم الفني", "Support")}
        subtitle={text(
          "إدارة تذاكر الدعم والمساعدة",
          "Manage support tickets and get help"
        )}
        actions={
          <Button
            data-support-return="create"
            onClick={() => { returnTarget.current = "create"; setView("create"); }}
            className="counter-action-primary min-h-12 gap-2"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {text("تذكرة جديدة", "New ticket")}
          </Button>
        }
      />
      <CounterToolbar
        label={text("أدوات تصفية تذاكر الدعم", "Support ticket filters")}
        className="milon-v8-toolbar"
      >
        <div className="relative min-w-0 w-full flex-1 sm:max-w-md">
          <Search
            className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--milon-muted)]"
            aria-hidden="true"
          />
          <Input
            id="support-search"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder={text("بحث في التذاكر...", "Search tickets...")}
            aria-label={text("البحث في تذاكر الدعم", "Search support tickets")}
            className="min-h-12 ps-9 text-base"
          />
        </div>
        <Select
          value={statusFilter}
          onValueChange={v => setStatusFilter(v as "all" | TicketStatus)}
        >
          <SelectTrigger
            aria-label={text(
              "تصفية حسب حالة التذكرة",
              "Filter by ticket status"
            )}
            className="min-h-12 w-full text-base sm:w-[180px]"
          >
            <SelectValue placeholder={text("الحالة", "Status")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{text("الكل", "All")}</SelectItem>
            {Object.entries(STATUS_CONFIG).map(([value, conf]) => (
              <SelectItem key={value} value={value}>
                {text(conf.ar, conf.en)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </CounterToolbar>
      <CounterPanel
        title={text("التذاكر", "Tickets")}
        className="milon-v8-panel"
      >
        {loadingTickets ? (
          <div
            className="flex min-h-64 items-center justify-center gap-3"
            role="status"
          >
            <Spinner className="h-7 w-7"
              aria-hidden="true"
            />
            {text("جارٍ تحميل التذاكر", "Loading tickets")}
          </div>
        ) : listError ? (
          <div className="milon-v8-state py-12 text-center">
            <p role="alert" className="font-bold text-[var(--milon-ink)]">
              {text("تعذر تحميل التذاكر", "Could not load tickets")}
            </p>
            <p className="milon-v8-muted mt-1 text-base">
              {text(
                "أعد المحاولة لتحميل القائمة دون تغيير المرشحات.",
                "Retry loading the list without changing your filters."
              )}
            </p>
            <Button
              variant="outline"
              disabled={fetchingTickets}
              onClick={() => void refetchTickets()}
              className="counter-action-secondary mt-4 min-h-11"
            >
              {text("إعادة المحاولة", "Retry")}
            </Button>
          </div>
        ) : tickets.length === 0 ? (
          <div className="milon-v8-state py-14 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-muted)]">
              <MessageSquare className="h-7 w-7" aria-hidden="true" />
            </div>
            <p className="font-bold text-[var(--milon-ink)]">
              {hasFilters
                ? text("لا توجد تذاكر مطابقة", "No matching tickets")
                : text("لا توجد تذاكر", "No tickets yet")}
            </p>
            <p className="milon-v8-muted mt-1 text-base">
              {hasFilters
                ? text(
                    "جرّب تغيير البحث أو الحالة لعرض التذاكر.",
                    "Try changing the search or status filter."
                  )
                : text(
                    "أنشئ تذكرة جديدة للحصول على المساعدة",
                    "Create a new ticket to get help"
                  )}
            </p>
            {hasFilters && (
              <Button
                variant="outline"
                onClick={() => {
                  setSearchQuery("");
                  setStatusFilter("all");
                }}
                className="counter-action-secondary mt-4 min-h-11"
              >
                {text("مسح المرشحات", "Clear filters")}
              </Button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[var(--milon-line)] rounded-xl border border-[var(--milon-line)]">
            {tickets.map((ticket: any) => {
              const statusConf = STATUS_CONFIG[ticket.status as TicketStatus];
              const priorityConf =
                PRIORITY_CONFIG[ticket.priority as TicketPriority];
              const StatusIcon = statusConf.icon;
              return (
                <button
                  key={ticket.id}
                  type="button"
                  data-support-return={ticket.id}
                  onClick={() => {
                    returnTarget.current = ticket.id;
                    navigate(`/support?ticket=${encodeURIComponent(ticket.id)}`);
                  }}
                  className="group flex w-full flex-col items-start justify-between gap-3 bg-[var(--milon-surface)] p-4 text-start transition-colors hover:bg-[var(--milon-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--milon-focus)] sm:flex-row sm:items-center sm:gap-4"
                >
                  <div className="flex min-w-0 w-full flex-1 items-start gap-3">
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border ${statusConf.color}`}
                    >
                      <StatusIcon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        dir="auto"
                        className="text-base font-bold text-[var(--milon-ink)] [overflow-wrap:anywhere]"
                      >
                        {ticket.subject}
                      </p>
                      <div className="milon-v8-muted mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                        <span className="counter-num">
                          {new Date(ticket.createdAt).toLocaleDateString(
                            dateLocale
                          )}
                        </span>
                        <span aria-hidden="true">•</span>
                        <span>{categoryLabel(ticket.category)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    <Badge
                      className={`counter-status border ${statusConf.color}`}
                    >
                      {text(statusConf.ar, statusConf.en)}
                    </Badge>
                    <Badge
                      className={`counter-status border ${priorityConf.color}`}
                    >
                      {text(priorityConf.ar, priorityConf.en)}
                    </Badge>
                    {ticket.replyCount > 1 && (
                      <span
                        className="counter-num milon-v8-muted flex items-center gap-1 text-sm"
                        aria-label={text(
                          uiCopy`عدد الرسائل: ${ticket.replyCount}`,
                          `Messages: ${ticket.replyCount}`
                        )}
                      >
                        <MessageSquare className="h-4 w-4" aria-hidden="true" />
                        {ticket.replyCount}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </CounterPanel>
    </SupportPage>
  );
}
