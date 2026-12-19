import { BRAND_LOGO_DARK_URL } from "@shared/brand";
import type { CSSProperties } from "react";
import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * Agent Dashboard
 * Shows agent's stats, recent activity, and quick actions
 */
import "@/styles/public-secondary.css";
import "@/styles/dark-fix-agent.css";
import { useState, useEffect, useMemo, useRef } from "react";
import { useLocation, useSearch } from "wouter";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { subscribeToSessionChanges } from "@/lib/sessionEvents";
import {
  DollarSign,
  Clock,
  CheckCircle,
  Plus,
  Users,
  LogOut,
  Key,
  TrendingUp,
  Wallet,
  RefreshCw,
  Bell,
  History,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { BrandLogo } from "@/components/branding/BrandLogo";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { LanguageChoice } from "@/components/LanguageChoice";
import { MIN_PASSWORD_LENGTH } from "@shared/passwordPolicy";
import { OperatorRenewals } from "@/components/renewals/OperatorRenewals";

/** Same comfortable root scale as the store and admin workspaces, applied only while this page is open. */
export const AGENT_SCALE_CLASS = "milon-agent-scale";

type AgentTab =
  | "dashboard"
  | "create"
  | "clients"
  | "commissions"
  | "settlements"
  | "notifications"
  | "password";
const agentTabs: {
  id: AgentTab;
  label: string;
  labelEn: string;
  icon: typeof TrendingUp;
}[] = [
  {
    id: "dashboard",
    label: "لوحة التحكم",
    labelEn: "Overview",
    icon: TrendingUp,
  },
  { id: "create", label: "متجر جديد", labelEn: "New store", icon: Plus },
  { id: "clients", label: "عملائي", labelEn: "My clients", icon: Users },
  {
    id: "commissions",
    label: "العمولات",
    labelEn: "Commissions",
    icon: Wallet,
  },
  {
    id: "settlements",
    label: "التسويات",
    labelEn: "Settlements",
    icon: History,
  },
  {
    id: "notifications",
    label: "الإشعارات",
    labelEn: "Notifications",
    icon: Bell,
  },
  { id: "password", label: "كلمة المرور", labelEn: "Password", icon: Key },
];

export default function AgentDashboard() {
  const [, setLocation] = useLocation();
  const search = useSearch();
  const linkedSection = new URLSearchParams(search).get("section");
  const activeTab: AgentTab = agentTabs.some(tab => tab.id === linkedSection) ? linkedSection as AgentTab : "dashboard";
  const [sessionRevision, setSessionRevision] = useState(0);
  const [signOutApproved, setSignOutApproved] = useState(false);
  const [formState, setFormState] = useState({ create: { dirty: false, pending: false }, password: { dirty: false, pending: false } });
  const [visitedForms, setVisitedForms] = useState({ create: false, password: false });
  const activeSection = useRef(activeTab);
  activeSection.current = activeTab;
  const setActiveTab = (tab: AgentTab) => {
    if (tab === activeTab) return;
    const url = new URL(window.location.href);
    url.searchParams.set("section", tab);
    setLocation(`${url.pathname}${url.search}${url.hash}`);
  };
  const { text, locale, isRtl, setLanguage } = useWorkspaceLanguage();

  useEffect(() => {
    document.documentElement.classList.add(AGENT_SCALE_CLASS);
    return () => document.documentElement.classList.remove(AGENT_SCALE_CLASS);
  }, []);

  // Check if agent is logged in (server enforces auth via HttpOnly cookie)
  useEffect(() => {
    const loggedIn =
      localStorage.getItem("agent-logged-in") ||
      localStorage.getItem("agent-token");
    if (!loggedIn) setLocation("/agent/login");
  }, [setLocation]);

  const { data: agentInfo, error: meError } = trpc.agent.me.useQuery(
    undefined,
    { retry: false }
  );

  const identityScope = agentInfo?.id && !meError ? JSON.stringify([agentInfo.id, agentInfo.username, sessionRevision]) : null;
  useEffect(() => subscribeToSessionChanges(() => setSessionRevision(value => value + 1)), []);
  useEffect(() => { setFormState({ create: { dirty: false, pending: false }, password: { dirty: false, pending: false } }); setVisitedForms({ create: false, password: false }); }, [identityScope]);
  useEffect(() => { if (identityScope && (activeTab === "create" || activeTab === "password")) setVisitedForms(value => ({ ...value, [activeTab]: true })); }, [activeTab, identityScope]);
  const currentIdentity = useRef(identityScope);
  currentIdentity.current = identityScope;
  const operationPending = formState.create.pending || formState.password.pending;
  useWorkspaceLeaveGuard(!signOutApproved && (formState.create.dirty || formState.password.dirty || operationPending), text("يوجد نموذج غير محفوظ أو طلب قيد التنفيذ. هل تريد المغادرة؟", "There is an unsaved form or a request in progress. Leave this workspace?"), operationPending);

  // Preserve the existing auth contract; network/auth classification belongs to its owner.
  useEffect(() => {
    if (meError) {
      localStorage.removeItem("agent-token");
      localStorage.removeItem("agent-logged-in");
      localStorage.removeItem("agent-info");
      setLocation("/agent/login");
    }
  }, [meError, setLocation]);

  const {
    data: dashboard,
    isLoading,
    isFetching,
    error: dashboardError,
    refetch,
  } = trpc.agent.dashboard.useQuery(undefined, { retry: false });
  const logoutMutation = trpc.agent.logout.useMutation({
    onSuccess: () => {
      localStorage.removeItem("agent-token");
      localStorage.removeItem("agent-logged-in");
      localStorage.removeItem("agent-info");
      toast.success(text("تم تسجيل الخروج", "Signed out"));
      setLocation("/agent/login");
    },
    onError: () => { setSignOutApproved(false); toast.error(text("تعذر تسجيل الخروج", "Unable to sign out")); },
  });
  const activeTabInfo =
    agentTabs.find(tab => tab.id === activeTab) || agentTabs[0];
  const activeTabLabel = text(activeTabInfo.label, activeTabInfo.labelEn);

  return (
    <div
      data-milon-page="AgentDashboard"
      style={{ "--xm-agent-signature": `url("${BRAND_LOGO_DARK_URL}")` } as CSSProperties}
      className="milon-v8-page"
      dir={isRtl ? "rtl" : "ltr"}
      lang={locale}
    >
      <CounterPage
        page="agent-dashboard"
        className="min-h-screen bg-[var(--milon-ground)] text-[var(--milon-ink)]"
      >
        <header className="sticky top-0 z-40 border-b border-[var(--milon-line)] bg-[var(--milon-header)] pt-[env(safe-area-inset-top)]">
          <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-3 px-4 py-2 md:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <BrandLogo
                variant="mark"
                alt={text(
                  "X-Milon - نظام إدارة شركات الموبايل",
                  "X-Milon - Mobile store management"
                )}
                className="h-11 w-11 shrink-0"
              />
              <div className="min-w-0">
                <p className="text-[14px] font-extrabold text-[var(--milon-muted)]">
                  {text("حساب الوكيل", "Agent account")}
                </p>
                <p
                  className="break-words text-[17px] font-extrabold text-[var(--milon-ink)]"
                  dir="auto"
                >
                  {agentInfo?.name || "..."}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <LanguageChoice locale={locale} onChange={setLanguage} className="h-11 rounded-md px-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground" label={text("لغة مساحة العمل", "Workspace language")} compact />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={text("الإشعارات", "Notifications")}
                aria-pressed={activeTab === "notifications"}
                aria-controls="agent-active-section"
                disabled={operationPending}
                onClick={() => setActiveTab("notifications")}
                className="counter-action-secondary relative size-11"
              >
                <Bell className="size-5" aria-hidden="true" />
                <NotificationBadge />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => { if (!operationPending && (!(formState.create.dirty || formState.password.dirty) || window.confirm(text("يوجد نموذج غير محفوظ. هل تريد الخروج؟", "There is an unsaved form. Sign out?")))) { setSignOutApproved(true); logoutMutation.mutate(); } }}
                disabled={logoutMutation.isPending || operationPending}
                aria-busy={logoutMutation.isPending}
                className="counter-action-secondary h-11 px-3 text-[var(--milon-danger)]"
              >
                <LogOut className="size-4" aria-hidden="true" />
                {logoutMutation.isPending
                  ? text("جارٍ الخروج…", "Signing out…")
                  : text("خروج", "Sign out")}
              </Button>
            </div>
          </div>
        </header>
        <main className="mx-auto min-w-0 max-w-7xl px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-6 md:py-6">
          <CounterPageHeader
            eyebrow={text("بوابة الوكلاء", "Agent portal")}
            icon={activeTabInfo.icon}
            title={activeTabLabel}
            subtitle={text(
              "إدارة العملاء والعمولات والتسويات من حساب الوكيل.",
              "Manage clients, commissions and settlements from your agent account."
            )}
          />
          {operationPending && <p role="status">{text("طلب قيد التنفيذ؛ انتظر نتيجة الخادم قبل الخروج أو إرسال طلب آخر.", "A request is in progress; wait for the server result before signing out or submitting another request.")}</p>}
          {logoutMutation.error && (
            <p
              role="alert"
              className="milon-v8-state mt-3 text-[var(--milon-danger)]"
            >
              {text(
                "تعذر تسجيل الخروج. لم تتغير الجلسة.",
                "Sign out failed. Your session has not changed."
              )}
            </p>
          )}
          <CounterToolbar
            className="milon-v8-toolbar mt-4"
            label={text("أقسام حساب الوكيل", "Agent account sections")}
          >
            {agentTabs.map(tab => {
              const TabIcon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <Button
                  key={tab.id}
                  id={`agent-section-${tab.id}`}
                  type="button"
                  variant={isActive ? "default" : "ghost"}
                  size="sm"
                  aria-pressed={isActive}
                  aria-controls="agent-active-section"
                  disabled={operationPending}
                  onClick={() => setActiveTab(tab.id)}
                  className={`h-11 shrink-0 px-3 ${isActive ? "counter-action-primary" : "counter-action-secondary"}`}
                >
                  <TabIcon className="size-4" aria-hidden="true" />
                  {text(tab.label, tab.labelEn)}
                </Button>
              );
            })}
          </CounterToolbar>
          <section
            id="agent-active-section"
            role="region"
            aria-labelledby={`agent-section-${activeTab}`}
            className="mt-4 min-w-0"
          >
            {activeTab === "dashboard" && <OperatorRenewals role="agent" />}
            {activeTab === "dashboard" && (
              <DashboardView
                dashboard={dashboard}
                isLoading={isLoading}
                isFetching={isFetching}
                error={dashboardError}
                refetch={refetch}
              />
            )}
            {identityScope && visitedForms.create && <div key={`create:${identityScope}`} hidden={activeTab !== "create"}>
              <CreateStoreView onStateChange={state => setFormState(value => ({ ...value, create: state }))} onSuccess={() => {
                if (currentIdentity.current !== identityScope) return;
                if (activeSection.current === "create") setActiveTab("clients");
                refetch();
              }} />
            </div>}
            {activeTab === "clients" && <ClientsView />}
            {activeTab === "commissions" && <CommissionsView />}
            {activeTab === "settlements" && <SettlementsView />}
            {activeTab === "notifications" && <NotificationsView />}
            {identityScope && visitedForms.password && <div key={`password:${identityScope}`} hidden={activeTab !== "password"}>
              <ChangePasswordView onStateChange={state => setFormState(value => ({ ...value, password: state }))} />
            </div>}
          </section>
        </main>
      </CounterPage>
    </div>
  );
}

