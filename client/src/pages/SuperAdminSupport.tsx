/**
 * Super Admin Support Management Page
 * Manage all support tickets from all stores
 */
import { useState } from "react";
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
  ArrowRight,
  Send,
  Clock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  MessageSquare,
  Search,
  Store,
  Filter,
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

export default function SuperAdminSupport() {
  const [view, setView] = useState<"list" | "detail">("list");
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | TicketStatus>("all");
  const [replyMessage, setReplyMessage] = useState("");

  // Queries
  const { data: ticketsData, isLoading: loadingTickets } = trpc.support.adminList.useQuery(
    { status: statusFilter === "all" ? "all" : statusFilter, search: searchQuery || undefined },
  );
  const { data: ticketDetail, isLoading: loadingDetail } = trpc.support.adminGetById.useQuery(
    { id: selectedTicketId! },
    { enabled: !!selectedTicketId && view === "detail" }
  );

  const utils = trpc.useUtils();

  // Mutations
  const replyMutation = trpc.support.adminReply.useMutation({
    onSuccess: () => {
      toast.success("تم إرسال الرد");
      utils.support.adminGetById.invalidate({ id: selectedTicketId! });
      utils.support.adminList.invalidate();
      setReplyMessage("");
    },
    onError: (err) => toast.error(err.message || "حدث خطأ"),
  });

  const statusMutation = trpc.support.adminUpdateStatus.useMutation({
    onSuccess: () => {
      toast.success("تم تحديث الحالة");
      utils.support.adminGetById.invalidate({ id: selectedTicketId! });
      utils.support.adminList.invalidate();
    },
  });

  const priorityMutation = trpc.support.adminUpdatePriority.useMutation({
    onSuccess: () => {
      toast.success("تم تحديث الأولوية");
      utils.support.adminGetById.invalidate({ id: selectedTicketId! });
      utils.support.adminList.invalidate();
    },
  });

  const adminMarkReadMutation = trpc.support.adminMarkRead.useMutation({
    onSuccess: () => utils.support.adminUnreadCount.invalidate(),
  });

  function handleReply() {
    if (!replyMessage.trim() || !selectedTicketId) return;
    replyMutation.mutate({
      ticketId: selectedTicketId,
      message: replyMessage.trim(),
    });
  }

  const tickets = ticketsData?.tickets || [];
  const totalCount = ticketsData?.total || 0;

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

    return (
      <div className="p-6 max-w-4xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-5"
        >
          {/* Header */}
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="icon" onClick={() => { setView("list"); setSelectedTicketId(null); }} className="rounded-xl">
                <ArrowRight className="w-5 h-5" />
              </Button>
              <div>
                <h1 className="text-lg font-bold text-foreground">{ticket.subject}</h1>
                <div className="flex items-center gap-2 mt-0.5">
                  <Store className="w-3 h-3 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">{ticket.storeName}</span>
                  <span className="text-xs text-muted-foreground">•</span>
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
            <div className="flex items-center gap-2">
              {/* Priority selector */}
              <Select
                value={ticket.priority}
                onValueChange={(v) => priorityMutation.mutate({ ticketId: selectedTicketId!, priority: v as TicketPriority })}
              >
                <SelectTrigger className="w-[100px] h-8 rounded-lg text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">منخفضة</SelectItem>
                  <SelectItem value="normal">عادية</SelectItem>
                  <SelectItem value="high">عالية</SelectItem>
                  <SelectItem value="urgent">عاجلة</SelectItem>
                </SelectContent>
              </Select>
              {/* Status selector */}
              <Select
                value={ticket.status}
                onValueChange={(v) => statusMutation.mutate({ ticketId: selectedTicketId!, status: v as TicketStatus })}
              >
                <SelectTrigger className="w-[120px] h-8 rounded-lg text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="open">مفتوحة</SelectItem>
                  <SelectItem value="in_progress">قيد المعالجة</SelectItem>
                  <SelectItem value="resolved">تم الحل</SelectItem>
                  <SelectItem value="closed">مغلقة</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Messages */}
          <div className="bg-card rounded-2xl border border-border overflow-hidden shadow-sm">
            <div className="divide-y divide-border max-h-[500px] overflow-y-auto">
              {ticket.replies?.map((reply: any) => (
                <div key={reply.id} className={`p-4 ${reply.senderRole === "admin" ? "bg-primary/5" : ""}`}>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                        reply.senderRole === "admin" ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"
                      }`}>
                        {reply.senderRole === "admin" ? "د" : "م"}
                      </div>
                      <span className="text-sm font-medium text-foreground">
                        {reply.senderRole === "admin" ? "فريق الدعم" : reply.senderName || ticket.openedByName}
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
            <div className="p-4 border-t border-border bg-muted/30">
              <div className="flex gap-2">
                <Textarea
                  value={replyMessage}
                  onChange={(e) => setReplyMessage(e.target.value)}
                  placeholder="اكتب ردك للعميل..."
                  rows={2}
                  className="rounded-xl resize-none flex-1"
                />
                <Button
                  onClick={handleReply}
                  disabled={replyMutation.isPending || !replyMessage.trim()}
                  size="icon"
                  className="rounded-xl h-auto self-end"
                >
                  {replyMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                </Button>
              </div>
            </div>
          </div>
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
              <h1 className="text-xl font-bold text-foreground">تذاكر الدعم</h1>
              <p className="text-xs text-muted-foreground">{totalCount} تذكرة إجمالاً</p>
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="flex gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث بالموضوع أو اسم المتجر..."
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
                    transition={{ delay: index * 0.02 }}
                    onClick={() => { setSelectedTicketId(ticket.id); setView("detail"); adminMarkReadMutation.mutate({ ticketId: ticket.id }); }}
                    className="w-full text-right bg-card hover:bg-accent/50 rounded-xl border border-border p-4 transition-all duration-200 hover:shadow-sm"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3 flex-1 min-w-0">
                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${statusConf.color}`}>
                          <StatusIcon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-foreground truncate">{ticket.subject}</p>
                          <div className="flex items-center gap-2 mt-0.5">
                            <Store className="w-3 h-3 text-muted-foreground" />
                            <span className="text-xs text-muted-foreground">{ticket.storeName}</span>
                            <span className="text-xs text-muted-foreground">•</span>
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
                        <Badge className={`${statusConf.color} border text-[10px] px-1.5`}>{statusConf.label}</Badge>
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
