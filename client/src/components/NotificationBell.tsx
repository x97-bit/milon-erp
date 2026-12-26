import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import "@/styles/notification-center.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type RefObject } from "react";
import {
  AlertTriangle,
  Banknote,
  BarChart3,
  Bell,
  CalendarDays,
  Check,
  CheckCheck,
  Clock,
  CreditCard,
  ExternalLink,
  Gift,
  MessageSquare,
  Package,
  ShieldAlert,
  ShieldCheck,
  Timer,
  Wallet,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceHref } from "@/lib/workspaceHistory";
import { confirmWorkspaceLeave } from "@/lib/navigationLeaveGuard";
import { internalWorkspaceHref } from "@/lib/workspaceNavigation";
import { supportTicketNotificationHref } from "@/components/support/SupportNotificationLink";
import { useWorkspaceLanguage, type WorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import {
  HRNotificationDetailDialog,
  type HRNotificationRef,
} from "@/components/HRNotificationDetailDialog";

interface StoreNotification {
  id: string;
  type: string;
  category: string;
  title: string;
  message: string | null;
  isRead: boolean;
  actionUrl: string | null;
  relatedEntityId?: string | null;
  relatedEntityType?: string | null;
  priority: string;
  createdAt: string | Date;
}

interface HRNotificationRow extends HRNotificationRef {
  isRead: boolean;
}

type FeedItem =
  | { source: "store"; item: StoreNotification }
  | { source: "hr"; item: HRNotificationRow };
type NoticeSource = FeedItem["source"];
type MarkAllState = Partial<Record<NoticeSource, "pending" | "failed" | "done">>;

const CATEGORY_FILTERS = [
  { key: "all", label: "الكل", englishLabel: "All" },
  { key: "finance", label: "مالية", englishLabel: "Finance" },
  { key: "inventory", label: "مخزون", englishLabel: "Inventory" },
  { key: "maintenance", label: "صيانة", englishLabel: "Maintenance" },
  { key: "support", label: "دعم", englishLabel: "Support" },
  { key: "system", label: "نظام", englishLabel: "System" },
  { key: "hr", label: "موظفين", englishLabel: "Employees" },
] as const;

const TYPE_ICON: Record<string, LucideIcon> = {
  installment_overdue: CreditCard,
  low_stock: Package,
  warranty_expiring: ShieldCheck,
  maintenance_ready: Wrench,
  maintenance_sla_breach: Timer,
  debt_overdue: Wallet,
  subscription_expiring: Clock,
  support_reply: MessageSquare,
  daily_summary: BarChart3,
  leave_approved: CalendarDays,
  leave_rejected: CalendarDays,
  advance_approved: Banknote,
  advance_rejected: Banknote,
  reward_recorded: Gift,
  penalty_recorded: ShieldAlert,
  attendance_alert: AlertTriangle,
};

const PRIORITY_LABELS = {
  urgent: { ar: "أولوية عاجلة", en: "Urgent priority" },
  high: { ar: "أولوية عالية", en: "High priority" },
  normal: { ar: "أولوية عادية", en: "Normal priority" },
  low: { ar: "أولوية منخفضة", en: "Low priority" },
} as const;
type NoticePriority = keyof typeof PRIORITY_LABELS;
const priorityOf = (priority: string): NoticePriority =>
  Object.prototype.hasOwnProperty.call(PRIORITY_LABELS, priority) ? priority as NoticePriority : "normal";

const toTime = (value: string | Date) => (typeof value === "string" ? new Date(value) : value).getTime();

function timeAgo(value: string | Date, language: WorkspaceLanguage = "ar") {
  const diffMin = Math.floor((Date.now() - toTime(value)) / 60000);
  if (diffMin < 1) return language === "en" ? "Now" : "الآن";
  if (diffMin < 60) return language === "en" ? `${diffMin}m ago` : `منذ ${diffMin} د`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return language === "en" ? `${diffHours}h ago` : `منذ ${diffHours} س`;
  const diffDays = Math.floor(diffHours / 24);
  return language === "en" ? `${diffDays}d ago` : `منذ ${diffDays} ي`;
}

function NotificationPanel({ panelRef, ...props }: Omit<ComponentProps<typeof motion.div>, "ref"> & { panelRef: RefObject<HTMLDivElement | null> }) {
  const isPresent = useIsPresent();
  // AnimatePresence retains the last open element's props during its fade.
  // Presence must own exit accessibility, not that stale open render.
  return <motion.div {...props} ref={panelRef} inert={!isPresent} aria-hidden={isPresent ? undefined : true} data-notification-panel={isPresent ? "open" : "closed"} />;
}

export function NotificationBell({ collapsed = false, position = "sidebar" }: { collapsed?: boolean; position?: "sidebar" | "header" }) {
  const uiCopy = useDisplayCopy();
  const workspace = useWorkspaceLanguage();
  // Only the header bell follows workspace locale; retain the sidebar contract.
  const text = (arabic: string, english: string) => position === "header" ? workspace.text(arabic, english) : arabic;
  const [open, setOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [selectedHr, setSelectedHr] = useState<HRNotificationRef | null>(null);
  const [markAllState, setMarkAllState] = useState<MarkAllState>({});
  const [readErrors, setReadErrors] = useState<FeedItem[]>([]);
  const [retrying, setRetrying] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const lastPanelFocus = useRef<HTMLElement | null>(null);
  const focusDestinationOnNavigate = useRef(false);
  const markAllPending = useRef(new Set<NoticeSource>());
  const readPending = useRef(new Map<string, FeedItem>());
  const retryPending = useRef(false);
  const reducedMotion = useReducedMotion();
  const [location, navigate] = useLocation();
  const currentHref = useWorkspaceHref();
  const hrOpeningLocation = useRef(currentHref);
  const currentLocation = useRef(currentHref);
  const lastRoute = useRef({ location, href: currentHref });
  const hrFocusReturnAllowed = useRef(true);
  currentLocation.current = currentHref;
  const { canView } = usePermissions();
  // Match the server's hrEmployeesView guard, including the unread badge.
  const canSeeHr = canView("hrEmployees");
  const includeHr = canSeeHr && (activeCategory === "all" || activeCategory === "hr");

  const utils = trpc.useUtils();
  const { data: unreadData } = trpc.storeNotifications.unreadCount.useQuery(undefined, { refetchInterval: 30000 });
  const { data: hrUnreadData } = trpc.hr.notifications.unreadCount.useQuery(undefined, {
    refetchInterval: 30000,
    enabled: canSeeHr,
  });
  const storeQuery = trpc.storeNotifications.list.useQuery(
    { category: activeCategory === "all" ? undefined : activeCategory, limit: 50 },
    { enabled: open },
  );
  const hrQuery = trpc.hr.notifications.list.useQuery(undefined, { enabled: open && includeHr });

  const invalidateStore = () => {
    utils.storeNotifications.unreadCount.invalidate();
    utils.storeNotifications.list.invalidate();
  };
  const invalidateHr = () => {
    utils.hr.notifications.unreadCount.invalidate();
    utils.hr.notifications.list.invalidate();
  };
  const finishRead = (source: NoticeSource, id: string, failed: boolean) => {
    const key = `${source}-${id}`;
    const entry = readPending.current.get(key);
    readPending.current.delete(key);
    setReadErrors((previous) => {
      const remaining = previous.filter((item) => item.source !== source || item.item.id !== id);
      return failed && entry ? [...remaining, entry] : remaining;
    });
  };
  const markReadMutation = trpc.storeNotifications.markRead.useMutation({
    onSuccess: (_data, variables) => { invalidateStore(); finishRead("store", variables.id, false); },
    onError: (_error, variables) => finishRead("store", variables.id, true),
  });
  const markAllReadMutation = trpc.storeNotifications.markAllRead.useMutation({ onSuccess: invalidateStore });
  const hrMarkReadMutation = trpc.hr.notifications.markRead.useMutation({
    onSuccess: (_data, variables) => { invalidateHr(); variables.ids.forEach((id) => finishRead("hr", id, false)); },
    onError: (_error, variables) => variables.ids.forEach((id) => finishRead("hr", id, true)),
  });
  const hrMarkAllReadMutation = trpc.hr.notifications.markAllRead.useMutation({ onSuccess: invalidateHr });

  const storeUnread = unreadData?.count || 0;
  const hrUnread = canSeeHr ? hrUnreadData?.count || 0 : 0;
  const totalUnread = storeUnread + hrUnread;
  const markingAll = markAllState.store === "pending" || markAllState.hr === "pending"
    || markAllReadMutation.isPending || hrMarkAllReadMutation.isPending;
  const failedMarks = (["store", "hr"] as const).filter((source) => markAllState[source] === "failed" && (source !== "hr" || canSeeHr));
  const partialMarkFailure = failedMarks.length > 0 && Object.values(markAllState).includes("done");

  const feed = useMemo<FeedItem[]>(() => {
    const items: FeedItem[] = ((storeQuery.data as StoreNotification[] | undefined) || []).map((item) => ({ source: "store", item }));
    if (includeHr) {
      for (const item of (hrQuery.data as HRNotificationRow[] | undefined) || []) items.push({ source: "hr", item });
    }
    return items.sort((a, b) => toTime(b.item.createdAt) - toTime(a.item.createdAt)).slice(0, 60);
  }, [storeQuery.data, hrQuery.data, includeHr]);

  const isLoading = storeQuery.isLoading || (includeHr && hrQuery.isLoading);
  const storeFailed = Boolean(storeQuery.error);
  const hrFailed = includeHr && Boolean(hrQuery.error);
  const totalFeedFailure = storeFailed && (!includeHr || hrFailed);

  const returnFocusToBell = () => {
    // Called by HR's onCloseAutoFocus, after the detached feed row is gone.
    // Never reclaim focus from outside-pointer dismissal or navigation.
    if (hrFocusReturnAllowed.current && hrOpeningLocation.current === currentLocation.current && triggerRef.current?.isConnected) {
      triggerRef.current.focus({ preventScroll: true });
    }
  };

  useLayoutEffect(() => {
    const previous = lastRoute.current;
    lastRoute.current = { location, href: currentHref };
    if (previous.location === location && previous.href === currentHref) return;
    const active = document.activeElement;
    const focusInsidePanel = !!active && !!panelRef.current?.contains(active);
    const requestedDestinationFocus = focusDestinationOnNavigate.current;
    focusDestinationOnNavigate.current = false;
    hrFocusReturnAllowed.current = false;
    setOpen(false);
    setSelectedHr(null);
    lastPanelFocus.current = null;
    // Native Back/Forward must not leave focus in an exiting panel. Do not
    // reclaim pointer focus from elsewhere or from a newly mounted destination.
    if (focusInsidePanel || (requestedDestinationFocus && (active === document.body || active === document.documentElement))) document.getElementById("milon-workspace-content")?.focus({ preventScroll: true });
  }, [location, currentHref]);

  useEffect(() => {
    if (!selectedHr) return;
    const onPointer = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest('[role="dialog"]')) {
        hrFocusReturnAllowed.current = false;
      }
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("mousedown", onPointer, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("mousedown", onPointer, true);
    };
  }, [selectedHr]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (document.querySelector('[role="dialog"]:not([data-state="closed"]), [role="alertdialog"], dialog[open]')) return;
      const focusWasInside = ref.current?.contains(document.activeElement);
      event.preventDefault();
      setOpen(false);
      if (focusWasInside) {
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  useLayoutEffect(() => {
    const previous = lastPanelFocus.current;
    if (!open || !previous || previous.isConnected) return;
    if (document.activeElement !== document.body && document.activeElement !== previous) return;
    const next = panelRef.current?.querySelector<HTMLButtonElement>('.xm-notice-filter[aria-pressed="true"]')
      ?? triggerRef.current;
    next?.focus({ preventScroll: true });
    lastPanelFocus.current = next;
  });

  const finishMarkAll = (source: NoticeSource, failed: boolean) => {
    markAllPending.current.delete(source);
    setMarkAllState((previous) => ({ ...previous, [source]: failed ? "failed" : "done" }));
  };
  const handleMarkAllRead = (retryFailed = false) => {
    // A synchronous lock covers a second click before React renders disabled.
    if (markAllPending.current.size > 0 || markingAll) return;
    const targets = retryFailed ? failedMarks : (["store", "hr"] as const).filter((source) =>
      source === "store" ? storeUnread > 0 : canSeeHr && hrUnread > 0);
    if (targets.length === 0) return;
    markAllPending.current = new Set(targets);
    setMarkAllState((previous) => {
      const next: MarkAllState = retryFailed ? { ...previous } : {};
      targets.forEach((source) => { next[source] = "pending"; });
      return next;
    });
    // Global mark-all remains independent of the currently selected category.
    targets.forEach((source) => {
      const mutation = source === "store" ? markAllReadMutation : hrMarkAllReadMutation;
      mutation.mutate(undefined, {
        onSuccess: () => finishMarkAll(source, false),
        onError: () => finishMarkAll(source, true),
      });
    });
  };

  const markEntryRead = (entry: FeedItem) => {
    if (entry.item.isRead || (entry.source === "hr" && !canSeeHr)) return;
    const key = `${entry.source}-${entry.item.id}`;
    if (readPending.current.has(key)) return;
    readPending.current.set(key, entry);
    if (entry.source === "hr") hrMarkReadMutation.mutate({ ids: [entry.item.id] });
    else markReadMutation.mutate({ id: entry.item.id });
  };

  const openFeedItem = (entry: FeedItem, keyboardActivation = false) => {
    const actionUrl = entry.source === "store"
      ? supportTicketNotificationHref(entry.item) ?? entry.item.actionUrl
      : null;
    const destination = actionUrl ? internalWorkspaceHref(actionUrl) : null;
    // These feed rows are buttons, not native anchors. Check before either
    // route navigation or marking read when the user chooses to stay.
    if (destination && !confirmWorkspaceLeave(currentHref, destination)) return;
    markEntryRead(entry);
    if (entry.source === "hr") {
      // HR financial/leave notices open in place — never navigate away.
      hrOpeningLocation.current = currentHref;
      hrFocusReturnAllowed.current = true;
      setOpen(false);
      setSelectedHr(entry.item);
      return;
    }
    if (actionUrl) {
      focusDestinationOnNavigate.current = keyboardActivation && destination !== currentHref && !!panelRef.current?.contains(document.activeElement);
      if (destination !== currentHref) navigate(actionUrl);
      setOpen(false);
      if (destination === currentHref) triggerRef.current?.focus({ preventScroll: true });
    }
  };

  const retryUnresolved = async () => {
    if (retryPending.current) return;
    retryPending.current = true;
    setRetrying(true);
    try {
      const requests = [];
      if (storeFailed) requests.push(storeQuery.refetch());
      if (hrFailed) requests.push(hrQuery.refetch());
      await Promise.allSettled(requests);
    } finally {
      retryPending.current = false;
      setRetrying(false);
    }
  };

  return (
    <div
      ref={ref}
      data-notification-anchor={position}
      dir={position === "header" ? (workspace.isRtl ? "rtl" : "ltr") : undefined}
      lang={position === "header" ? workspace.language : undefined}
      className="relative"
      onFocusCapture={(event) => {
        if (panelRef.current?.contains(event.target)) lastPanelFocus.current = event.target as HTMLElement;
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((previous) => !previous)}
        aria-label={totalUnread > 0 ? text(uiCopy`الإشعارات، ${totalUnread} غير مقروء`, `Notifications, ${totalUnread} unread`) : text("الإشعارات", "Notifications")}
        aria-expanded={open}
        aria-controls="milon-notification-panel"
        data-notification-trigger=""
        className={`xm-notice-trigger relative flex items-center ${collapsed ? "justify-center" : ""} gap-3 ${position === "header" ? "rounded-full px-2 py-2" : "w-full rounded-xl px-3 py-2.5"}`}
      >
        <span className="relative flex h-7 w-7 items-center justify-center rounded-lg">
          <Bell className={`h-[1.125rem] w-[1.125rem] ${position === "header" ? "text-foreground/70" : "text-sidebar-foreground/70"}`} strokeWidth={1.75} aria-hidden="true" />
          {totalUnread > 0 && (
            <span className="xm-notice-badge absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[0.75rem] font-bold" aria-hidden="true">
              {totalUnread > 9 ? "9+" : totalUnread}
            </span>
          )}
        </span>
        {!collapsed && position !== "header" && <span className="text-[0.8125rem] font-medium text-sidebar-foreground/70">{uiCopy("الإشعارات")}</span>}
      </button>

      <AnimatePresence>
        {open && (
          <NotificationPanel
            panelRef={panelRef}
            initial={{ opacity: reducedMotion ? 1 : 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.13 }}
            id="milon-notification-panel"
            role="region"
            aria-label={text("قائمة الإشعارات", "Notification list")}
            className={`xm-notice-panel ${position === "header" ? "absolute inset-x-3 top-full mt-2 sm:inset-x-auto sm:left-0 text-start" : "absolute bottom-full mb-2 left-0"} z-50 sm:w-[420px] overflow-hidden rounded-2xl`}
          >
            <div className="xm-notice-header flex items-center justify-between gap-3 px-4 py-3">
              <h3 className="xm-notice-title flex items-center gap-2 text-sm font-semibold">
                <Bell className="h-4 w-4" aria-hidden="true" />
                {text("الإشعارات", "Notifications")}
                {totalUnread > 0 && (
                  <span className="xm-notice-count rounded-full px-1.5 py-0.5 text-[0.75rem] font-bold" aria-label={text(uiCopy`${totalUnread} غير مقروء`, `${totalUnread} unread`)}>
                    <bdi dir="ltr">{totalUnread}</bdi>
                  </span>
                )}
              </h3>
              {totalUnread > 0 && (
                <button
                  type="button"
                  onClick={() => handleMarkAllRead()}
                  disabled={Boolean(markingAll)}
                  aria-busy={Boolean(markingAll)}
                  aria-description={text("يشمل جميع الإشعارات المتاحة لك في كل الفئات.", "Applies to all notifications available to you across every category.")}
                  title={text("تحديد إشعارات كل الفئات كمقروءة", "Mark notifications in all categories as read")}
                  className="xm-notice-mark flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium"
                >
                  {markingAll ? <Spinner className="xm-notice-spinner h-3.5 w-3.5" aria-hidden="true" /> : <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />}
                  {markingAll ? text("جارٍ تحديد الكل كمقروء...", "Marking all as read...") : text("قراءة الكل", "Mark all as read")}
                </button>
              )}
            </div>

            <div className="xm-notice-filters flex items-center gap-1 overflow-x-auto px-3 py-2 scrollbar-hide" role="group" aria-label={text("تصفية الإشعارات", "Filter notifications")}>
              {CATEGORY_FILTERS.map((cat) => (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setActiveCategory(cat.key)}
                  aria-pressed={activeCategory === cat.key}
                  className="xm-notice-filter flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1 text-[0.75rem] font-medium"
                >
                  {activeCategory === cat.key && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
                  {text(cat.label, cat.englishLabel)}
                </button>
              ))}
            </div>

            <div className="xm-notice-scroll max-h-[min(460px,60vh)] overflow-y-auto">
              {failedMarks.length > 0 && (
                <div className="xm-notice-alert px-4 py-3 text-sm" role="alert" data-partial={partialMarkFailure}>
                  <p>{partialMarkFailure
                    ? text("تمت قراءة بعض الإشعارات، وتعذر تحديث البقية", "Some notifications were marked as read; the rest could not be updated")
                    : text("تعذر تحديد الإشعارات كمقروءة", "Unable to mark notifications as read")}</p>
                  <p className="xm-notice-desc text-xs">{failedMarks.map((source) => source === "store" ? text("إشعارات المتجر", "Store notifications") : text("إشعارات الموظفين", "Employee notifications")).join(text("، ", ", "))}</p>
                  <button type="button" className="xm-notice-retry text-xs font-medium" disabled={Boolean(markingAll)} onClick={() => handleMarkAllRead(true)}>{text("إعادة المحاولة", "Retry")}</button>
                </div>
              )}
              {readErrors.some((entry) => entry.source === "store" || canSeeHr) && (
                <div className="xm-notice-alert px-4 py-3 text-sm" role="alert">
                  <p>{text("تعذر تحديد الإشعار كمقروء", "Unable to mark the notification as read")}</p>
                  <button type="button" className="xm-notice-retry text-xs font-medium" onClick={() => readErrors.forEach(markEntryRead)}>{text("إعادة المحاولة", "Retry")}</button>
                </div>
              )}
              {(storeFailed || hrFailed) && (
                <div className="xm-notice-alert px-4 py-3 text-sm" role="alert" data-partial={!totalFeedFailure}>
                  <p>{totalFeedFailure || storeFailed
                    ? text("تعذر تحميل الإشعارات", "Unable to load notifications")
                    : text("تعذر تحميل إشعارات الموظفين", "Unable to load employee notifications")}</p>
                  {includeHr && <p className="xm-notice-desc text-xs">{totalFeedFailure
                    ? text("تعذر تحميل إشعارات المتجر والموظفين. أعد المحاولة.", "Store and employee notifications are unavailable. Please retry.")
                    : storeFailed
                      ? text("إشعارات الموظفين المتاحة لا تزال ظاهرة.", "Available employee notifications are still shown.")
                      : text("إشعارات المتجر المتاحة لا تزال ظاهرة.", "Available store notifications are still shown.")}</p>}
                  <button type="button" onClick={retryUnresolved} disabled={retrying} aria-busy={retrying} className="xm-notice-retry text-xs font-medium">{retrying ? text("جارٍ إعادة المحاولة...", "Retrying...") : text("إعادة المحاولة", "Retry")}</button>
                </div>
              )}
              {isLoading && (
                <div className="xm-notice-state px-4 py-8 text-center text-sm" role="status">
                  <Spinner className="xm-notice-spinner mx-auto mb-2 h-5 w-5" aria-hidden="true" />
                  {text("جارٍ التحميل...", "Loading...")}
                </div>
              )}
              {feed.length === 0 ? (
                !isLoading && !storeFailed && !hrFailed && <div className="xm-notice-state px-4 py-8 text-center text-sm" role="status">
                  <Bell className="mx-auto mb-2 h-6 w-6" aria-hidden="true" />
                  {text("لا توجد إشعارات", "No notifications")}
                </div>
              ) : (
                <ul>
                  {feed.map((entry, index) => {
                    const notification = entry.item;
                    const Icon = TYPE_ICON[notification.type] || Bell;
                    const priority = entry.source === "store" ? priorityOf(entry.item.priority) : undefined;
                    const priorityLabel = priority ? text(PRIORITY_LABELS[priority].ar, PRIORITY_LABELS[priority].en) : null;
                    const hasTarget = entry.source === "hr" || Boolean(supportTicketNotificationHref(entry.item) ?? entry.item.actionUrl);
                    const descriptionId = `milon-notice-${position}-description-${index}`;
                    return (
                      <li key={`${entry.source}-${notification.id}`}>
                        <button
                          type="button"
                          onClick={event => openFeedItem(entry, event.detail === 0)}
                          data-unread={String(!notification.isRead)}
                          data-priority={priority}
                          aria-label={[notification.title, notification.isRead ? text("مقروء", "Read") : text("غير مقروء", "Unread"), priorityLabel].filter(Boolean).join(text("، ", ", "))}
                          aria-describedby={notification.message ? descriptionId : undefined}
                          className={`xm-notice-row flex w-full items-start gap-2.5 px-4 py-3 ${position === "header" ? "text-start" : "text-right"}`}
                        >
                          <span className="xm-notice-icon mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg">
                            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                          <span className="xm-notice-copy min-w-0 flex-1">
                            <span className={`xm-notice-heading block text-[0.8125rem] leading-tight ${notification.isRead ? "font-medium" : "font-semibold"}`}>
                              {notification.title}
                            </span>
                            {notification.message && (
                              <span id={descriptionId} className="xm-notice-desc mt-0.5 line-clamp-2 block text-xs leading-relaxed">{notification.message}</span>
                            )}
                            <span className="xm-notice-meta mt-1 flex flex-wrap items-center gap-2 text-[0.75rem]">
                              {timeAgo(notification.createdAt, position === "header" ? workspace.language : "ar")}
                              {(priority === "urgent" || priority === "high") && <span className="xm-notice-priority rounded px-1.5 py-px text-[0.75rem] font-semibold">{priorityLabel}</span>}
                              {entry.source === "hr" && <span className="xm-notice-source rounded px-1.5 py-px text-[0.75rem] font-semibold">{text("موظفين", "Employees")}</span>}
                              {hasTarget && (
                                <span className="xm-notice-link flex items-center gap-0.5 text-[0.75rem] font-medium">
                                  {entry.source === "store" && <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />}
                                  {entry.source === "hr" ? text("التفاصيل", "Details") : text("عرض", "View")}
                                </span>
                              )}
                            </span>
                          </span>
                          {!notification.isRead && <span className="xm-notice-dot mt-2 h-2 w-2 shrink-0 rounded-full" aria-label={text("غير مقروء", "Unread")} />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </NotificationPanel>
        )}
      </AnimatePresence>

      <HRNotificationDetailDialog
        notification={selectedHr}
        onOpenChange={(next) => { if (!next) setSelectedHr(null); }}
        onReturnFocus={returnFocusToBell}
      />
    </div>
  );
}
