import { useDisplayLocale } from "@/lib/displayCopy";
/**
 * Super Admin - Agents Management
 * Presentation keeps the existing queries, payloads and server-owned rules.
 */
import { useState, useMemo, useRef } from "react";
import { formatAdminDate } from "@/lib/adminDateFormat";
import { trpc } from "@/lib/trpc";
import AtomicSettlementDialog from "@/components/platformFinance/AtomicSettlementDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import {
  UserPlus, Search, Users, DollarSign, TrendingUp, Wallet,
  Pencil, ToggleLeft, ToggleRight, Clock, Eye, X, Phone, MapPin
} from "lucide-react";
import { toast } from "sonner";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";

import { refreshAgentReads } from "@/lib/agentReadRefresh";
import { AgentAssignedRequests } from "./SuperAdminAgentsRequests";

export default function SuperAdminAgents() {
  const displayLocale = useDisplayLocale();
  const { text, isRtl, language } = useWorkspaceLanguage();
  const [searchQuery, setSearchQuery] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingAgent, setEditingAgent] = useState<any>(null);
  const [viewingAgent, setViewingAgent] = useState<any>(null);
  const [settleAgent, setSettleAgent] = useState<any>(null);
  const [settleAmount, setSettleAmount] = useState("");
  const financeFlags = trpc.superAdmin.finance.flags.useQuery();

  const { data: agents, refetch, isLoading, isError, isFetching } = trpc.superAdmin.listAgents.useQuery();
  const { data: agentStats, isLoading: statsLoading, isError: statsError, refetch: refetchStats, isFetching: statsFetching } = trpc.superAdmin.agentStats.useQuery();

  const utils = trpc.useUtils();
  const createMutation = trpc.superAdmin.createAgent.useMutation({
    onSuccess: () => { toast.success(text("تم إنشاء الوكيل بنجاح", "Agent created successfully")); setShowAddForm(false); void refreshAgentReads(utils); },
    onError: (e) => toast.error(e.message),
  });
  const updateMutation = trpc.superAdmin.updateAgent.useMutation({
    onSuccess: () => { toast.success(text("تم تحديث الوكيل", "Agent updated")); setEditingAgent(null); void refreshAgentReads(utils); },
    onError: (e) => toast.error(e.message),
  });
  const toggleMutation = trpc.superAdmin.toggleAgent.useMutation({
    onSuccess: (data) => { toast.success(data.isActive ? text("تم تفعيل الوكيل", "Agent enabled") : text("تم تعطيل الوكيل", "Agent disabled")); void refreshAgentReads(utils); },
    onError: (e) => toast.error(e.message),
  });
  const settleMutation = trpc.superAdmin.settleCommission.useMutation({
    onSuccess: () => { toast.success(text("تم تسوية المبلغ بنجاح", "Amount settled successfully")); setSettleAgent(null); setSettleAmount(""); void refreshAgentReads(utils); },
    onError: (e) => toast.error(e.message),
  });

  const filteredAgents = useMemo(() => {
    if (!agents) return [];
    if (!searchQuery) return agents;
    const q = searchQuery.toLowerCase();
    return agents.filter((a: any) =>
      a.name.toLowerCase().includes(q) ||
      a.username.toLowerCase().includes(q) ||
      a.phone.includes(q) ||
      (a.city && a.city.toLowerCase().includes(q))
    );
  }, [agents, searchQuery]);
  const statsReady = Boolean(agentStats) && !statsError;
  const statsValue = (value: React.ReactNode) => statsReady ? value : statsLoading ? text("جارٍ التحميل…", "Loading…") : text("غير متاح", "Unavailable");
  const rowRequestPending = toggleMutation.isPending || createMutation.isPending || updateMutation.isPending || settleMutation.isPending;

  return (
    <CounterPage page="super-admin-agents" className="milon-v8-page">
      <div className="min-w-0 space-y-4" dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language} data-milon-page="SuperAdminAgents">
        <CounterPageHeader
          className="milon-v8-title"
          eyebrow={text("إدارة مركزية", "Central administration")}
          title={text("وكلاء النظام", "System agents")}
          subtitle={text("حسابات الوكلاء وأرباحهم؛ الطلبات المسندة منفصلة عن السجل المالي داخل التفاصيل.", "Agent accounts and earnings; assigned requests are separate from the financial ledger in details.")}
          icon={Users}
          actions={<Button onClick={() => setShowAddForm(true)} disabled={rowRequestPending} className="counter-action-primary min-h-12 gap-2"><UserPlus className="h-5 w-5" aria-hidden="true" />{text("إضافة وكيل", "Add agent")}</Button>}
        />

        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label={text("ملخص الوكلاء", "Agents summary")} aria-busy={statsFetching}>
          <CounterPanel className="milon-v8-panel min-h-[116px]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><p className="text-sm font-semibold text-muted-foreground">{text("إجمالي الوكلاء", "Total agents")}</p><p className="milon-v8-number mt-2 break-words text-2xl font-extrabold leading-snug">{statsValue(agentStats?.totalAgents || 0)}</p></div>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] text-[var(--milon-ink)]" aria-hidden="true"><Users className="h-5 w-5" /></span>
            </div>
          </CounterPanel>
          <CounterPanel className="milon-v8-panel min-h-[116px]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><p className="text-sm font-semibold text-muted-foreground">{text("وكلاء نشطون", "Active agents")}</p><p className="milon-v8-number mt-2 break-words text-2xl font-extrabold leading-snug">{statsValue(agentStats?.activeAgents || 0)}</p></div>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] text-[var(--milon-success)]" aria-hidden="true"><TrendingUp className="h-5 w-5" /></span>
            </div>
          </CounterPanel>
          <CounterPanel className="milon-v8-panel min-h-[116px]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><p className="text-sm font-semibold text-muted-foreground">{text("حصة المنصة الواجب توريدها (IQD)", "Platform share to be remitted (IQD)")}</p><p className="milon-v8-number mt-2 break-words text-2xl font-extrabold leading-snug">{statsValue(<bdi dir="ltr">{Number(agentStats?.totalPendingCommissions || 0).toLocaleString("en-US")}</bdi>)}</p></div>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] text-[var(--milon-warning)]" aria-hidden="true"><Clock className="h-5 w-5" /></span>
            </div>
          </CounterPanel>
          <CounterPanel className="milon-v8-panel min-h-[116px]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><p className="text-sm font-semibold text-muted-foreground">{text("أرباح الوكلاء التراكمية (IQD)", "Agent cumulative earnings (IQD)")}</p><p className="milon-v8-number mt-2 break-words text-2xl font-extrabold leading-snug">{statsValue(<bdi dir="ltr">{Number(agentStats?.totalAgentCumulativeEarnings || 0).toLocaleString("en-US")}</bdi>)}</p></div>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] text-[var(--milon-ink)]" aria-hidden="true"><DollarSign className="h-5 w-5" /></span>
            </div>
          </CounterPanel>
        </section>
        {statsError && <ReadState error onRetry={() => { void refetchStats(); }} busy={statsFetching}>{text("تعذّر تحميل ملخص الوكلاء؛ الأرقام غير متاحة.", "Could not load the agents summary; figures are unavailable.")}</ReadState>}

        <CounterToolbar label={text("أدوات سجل الوكلاء", "Agent register tools")} className="milon-v8-toolbar justify-between">
          <div className="relative w-full md:max-w-md">
            <Search className="absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input id="agents-search" aria-label={text("بحث الوكلاء بالاسم أو اسم المستخدم أو الهاتف أو المدينة", "Search agents by name, username, phone or city")} placeholder={text("ابحث بالاسم أو الهاتف أو المدينة…", "Search by name, phone or city…")} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="min-h-12 ps-11 text-base" />
          </div>
          <Button type="button" variant="outline" className="min-h-11" disabled={isFetching || statsFetching} onClick={() => { void refreshAgentReads(utils); }}>{text("تحديث الملخص والتفاصيل", "Refresh summary and details")}</Button>
          <div className="counter-summary px-3 py-2 text-sm font-semibold text-muted-foreground" role="status">
            {isLoading ? text("جارٍ تحميل الوكلاء…", "Loading agents…") : !agents ? text("النتائج غير متاحة", "Results unavailable") : <>{text("النتائج", "Results")} <bdi className="milon-v8-number text-[var(--milon-ink)]">{filteredAgents.length}</bdi></>}
            {isFetching && agents && <span className="ms-2">{text("جارٍ التحديث…", "Refreshing…")}</span>}
          </div>
        </CounterToolbar>
        {isError && <ReadState error onRetry={() => { void refetch(); }} busy={isFetching}>{agents ? text("تعذّر تحديث السجل؛ المعروض آخر قراءة ناجحة.", "Could not refresh the register; showing the last successful read.") : text("تعذّر تحميل سجل الوكلاء.", "Could not load the agent register.")}</ReadState>}
        {toggleMutation.error && <ReadState error>{toggleMutation.error.message}</ReadState>}

        <CounterPanel className="milon-v8-panel" title={<span>{text("سجل الوكلاء", "Agent register")} <span className="ms-2 text-sm font-semibold text-muted-foreground">{text("بيانات الحساب والعمولات", "Account and commission details")}</span></span>}>
          <p id="agents-scroll-hint" className="mb-3 text-sm text-muted-foreground">{text("مرّر الجدول أفقيًا لعرض جميع الأعمدة والإجراءات على الشاشات الضيقة.", "Scroll the table horizontally to see all columns and actions on narrow screens.")}</p>
          <div className="counter-table-wrap milon-v8-scroll max-w-full" role="region" aria-label={text("جدول الوكلاء", "Agents table")} aria-describedby="agents-scroll-hint" tabIndex={0} aria-busy={isFetching}>
            <table className="w-full min-w-[960px] text-start text-base">
              <caption className="sr-only">{text("حسابات الوكلاء وعمولاتهم ومستحقاتهم وحالة النشاط", "Agent accounts, commissions, balances and active status")}</caption>
              <thead className="border-b border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--counter-text)]">
                <tr>
                  {[text("الوكيل", "Agent"), text("التواصل والمدينة", "Contact and city"), text("نظام العمولة", "Commission"), text("العملاء", "Clients"), text("المستحقات (IQD)", "Balances (IQD)"), text("الحالة", "Status"), text("إجراءات", "Actions")].map((heading, index) => <th key={index} scope="col" className={`px-4 py-3 text-sm font-extrabold ${index === 6 ? "text-end" : "text-start"}`}>{heading}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--counter-grid)]">
                {filteredAgents.map((agent: any) => (
                  <tr key={agent.id} className="bg-[var(--counter-panel)] transition-colors hover:bg-[var(--counter-hover)] motion-reduce:transition-none">
                    <td className="px-4 py-3 align-middle"><div className="flex items-center gap-3">
                      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-base font-extrabold ${agent.isActive ? "border-[var(--counter-success)] bg-[var(--counter-selected)] text-[var(--counter-success)]" : "border-[var(--counter-line)] bg-[var(--counter-bar)] text-muted-foreground"}`} aria-hidden="true">{agent.name.charAt(0)}</span>
                      <div className="min-w-0"><p className="max-w-[18rem] break-words font-extrabold text-foreground" dir="auto">{agent.name}</p><p className="mt-0.5 max-w-[18rem] break-all text-sm text-muted-foreground"><bdi dir="ltr">{agent.username}</bdi></p></div>
                    </div></td>
                    <td className="px-4 py-3 align-middle"><div className="space-y-1.5 text-muted-foreground"><span className="flex items-center gap-1.5"><Phone className="h-4 w-4" aria-hidden="true" /><bdi dir="ltr">{agent.phone}</bdi></span>{agent.city && <span className="flex items-center gap-1.5"><MapPin className="h-4 w-4" aria-hidden="true" /><bdi>{agent.city}</bdi></span>}</div></td>
                    <td className="px-4 py-3 align-middle"><bdi dir="ltr" className="counter-num font-bold text-foreground">{agent.fixedCommission ? `${Number(agent.fixedCommission).toLocaleString("en-US")} IQD` : `${Number(agent.commissionRate)}%`}</bdi></td>
                    <td className="px-4 py-3 align-middle"><bdi className="counter-num font-bold">{agent.clientCount || 0}</bdi></td>
                    <td className="px-4 py-3 align-middle"><div className="space-y-1 text-base">
                      <p className="flex items-center justify-between gap-3"><span className="text-sm text-muted-foreground">{text("حصة المنصة الواجب توريدها", "Platform share to be remitted")}</span><bdi dir="ltr" className="counter-num font-extrabold">{Number(agent.pendingBalance || 0).toLocaleString("en-US")}</bdi></p>
                      <p className="flex items-center justify-between gap-3"><span className="text-sm text-muted-foreground">{text("أرباح الوكيل التراكمية", "Agent cumulative earnings")}</span><bdi dir="ltr" className="counter-num font-extrabold">{Number(agent.totalEarnings || 0).toLocaleString("en-US")}</bdi></p>
                    </div></td>
                    <td className="px-4 py-3 align-middle"><span className={`counter-status ${agent.isActive ? "milon-v8-status--success" : "milon-v8-status--neutral"}`}>{agent.isActive ? text("نشط", "Active") : text("معطّل", "Disabled")}</span></td>
                    <td className="px-4 py-3 align-middle"><div className="flex items-center justify-end gap-1.5" data-agent-actions>
                      <Button type="button" variant="ghost" size="sm" className="min-h-11 min-w-11" disabled={rowRequestPending} onClick={() => setViewingAgent(agent)} title={text("عرض التفاصيل", "View details")} aria-label={`${text("عرض تفاصيل", "View details for")} ${agent.name}`}><Eye className="h-5 w-5" aria-hidden="true" /></Button>
                      <Button type="button" variant="ghost" size="sm" className="min-h-11 min-w-11" disabled={rowRequestPending} onClick={() => setEditingAgent(agent)} title={text("تعديل", "Edit")} aria-label={`${text("تعديل", "Edit")} ${agent.name}`}><Pencil className="h-5 w-5" aria-hidden="true" /></Button>
                      <Button type="button" variant="ghost" size="sm" className="min-h-11 min-w-11" disabled={rowRequestPending} onClick={() => { if (!rowRequestPending) toggleMutation.mutate({ agentId: agent.id }); }} title={agent.isActive ? text("تعطيل", "Disable") : text("تفعيل", "Enable")} aria-label={`${agent.isActive ? text("تعطيل", "Disable") : text("تفعيل", "Enable")} ${agent.name}`} aria-pressed={Boolean(agent.isActive)} aria-busy={toggleMutation.isPending && toggleMutation.variables?.agentId === agent.id}>
                        {agent.isActive ? <ToggleRight className="h-5 w-5 text-[var(--counter-success)]" aria-hidden="true" /> : <ToggleLeft className="h-5 w-5 text-muted-foreground" aria-hidden="true" />}
                      </Button>
                      {Number(agent.pendingBalance || 0) > 0 && <Button type="button" variant="outline" size="sm" disabled={rowRequestPending} onClick={() => { setSettleAgent({ id: agent.id, name: agent.name, username: agent.username }); setSettleAmount(agent.pendingBalance || "0"); }} className="counter-action-secondary min-h-11 gap-1.5 text-sm"><Wallet className="h-4 w-4" aria-hidden="true" />{text("تسوية", "Settle")}</Button>}
                    </div>{toggleMutation.isPending && toggleMutation.variables?.agentId === agent.id && <p className="mt-2 text-sm text-muted-foreground" role="status">{text("جارٍ تغيير حالة الوكيل…", "Changing agent status…")}</p>}</td>
                  </tr>
                ))}
                {filteredAgents.length === 0 && <tr><td colSpan={7} className="px-4 py-10 text-center">
                  {isLoading ? <ReadState>{text("جارٍ تحميل سجل الوكلاء…", "Loading agent register…")}</ReadState> : !isError && agents ? <><Users className="mx-auto mb-3 h-10 w-10 text-muted-foreground" aria-hidden="true" /><p className="font-semibold text-muted-foreground">{searchQuery ? text("لا يوجد وكلاء مطابقون للبحث", "No agents match your search") : text("لا يوجد وكلاء بعد. يمكنك إضافة وكيل من أعلى الصفحة.", "No agents yet. You can add an agent using the action above.")}</p></> : <p className="text-muted-foreground">{text("السجل غير متاح", "Register unavailable")}</p>}
                </td></tr>}
              </tbody>
            </table>
          </div>
        </CounterPanel>

        {showAddForm && <AddAgentModal onClose={() => setShowAddForm(false)} onSubmit={(data) => createMutation.mutate(data)} isLoading={createMutation.isPending} error={createMutation.error?.message} />}
        {editingAgent && <EditAgentModal agent={editingAgent} onClose={() => setEditingAgent(null)} onSubmit={(data) => updateMutation.mutate(data)} isLoading={updateMutation.isPending} error={updateMutation.error?.message} />}
        {viewingAgent && <AgentDetailsModal agent={viewingAgent} onClose={() => setViewingAgent(null)} />}
        {settleAgent && (financeFlags.data?.settlements ? <AtomicSettlementDialog agent={settleAgent} defaultAmount={settleAmount} onClose={() => { setSettleAgent(null); setSettleAmount(""); }} onSaved={() => { setSettleAgent(null); setSettleAmount(""); void refreshAgentReads(utils); }} /> : financeFlags.data ? <SettleModal agent={settleAgent} defaultAmount={settleAmount} onClose={() => { setSettleAgent(null); setSettleAmount(""); }} onSubmit={(data) => settleMutation.mutate(data)} isLoading={settleMutation.isPending} error={settleMutation.error?.message} /> : <p role="alert">{text("حالة التسوية غير متاحة؛ لم يتم الحفظ.", "Settlement flag unavailable; nothing was saved.")}</p>)}
      </div>
    </CounterPage>
  );
}

function ReadState({ children, error = false, onRetry, busy = false }: { children: React.ReactNode; error?: boolean; onRetry?: () => void; busy?: boolean }) {
  const { text } = useWorkspaceLanguage();
  return <div className={`milon-v8-state flex flex-wrap items-center justify-center gap-3 rounded-xl border border-[var(--milon-line)] p-4 text-base ${error ? "text-[var(--milon-danger)]" : "text-[var(--milon-muted)]"}`} role={error ? "alert" : "status"}>
    <span>{children}</span>{onRetry && <Button type="button" variant="outline" disabled={busy} onClick={onRetry} className="min-h-11">{busy ? text("جارٍ إعادة المحاولة…", "Retrying…") : text("إعادة المحاولة", "Retry")}</Button>}
  </div>;
}

function ModalShell({ children, title, description, onClose, isLoading = false, className = "sm:max-w-lg" }: {
  children: React.ReactNode; title: React.ReactNode; description: string; onClose: () => void; isLoading?: boolean; className?: string;
}) {
  const displayLocale = useDisplayLocale();
  const { text, isRtl, language } = useWorkspaceLanguage();
  const opener = useRef(typeof document !== "undefined" ? document.activeElement as HTMLElement | null : null);
  return <Dialog open onOpenChange={(open) => { if (!open && !isLoading) onClose(); }}>
    <DialogContent showCloseButton={false} data-milon-page="SuperAdminAgents" dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language}
      className={`${className} flex max-h-[calc(100dvh-2rem)] flex-col gap-0 rounded-2xl border-[var(--milon-line)] bg-[var(--milon-surface)] p-0 text-[var(--milon-ink)]`}
      onEscapeKeyDown={(event) => { if (isLoading) event.preventDefault(); }}
      onInteractOutside={(event) => event.preventDefault()}
      onCloseAutoFocus={(event) => { event.preventDefault(); if (opener.current?.isConnected) opener.current.focus(); }}>
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--milon-line)] p-5">
        <div className="min-w-0"><DialogTitle className="break-words text-xl font-extrabold leading-snug">{title}</DialogTitle><DialogDescription className="mt-2 text-base text-[var(--milon-muted)]">{description}</DialogDescription></div>
        <Button type="button" variant="ghost" size="sm" disabled={isLoading} className="min-h-11 min-w-11 shrink-0" onClick={onClose} aria-label={text("إغلاق", "Close")} title={text("إغلاق", "Close")}><X className="h-5 w-5" aria-hidden="true" /></Button>
      </div>
      <div className="milon-v8-dialog-body min-h-0 overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">{children}</div>
    </DialogContent>
  </Dialog>;
}

function FieldLabel({ children, htmlFor }: { children: React.ReactNode; htmlFor: string }) {
  return <label htmlFor={htmlFor} className="mb-1.5 block text-base font-bold text-muted-foreground">{children}</label>;
}

type FormModalProps = { onClose: () => void; onSubmit: (data: any) => void; isLoading: boolean; error?: string };

function AddAgentModal({ onClose, onSubmit, isLoading, error }: FormModalProps) {
  const { text } = useWorkspaceLanguage();
  const [form, setForm] = useState({ name: "", username: "", password: "", phone: "", city: "", commissionRate: "20", fixedCommission: "", maxStores: "" });
  const [attempted, setAttempted] = useState(false);
  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isLoading) return;
    if (!form.name || !form.username || !form.password || !form.phone) {
      setAttempted(true);
      toast.error(text("يرجى ملء جميع الحقول المطلوبة", "Please fill all required fields"));
      const missing = (["name", "username", "password", "phone"] as const).find((field) => !form[field]);
      if (missing) e.currentTarget.querySelector<HTMLInputElement>(`#add-agent-${missing}`)?.focus();
      return;
    }
    onSubmit({ ...form, commissionRate: Number(form.commissionRate), fixedCommission: form.fixedCommission ? Number(form.fixedCommission) : undefined, maxStores: form.maxStores ? Number(form.maxStores) : null });
  };
  const invalid = (field: "name" | "username" | "password" | "phone") => attempted && !form[field];
  const requiredProps = (field: "name" | "username" | "password" | "phone") => ({ "aria-required": true, "aria-invalid": invalid(field), "aria-describedby": invalid(field) ? "add-agent-required-error" : undefined });
  return <ModalShell title={text("إضافة وكيل جديد", "Add a new agent")} description={text("أدخل بيانات الحساب والتواصل والعمولة. الحقول المعلّمة بنجمة مطلوبة.", "Enter account, contact and commission details. Fields marked with an asterisk are required.")} onClose={onClose} isLoading={isLoading}>
    <form onSubmit={handleSubmit} className="space-y-5" aria-busy={isLoading}>
      {attempted && (!form.name || !form.username || !form.password || !form.phone) && <div id="add-agent-required-error" role="alert" className="text-base text-[var(--milon-danger)]">{text("أكمل الحقول المطلوبة المعلّمة: الاسم واسم المستخدم وكلمة المرور والهاتف.", "Complete the marked required fields: name, username, password and phone.")}</div>}
      {error && <ReadState error>{error}</ReadState>}
      <fieldset disabled={isLoading} className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
        <div><FieldLabel htmlFor="add-agent-name">{text("الاسم *", "Name *")}</FieldLabel><Input id="add-agent-name" {...requiredProps("name")} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={text("اسم الوكيل", "Agent name")} dir="auto" className="min-h-12 text-base" /></div>
        <div><FieldLabel htmlFor="add-agent-username">{text("اسم المستخدم *", "Username *")}</FieldLabel><Input id="add-agent-username" {...requiredProps("username")} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="username" dir="ltr" className="min-h-12 text-base" /></div>
        <div><FieldLabel htmlFor="add-agent-password">{text("كلمة المرور *", "Password *")}</FieldLabel><Input id="add-agent-password" {...requiredProps("password")} type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder={text("كلمة المرور", "Password")} dir="ltr" className="min-h-12 text-base" /></div>
        <div><FieldLabel htmlFor="add-agent-phone">{text("الهاتف *", "Phone *")}</FieldLabel><Input id="add-agent-phone" {...requiredProps("phone")} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="07xxxxxxxxx" dir="ltr" className="min-h-12 text-base" /></div>
        <div><FieldLabel htmlFor="add-agent-city">{text("المدينة", "City")}</FieldLabel><Input id="add-agent-city" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder={text("بغداد", "Baghdad")} dir="auto" className="min-h-12 text-base" /></div>
        <div><FieldLabel htmlFor="add-agent-rate">{text("نسبة العمولة %", "Commission rate %")}</FieldLabel><Input id="add-agent-rate" type="number" value={form.commissionRate} onChange={(e) => setForm({ ...form, commissionRate: e.target.value })} placeholder="20" dir="ltr" className="min-h-12 text-base" /></div>
        <div className="sm:col-span-2"><FieldLabel htmlFor="add-agent-fixed">{text("عمولة ثابتة (IQD، اختياري — بدل النسبة)", "Fixed commission (IQD, optional — replaces rate)")}</FieldLabel><Input id="add-agent-fixed" type="number" value={form.fixedCommission} onChange={(e) => setForm({ ...form, fixedCommission: e.target.value })} placeholder="15000" dir="ltr" className="min-h-12 text-base" /></div>
        <div className="sm:col-span-2"><FieldLabel htmlFor="add-agent-stores">{text("الحد الأقصى للمتاجر (اختياري — 0 = بلا حد)", "Maximum stores (optional — 0 = unlimited)")}</FieldLabel><Input id="add-agent-stores" type="number" value={form.maxStores} onChange={(e) => setForm({ ...form, maxStores: e.target.value })} placeholder={text("بلا حد", "Unlimited")} dir="ltr" className="min-h-12 text-base" /></div>
      </fieldset>
      <div className="milon-v8-dialog-footer"><Button type="submit" disabled={isLoading} className="counter-action-primary min-h-12 w-full">{isLoading ? text("جارٍ الإنشاء…", "Creating…") : text("إنشاء الوكيل", "Create agent")}</Button></div>
    </form>
  </ModalShell>;
}