// ==================== DASHBOARD VIEW ====================
function DashboardView({
  dashboard,
  isLoading,
  isFetching,
  error,
  refetch,
}: {
  dashboard: any;
  isLoading: boolean;
  isFetching: boolean;
  error: unknown;
  refetch: () => unknown;
}) {
  const { text, language, locale: dateLanguage } = useWorkspaceLanguage();
  const [isCopying, setIsCopying] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const currency = text("د.ع", "IQD");
  if (!dashboard) {
    if (isLoading) return <LoadingRows rows={4} />;
    return <ReadError onRetry={refetch} busy={isFetching} />;
  }
  const stats = [
    {
      title: text("عدد العملاء", "Clients"),
      value: dashboard?.totalClients || 0,
      icon: Users,
      iconClass: "text-[var(--milon-muted)]",
    },
    {
      title: text("العمولات المستحقة", "Pending commissions"),
      value: `${Number(dashboard?.pendingCommissions || 0).toLocaleString("en-US")} ${currency}`,
      icon: Clock,
      iconClass: "text-[var(--milon-warning)]",
    },
    {
      title: text("العمولات المستلمة", "Received commissions"),
      value: `${Number(dashboard?.settledCommissions || 0).toLocaleString("en-US")} ${currency}`,
      icon: CheckCircle,
      iconClass: "text-[var(--milon-success)]",
    },
    {
      title: text("إجمالي المبيعات", "Total sales"),
      value: `${Number(dashboard?.totalSalesAmount || 0).toLocaleString("en-US")} ${currency}`,
      icon: DollarSign,
      iconClass: "text-[var(--milon-muted)]",
    },
  ];
  return (
    <div className="space-y-4" aria-busy={isFetching}>
      <ReadNotice error={error} busy={isFetching} onRetry={refetch} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map(stat => (
          <section
            key={stat.title}
            className="milon-v8-panel min-w-0 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[16px] font-semibold text-[var(--milon-muted)]">
                  {stat.title}
                </p>
                <p className="counter-num milon-v8-number mt-2 break-words text-[26px] font-extrabold leading-tight text-[var(--milon-ink)]">
                  {stat.value}
                </p>
              </div>
              <div
                className={`flex size-11 shrink-0 items-center justify-center rounded-xl bg-[var(--milon-hover)] ${stat.iconClass}`}
              >
                <stat.icon className="size-5" aria-hidden="true" />
              </div>
            </div>
          </section>
        ))}
      </div>
      {dashboard?.referralCode && (
        <CounterPanel
          title={text("رابط الإحالة الخاص بك", "Your referral link")}
        >
          <div className="space-y-3">
            <p className="text-[16px] leading-7 text-[var(--milon-muted)]">
              {text(
                "شارك هذا الرابط مع العملاء للتسجيل تلقائياً باسمك.",
                "Share this link with clients to register under your referral."
              )}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <code
                className="counter-num min-w-0 flex-1 break-all rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] px-3 py-3 text-[16px] font-semibold text-[var(--milon-ink)]"
                dir="ltr"
              >
                {window.location.origin}/ref/{dashboard.referralCode}
              </code>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isCopying}
                aria-busy={isCopying}
                className="counter-action-secondary h-11 shrink-0 px-4"
                onClick={async () => {
                  if (isCopying) return;
                  setIsCopying(true);
                  setCopyError(false);
                  try {
                    await navigator.clipboard.writeText(
                      `${window.location.origin}/ref/${dashboard.referralCode}`
                    );
                    toast.success(text("تم نسخ الرابط!", "Link copied!"));
                  } catch {
                    setCopyError(true);
                    toast.error(
                      text(
                        "تعذر نسخ الرابط؛ يمكنك تحديده ونسخه يدويًا.",
                        "Unable to copy the link; select it and copy it manually."
                      )
                    );
                  } finally {
                    setIsCopying(false);
                  }
                }}
              >
                {isCopying
                  ? text("جارٍ النسخ…", "Copying…")
                  : text("نسخ الرابط", "Copy link")}
              </Button>
            </div>
            {copyError && (
              <p
                role="alert"
                className="text-[16px] text-[var(--milon-danger)]"
              >
                {text(
                  "تعذر نسخ الرابط؛ يمكنك تحديده ونسخه يدويًا.",
                  "Unable to copy the link; select it and copy it manually."
                )}
              </p>
            )}
            {dashboard.maxStores && (
              <p className="text-[16px] text-[var(--milon-muted)]">
                {text("الحد الأقصى للمتاجر:", "Store limit:")}{" "}
                <bdi className="counter-num font-bold">
                  {dashboard.totalClients} / {dashboard.maxStores}
                </bdi>
              </p>
            )}
          </div>
        </CounterPanel>
      )}
      <CounterPanel
        title={text("التزام التسليم للمالك", "Owner delivery obligation")}
      >
        <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-4 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <p className="text-[16px] font-bold text-[var(--milon-warning)]">
              {text(
                "المبلغ المطلوب تسليمه للمالك",
                "Amount to deliver to the owner"
              )}
            </p>
            <p className="counter-num milon-v8-number mt-2 break-words text-[28px] font-extrabold text-[var(--milon-ink)]">
              {Number(dashboard?.ownerPendingAmount || 0).toLocaleString(
                "en-US"
              )}{" "}
              {currency}
            </p>
          </div>
          <Wallet
            className="size-8 shrink-0 text-[var(--milon-warning)]"
            aria-hidden="true"
          />
        </div>
      </CounterPanel>
      <CounterPanel
        title={text("آخر العمليات", "Recent activity")}
        actions={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={
              isFetching
                ? text("جارٍ تحديث آخر العمليات", "Refreshing recent activity")
                : text("تحديث آخر العمليات", "Refresh recent activity")
            }
            disabled={isFetching}
            onClick={() => refetch()}
            className="counter-action-secondary size-11"
          >
            <RefreshCw className="size-4" aria-hidden="true" />
          </Button>
        }
      >
        {dashboard?.recentCommissions?.length > 0 ? (
          <div className="divide-y divide-[var(--milon-line)] rounded-xl border border-[var(--milon-line)]">
            {dashboard.recentCommissions.map((comm: any) => (
              <div
                key={comm.id}
                className="flex flex-col justify-between gap-3 px-4 py-3 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <p
                    className="break-words text-[16px] font-extrabold text-[var(--milon-ink)]"
                    dir="auto"
                  >
                    {comm.storeName}
                  </p>
                  <p className="mt-1 text-[16px] text-[var(--milon-muted)]">
                    {comm.type === "new_subscription"
                      ? text("اشتراك جديد", "New subscription")
                      : text("تجديد", "Renewal")}{" "}
                    •{" "}
                    <bdi>
                      {new Date(comm.createdAt).toLocaleDateString(
                        dateLanguage === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB"
                      )}
                    </bdi>
                  </p>
                </div>
                <div className="flex items-center justify-between gap-4 sm:block sm:text-end">
                  <p className="counter-num text-[17px] font-extrabold text-[var(--milon-ink)]">
                    +{Number(comm.commissionAmount).toLocaleString("en-US")}{" "}
                    {currency}
                  </p>
                  <CommissionStatus status={comm.status} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState message={text("لا توجد عمليات بعد", "No activity yet")} />
        )}
      </CounterPanel>
    </div>
  );
}

// ==================== CREATE STORE VIEW ====================
function CreateStoreView({ onSuccess, onStateChange }: { onSuccess: () => void; onStateChange: (state: { dirty: boolean; pending: boolean }) => void }) {
  const uiCopy = useDisplayCopy();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const { text, language } = useWorkspaceLanguage();
  const subscriptionQuoteInput = useMemo(
    () => ({ plan: "basic" as const, months: 12 }),
    []
  );
  const { data: subscriptionQuote, isLoading: isSubscriptionQuoteLoading } =
    trpc.agent.subscriptionQuote.useQuery(subscriptionQuoteInput, {
      retry: false,
    });
  const [form, setForm] = useState({
    storeName: "",
    ownerName: "",
    phone: "",
    city: "",
    plan: "basic" as const,
    username: "",
    password: "",
  });
  const createMutation = trpc.agent.createStore.useMutation({
    onSuccess: data => {
      if (!mounted.current) return;
      toast.success(
        text(
          uiCopy`تم إنشاء متجر "${data.storeName}" بنجاح`,
          `Store "${data.storeName}" created successfully`
        )
      );
      toast.info(
        text(
          uiCopy`عمولتك: ${data.commissionAmount.toLocaleString("en-US")} د.ع`,
          `Your commission: ${data.commissionAmount.toLocaleString("en-US")} IQD`
        )
      );
      setForm({
        storeName: "",
        ownerName: "",
        phone: "",
        city: "",
        plan: "basic",
        username: "",
        password: "",
      });
      onSuccess();
    },
    onError: error =>
      mounted.current && toast.error(
        error.message || text("فشل إنشاء المتجر", "Store creation failed")
      ),
  });
  const dirty = !!(form.storeName || form.ownerName || form.phone || form.city || form.username || form.password);
  useEffect(() => { onStateChange({ dirty, pending: createMutation.isPending }); }, [dirty, createMutation.isPending]);
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (createMutation.isPending) return;
    if (
      !form.storeName ||
      !form.ownerName ||
      !form.phone ||
      !form.username ||
      !form.password
    ) {
      toast.error(
        text(
          "يرجى ملء جميع الحقول المطلوبة",
          "Please fill in all required fields"
        )
      );
      return;
    }
    createMutation.mutate(form);
  };
  return (
    <CounterPanel
      title={
        <span className="flex items-center gap-2">
          <Plus
            className="size-5 text-[var(--milon-action)]"
            aria-hidden="true"
          />
          {text("إنشاء متجر جديد", "Create a new store")}
        </span>
      }
      className="milon-v8-panel mx-auto max-w-3xl"
    >
      <form
        onSubmit={handleSubmit}
        className="space-y-5"
        aria-busy={createMutation.isPending}
      >
        <fieldset className="space-y-3" disabled={createMutation.isPending}>
          <legend className="milon-v8-section-title mb-3 text-[18px] font-extrabold text-[var(--milon-ink)]">
            {text("بيانات العميل والمتجر", "Client and store details")}
          </legend>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <FormField label={text("اسم المتجر *", "Store name *")}>
              <Input
                id="agent-store-name"
                aria-required="true"
                value={form.storeName}
                onChange={e => setForm({ ...form, storeName: e.target.value })}
                placeholder={text("مثال: متجر النور", "Example: Al Noor Store")}
                autoComplete="organization"
                dir="auto"
              />
            </FormField>
            <FormField label={text("اسم المالك *", "Owner name *")}>
              <Input
                id="agent-owner-name"
                aria-required="true"
                value={form.ownerName}
                onChange={e => setForm({ ...form, ownerName: e.target.value })}
                placeholder={text("الاسم الكامل", "Full name")}
                autoComplete="name"
                dir="auto"
              />
            </FormField>
            <FormField label={text("رقم الهاتف *", "Phone number *")}>
              <Input
                id="agent-store-phone"
                aria-required="true"
                value={form.phone}
                onChange={e => setForm({ ...form, phone: e.target.value })}
                placeholder="07xxxxxxxxx"
                dir="ltr"
                type="tel"
                autoComplete="tel"
              />
            </FormField>
            <FormField label={text("المدينة", "City")}>
              <Input
                id="agent-store-city"
                value={form.city}
                onChange={e => setForm({ ...form, city: e.target.value })}
                placeholder={text("بغداد، البصرة...", "Baghdad, Basra…")}
                autoComplete="address-level2"
                dir="auto"
              />
            </FormField>
          </div>
        </fieldset>
        <fieldset
          className="border-t border-[var(--milon-line)] pt-5"
          disabled={createMutation.isPending}
        >
          <legend className="milon-v8-section-title mb-3 text-[18px] font-extrabold text-[var(--milon-ink)]">
            {text("بيانات الدخول للعميل", "Client sign-in details")}
          </legend>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <FormField label={text("اسم المستخدم *", "Username *")}>
              <Input
                id="agent-store-username"
                aria-required="true"
                value={form.username}
                onChange={e => setForm({ ...form, username: e.target.value })}
                placeholder="username"
                dir="ltr"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
              />
            </FormField>
            <FormField label={text("كلمة المرور *", "Password *")}>
              <Input
                id="agent-store-password"
                type="password"
                autoComplete="new-password"
                aria-required="true"
                value={form.password}
                onChange={e => setForm({ ...form, password: e.target.value })}
                placeholder={text("كلمة مرور قوية", "Strong password")}
                dir="ltr"
              />
            </FormField>
          </div>
        </fieldset>
        <fieldset className="border-t border-[var(--milon-line)] pt-5">
          <legend className="milon-v8-section-title mb-3 text-[18px] font-extrabold text-[var(--milon-ink)]">
            {text("تفاصيل البيع", "Sale details")}
          </legend>
          <div className="rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] p-4">
            <p
              className="text-[16px] font-extrabold text-[var(--milon-ink)]"
              lang={subscriptionQuote?.nameAr ? "ar" : language}
              dir={subscriptionQuote?.nameAr ? "rtl" : undefined}
            >
              {subscriptionQuote?.nameAr ||
                text("الخطة الأساسية السنوية", "Annual basic plan")}
            </p>
            <p className="counter-num mt-2 break-words text-[26px] font-extrabold text-[var(--milon-ink)]">
              {isSubscriptionQuoteLoading
                ? text("جارِ احتساب السعر…", "Calculating price…")
                : subscriptionQuote
                  ? `${subscriptionQuote.amountIQD.toLocaleString("en-US")} ${text("د.ع", "IQD")}`
                  : text(
                      "الخطة غير متاحة حالياً",
                      "Plan currently unavailable"
                    )}
            </p>
            <p className="mt-2 text-[16px] leading-7 text-[var(--milon-muted)]">
              {text(
                "السعر والحدود يحتسبها النظام خادمياً ولا يمكن تعديلها من حساب الوكيل.",
                "Price and limits are calculated by the server and cannot be edited from an agent account."
              )}
              {subscriptionQuote
                ? text(
                    uiCopy` يشمل ${subscriptionQuote.maxUsers} مستخدمين و${subscriptionQuote.maxProducts.toLocaleString("en-US")} منتج.`,
                    ` Includes ${subscriptionQuote.maxUsers} users and ${subscriptionQuote.maxProducts.toLocaleString("en-US")} products.`
                  )
                : ""}
            </p>
          </div>
        </fieldset>
        {createMutation.error && (
          <p
            role="alert"
            dir="auto"
            className="milon-v8-state text-[16px] text-[var(--milon-danger)]"
          >
            {createMutation.error.message ||
              text(
                "فشل إنشاء المتجر. بيانات النموذج محفوظة هنا.",
                "Store creation failed. Your form remains here."
              )}
          </p>
        )}
        <Button
          type="submit"
          disabled={createMutation.isPending || !subscriptionQuote}
          className="counter-action-primary h-12 w-full font-extrabold"
        >
          {createMutation.isPending
            ? text("جاري الإنشاء...", "Creating…")
            : text(
                "إنشاء المتجر وتسجيل العمولة",
                "Create store and record commission"
              )}
        </Button>
      </form>
    </CounterPanel>
  );
}

