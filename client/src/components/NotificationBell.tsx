import { useState, useRef, useEffect } from "react";
import { Bell, Check, CheckCheck, ExternalLink, Filter } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { motion, AnimatePresence } from "framer-motion";
import { useLocation } from "wouter";

interface Notification {
  id: string;
  type: string;
  category: string;
  title: string;
  message: string | null;
  isRead: boolean;
  actionUrl: string | null;
  priority: string;
  createdAt: string | Date;
}

const CATEGORY_FILTERS = [
  { key: "all", label: "الكل" },
  { key: "finance", label: "مالية" },
  { key: "inventory", label: "مخزون" },
  { key: "maintenance", label: "صيانة" },
  { key: "support", label: "دعم" },
  { key: "system", label: "نظام" },
  { key: "hr", label: "موظفين" },
] as const;

export function NotificationBell({ collapsed = false, position = "sidebar" }: { collapsed?: boolean; position?: "sidebar" | "header" }) {
  const [open, setOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const ref = useRef<HTMLDivElement>(null);
  const [, navigate] = useLocation();

  // Unified store notifications
  const { data: unreadData } = trpc.storeNotifications.unreadCount.useQuery(undefined, {
    refetchInterval: 30000,
  });

  const { data: notifications, isLoading: notificationsLoading, error: notificationsError, refetch: refetchNotifications } = trpc.storeNotifications.list.useQuery(
    { category: activeCategory === "all" ? undefined : activeCategory, limit: 50 },
    { enabled: open }
  );

  // Also get HR notifications count for combined badge
  const { data: hrUnreadData } = trpc.hr.notifications.unreadCount.useQuery(undefined, {
    refetchInterval: 30000,
  });

  const utils = trpc.useUtils();

  const markReadMutation = trpc.storeNotifications.markRead.useMutation({
    onSuccess: () => {
      utils.storeNotifications.unreadCount.invalidate();
      utils.storeNotifications.list.invalidate();
    },
  });

  const markAllReadMutation = trpc.storeNotifications.markAllRead.useMutation({
    onSuccess: () => {
      utils.storeNotifications.unreadCount.invalidate();
      utils.storeNotifications.list.invalidate();
    },
  });

  const totalUnread = (unreadData?.count || 0) + (hrUnreadData?.count || 0);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleMarkAllRead = () => {
    markAllReadMutation.mutate();
  };

  const handleNotificationClick = (notification: Notification) => {
    if (!notification.isRead) {
      markReadMutation.mutate({ id: notification.id });
    }
    if (notification.actionUrl) {
      navigate(notification.actionUrl);
      setOpen(false);
    }
  };

  const getTimeAgo = (dateStr: string | Date) => {
    const date = typeof dateStr === "string" ? new Date(dateStr) : dateStr;
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMin = Math.floor(diffMs / 60000);
    if (diffMin < 1) return "الآن";
    if (diffMin < 60) return `منذ ${diffMin} د`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `منذ ${diffHours} س`;
    const diffDays = Math.floor(diffHours / 24);
    return `منذ ${diffDays} ي`;
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case "installment_overdue": return "💳";
      case "low_stock": return "📦";
      case "warranty_expiring": return "🛡️";
      case "maintenance_ready": return "🔧";
      case "debt_overdue": return "💰";
      case "subscription_expiring": return "⏰";
      case "support_reply": return "💬";
      case "daily_summary": return "📊";
      case "leave_approved": return "✅";
      case "leave_rejected": return "❌";
      case "advance_approved": return "💵";
      case "advance_rejected": return "🚫";
      case "attendance_alert": return "⚠️";
      default: return "🔔";
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case "urgent": return "border-l-red-500";
      case "high": return "border-l-orange-500";
      case "normal": return "border-l-blue-500";
      case "low": return "border-l-gray-300";
      default: return "border-l-transparent";
    }
  };

  return (
    <div ref={ref} className="relative">
      <motion.button
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.95 }}
        onClick={() => setOpen(!open)}
        className={`relative flex items-center ${collapsed ? "justify-center" : ""} gap-3 ${position === "header" ? "px-2 py-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10" : "px-3 py-2.5 rounded-xl hover:bg-sidebar-active/8 w-full"} transition-all duration-200`}
      >
        <div className="w-7 h-7 rounded-lg flex items-center justify-center relative">
          <Bell className={`w-[18px] h-[18px] ${position === "header" ? "text-foreground/70" : "text-sidebar-foreground/70"}`} strokeWidth={1.75} />
          {totalUnread > 0 && (
            <motion.span
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center"
            >
              {totalUnread > 9 ? "9+" : totalUnread}
            </motion.span>
          )}
        </div>
        {!collapsed && position !== "header" && <span className="text-[13px] font-medium text-sidebar-foreground/70">الإشعارات</span>}
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            transition={{ duration: 0.15 }}
            className={`absolute ${position === "header" ? "top-full mt-2 left-0" : "bottom-full mb-2 left-0"} w-[420px] max-h-[600px] bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl shadow-2xl overflow-hidden z-50`}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 dark:border-gray-800">
              <h3 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                <Bell className="w-4 h-4" />
                الإشعارات
                {totalUnread > 0 && (
                  <span className="text-[11px] bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 px-1.5 py-0.5 rounded-full font-bold">
                    {totalUnread}
                  </span>
                )}
              </h3>
              {(unreadData?.count || 0) > 0 && (
                <button
                  onClick={handleMarkAllRead}
                  className="text-xs text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
                >
                  <CheckCheck className="w-3 h-3" />
                  قراءة الكل
                </button>
              )}
            </div>

            {/* Category Filters */}
            <div className="flex items-center gap-1 px-3 py-2 border-b border-gray-100 dark:border-gray-800 overflow-x-auto scrollbar-hide">
              {CATEGORY_FILTERS.map((cat) => (
                <button
                  key={cat.key}
                  onClick={() => setActiveCategory(cat.key)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap transition-all ${
                    activeCategory === cat.key
                      ? "bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300"
                      : "text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* Notifications List */}
            <div className="overflow-y-auto max-h-[460px]">
              {notificationsLoading ? (
                <div className="px-4 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
                  <div className="animate-spin w-5 h-5 border-2 border-gray-300 border-t-blue-500 rounded-full mx-auto mb-2" />
                  جاري التحميل...
                </div>
              ) : notificationsError ? (
                <div className="px-4 py-6 text-center">
                  <p className="text-sm text-red-500 mb-2">حدث خطأ</p>
                  <button onClick={() => refetchNotifications()} className="text-xs text-blue-600 hover:underline">إعادة المحاولة</button>
                </div>
              ) : !notifications || notifications.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
                  <div className="text-3xl mb-2">🔔</div>
                  لا توجد إشعارات
                </div>
              ) : (
                notifications.map((notification: Notification) => (
                  <div
                    key={notification.id}
                    onClick={() => handleNotificationClick(notification)}
                    className={`px-4 py-3 border-b border-gray-50 dark:border-gray-800 cursor-pointer transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/50 border-l-[3px] ${getPriorityColor(notification.priority)} ${
                      !notification.isRead ? "bg-blue-50/50 dark:bg-blue-900/10" : ""
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span className="text-base mt-0.5 flex-shrink-0">{getTypeIcon(notification.type)}</span>
                      <div className="flex-1 min-w-0">
                        <p className={`text-[13px] ${!notification.isRead ? "font-semibold" : "font-medium"} text-gray-900 dark:text-white leading-tight`}>
                          {notification.title}
                        </p>
                        {notification.message && (
                          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 line-clamp-2 leading-relaxed">
                            {notification.message}
                          </p>
                        )}
                        <div className="flex items-center gap-2 mt-1">
                          <p className="text-[11px] text-gray-400 dark:text-gray-500">
                            {getTimeAgo(notification.createdAt)}
                          </p>
                          {notification.actionUrl && (
                            <span className="text-[10px] text-blue-500 flex items-center gap-0.5">
                              <ExternalLink className="w-2.5 h-2.5" />
                              عرض
                            </span>
                          )}
                        </div>
                      </div>
                      {!notification.isRead && (
                        <div className="w-2 h-2 bg-blue-500 rounded-full mt-2 flex-shrink-0" />
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