function EditAgentModal({ agent, onClose, onSubmit, isLoading, error }: FormModalProps & { agent: any }) {
  const { text } = useWorkspaceLanguage();
  const [form, setForm] = useState({ name: agent.name, phone: agent.phone, city: agent.city || "", commissionRate: agent.commissionRate, fixedCommission: agent.fixedCommission || "", maxStores: agent.maxStores ? String(agent.maxStores) : "", newPassword: "" });
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    onSubmit({ agentId: agent.id, ...form, commissionRate: Number(form.commissionRate), fixedCommission: form.fixedCommission ? Number(form.fixedCommission) : null, maxStores: form.maxStores ? Number(form.maxStores) : null, newPassword: form.newPassword || undefined });
  };
  return <ModalShell title={<>{text("تعديل الوكيل:", "Edit agent:")} <bdi>{agent.name}</bdi></>} description={text("راجع بيانات هذا الوكيل قبل الحفظ. كلمة المرور الجديدة اختيارية.", "Review this agent's details before saving. The new password is optional.")} onClose={onClose} isLoading={isLoading}>
    <form onSubmit={handleSubmit} className="space-y-5" aria-busy={isLoading}>
      {error && <ReadState error>{error}</ReadState>}
      <fieldset disabled={isLoading} className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
        <div><FieldLabel htmlFor="edit-agent-name">{text("الاسم", "Name")}</FieldLabel><Input id="edit-agent-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} dir="auto" className="min-h-12 text-base" /></div>
        <div><FieldLabel htmlFor="edit-agent-phone">{text("الهاتف", "Phone")}</FieldLabel><Input id="edit-agent-phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} dir="ltr" className="min-h-12 text-base" /></div>
        <div><FieldLabel htmlFor="edit-agent-city">{text("المدينة", "City")}</FieldLabel><Input id="edit-agent-city" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} dir="auto" className="min-h-12 text-base" /></div>
        <div><FieldLabel htmlFor="edit-agent-rate">{text("نسبة العمولة %", "Commission rate %")}</FieldLabel><Input id="edit-agent-rate" type="number" value={form.commissionRate} onChange={(e) => setForm({ ...form, commissionRate: e.target.value })} dir="ltr" className="min-h-12 text-base" /></div>
        <div><FieldLabel htmlFor="edit-agent-fixed">{text("عمولة ثابتة (IQD)", "Fixed commission (IQD)")}</FieldLabel><Input id="edit-agent-fixed" type="number" value={form.fixedCommission} onChange={(e) => setForm({ ...form, fixedCommission: e.target.value })} dir="ltr" className="min-h-12 text-base" /></div>
        <div><FieldLabel htmlFor="edit-agent-stores">{text("الحد الأقصى للمتاجر", "Maximum stores")}</FieldLabel><Input id="edit-agent-stores" type="number" value={form.maxStores} onChange={(e) => setForm({ ...form, maxStores: e.target.value })} placeholder={text("بلا حد", "Unlimited")} dir="ltr" className="min-h-12 text-base" /></div>
        <div className="sm:col-span-2"><FieldLabel htmlFor="edit-agent-password">{text("كلمة مرور جديدة", "New password")}</FieldLabel><Input id="edit-agent-password" type="password" autoComplete="new-password" aria-describedby="edit-agent-password-hint" value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} placeholder={text("اتركه فارغًا", "Leave blank")} dir="ltr" className="min-h-12 text-base" /><p id="edit-agent-password-hint" className="mt-2 text-sm text-muted-foreground">{text("اترك الحقل فارغًا للإبقاء على كلمة المرور الحالية.", "Leave blank to keep the current password.")}</p></div>
      </fieldset>
      <div className="milon-v8-dialog-footer"><Button type="submit" disabled={isLoading} className="counter-action-primary min-h-12 w-full">{isLoading ? text("جارٍ الحفظ…", "Saving…") : text("حفظ التعديلات", "Save changes")}</Button></div>
    </form>
  </ModalShell>;
}