// ==================== CLIENTS VIEW ====================
function ClientsView() {
  const { text, language, locale: dateLanguage } = useWorkspaceLanguage();
  const {
    data: clients,
    isLoading,
    isFetching,
    error,
    refetch,
  } = trpc.agent.clients.useQuery();
  const currency = text("د.ع", "IQD");
  return (
    <CounterPanel
      title={`${text("عملائي", "My clients")}${clients ? ` (${clients.length})` : ""}`}
    >
      {clients && (
        <ReadNotice error={error} busy={isFetching} onRetry={refetch} />
      )}
      {isLoading && !clients ? (
        <LoadingRows rows={3} />
      ) : !clients && error ? (
        <ReadError onRetry={refetch} busy={isFetching} />
      ) : !clients?.length ? (
        <EmptyState
          icon={Users}
          message={text("لا يوجد عملاء بعد", "No clients yet")}
          detail={text(
            "أنشئ متجراً جديداً لبدء كسب العمولات",
            "Create a new store to start earning commissions"
          )}
        />
      ) : (
        <TableScroll label={text("جدول العملاء", "Clients table")}>
          <table data-slot="table" className="w-full min-w-[760px] text-start">
            <caption className="sr-only">
              {text(
                "عملاء حساب الوكيل وحالة الاشتراك والمبالغ بالدينار العراقي",
                "Agent clients, subscription status and amounts in IQD"
              )}
            </caption>
            <thead>
              <tr>
                <th
                  scope="col"
                  data-slot="table-head"
                  className="px-4 text-start"
                >
                  {text("المتجر والاتصال", "Store and contact")}
                </th>
                <th
                  scope="col"
                  data-slot="table-head"
                  className="px-4 text-start"
                >
                  {text("حالة الاشتراك", "Subscription status")}
                </th>
                <th
                  scope="col"
                  data-slot="table-head"
                  className="px-4 text-start"
                >
                  {text("انتهاء الاشتراك", "Subscription expiry")}
                </th>
                <th
                  scope="col"
                  data-slot="table-head"
                  className="px-4 text-end"
                >
                  {text("إجمالي المدفوع", "Total paid")} ({currency})
                </th>
                <th
                  scope="col"
                  data-slot="table-head"
                  className="px-4 text-end"
                >
                  {text("العمولة", "Commission")} ({currency})
                </th>
              </tr>
            </thead>
            <tbody>
              {clients.map((client: any) => (
                <tr
                  key={client.storeId}
                  className="border-b border-[var(--milon-line)] last:border-0"
                >
                  <td data-slot="table-cell" className="px-4 align-top">
                    <p
                      className="break-words font-extrabold text-[var(--milon-ink)]"
                      dir="auto"
                    >
                      {client.storeName}
                    </p>
                    <p className="mt-1 text-[16px] text-[var(--milon-muted)]">
                      {client.city && (
                        <>
                          <bdi>{client.city}</bdi> •{" "}
                        </>
                      )}
                      <bdi dir="ltr">{client.phone}</bdi>
                    </p>
                  </td>
                  <td data-slot="table-cell" className="px-4 align-top">
                    <span
                      className={`counter-status ${client.subscriptionStatus === "active" ? "milon-v8-status--success" : "milon-v8-status--danger"}`}
                    >
                      {client.subscriptionStatus === "active"
                        ? text("نشط", "Active")
                        : text("منتهي", "Expired")}
                    </span>
                  </td>
                  <td
                    data-slot="table-cell"
                    className="counter-num px-4 align-top text-[var(--milon-muted)]"
                  >
                    {client.subscriptionEndDate
                      ? new Date(client.subscriptionEndDate).toLocaleDateString(
                          dateLanguage === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB"
                        )
                      : "-"}
                  </td>
                  <td
                    data-slot="table-cell"
                    className="counter-num px-4 text-end align-top font-bold text-[var(--milon-ink)]"
                  >
                    {client.totalPaid.toLocaleString("en-US")} {currency}
                  </td>
                  <td
                    data-slot="table-cell"
                    className="counter-num px-4 text-end align-top font-extrabold text-[var(--milon-ink)]"
                  >
                    {client.totalCommission.toLocaleString("en-US")} {currency}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </CounterPanel>
  );
}

// ==================== COMMISSIONS VIEW ====================
function CommissionsView() {
  const { text, language, locale: dateLanguage } = useWorkspaceLanguage();
  const [filter, setFilter] = useState<"all" | "pending" | "settled">("all");
  const {
    data: commissions,
    isLoading,
    isFetching,
    error,
    refetch,
  } = trpc.agent.commissions.useQuery({ status: filter });
  const totalPending =
    commissions
      ?.filter((c: any) => c.status === "pending")
      .reduce((sum: number, c: any) => sum + Number(c.commissionAmount), 0) ||
    0;
  const totalSettled =
    commissions
      ?.filter((c: any) => c.status === "settled")
      .reduce((sum: number, c: any) => sum + Number(c.commissionAmount), 0) ||
    0;
  const currency = text("د.ع", "IQD");
  return (
    <div className="space-y-4">
      <CounterToolbar label={text("تصفية العمولات", "Filter commissions")}>
        {[
          { id: "all" as const, label: text("الكل", "All") },
          { id: "pending" as const, label: text("معلّقة", "Pending") },
          { id: "settled" as const, label: text("مستلمة", "Received") },
        ].map(f => (
          <Button
            key={f.id}
            type="button"
            variant={filter === f.id ? "default" : "outline"}
            size="sm"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={`h-11 px-4 ${filter === f.id ? "counter-action-primary" : "counter-action-secondary"}`}
          >
            {f.label}
          </Button>
        ))}
      </CounterToolbar>
      {commissions && (
        <ReadNotice error={error} busy={isFetching} onRetry={refetch} />
      )}
      {commissions && (
        <>
          <p className="text-[16px] font-semibold text-[var(--milon-muted)]">
            {text(
              "ملخص نتائج التصفية المعروضة",
              "Summary of displayed filter results"
            )}
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <section className="milon-v8-panel rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-4">
              <p className="text-[16px] font-bold text-[var(--milon-warning)]">
                {text("معلّقة", "Pending")}
              </p>
              <p className="counter-num milon-v8-number mt-2 break-words text-[26px] font-extrabold text-[var(--milon-ink)]">
                {totalPending.toLocaleString("en-US")} {currency}
              </p>
            </section>
            <section className="milon-v8-panel rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-4">
              <p className="text-[16px] font-bold text-[var(--milon-success)]">
                {text("مستلمة", "Received")}
              </p>
              <p className="counter-num milon-v8-number mt-2 break-words text-[26px] font-extrabold text-[var(--milon-ink)]">
                {totalSettled.toLocaleString("en-US")} {currency}
              </p>
            </section>
          </div>
        </>
      )}
      <CounterPanel title={text("سجل العمولات", "Commission history")}>
        {isLoading && !commissions ? (
          <LoadingRows rows={3} />
        ) : !commissions && error ? (
          <ReadError onRetry={refetch} busy={isFetching} />
        ) : commissions?.length ? (
          <TableScroll label={text("جدول العمولات", "Commissions table")}>
            <table
              data-slot="table"
              className="w-full min-w-[680px] text-start"
            >
              <caption className="sr-only">
                {text(
                  "العمولات وفق التصفية المختارة، المبالغ بالدينار العراقي",
                  "Commissions for the selected filter, amounts in IQD"
                )}
              </caption>
              <thead>
                <tr>
                  <th
                    scope="col"
                    data-slot="table-head"
                    className="px-4 text-start"
                  >
                    {text("المتجر", "Store")}
                  </th>
                  <th
                    scope="col"
                    data-slot="table-head"
                    className="px-4 text-start"
                  >
                    {text(
                      "العملية والتاريخ والحالة",
                      "Activity, date and status"
                    )}
                  </th>
                  <th
                    scope="col"
                    data-slot="table-head"
                    className="px-4 text-end"
                  >
                    {text("العمولة", "Commission")} ({currency})
                  </th>
                  <th
                    scope="col"
                    data-slot="table-head"
                    className="px-4 text-end"
                  >
                    {text("قيمة البيع", "Sale amount")} ({currency})
                  </th>
                </tr>
              </thead>
              <tbody>
                {commissions.map((comm: any) => (
                  <tr
                    key={comm.id}
                    className="border-b border-[var(--milon-line)] last:border-0"
                  >
                    <td
                      data-slot="table-cell"
                      className="px-4 font-extrabold text-[var(--milon-ink)]"
                      dir="auto"
                    >
                      {comm.storeName}
                    </td>
                    <td data-slot="table-cell" className="px-4">
                      <p className="text-[16px] text-[var(--milon-ink)]">
                        {comm.type === "new_subscription"
                          ? text("اشتراك جديد", "New subscription")
                          : text("تجديد", "Renewal")}
                      </p>
                      <p className="counter-num mt-1 text-[16px] text-[var(--milon-muted)]">
                        {new Date(comm.createdAt).toLocaleDateString(
                          dateLanguage === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB"
                        )}
                      </p>
                      <CommissionStatus status={comm.status} />
                    </td>
                    <td
                      data-slot="table-cell"
                      className="counter-num px-4 text-end font-extrabold text-[var(--milon-ink)]"
                    >
                      +{Number(comm.commissionAmount).toLocaleString("en-US")}{" "}
                      {currency}
                    </td>
                    <td
                      data-slot="table-cell"
                      className="counter-num px-4 text-end text-[var(--milon-ink)]"
                    >
                      {Number(comm.saleAmount).toLocaleString("en-US")}{" "}
                      {currency}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        ) : (
          <EmptyState
            message={text(
              "لا توجد عمولات ضمن هذه التصفية",
              "No commissions for this filter"
            )}
          />
        )}
      </CounterPanel>
    </div>
  );
}

// ==================== CHANGE PASSWORD VIEW ====================
function ChangePasswordView({ onStateChange }: { onStateChange: (state: { dirty: boolean; pending: boolean }) => void }) {
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const { text } = useWorkspaceLanguage();
  const [form, setForm] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const changeMutation = trpc.agent.changePassword.useMutation({
    onSuccess: () => {
      if (!mounted.current) return;
      toast.success(
        text("تم تغيير كلمة المرور بنجاح", "Password changed successfully")
      );
      setForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
    },
    onError: error =>
      mounted.current && toast.error(
        error.message || text("فشل تغيير كلمة المرور", "Password change failed")
      ),
  });
  const dirty = !!(form.currentPassword || form.newPassword || form.confirmPassword);
  useEffect(() => { onStateChange({ dirty, pending: changeMutation.isPending }); }, [dirty, changeMutation.isPending]);
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (changeMutation.isPending) return;
    if (form.newPassword !== form.confirmPassword) {
      toast.error(
        text("كلمة المرور الجديدة غير متطابقة", "New passwords do not match")
      );
      return;
    }
    if (form.newPassword.length < MIN_PASSWORD_LENGTH) {
      toast.error(
        text(
          "كلمة المرور يجب أن تكون 8 أحرف على الأقل",
          "Password must contain at least 8 characters"
        )
      );
      return;
    }
    changeMutation.mutate({
      currentPassword: form.currentPassword,
      newPassword: form.newPassword,
    });
  };
  return (
    <CounterPanel
      title={
        <span className="flex items-center gap-2">
          <Key
            className="size-5 text-[var(--milon-action)]"
            aria-hidden="true"
          />
          {text("تغيير كلمة المرور", "Change password")}
        </span>
      }
      className="mx-auto max-w-xl"
    >
      <form
        onSubmit={handleSubmit}
        className="space-y-4"
        aria-busy={changeMutation.isPending}
      >
        <FormField label={text("كلمة المرور الحالية", "Current password")}>
          <Input
            type="password"
            autoComplete="current-password"
            disabled={changeMutation.isPending}
            value={form.currentPassword}
            onChange={e =>
              setForm({ ...form, currentPassword: e.target.value })
            }
            dir="ltr"
          />
        </FormField>
        <FormField label={text("كلمة المرور الجديدة", "New password")}>
          <Input
            type="password"
            autoComplete="new-password"
            disabled={changeMutation.isPending}
            value={form.newPassword}
            onChange={e => setForm({ ...form, newPassword: e.target.value })}
            dir="ltr"
          />
        </FormField>
        <FormField
          label={text("تأكيد كلمة المرور الجديدة", "Confirm new password")}
        >
          <Input
            type="password"
            autoComplete="new-password"
            disabled={changeMutation.isPending}
            value={form.confirmPassword}
            onChange={e =>
              setForm({ ...form, confirmPassword: e.target.value })
            }
            dir="ltr"
          />
        </FormField>
        {changeMutation.error && (
          <p
            role="alert"
            dir="auto"
            className="milon-v8-state text-[16px] text-[var(--milon-danger)]"
          >
            {changeMutation.error.message ||
              text("فشل تغيير كلمة المرور", "Password change failed")}
          </p>
        )}
        <Button
          type="submit"
          disabled={changeMutation.isPending}
          className="counter-action-primary h-12 w-full font-extrabold"
        >
          {changeMutation.isPending
            ? text("جاري التغيير...", "Changing…")
            : text("تغيير كلمة المرور", "Change password")}
        </Button>
      </form>
    </CounterPanel>
  );
}

// ==================== NOTIFICATION BADGE ====================
function NotificationBadge() {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const { data } = trpc.agent.getNotifications.useQuery(undefined, {
    retry: false,
  });
  if (!data?.unreadCount) return null;
  return (
    <span
      className="absolute -end-1 -top-1 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-[var(--milon-danger)] px-1 text-[12px] font-extrabold leading-5 text-white"
      aria-label={text(
        uiCopy`${data.unreadCount} إشعارات غير مقروءة`,
        `${data.unreadCount} unread notifications`
      )}
    >
      {data.unreadCount > 9 ? "9+" : data.unreadCount}
    </span>
  );
}

// ==================== SETTLEMENTS VIEW ====================
function SettlementsView() {
  const { text, language, locale: dateLanguage } = useWorkspaceLanguage();
  const { data, isLoading, isFetching, error, refetch } =
    trpc.agent.settlementHistory.useQuery(undefined, { retry: false });
  if (!data) {
    if (isLoading) return <LoadingRows rows={3} />;
    if (error) return <ReadError onRetry={refetch} busy={isFetching} />;
  }
  const settlements = data?.settlements || [];
  const currency = text("د.ع", "IQD");
  if (settlements.length === 0)
    return (
      <CounterPanel title={text("سجل التسويات", "Settlement history")}>
        <ReadNotice error={error} busy={isFetching} onRetry={refetch} />
        <EmptyState
          icon={History}
          message={text("لا توجد تسويات بعد", "No settlements yet")}
          detail={text(
            "ستظهر هنا سجل التسويات عند تسوية عمولاتك",
            "Your settlement history will appear here when commissions are settled"
          )}
        />
      </CounterPanel>
    );
  // Preserve the original ownerAmount aggregation; label its scope explicitly.
  const totalSettled = settlements.reduce(
    (sum, s) => sum + parseFloat(s.ownerAmount || "0"),
    0
  );
  return (
    <div className="space-y-4">
      <ReadNotice error={error} busy={isFetching} onRetry={refetch} />
      <CounterPanel title={text("ملخص التسويات", "Settlement summary")}>
        <div className="counter-summary justify-between">
          <div className="min-w-0">
            <p className="text-[16px] font-bold text-[var(--milon-muted)]">
              {text(
                "إجمالي المبالغ المسوّاة للمالك في السجل",
                "Total settled owner amounts in this history"
              )}
            </p>
            <p className="counter-num milon-v8-number mt-1 break-words text-[28px] font-extrabold text-[var(--milon-ink)]">
              {totalSettled.toLocaleString("en-US")} {currency}
            </p>
          </div>
          <CheckCircle
            className="size-8 shrink-0 text-[var(--milon-success)]"
            aria-hidden="true"
          />
        </div>
      </CounterPanel>
      <CounterPanel
        title={
          <span className="flex items-center gap-2">
            <History
              className="size-5 text-[var(--milon-action)]"
              aria-hidden="true"
            />
            {text("سجل التسويات", "Settlement history")} ({settlements.length})
          </span>
        }
      >
        <TableScroll label={text("جدول التسويات", "Settlements table")}>
          <table data-slot="table" className="w-full min-w-[980px] text-start">
            <caption className="sr-only">
              {text(
                "سجل التسويات مع حصة الوكيل والمالك والملاحظات، المبالغ بالدينار العراقي",
                "Settlement history with agent and owner shares and notes, amounts in IQD"
              )}
            </caption>
            <thead>
              <tr>
                <th
                  scope="col"
                  data-slot="table-head"
                  className="px-4 text-start"
                >
                  {text("العملية والمتجر", "Activity and store")}
                </th>
                <th
                  scope="col"
                  data-slot="table-head"
                  className="px-4 text-end"
                >
                  {text("المبلغ الكلي", "Total amount")} ({currency})
                </th>
                <th
                  scope="col"
                  data-slot="table-head"
                  className="px-4 text-end"
                >
                  {text("حصتك", "Your share")} ({currency})
                </th>
                <th
                  scope="col"
                  data-slot="table-head"
                  className="px-4 text-end"
                >
                  {text("للمالك", "Owner share")} ({currency})
                </th>
                <th
                  scope="col"
                  data-slot="table-head"
                  className="px-4 text-start"
                >
                  {text("ملاحظات", "Notes")}
                </th>
                <th
                  scope="col"
                  data-slot="table-head"
                  className="px-4 text-end"
                >
                  {text("تاريخ التسوية", "Settlement date")}
                </th>
              </tr>
            </thead>
            <tbody>
              {settlements.map(settlement => (
                <tr
                  key={settlement.id}
                  className="border-b border-[var(--milon-line)] last:border-0"
                >
                  <td data-slot="table-cell" className="px-4 align-top">
                    <span className="counter-status milon-v8-status--neutral">
                      {settlement.type === "renewal"
                        ? text("تجديد", "Renewal")
                        : text("اشتراك جديد", "New subscription")}
                    </span>
                    <p
                      className="mt-2 break-words font-extrabold text-[var(--milon-ink)]"
                      dir="auto"
                    >
                      {settlement.storeName}
                    </p>
                  </td>
                  <td
                    data-slot="table-cell"
                    className="counter-num px-4 text-end align-top font-bold text-[var(--milon-ink)]"
                  >
                    {parseFloat(settlement.saleAmount).toLocaleString("en-US")}{" "}
                    {currency}
                  </td>
                  <td
                    data-slot="table-cell"
                    className="counter-num px-4 text-end align-top font-extrabold text-[var(--milon-ink)]"
                  >
                    {parseFloat(settlement.commissionAmount).toLocaleString(
                      "en-US"
                    )}{" "}
                    {currency}
                  </td>
                  <td
                    data-slot="table-cell"
                    className="counter-num px-4 text-end align-top font-bold text-[var(--milon-ink)]"
                  >
                    {parseFloat(settlement.ownerAmount).toLocaleString("en-US")}{" "}
                    {currency}
                  </td>
                  <td
                    data-slot="table-cell"
                    className="max-w-[22rem] whitespace-normal break-words px-4 align-top text-[16px] leading-7 text-[var(--milon-muted)]"
                    dir="auto"
                  >
                    {settlement.settlementNotes || "-"}
                  </td>
                  <td
                    data-slot="table-cell"
                    className="counter-num px-4 text-end align-top font-semibold text-[var(--milon-ink)]"
                  >
                    {settlement.settledAt
                      ? new Date(settlement.settledAt).toLocaleDateString(
                          dateLanguage === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB"
                        )
                      : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </CounterPanel>
    </div>
  );
}

// ==================== NOTIFICATIONS VIEW ====================
function NotificationsView() {
  const uiCopy = useDisplayCopy();
  const { text, language, locale: dateLanguage } = useWorkspaceLanguage();
  const { data, isLoading, isFetching, error, refetch } =
    trpc.agent.getNotifications.useQuery(undefined, { retry: false });
  const markReadMutation = trpc.agent.markNotificationRead.useMutation({
    onSuccess: () => refetch(),
    onError: () =>
      toast.error(
        text("تعذر تحديد الإشعار كمقروء", "Unable to mark notification as read")
      ),
  });
  const markAllReadMutation = trpc.agent.markAllNotificationsRead.useMutation({
    onSuccess: () => {
      refetch();
      toast.success(
        text(
          "تم تحديد جميع الإشعارات كمقروءة",
          "All notifications marked as read"
        )
      );
    },
    onError: () =>
      toast.error(
        text(
          "تعذر تحديد الإشعارات كمقروءة",
          "Unable to mark notifications as read"
        )
      ),
  });
  const notifications = data?.notifications || [];
  const unreadCount = data?.unreadCount || 0;
  const marking = markReadMutation.isPending || markAllReadMutation.isPending;
  const getNotificationIcon = (type: string) => {
    switch (type) {
      case "commission_settled":
        return (
          <CheckCircle
            className="size-5 text-[var(--milon-success)]"
            aria-hidden="true"
          />
        );
      case "trial_converted":
        return (
          <TrendingUp
            className="size-5 text-[var(--milon-action)]"
            aria-hidden="true"
          />
        );
      case "referral_registered":
        return (
          <Users
            className="size-5 text-[var(--milon-warning)]"
            aria-hidden="true"
          />
        );
      default:
        return (
          <Bell
            className="size-5 text-[var(--milon-muted)]"
            aria-hidden="true"
          />
        );
    }
  };
  return (
    <CounterPanel
      title={
        <span className="flex flex-wrap items-center gap-2">
          <Bell
            className="size-5 text-[var(--milon-action)]"
            aria-hidden="true"
          />
          {text("الإشعارات", "Notifications")}{" "}
          {unreadCount > 0 && (
            <span className="counter-status milon-v8-status--warning">
              {unreadCount} {text("جديد", "new")}
            </span>
          )}
        </span>
      }
      actions={
        unreadCount > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => markAllReadMutation.mutate()}
            disabled={marking}
            aria-busy={markAllReadMutation.isPending}
            className="counter-action-secondary min-h-11 whitespace-normal px-3"
          >
            {markAllReadMutation.isPending
              ? text("جارٍ التحديد…", "Marking…")
              : text("تحديد الكل كمقروء", "Mark all as read")}
          </Button>
        ) : undefined
      }
    >
      {data && <ReadNotice error={error} busy={isFetching} onRetry={refetch} />}
      {(markReadMutation.error || markAllReadMutation.error) && (
        <p
          role="alert"
          className="milon-v8-state mb-3 text-[16px] text-[var(--milon-danger)]"
        >
          {text(
            "تعذر تحديث حالة القراءة. لم يؤكد الخادم التغيير.",
            "Unable to update read status. The server has not confirmed the change."
          )}
        </p>
      )}
      {isLoading && !data ? (
        <LoadingRows rows={3} />
      ) : !data && error ? (
        <ReadError onRetry={refetch} busy={isFetching} />
      ) : !notifications.length ? (
        <EmptyState
          icon={Bell}
          message={text("لا توجد إشعارات", "No notifications")}
          detail={text(
            "ستظهر هنا الإشعارات عند تسوية عمولاتك أو تحويل تجربة مجانية",
            "Notifications appear here when commissions are settled or a free trial converts"
          )}
        />
      ) : (
        <div className="space-y-3">
          {notifications.map(notification => (
            <article
              key={notification.id}
              className="milon-v8-panel rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-4"
            >
              <div className="flex items-start gap-3">
                <div className="mt-0.5 shrink-0">
                  {getNotificationIcon(notification.type)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3
                      className="break-words text-[16px] font-extrabold text-[var(--milon-ink)]"
                      dir="auto"
                    >
                      {notification.title}
                    </h3>
                    <span
                      className={`counter-status ${notification.isRead ? "milon-v8-status--neutral" : "milon-v8-status--warning"}`}
                    >
                      {notification.isRead
                        ? text("مقروء", "Read")
                        : text("غير مقروء", "Unread")}
                    </span>
                  </div>
                  <p
                    className="mt-1 break-words text-[16px] leading-7 text-[var(--milon-ink)]"
                    dir="auto"
                  >
                    {notification.message}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    {notification.amount && (
                      <span className="counter-status milon-v8-status--neutral">
                        <bdi className="counter-num">
                          {parseFloat(notification.amount).toLocaleString(
                            "en-US"
                          )}{" "}
                          {text("د.ع", "IQD")}
                        </bdi>
                      </span>
                    )}
                    <bdi className="counter-num text-[16px] text-[var(--milon-muted)]">
                      {new Date(notification.createdAt).toLocaleDateString(
                        dateLanguage === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB",
                        {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        }
                      )}
                    </bdi>
                    {!notification.isRead && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={text(
                          uiCopy`تحديد الإشعار «${notification.title}» كمقروء`,
                          `Mark notification “${notification.title}” as read`
                        )}
                        disabled={marking}
                        aria-busy={
                          markReadMutation.isPending &&
                          markReadMutation.variables?.notificationId ===
                            notification.id
                        }
                        onClick={() =>
                          markReadMutation.mutate({
                            notificationId: notification.id,
                          })
                        }
                        className="counter-action-secondary min-h-11 whitespace-normal px-3"
                      >
                        {markReadMutation.isPending &&
                        markReadMutation.variables?.notificationId ===
                          notification.id
                          ? text("جارٍ التحديد…", "Marking…")
                          : text("تحديد كمقروء", "Mark as read")}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </CounterPanel>
  );
}

function CommissionStatus({ status }: { status: string }) {
  const { text } = useWorkspaceLanguage();
  return (
    <span
      className={`counter-status mt-1 ${status === "settled" ? "milon-v8-status--success" : "milon-v8-status--warning"}`}
    >
      {status === "settled"
        ? text("تم التسوية", "Settled")
        : text("معلّق", "Pending")}
    </span>
  );
}

function TableScroll({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const { text } = useWorkspaceLanguage();
  return (
    <>
      <p className="mb-2 text-[16px] text-[var(--milon-muted)]">
        {text(
          "يمكن تمرير الجدول أفقيًا لقراءة بقية الأعمدة.",
          "Scroll the table horizontally to read additional columns."
        )}
      </p>
      <div
        className="counter-table-wrap milon-v8-scroll min-w-0 max-w-full overflow-x-auto rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]"
        role="region"
        aria-label={label}
        tabIndex={0}
      >
        {children}
      </div>
    </>
  );
}

function FormField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block text-[16px] font-bold text-[var(--milon-ink)]">
      <span className="mb-2 block">{label}</span>
      {children}
    </label>
  );
}

function ReadError({
  onRetry,
  busy,
}: {
  onRetry: () => unknown;
  busy?: boolean;
}) {
  const { text } = useWorkspaceLanguage();
  return (
    <div className="milon-v8-state space-y-3 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-4">
      <p role="alert" className="text-[16px] text-[var(--milon-danger)]">
        {text(
          "تعذر تحميل البيانات؛ لا تعني هذه الحالة أن الرصيد صفر أو أن السجل فارغ.",
          "Unable to load data; this does not mean a zero balance or an empty history."
        )}
      </p>
      <Button
        type="button"
        variant="outline"
        disabled={busy}
        onClick={() => onRetry()}
        className="counter-action-secondary h-11 px-4"
      >
        {busy
          ? text("جارٍ التحديث…", "Refreshing…")
          : text("إعادة محاولة القراءة", "Retry loading")}
      </Button>
    </div>
  );
}

function ReadNotice({
  error,
  busy,
  onRetry,
}: {
  error: unknown;
  busy?: boolean;
  onRetry: () => unknown;
}) {
  const { text } = useWorkspaceLanguage();
  if (error)
    return (
      <div className="milon-v8-state mb-3 space-y-2">
        <p role="alert" className="text-[16px] text-[var(--milon-danger)]">
          {text(
            "تعذر تحديث البيانات. القيم المعروضة، إن وجدت، هي آخر قراءة متاحة وليست تأكيدًا لتحديثها.",
            "Data could not be refreshed. Any displayed values are the last available reading, not a confirmed update."
          )}
        </p>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => onRetry()}
          className="counter-action-secondary h-11 px-4"
        >
          {busy
            ? text("جارٍ التحديث…", "Refreshing…")
            : text("إعادة محاولة القراءة", "Retry loading")}
        </Button>
      </div>
    );
  if (busy)
    return (
      <p
        role="status"
        className="milon-v8-state mb-3 text-[16px] text-[var(--milon-muted)]"
      >
        {text(
          "جارٍ تحديث البيانات؛ المعروض هو آخر قراءة متاحة.",
          "Refreshing data; the last available reading remains displayed."
        )}
      </p>
    );
  return null;
}

function LoadingRows({ rows }: { rows: number }) {
  const { text } = useWorkspaceLanguage();
  return (
    <div
      className="milon-v8-state space-y-2"
      role="status"
      aria-busy="true"
      aria-label={text("جارٍ تحميل البيانات", "Loading data")}
    >
      <span className="sr-only">{text("جارٍ التحميل", "Loading")}</span>
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="h-16 animate-pulse rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] motion-reduce:animate-none"
        />
      ))}
    </div>
  );
}

function EmptyState({
  icon: Icon,
  message,
  detail,
}: {
  icon?: typeof Users;
  message: string;
  detail?: string;
}) {
  return (
    <div className="milon-v8-state py-8 text-center" role="status">
      {Icon && (
        <Icon
          className="mx-auto mb-3 size-10 text-[var(--milon-muted)]"
          aria-hidden="true"
        />
      )}
      <p className="text-[17px] font-extrabold text-[var(--milon-ink)]">
        {message}
      </p>
      {detail && (
        <p className="mt-2 text-[16px] text-[var(--milon-muted)]">{detail}</p>
      )}
    </div>
  );
}
