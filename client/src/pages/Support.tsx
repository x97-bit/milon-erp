/**
 * Support Tickets Page - Store Owner View
 * Allows store owners to create, view, and reply to support tickets
 */
import { useState, useMemo, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { trpc } from "@/lib/trpc";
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
import { toast } from "sonner";
import {
  LifeBuoy,
  Plus,
  ArrowRight,
  Send,
  Paperclip,
  Clock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  MessageSquare,
  Search,
  X,
  Image as ImageIcon,
} from "lucide-react";

type TicketStatus = "open" | "in_progress" | "resolved" | "closed";
type TicketPriority = "low" | "normal" | "high" | "urgent";

const STATUS_CONFIG: Record<TicketStatus, { label: string; color: string; icon: React.ElementType }> = {
  open: { label: "مفتوحة", color: "bg-blue-500/10 text-blue-600 border-blue-200", icon: AlertCircle },
  in_progress: { label: "قيد المعالجة", color: "bg-amber-500/10 text-amber-600 border-amber-200", icon: Clock },
  resolved: { label: "تم الحل", color: "bg-green-500/10 text-green-600 border-green-200", icon: CheckCircle2 },
  closed: { label: "مغلقة", color: "bg-gray-500/10 text-gray-500 border-gray-200", icon: CheckCircle2 },
};

const PRIORITY_CONFIG: Record<TicketPriority, { label: string; color: string }> = {
  low: { label: "منخفضة", color: "bg-gray-100 text-gray-600" },
  normal: { label: "عادية", color: "bg-blue-100 text-blue-600" },
  high: { label: "عالية", color: "bg-orange-100 text-orange-600" },
  urgent: { label: "عاجلة", color: "bg-red-100 text-red-600" },
};

const CATEGORY_OPTIONS = [
  { value: "technical", label: "مشكلة تقنية" },
  { value: "billing", label: "الفواتير والاشتراك" },
  { value: "feature_request", label: "طلب ميزة جديدة" },
  { value: "general", label: "استفسار عام" },
];

export default function Support() {
  const [view, setView] = useState<"list" | "detail" | "create">("list");
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | TicketStatus>("all");

  // Create form state
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<"technical" | "billing" | "feature_request" | "general">("technical");
  const [priority, setPriority] = useState<TicketPriority>("normal");
  const [message, setMessage] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Reply state
  const [replyMessage, setReplyMessage] = useState("");
  const [replyAttachments, setReplyAttachments] = useState<string[]>([]);
  const replyFileInputRef = useRef<HTMLInputElement>(null);

  // Queries
  const { data: ticketsData, isLoading: loadingTickets, error: listError } = trpc.support.list.useQuery(
    { status: statusFilter === "all" ? "all" : statusFilter, search: searchQuery || undefined },
  );
  const { data: ticketDetail, isLoading: loadingDetail, error: detailError } = trpc.support.getById.useQuery(
    { id: selectedTicketId! },
    { enabled: !!selectedTicketId && view === "detail" }
  );

  const utils = trpc.useUtils();

  // Mark as read when viewing ticket detail
  const markReadMutation = trpc.support.markRead.useMutation({
    onSuccess: () => utils.support.unreadCount.invalidate(),
  });

  // Mutations
  const createMutation = trpc.support.create.useMutation({
    onSuccess: () => {
      toast.success("تم إنشاء التذكرة بنجاح");
      utils.support.list.invalidate();
      resetCreateForm();
      setView("list");
    },
    onError: (err) => toast.error(err.message || "حدث خطأ"),
  });

  const replyMutation = trpc.support.reply.useMutation({
    onSuccess: () => {
      toast.success("تم إرسال الرد");
      utils.support.getById.invalidate({ id: selectedTicketId! });
      utils.support.list.invalidate();
      setReplyMessage("");
      setReplyAttachments([]);
    },
    onError: (err) => toast.error(err.message || "حدث خطأ"),
  });

  const closeMutation = trpc.support.close.useMutation({
    onSuccess: () => {
      toast.success("تم إغلاق التذكرة");
      utils.support.getById.invalidate({ id: selectedTicketId! });
      utils.support.list.invalidate();
    },
  });

  const reopenMutation = trpc.support.reopen.useMutation({
    onSuccess: () => {
      toast.success("تم إعادة فتح التذكرة");
      utils.support.getById.invalidate({ id: selectedTicketId! });
      utils.support.list.invalidate();
    },
  });

  function resetCreateForm() {
    setSubject("");
    setCategory("technical");
    setPriority("normal");
    setMessage("");
    setAttachments([]);
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>, target: "create" | "reply") {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        if (file.size > 5 * 1024 * 1024) {
          toast.error("حجم الملف يجب أن لا يتجاوز 5 ميجابايت");
          continue;
        }
        const formData = new FormData();
        formData.append("file", file);
        const res = await fetch("/api/upload-image", {
          method: "POST",
          body: formData,
          credentials: "include",
        });
        if (res.ok) {
          const data = await res.json();
          if (target === "create") {
            setAttachments((prev) => [...prev, data.url]);
          } else {
            setReplyAttachments((prev) => [...prev, data.url]);
          }
        } else {
          toast.error("فشل رفع الملف");
        }
      }
    } catch {
      toast.error("حدث خطأ أثناء رفع الملف");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  function handleCreate() {
    if (!subject.trim() || !message.trim()) {
      toast.error("يرجى ملء الموضوع والرسالة");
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
    if (!replyMessage.trim() || !selectedTicketId) return;
    replyMutation.mutate({
      ticketId: selectedTicketId,
      message: replyMessage.trim(),
      attachments: replyAttachments.length > 0 ? replyAttachments : undefined,
    });
  }

  const tickets = ticketsData || [];

  // ==================== VIEWS ====================

  // Create Ticket View
  if (view === "create") {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          {/* Header */}
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => setView("list")} className="rounded-xl">
              <ArrowRight className="w-5 h-5" />
            </Button>
            <h1 className="text-xl font-bold text-foreground">تذكرة دعم جديدة</h1>
          </div>

          {/* Form */}
          <div className="bg-card rounded-2xl border border-border p-6 space-y-5 shadow-sm">
            <div>
              <label className="text-sm font-medium text-foreground mb-1.5 block">الموضوع</label>
              <Input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="اكتب موضوع التذكرة..."
                className="rounded-xl"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-sm font-medium text-foreground mb-1.5 block">التصنيف</label>
                <Select value={category} onValueChange={(v) => setCategory(v as "technical" | "billing" | "feature_request" | "general")}>
                  <SelectTrigger className="rounded-xl">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORY_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium text-foreground mb-1.5 block">الأولوية</label>
                <Select value={priority} onValueChange={(v) => setPriority(v as TicketPriority)}>
                  <SelectTrigger className="rounded-xl">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">منخفضة</SelectItem>
                    <SelectItem value="normal">عادية</SelectItem>
                    <SelectItem value="high">عالية</SelectItem>
                    <SelectItem value="urgent">عاجلة</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <label className="text-sm font-medium text-foreground mb-1.5 block">الرسالة</label>
              <Textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="اشرح مشكلتك بالتفصيل..."
                rows={5}
                className="rounded-xl resize-none"
              />
            </div>

            {/* Attachments */}
            <div>
              <label className="text-sm font-medium text-foreground mb-1.5 block">المرفقات</label>
              <div className="flex flex-wrap gap-2 mb-2">
                {attachments.map((url, i) => (
                  <div key={i} className="relative group">
                    <img src={url} alt="" className="w-16 h-16 rounded-lg object-cover border border-border" />
                    <button
                      onClick={() => setAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                      className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => handleFileUpload(e, "create")}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="rounded-xl"
              >
                {uploading ? <Loader2 className="w-4 h-4 animate-spin ml-1.5" /> : <Paperclip className="w-4 h-4 ml-1.5" />}
                إرفاق صورة
              </Button>
            </div>

            <Button
              onClick={handleCreate}
              disabled={createMutation.isPending || !subject.trim() || !message.trim()}
              className="w-full rounded-xl h-11 bg-primary hover:bg-primary/90"
            >
              {createMutation.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin ml-2" />
              ) : (
                <Send className="w-4 h-4 ml-2" />
              )}
              إرسال التذكرة
            </Button>
          </div>
        </motion.div>
      </div>
    );
  }

  // Ticket Detail View
  if (view === "detail" && selectedTicketId) {
    const ticket = ticketDetail;
    if (loadingDetail) {
      return (
        <div className="flex items-center justify-center min-h-[400px]">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
        </div>
      );
    }
    if (!ticket) {
      return (
        <div className="p-6 text-center text-muted-foreground">
          <p>التذكرة غير موجودة</p>
          <Button variant="ghost" onClick={() => setView("list")} className="mt-4">العودة</Button>
        </div>
      );
    }

    const statusConf = STATUS_CONFIG[ticket.status as TicketStatus];
    const priorityConf = PRIORITY_CONFIG[ticket.priority as TicketPriority];
    const isClosed = ticket.status === "closed" || ticket.status === "resolved";

    return (
      <div className="p-6 max-w-3xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-5"
        >
          {/* Header */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="icon" onClick={() => { setView("list"); setSelectedTicketId(null); }} className="rounded-xl">
                <ArrowRight className="w-5 h-5" />
              </Button>
              <div>
                <h1 className="text-lg font-bold text-foreground">{ticket.subject}</h1>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {new Date(ticket.createdAt).toLocaleDateString("ar-IQ")} - {CATEGORY_OPTIONS.find(c => c.value === ticket.category)?.label}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge className={`${priorityConf.color} border-0 text-xs`}>{priorityConf.label}</Badge>
              <Badge className={`${statusConf.color} border text-xs`}>{statusConf.label}</Badge>
            </div>
          </div>

          {/* Messages */}
          <div className="bg-card rounded-2xl border border-border overflow-hidden shadow-sm">
            <div className="divide-y divide-border">
              {ticket.replies?.map((reply: any) => (
                <div key={reply.id} className={`p-4 ${reply.senderRole === "admin" ? "bg-primary/5" : ""}`}>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                        reply.senderRole === "admin" ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"
                      }`}>
                        {reply.senderRole === "admin" ? "د" : "أ"}
                      </div>
                      <span className="text-sm font-medium text-foreground">
                        {reply.senderRole === "admin" ? "فريق الدعم" : reply.senderName || "أنت"}
                      </span>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {new Date(reply.createdAt).toLocaleDateString("ar-IQ")} {new Date(reply.createdAt).toLocaleTimeString("ar-IQ", { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                  <p className="text-sm text-foreground/80 whitespace-pre-wrap leading-relaxed">{reply.message}</p>
                  {reply.attachments && reply.attachments.length > 0 && (
                    <div className="flex flex-wrap gap-2 mt-3">
                      {reply.attachments.map((url: string, i: number) => (
                        <a key={i} href={url} target="_blank" rel="noopener noreferrer">
                          <img src={url} alt="" className="w-20 h-20 rounded-lg object-cover border border-border hover:opacity-80 transition-opacity" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Reply Box */}
            {!isClosed ? (
              <div className="p-4 border-t border-border bg-muted/30">
                <div className="flex gap-2">
                  <div className="flex-1 relative">
                    <Textarea
                      value={replyMessage}
                      onChange={(e) => setReplyMessage(e.target.value)}
                      placeholder="اكتب ردك..."
                      rows={2}
                      className="rounded-xl resize-none pr-10"
                    />
                    <input
                      ref={replyFileInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => handleFileUpload(e, "reply")}
                    />
                    <button
                      onClick={() => replyFileInputRef.current?.click()}
                      className="absolute left-3 bottom-3 text-muted-foreground hover:text-foreground transition-colors"
                    >
                      <ImageIcon className="w-4 h-4" />
                    </button>
                  </div>
                  <Button
                    onClick={handleReply}
                    disabled={replyMutation.isPending || !replyMessage.trim()}
                    size="icon"
                    className="rounded-xl h-auto self-end"
                  >
                    {replyMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  </Button>
                </div>
                {replyAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {replyAttachments.map((url, i) => (
                      <div key={i} className="relative group">
                        <img src={url} alt="" className="w-12 h-12 rounded-lg object-cover border border-border" />
                        <button
                          onClick={() => setReplyAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                          className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 text-white rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity text-[10px]"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-4 border-t border-border bg-muted/30 text-center">
                <p className="text-sm text-muted-foreground mb-2">هذه التذكرة مغلقة</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => reopenMutation.mutate({ ticketId: selectedTicketId })}
                  disabled={reopenMutation.isPending}
                  className="rounded-xl"
                >
                  إعادة فتح التذكرة
                </Button>
              </div>
            )}
          </div>

          {/* Close button */}
          {!isClosed && (
            <div className="text-center">
              <Button
                variant="outline"
                size="sm"
                onClick={() => closeMutation.mutate({ ticketId: selectedTicketId })}
                disabled={closeMutation.isPending}
                className="rounded-xl text-muted-foreground"
              >
                إغلاق التذكرة
              </Button>
            </div>
          )}
        </motion.div>
      </div>
    );
  }

  // Ticket List View (default)
  return (
    <div className="p-6">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="space-y-5"
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
              <LifeBuoy className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-foreground">الدعم الفني</h1>
              <p className="text-xs text-muted-foreground">إدارة تذاكر الدعم والمساعدة</p>
            </div>
          </div>
          <Button onClick={() => setView("create")} className="rounded-xl gap-1.5">
            <Plus className="w-4 h-4" />
            تذكرة جديدة
          </Button>
        </div>

        {/* Filters */}
        <div className="flex gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث في التذاكر..."
              className="rounded-xl pr-9"
            />
          </div>
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as any)}>
            <SelectTrigger className="w-[140px] rounded-xl">
              <SelectValue placeholder="الحالة" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">الكل</SelectItem>
              <SelectItem value="open">مفتوحة</SelectItem>
              <SelectItem value="in_progress">قيد المعالجة</SelectItem>
              <SelectItem value="resolved">تم الحل</SelectItem>
              <SelectItem value="closed">مغلقة</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Tickets List */}
        {loadingTickets ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        ) : tickets.length === 0 ? (
          <div className="text-center py-16">
            <div className="w-16 h-16 rounded-2xl bg-muted/50 flex items-center justify-center mx-auto mb-4">
              <MessageSquare className="w-8 h-8 text-muted-foreground/50" />
            </div>
            <p className="text-muted-foreground font-medium">لا توجد تذاكر</p>
            <p className="text-sm text-muted-foreground/70 mt-1">أنشئ تذكرة جديدة للحصول على المساعدة</p>
          </div>
        ) : (
          <div className="space-y-2">
            <AnimatePresence>
              {tickets.map((ticket: any, index: number) => {
                const statusConf = STATUS_CONFIG[ticket.status as TicketStatus];
                const priorityConf = PRIORITY_CONFIG[ticket.priority as TicketPriority];
                const StatusIcon = statusConf.icon;
                return (
                  <motion.button
                    key={ticket.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: index * 0.03 }}
                    onClick={() => { setSelectedTicketId(ticket.id); setView("detail"); markReadMutation.mutate({ ticketId: ticket.id }); }}
                    className="w-full text-right bg-card hover:bg-accent/50 rounded-xl border border-border p-4 transition-all duration-200 hover:shadow-sm group"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3 flex-1 min-w-0">
                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${statusConf.color}`}>
                          <StatusIcon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-foreground truncate">{ticket.subject}</p>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className="text-xs text-muted-foreground">
                              {new Date(ticket.createdAt).toLocaleDateString("ar-IQ")}
                            </span>
                            <span className="text-xs text-muted-foreground">•</span>
                            <span className="text-xs text-muted-foreground">
                              {CATEGORY_OPTIONS.find(c => c.value === ticket.category)?.label}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <Badge className={`${priorityConf.color} border-0 text-[10px] px-1.5`}>{priorityConf.label}</Badge>
                        {ticket.replyCount > 1 && (
                          <span className="text-xs text-muted-foreground flex items-center gap-0.5">
                            <MessageSquare className="w-3 h-3" />
                            {ticket.replyCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </motion.button>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </motion.div>
    </div>
  );
}