function AgentDetailsModal({ agent: openingAgent, onClose }: { agent: any; onClose: () => void }) {
  const { text, language } = useWorkspaceLanguage();
  const { data: details, isLoading, isError, isFetching, refetch } = trpc.superAdmin.agentDetails.useQuery({ agentId: openingAgent.id });
  const agent = details?.agent ?? openingAgent;
  return <ModalShell className="sm:max-w-3xl" title={<>{text("تفاصيل الوكيل:", "Agent details:")} <bdi>{agent.name}</bdi></>} description={text("الطلبات المسندة مستقلة عن السجل المالي؛ تقديم الطلب لا يسجل دفعة أو عمولة.", "Assigned requests are separate from the financial ledger; submitting a request records no payment or commission.")} onClose={onClose}>
    <section className="grid grid-cols-1 gap-px rounded-xl border border-[var(--counter-line)] bg-[var(--counter-grid)] sm:grid-cols-2 lg:grid-cols-4">
      <InfoCell label={text("اسم المستخدم", "Username")}><bdi dir="ltr" className="break-all">{agent.username}</bdi></InfoCell>
      <InfoCell label={text("الهاتف", "Phone")}><bdi dir="ltr">{agent.phone}</bdi></InfoCell>
      <InfoCell label={text("المدينة", "City")}><bdi>{agent.city || "-"}</bdi></InfoCell>
      <InfoCell label={text("نسبة العمولة", "Commission")}><bdi dir="ltr" className="counter-num">{agent.fixedCommission ? `${Number(agent.fixedCommission).toLocaleString("en-US")} IQD` : `${Number(agent.commissionRate)}%`}</bdi></InfoCell>
    </section>
    <AgentAssignedRequests agentId={openingAgent.id} />
    <p className="mt-4 text-sm text-muted-foreground">{text("أرباح الوكيل التراكمية هي عمولاته المسجلة. حصة المنصة الواجب توريدها هي الرصيد المسجل على الوكيل للمنصة. التسوية لا تغيّر الأرباح التراكمية.", "Agent cumulative earnings are recorded commissions. Platform share to be remitted is the agent's recorded balance owed to the platform. Settlement does not change cumulative earnings.")}</p>
    <p className="mt-2 text-sm text-muted-foreground">{text("مبلغ كل سطر أدناه هو عمولة الوكيل، وحالة التسوية تخص توريد حصة المنصة. القيم المسجلة ليست إثبات قبض جديد.", "Each amount below is the agent commission; settlement status concerns remitting the platform share. Recorded figures are not proof of a new receipt.")}</p>
    <section className="mt-6" aria-busy={isFetching}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--counter-grid)] pb-2"><h3 className="milon-v8-section-title text-lg font-extrabold">{text("السجل المالي — العمولات", "Financial ledger — commissions")}</h3><Button type="button" variant="outline" className="min-h-11" disabled={isFetching} onClick={() => { void refetch(); }}>{text("تحديث السجل المالي", "Refresh financial ledger")}</Button>{details?.commissions?.length ? <bdi className="counter-num text-sm font-bold text-muted-foreground">{details.commissions.length}</bdi> : null}{isFetching && details && <span role="status" className="text-sm text-muted-foreground">{text("جارٍ التحديث…", "Refreshing…")}</span>}</div>
      {isError && <ReadState error onRetry={() => { void refetch(); }} busy={isFetching}>{details ? text("تعذّر تحديث العمولات؛ المعروض آخر قراءة ناجحة.", "Could not refresh commissions; showing the last successful read.") : text("تعذّر تحميل سجل العمولات.", "Could not load commission history.")}</ReadState>}
      {isLoading && !details ? <ReadState>{text("جارٍ تحميل سجل العمولات…", "Loading commission history…")}</ReadState> : details?.commissions?.length ? <>
        <p id="agent-commissions-scroll-hint" className="mb-3 text-sm text-muted-foreground">{text("مرّر الجدول لعرض الأعمدة والصفوف الإضافية.", "Scroll the table to see additional columns and rows.")}</p>
        <div className="counter-table-wrap milon-v8-scroll max-h-[320px] overflow-y-auto" role="region" aria-label={text("جدول عمولات الوكيل", "Agent commission table")} aria-describedby="agent-commissions-scroll-hint" tabIndex={0}>
          <table className="w-full min-w-[600px] text-start text-base"><caption className="sr-only">{text("عمولات الوكيل حسب المتجر والنوع والتاريخ والحالة، بالـIQD", "Agent commissions by store, type, date and status, in IQD")}</caption>
            <thead className="sticky top-0 bg-[var(--counter-bar)]"><tr className="border-b border-[var(--counter-line)]">{[text("المتجر", "Store"), text("النوع والتاريخ", "Type and date"), text("المبلغ (IQD)", "Amount (IQD)"), text("الحالة", "Status")].map((heading, index) => <th key={index} scope="col" className="px-3 py-3 text-start text-sm font-extrabold">{heading}</th>)}</tr></thead>
            <tbody className="divide-y divide-[var(--counter-grid)]">{details.commissions.map((comm: any) => <tr key={comm.id} className="bg-[var(--counter-panel)]"><td className="px-3 py-3 font-bold"><bdi>{comm.storeName}</bdi></td><td className="px-3 py-3 text-muted-foreground">{comm.type === "new_subscription" ? text("اشتراك جديد", "New subscription") : comm.type === "renewal" ? text("تجديد", "Renewal") : text("نوع غير معروف", "Unknown type")} <span className="px-1" aria-hidden="true">•</span> <bdi dir="ltr">{formatAdminDate(comm.createdAt)}</bdi></td><td className="px-3 py-3"><bdi dir="ltr" className="counter-num font-extrabold">{Number(comm.commissionAmount).toLocaleString("en-US")} IQD</bdi></td><td className="px-3 py-3"><span className={`counter-status ${comm.status === "settled" ? "milon-v8-status--success" : "milon-v8-status--warning"}`}>{comm.status === "settled" ? text("تم التسوية", "Settled") : comm.status === "pending" ? text("بانتظار التوريد", "Awaiting remittance") : comm.status === "cancelled" ? text("ملغى", "Cancelled") : text("حالة غير معروفة", "Unknown status")}</span></td></tr>)}</tbody>
          </table>
        </div>
      </> : !isError && details ? <ReadState>{text("لا توجد عمولات بعد", "No commissions yet")}</ReadState> : null}
    </section>
  </ModalShell>;
}

function InfoCell({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="min-w-0 bg-[var(--counter-panel)] p-3"><p className="mb-1 text-sm font-bold text-muted-foreground">{label}</p><p className="break-words text-base font-extrabold text-foreground">{children}</p></div>;
}

function SettleModal({ agent, defaultAmount, onClose, onSubmit, isLoading, error }: FormModalProps & { agent: any; defaultAmount: string }) {
  const { text } = useWorkspaceLanguage();
  const [amount, setAmount] = useState(defaultAmount);
  const [notes, setNotes] = useState("");
  return <ModalShell className="sm:max-w-md" title={text("تسوية عمولات", "Settle commissions")} description={text("راجع هوية الوكيل والمستحق عند فتح النافذة قبل تأكيد التسوية.", "Review the agent identity and balance recorded when this dialog opened before confirming settlement.")} onClose={onClose} isLoading={isLoading}>
    <div className="space-y-5" aria-busy={isLoading}>
      <div className="rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] p-4"><p className="break-words text-lg font-extrabold"><bdi>{agent.name}</bdi></p><p className="mt-1 break-all text-base text-muted-foreground"><bdi dir="ltr">{agent.username}</bdi></p><p className="mt-3 text-base">{text("المستحق المعلّق عند الفتح:", "Pending balance when opened:")} <bdi dir="ltr" className="counter-num font-bold">{Number(defaultAmount).toLocaleString("en-US")} IQD</bdi></p></div>
      {error && <ReadState error>{error}</ReadState>}
      <fieldset disabled={isLoading} className="min-w-0 space-y-5">
        <div><FieldLabel htmlFor="settle-agent-amount">{text("المبلغ المراد تسويته (IQD)", "Settlement amount (IQD)")}</FieldLabel><Input id="settle-agent-amount" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} dir="ltr" className="min-h-12 text-base" /></div>
        <div><FieldLabel htmlFor="settle-agent-notes">{text("ملاحظات (اختياري)", "Notes (optional)")}</FieldLabel><Input id="settle-agent-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={text("مثال: تم الاستلام كاش", "Example: received in cash")} dir="auto" className="min-h-12 text-base" /></div>
      </fieldset>
      <div className="milon-v8-dialog-footer"><Button type="button" onClick={() => { if (!isLoading && amount) onSubmit({ agentId: agent.id, amount: Number(amount), notes }); }} disabled={isLoading || !amount} className="counter-action-primary min-h-12 w-full">{isLoading ? text("جارٍ التسوية…", "Settling…") : text("تأكيد التسوية", "Confirm settlement")}</Button></div>
    </div>
  </ModalShell>;
}
