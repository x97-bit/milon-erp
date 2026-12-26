import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * Loyalty & Rewards System Admin Page
 * Tabs: Dashboard, Customers, Wheel Prizes, Raffles, Settings
 */

import { useState, useMemo, useEffect, useRef } from "react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Gift,
  Users,
  Settings as SettingsIcon,
  Trophy,
  RotateCcw,
  Plus,
  Search,
  Pencil,
  Trash2,
  TrendingUp,
  Star,
  Crown,
  Medal,
  CircleDollarSign,
  Percent,
  Target,
  Package,
  Check,
  Clock,
  Link2,
  Copy,
  RefreshCw,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { RaffleDrawGame } from "@/components/RaffleDrawGame";
import { InventoryProductPicker } from "@/components/InventoryProductPicker";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

type Tab = "dashboard" | "customers" | "wheel" | "raffles" | "predictions" | "settings";

async function copyLoyaltyLink(link: string, text: (ar: string, en: string) => string) {
  try {
    await navigator.clipboard.writeText(link);
    toast.success(text("تم نسخ الرابط", "Link copied"));
  } catch {
    toast.error(text("تعذر نسخ الرابط. يمكنك تحديده ونسخه يدوياً.", "The link could not be copied. Select it and copy it manually."));
  }
}

function useLoyaltyManage() {
  const { canManage, isLoading } = usePermissions();
  return !isLoading && canManage("loyalty");
}

export default function Loyalty() {
  const [activeTab, setActiveTab] = useState<Tab>("dashboard");
  const { text, isRtl } = useWorkspaceLanguage();
  const { canView, isLoading: accessLoading } = usePermissions();
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set(["dashboard"]));
  if (accessLoading || !canView("loyalty")) return <p role="status">{accessLoading ? text("جارٍ التحقق من الصلاحيات…", "Checking permissions…") : text("عرض الولاء غير متاح", "Loyalty viewing is unavailable")}</p>;

  const tabs: { id: Tab; label: string; icon: React.ElementType }[] = [
    { id: "dashboard", label: text("لوحة التحكم", "Overview"), icon: TrendingUp },
    { id: "customers", label: text("أعضاء الولاء", "Loyalty members"), icon: Users },
    { id: "wheel", label: text("عجلة الحظ", "Prize wheel"), icon: Gift },
    { id: "raffles", label: text("السحوبات", "Raffles"), icon: Trophy },
    { id: "predictions", label: text("التوقعات", "Predictions"), icon: Target },
    { id: "settings", label: text("الإعدادات", "Settings"), icon: SettingsIcon },
  ];

  return (
    <div data-milon-page="Loyalty" dir={isRtl ? "rtl" : "ltr"}>
    <CounterPage page="loyalty" className="milon-v8-page space-y-4">
      <CounterPageHeader
        eyebrow={text("إدارة العملاء", "Customer management")}
        title={text("نظام الولاء والمكافآت", "Loyalty and rewards")}
        subtitle={text("إدارة نقاط العملاء، عجلة الحظ، والسحوبات من لوحة تشغيلية واحدة.", "Manage customer points, the prize wheel and raffles in one workspace.")}
        icon={Gift}
        className="milon-v8-title"
      />

      <CounterToolbar label={text("أقسام نظام الولاء", "Loyalty sections")} className="xm-torino-control-group milon-v8-toolbar overflow-x-auto !flex-nowrap">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={activeTab === tab.id}
              aria-controls="loyalty-section"
              onClick={() => { setVisited(previous => new Set(previous).add(tab.id)); setActiveTab(tab.id); }}
              className={`flex min-h-11 items-center gap-2 border px-4 text-sm font-bold whitespace-nowrap transition-colors ${
                activeTab === tab.id
                  ? "border-[var(--counter-navy)] bg-[var(--counter-navy)] text-white"
                  : "border-[var(--counter-line)] bg-[var(--counter-panel)] text-[var(--counter-muted)] hover:bg-[var(--counter-hover)] hover:text-[var(--counter-text)]"
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {tab.label}
            </button>
          );
        })}
      </CounterToolbar>

      <section id="loyalty-section" aria-label={tabs.find(tab => tab.id === activeTab)?.label}>
      {activeTab === "dashboard" && <DashboardTab />}
      {visited.has("customers") && <div hidden={activeTab !== "customers"}><CustomersTab /></div>}
      {activeTab === "wheel" && <WheelTab />}
      {activeTab === "raffles" && <RafflesTab />}
      {activeTab === "predictions" && <PredictionsTab />}
      {visited.has("settings") && <div hidden={activeTab !== "settings"}><SettingsTab /></div>}
      </section>
    </CounterPage>
    </div>
  );
}

// ============ DASHBOARD TAB ============
function DashboardTab() {
  const { text } = useWorkspaceLanguage();
  const settingsQuery = trpc.loyalty.settings.get.useQuery();
  const statsQuery = trpc.loyalty.stats.overview.useQuery();
  const { data: customers } = trpc.loyalty.customers.list.useQuery();
  const settings = settingsQuery.data;
  const stats = statsQuery.data;

  const totalCustomers = stats?.totalCustomers || 0;
  const totalPoints = stats?.pointsDistributed || 0;
  const spinsCount = stats?.spinsCount || 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          title={text("إجمالي العملاء", "Total customers")}
          value={statsQuery.isError ? text("تعذر التحميل", "Unable to load") : !stats ? "—" : totalCustomers.toLocaleString("en-US")}
          icon={Users}
          gradient="text-[var(--counter-navy)]"
        />
        <StatCard
          title={text("نقاط هذا الشهر", "Points this month")}
          value={statsQuery.isError ? text("تعذر التحميل", "Unable to load") : !stats ? "—" : totalPoints.toLocaleString("en-US")}
          icon={Star}
          gradient="text-[var(--milon-muted)]"
        />
        <StatCard
          title={text("دورات العجلة", "Wheel spins")}
          value={statsQuery.isError ? text("تعذر التحميل", "Unable to load") : !stats ? "—" : spinsCount.toLocaleString("en-US")}
          icon={Gift}
          gradient="text-[var(--counter-navy)]"
        />
        <StatCard
          title={text("حالة النظام", "System status")}
          value={settingsQuery.isError ? text("تعذر التحميل", "Unable to load") : !settings ? "—" : settings.isActive ? text("مفعّل", "Enabled") : text("معطّل", "Disabled")}
          icon={Target}
          gradient={settings?.isActive ? "text-[var(--counter-success)]" : "text-[var(--counter-orange)]"}
        />
      </div>

      {(!stats || !settings || statsQuery.isError || settingsQuery.isError) && (
        <div className="milon-v8-state" role={statsQuery.isError || settingsQuery.isError ? "alert" : "status"}>
          {statsQuery.isError || settingsQuery.isError ? text("تعذر تحميل بيانات الولاء. لا تمثل الشرطات قيماً محفوظة.", "Loyalty data could not be loaded. Dashes are not saved values.") : text("جارٍ تحميل بيانات الولاء…", "Loading loyalty data…")}
          {(statsQuery.isError || settingsQuery.isError) && <Button variant="outline" onClick={() => { if (statsQuery.isError) void statsQuery.refetch(); if (settingsQuery.isError) void settingsQuery.refetch(); }}>{text("إعادة المحاولة", "Retry")}</Button>}
        </div>
      )}
      <CounterPanel title={text("أفضل العملاء", "Top customers")}>
        {statsQuery.isError ? <p role="alert">{text("تعذر تحميل ترتيب العملاء.", "Customer ranking could not be loaded.")}</p> : !stats ? <p role="status">{text("جارٍ تحميل ترتيب العملاء…", "Loading customer ranking…")}</p> : stats?.leaderboard && stats.leaderboard.length > 0 ? (
          <div className="divide-y divide-[var(--counter-grid)]">
            {stats.leaderboard.map((customer: any, idx: number) => (
              <div key={customer.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                <div className="flex items-center gap-3">
                  <div className="counter-num flex h-8 w-8 items-center justify-center border border-[var(--counter-line)] bg-[var(--counter-bar)] text-xs font-bold text-[var(--counter-navy)]">
                    {idx + 1}
                  </div>
                  <div>
                    <p className="text-sm font-bold text-foreground">{customer.name || customer.phone}</p>
                    <p className="counter-num text-xs text-muted-foreground" dir="ltr">{customer.customerProfileId || customer.phone}</p>
                  </div>
                </div>
                <span className="counter-status border border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--milon-ink)]">
                  <Star className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="counter-num">{customer.totalPoints.toLocaleString("en-US")}</span>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground">{text("لا يوجد عملاء بعد", "No customers yet")}</p>
        )}
      </CounterPanel>
    </div>
  );
}

// ============ CUSTOMERS TAB ============
function CustomersTab() {
  const { text, language, locale: dateLanguage } = useWorkspaceLanguage();
  const [search, setSearch] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<any>(null);
  const { data: allCustomers, isLoading, isError, refetch } = trpc.loyalty.customers.list.useQuery();

  const customers = useMemo(() => {
    if (!allCustomers) return [];
    if (!search) return allCustomers;
    const s = search.toLowerCase();
    return allCustomers.filter((c: any) =>
      (c.name && c.name.toLowerCase().includes(s)) ||
      c.phone.includes(s) || c.publicCode?.toLowerCase().includes(s)
    );
  }, [allCustomers, search]);

  return (
    <div className="space-y-4">
      <CounterToolbar label={text("أدوات سجل العملاء", "Customer search tools")}>
        <div className="relative w-full max-w-md">
          <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <label htmlFor="loyalty-customer-search" className="sr-only">{text("بحث بالاسم أو رقم الهاتف", "Search by name or phone")}</label>
          <Input
            id="loyalty-customer-search"
            placeholder={text("بحث بالاسم أو رقم الهاتف...", "Search by name or phone…")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="ps-10"
          />
        </div>
        {allCustomers && !isError && <p className="milon-v8-muted" role="status">{text("النتائج", "Results")}: <bdi>{customers.length}</bdi></p>}
      </CounterToolbar>

      <div className="counter-summary text-sm text-[var(--counter-muted)]">
        {text("نقاط الملف المحفوظ تخص رمزه، حتى مع هاتف مشترك أو بلا هاتف. الحسابات الهاتفية التاريخية منفصلة؛ لا تُنقل أرصدتها تلقائياً.", "Saved-profile points belong to its code, even with a shared or absent phone. Historical phone accounts stay separate; their balances are never claimed automatically.")}
      </div>

      <div className="counter-table-wrap">
        <div className="milon-v8-scroll overflow-x-auto" tabIndex={0} role="region" aria-label={text("سجل العملاء — قابل للتمرير أفقياً", "Customer register — horizontally scrollable")}>
          <table className="w-full min-w-[760px] text-sm">
            <caption className="sr-only">{text("سجل عملاء الولاء ونقاطهم ومشترياتهم", "Loyalty customers, points and purchases")}</caption>
            <thead>
              <tr className="border-b border-[var(--counter-line)] bg-[var(--counter-bar)]">
                <th scope="col" className="px-4 py-3 text-start font-bold text-[var(--counter-text)]">{text("العميل", "Customer")}</th>
                <th scope="col" className="px-4 py-3 text-start font-bold text-[var(--counter-text)]">{text("الهاتف", "Phone")}</th>
                <th scope="col" className="px-4 py-3 text-start font-bold text-[var(--counter-text)]">{text("المشتريات", "Purchases")}</th>
                <th scope="col" className="px-4 py-3 text-start font-bold text-[var(--counter-text)]">{text("إجمالي الإنفاق", "Total spent")}</th>
                <th scope="col" className="px-4 py-3 text-start font-bold text-[var(--counter-text)]">{text("النقاط", "Points")}</th>
                <th scope="col" className="px-4 py-3 text-start font-bold text-[var(--counter-text)]">{text("المستوى", "Tier")}</th>
                <th scope="col" className="px-4 py-3 text-start font-bold text-[var(--counter-text)]">{text("آخر زيارة", "Last visit")}</th>
              </tr>
            </thead>
            <tbody>
              {isError ? (
                <tr><td colSpan={7} className="py-8 text-center"><div role="alert">{text("تعذر تحميل العملاء.", "Customers could not be loaded.")}</div><Button variant="outline" onClick={() => void refetch()}>{text("إعادة المحاولة", "Retry")}</Button></td></tr>
              ) : isLoading || !allCustomers ? (
                <tr>
                  <td colSpan={7} className="text-center py-8">
                    <span role="status">{text("جارٍ تحميل العملاء…", "Loading customers…")}</span>
                  </td>
                </tr>
              ) : customers && customers.length > 0 ? (
                customers.map((customer: any) => (
                  <tr key={customer.id} className="border-b border-[var(--counter-grid)] last:border-0 hover:bg-[var(--counter-hover)]">
                    <td className="px-4 py-3 font-bold text-foreground" dir="auto">
                      <p>{customer.name || "—"}</p>
                      <p className="text-xs font-normal text-muted-foreground">
                        {customer.customerProfileId ? text("ملف محفوظ", "Saved profile") : text("حساب هاتفي تاريخي — ليس ملفاً مؤكداً", "Historical phone account — not a verified profile")}
                      </p>
                      {customer.customerProfileId && <bdi className="counter-num block text-xs">{customer.publicCode || customer.customerProfileId}</bdi>}
                      {customer.profileNote && <p className="text-xs font-normal">{customer.profileNote}</p>}
                      <Button type="button" variant="outline" size="sm" onClick={() => setSelectedCustomer(customer)}>{text("السجل والنقاط", "History and points")}</Button>
                    </td>
                    <td className="counter-num px-4 py-3 text-muted-foreground" dir="ltr">{customer.phone}</td>
                    <td className="px-4 py-3 text-foreground"><span className="counter-num">{customer.purchaseCount || 0}</span> {text("فاتورة", "invoices")}</td>
                    <td className="counter-num whitespace-nowrap px-4 py-3 text-foreground"><bdi>{(customer.totalSpent || 0).toLocaleString("en-US")} IQD</bdi></td>
                    <td className="px-4 py-3">
                      <span className="counter-status border border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--milon-ink)]">
                        <Star className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="counter-num">{customer.totalPoints.toLocaleString("en-US")}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <MembershipBadge level={customer.membershipLevel} />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {customer.lastVisit ? new Date(customer.lastVisit).toLocaleDateString(dateLanguage === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB") : "—"}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="text-center py-8 text-muted-foreground">
                    {allCustomers.length > 0 && search ? <><p role="status">{text("لا توجد نتائج مطابقة للبحث", "No matching search results")} «<bdi>{search}</bdi>»</p><Button variant="outline" onClick={() => setSearch("")}>{text("مسح البحث", "Clear search")}</Button></> : text("لا يوجد عملاء ولاء بعد. تظهر نقاط الملفات عند أول عملية شراء مؤهلة.", "No loyalty customers yet. Profile points appear after the first qualifying purchase.")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {selectedCustomer && <CustomerLoyaltyPoints customer={selectedCustomer} onClose={() => setSelectedCustomer(null)} />}
    </div>
  );
}

/** The selected row supplies the stable identity. A phone is never a profile selector. */
export function CustomerLoyaltyPoints({ customer, onClose }: { customer: any; onClose: () => void }) {
  const { text } = useWorkspaceLanguage();
  const canManage = useLoyaltyManage();
  const utils = trpc.useUtils();
  const identity = customer.customerProfileId ? { customerProfileId: customer.customerProfileId } : { phone: customer.phone };
  const history = trpc.loyalty.customers.history.useQuery(identity);
  const [points, setPoints] = useState("");
  const [reason, setReason] = useState("");
  const done = () => {
    void utils.loyalty.customers.list.invalidate(); void utils.loyalty.customers.history.invalidate();
    void utils.loyalty.stats.overview.invalidate(); setPoints(""); setReason("");
    toast.success(text("تم حفظ حركة النقاط", "Point transaction saved"));
  };
  const add = trpc.loyalty.customers.addPoints.useMutation({ onSuccess: done, onError: error => toast.error(error.message) });
  const deduct = trpc.loyalty.customers.deductPoints.useMutation({ onSuccess: done, onError: error => toast.error(error.message) });
  const busy = add.isPending || deduct.isPending;
  const valid = Number.isSafeInteger(Number(points)) && Number(points) > 0 && Number(points) <= 2147483647 && reason.trim().length > 0;
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="max-h-[85vh] overflow-y-auto" onEscapeKeyDown={event => { if (busy) event.preventDefault(); }} onInteractOutside={event => { if (busy) event.preventDefault(); }}>
      <DialogHeader><DialogTitle>{text("سجل نقاط العميل", "Customer point history")}</DialogTitle>
        <DialogDescription>{customer.name || customer.phone} — {customer.customerProfileId ? text("ملف محفوظ", "Saved profile") : text("حساب هاتفي تاريخي", "Historical phone account")}</DialogDescription>
      </DialogHeader>
      <bdi className="counter-num break-all">{customer.publicCode || customer.customerProfileId || customer.phone}</bdi>
      <p className="text-sm">{text("لا تُنقل النقاط التاريخية تلقائياً إلى هذا الملف.", "Historical points are never transferred to this profile automatically.")}</p>
      {history.isError ? <div role="alert"><p>{text("تعذر تحميل سجل النقاط", "Point history could not be loaded")}</p><Button variant="outline" onClick={() => void history.refetch()}>{text("إعادة المحاولة", "Retry")}</Button></div>
        : history.isLoading ? <p role="status">{text("جارٍ تحميل السجل…", "Loading history…")}</p>
        : <ul className="space-y-2" aria-label={text("حركات النقاط", "Point transactions")}>
          {history.data?.length ? history.data.map(row => <li key={row.id} className="border-b py-2 text-sm">
            <bdi className="counter-num">+{row.pointsAdded} / −{row.pointsDeducted}</bdi> — {row.reason}
            {row.notes && <p>{row.notes}</p>}
          </li>) : <li>{text("لا توجد حركات نقاط", "No point transactions")}</li>}
        </ul>}
      {canManage && <fieldset disabled={busy} className="space-y-3 border-t pt-3">
        <legend>{text("تعديل يدوي لنقاط الهوية المعروضة فقط", "Manual adjustment for the displayed identity only")}</legend>
        <label htmlFor="loyalty-adjust-points">{text("عدد النقاط", "Points")}</label>
        <Input id="loyalty-adjust-points" type="number" min="1" step="1" max="2147483647" value={points} onChange={event => setPoints(event.target.value)} />
        <label htmlFor="loyalty-adjust-reason">{text("سبب التعديل", "Adjustment reason")}</label>
        <Input id="loyalty-adjust-reason" maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={!valid || busy} onClick={() => { if (canManage && valid && !busy) add.mutate({ ...identity, points: Number(points), reason: reason.trim() }); }}>{text("إضافة نقاط", "Add points")}</Button>
          <Button variant="outline" disabled={!valid || busy} onClick={() => { if (canManage && valid && !busy) deduct.mutate({ ...identity, points: Number(points), reason: reason.trim() }); }}>{text("خصم نقاط", "Deduct points")}</Button>
        </div>
      </fieldset>}
      <DialogFooter><Button variant="outline" disabled={busy} onClick={onClose}>{text("إغلاق", "Close")}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

// ============ WHEEL TAB ============
function WheelTab() {
  const uiCopy = useDisplayCopy();
  const canManage = useLoyaltyManage();
  const { text } = useWorkspaceLanguage();
  const { data: prizes, isLoading, isError, refetch } = trpc.loyalty.wheel.prizes.useQuery();
  const utils = trpc.useUtils();
  const [showAddPrize, setShowAddPrize] = useState(false);
  const [editingPrize, setEditingPrize] = useState<any>(null);

  const addPrizeMutation = trpc.loyalty.wheel.addPrize.useMutation({
    onSuccess: () => {
      utils.loyalty.wheel.prizes.invalidate();
      setShowAddPrize(false);
      toast.success(text('تم إضافة الجائزة', 'Prize added'));
    },
    onError: (err) => toast.error(err.message),
  });

  const updatePrizeMutation = trpc.loyalty.wheel.updatePrize.useMutation({
    onSuccess: () => {
      utils.loyalty.wheel.prizes.invalidate();
      setEditingPrize(null);
      toast.success(text('تم تحديث الجائزة', 'Prize updated'));
    },
    onError: (err) => toast.error(err.message),
  });

  const deletePrizeMutation = trpc.loyalty.wheel.deletePrize.useMutation({
    onSuccess: () => {
      utils.loyalty.wheel.prizes.invalidate();
      toast.success(text('تم حذف الجائزة', 'Prize deleted'));
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <div className="space-y-4">
      <CounterPanel
        title={text('جوائز العجلة', 'Wheel prizes')}
        actions={canManage ?
          <Button onClick={() => { if (canManage) setShowAddPrize(true); }} size="sm" className="counter-action-primary gap-1.5">
            <Plus className="w-4 h-4" />
            {text('إضافة جائزة', 'Add prize')}
          </Button> : undefined
        }
      >
        <div className="counter-summary mb-4 text-sm text-[var(--counter-muted)]">
          <Package className="mt-0.5 h-4 w-4 shrink-0 text-[var(--counter-navy)]" aria-hidden="true" />
          <span>
            {text("اختر نوع الجائزة:", "Choose the prize type:")}{" "}
            {getPrizeTypeLabel("inventory_item", text)}{". "}
            {text("يُخصم الصنف تلقائياً عند الفوز.", "The item is deducted automatically from inventory when won.")}
          </span>
        </div>

        {prizes && prizes.length > 0 && <ProbabilityCheck prizes={prizes} />}

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {isError ? (
          <div role="alert" className="milon-v8-state col-span-full space-y-2 py-8 text-center"><p>{text("تعذر تحميل السجل. لا تعني هذه الحالة عدم وجود بيانات.", "The register could not be loaded. This does not mean it is empty.")}</p><Button variant="outline" onClick={() => void refetch()}>{text("إعادة المحاولة", "Retry")}</Button></div>
        ) : isLoading ? (
          <div className="col-span-full text-center py-8">
            <Spinner className="w-5 h-5 mx-auto" />
          </div>
        ) : prizes && prizes.length > 0 ? (
          prizes.map((prize: any) => (
            <div
              key={prize.id}
              className="space-y-3 border border-[var(--counter-line)] bg-[var(--counter-panel)] p-4"
              style={{ borderRightColor: prize.color, borderRightWidth: "3px" }}
            >
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-foreground">{prize.nameAr}</h4>
                {canManage && <div className="flex gap-1">
                  <Button variant="ghost" size="icon" className="h-11 w-11" onClick={() => { if (canManage) setEditingPrize(prize); }} aria-label={text(uiCopy`تعديل الجائزة ${prize.nameAr}`, `Edit prize ${prize.name || prize.nameAr}`)}>
                    <Pencil className="w-3.5 h-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-11 w-11 text-destructive"
                    onClick={() => {
                      if (confirm(text('هل تريد حذف هذه الجائزة؟', 'Delete this prize?'))) {
                        canManage && deletePrizeMutation.mutate({ id: prize.id });
                      }
                    }}
                    aria-label={text(uiCopy`حذف الجائزة ${prize.nameAr}`, `Delete prize ${prize.name || prize.nameAr}`)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>{text('النوع:', 'Type:')} {getPrizeTypeLabel(prize.prizeType, text)}</span>
                <span>{text('الاحتمال:', 'Probability:')} <span className="counter-num">{(parseFloat(prize.probability) * 100).toFixed(1)}%</span></span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>{text('التكلفة:', 'Cost:')} <span className="counter-num">{parseFloat(prize.realCost).toLocaleString("en-US")} IQD</span></span>
                {prize.prizeValue && <span>{text('القيمة:', 'Value:')} {prize.prizeValue}</span>}
              </div>
              <div className="flex items-center gap-2">
                <div className="h-3 w-3 border border-[var(--counter-line)]" style={{ backgroundColor: prize.color }} />
                <span className={`counter-status ${prize.isActive ? "bg-green-500/10 text-[var(--counter-success)]" : "bg-[var(--counter-bar)] text-[var(--counter-muted)]"}`}>{prize.isActive ? text('مفعّل', 'Enabled') : text('معطّل', 'Disabled')}</span>
              </div>
            </div>
          ))
        ) : (
          <div className="col-span-full text-center py-8 text-muted-foreground">
            <Gift className="w-10 h-10 mx-auto mb-2 opacity-30" />
            <p>{text('لا توجد جوائز. أضف جوائز لعجلة الحظ.', 'No prizes yet. Add prizes for the wheel.')}</p>
          </div>
        )}
      </div>
      </CounterPanel>

      {canManage && showAddPrize && (
        <PrizeDialog
          onClose={() => setShowAddPrize(false)}
          onSave={(data) => canManage && addPrizeMutation.mutate(data)}
          isLoading={addPrizeMutation.isPending}
        />
      )}

      {canManage && editingPrize && (
        <PrizeDialog
          prize={editingPrize}
          onClose={() => setEditingPrize(null)}
          onSave={(data) => canManage && updatePrizeMutation.mutate({ id: editingPrize.id, ...data })}
          isLoading={updatePrizeMutation.isPending}
        />
      )}
    </div>
  );
}

// ============ RAFFLE LINK SECTION ============
function RaffleLinkSection({ raffleId, raffleToken }: { raffleId: number; raffleToken: string | null }) {
  const canManage = useLoyaltyManage();
  const { text } = useWorkspaceLanguage();
  const utils = trpc.useUtils();
  const generateLinkMutation = trpc.loyalty.raffles.generateLink.useMutation({
    onSuccess: () => {
      utils.loyalty.raffles.list.invalidate();
      toast.success(text('تم إنشاء رابط السحب', 'Raffle link created'));
    },
    onError: (err: any) => toast.error(err.message),
  });

  if (raffleToken) {
    const link = `${window.location.origin}/play/${raffleToken}`;
    return (
      <div className="mt-3 flex items-center gap-2 border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-2">
        <Link2 className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" aria-hidden="true" />
        <code className="counter-num max-w-[220px] flex-1 overflow-x-auto border border-[var(--counter-line)] bg-[var(--counter-panel)] px-2 py-1 text-xs" dir="ltr">
          {link}
        </code>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void copyLoyaltyLink(link, text)}
          className="h-11 w-11 p-0"
          aria-label={text('نسخ رابط السحب', 'Copy raffle link')}
        >
          <Copy className="w-3 h-3" />
        </Button>
        {canManage && <Button
          size="sm"
          variant="ghost"
          onClick={() => canManage && generateLinkMutation.mutate({ raffleId })}
          disabled={generateLinkMutation.isPending}
          className="h-11 w-11 p-0"
          title={text('إعادة إنشاء الرابط', 'Regenerate link')}
          aria-label={text('إعادة إنشاء رابط السحب', 'Regenerate raffle link')}
        >
          <RefreshCw className={`w-3 h-3 ${generateLinkMutation.isPending ? 'animate-spin' : ''}`} />
        </Button>}
      </div>
    );
  }

  if (!canManage) return null;
  return (
    <div className="mt-3">
      <Button
        size="sm"
        variant="outline"
        onClick={() => canManage && generateLinkMutation.mutate({ raffleId })}
        disabled={generateLinkMutation.isPending}
        className="counter-action-secondary gap-1.5 text-xs"
      >
        {generateLinkMutation.isPending ? <Spinner className="w-3 h-3" /> : <Link2 className="w-3 h-3" />}
        {text('إنشاء رابط السحب', 'Create raffle link')}
      </Button>
    </div>
  );
}

// ============ RAFFLES TAB ============
function RafflesTab() {
  const canManage = useLoyaltyManage();
  const { text } = useWorkspaceLanguage();
  const { data: rafflesList, isLoading, isError, refetch } = trpc.loyalty.raffles.list.useQuery();
  const { data: stats } = trpc.loyalty.stats.overview.useQuery();
  const utils = trpc.useUtils();
  const [showAddRaffle, setShowAddRaffle] = useState(false);
  const [drawingRaffle, setDrawingRaffle] = useState<{ id: number; title: string } | null>(null);

  const createRaffleMutation = trpc.loyalty.raffles.create.useMutation({
    onSuccess: () => {
      utils.loyalty.raffles.list.invalidate();
      setShowAddRaffle(false);
      toast.success(text('تم إنشاء السحب', 'Raffle created'));
    },
    onError: (err: any) => toast.error(err.message),
  });

  const drawWinnerMutation = trpc.loyalty.raffles.draw.useMutation({
    retry: false,
    onSuccess: async () => {
      await utils.loyalty.raffles.list.invalidate();
    },
    onError: (err: any) => toast.error(err.message),
  });

  return (
    <div className="space-y-4">
      <CounterPanel
        title={text('السحوبات', 'Raffles')}
        actions={canManage ?
          <Button onClick={() => { if (canManage) setShowAddRaffle(true); }} size="sm" className="counter-action-primary gap-1.5">
            <Plus className="w-4 h-4" />
            {text('سحب جديد', 'New raffle')}
          </Button> : undefined
        }
      >
      <div className="counter-summary mb-4 text-sm text-[var(--counter-muted)]">
        {text('السحوبات متاحة فقط للعملاء الذين اشتروا فعلاً (لديهم فواتير مبيعات). العملاء ذوي المشتريات الأكثر لديهم فرصة أعلى للفوز.', 'Raffles are available only to customers with sales invoices. Customers with more purchases have a higher chance of winning.')}
      </div>

      <div className="space-y-3">
        {isError ? (
          <div role="alert" className="milon-v8-state space-y-2 py-8 text-center"><p>{text("تعذر تحميل السجل. لا تعني هذه الحالة عدم وجود بيانات.", "The register could not be loaded. This does not mean it is empty.")}</p><Button variant="outline" onClick={() => void refetch()}>{text("إعادة المحاولة", "Retry")}</Button></div>
        ) : isLoading ? (
          <div className="text-center py-8">
            <Spinner className="w-5 h-5 mx-auto" />
          </div>
        ) : rafflesList && rafflesList.length > 0 ? (
          rafflesList.map((raffle: any) => (
            <div key={raffle.id} className="border border-[var(--counter-line)] bg-[var(--counter-panel)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="font-bold text-foreground">{raffle.title}</h4>
                  <p className="text-xs text-muted-foreground mt-1">{raffle.prizeDescription || "—"}</p>
                </div>
                <div className="flex items-center gap-2">
                  <RaffleStatusBadge status={raffle.status} />
                  {canManage && (raffle.status === "active" || raffle.status === "upcoming") && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => { if (canManage) setDrawingRaffle({ id: raffle.id, title: raffle.title }); }}
                      disabled={drawWinnerMutation.isPending || isLoading || isError}
                      className="counter-action-secondary gap-1"
                    >
                      <Trophy className="w-3.5 h-3.5" />
                      {text('سحب الفائز', 'Draw winner')}
                    </Button>
                  )}
                </div>
              </div>
              {raffle.winnerPhone && (
                <div className="mt-3 flex items-center gap-2 border border-green-500/30 bg-green-500/10 p-2">
                  <Crown className="w-4 h-4 text-[var(--counter-success)]" aria-hidden="true" />
                  <span className="text-sm font-bold text-[var(--counter-success)]">{text('الفائز:', 'Winner:')} {raffle.winnerName || raffle.winnerPhone}</span>
                </div>
              )}
              {/* Raffle Link */}
              {(raffle.status === "active" || raffle.status === "upcoming") && (
                <RaffleLinkSection raffleId={raffle.id} raffleToken={raffle.raffleToken} />
              )}
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {raffle.drawDate && <span>{text('تاريخ السحب:', 'Draw date:')} {raffle.drawDate}</span>}
                {raffle.prizeCost && <span>{text('تكلفة الجائزة:', 'Prize cost:')} <span className="counter-num">{parseFloat(raffle.prizeCost).toLocaleString("en-US")} IQD</span></span>}
              </div>
            </div>
          ))
        ) : (
          <div className="text-center py-8 text-muted-foreground">
            <Trophy className="w-10 h-10 mx-auto mb-2 opacity-30" />
            <p>{text('لا توجد سحوبات. أنشئ سحب جديد لمكافأة عملائك.', 'No raffles yet. Create a raffle to reward your customers.')}</p>
          </div>
        )}
      </div>
      </CounterPanel>

      {canManage && showAddRaffle && (
        <RaffleDialog
          onClose={() => setShowAddRaffle(false)}
          onSave={(data) => canManage && createRaffleMutation.mutate(data)}
          isLoading={createRaffleMutation.isPending}
        />
      )}

      <RaffleDrawGame
        isOpen={canManage && !!drawingRaffle}
        onClose={() => setDrawingRaffle(null)}
        raffleTitle={drawingRaffle?.title || ""}
        participantCount={stats?.totalCustomers || 0}
        onDraw={async () => {
          if (!canManage || !drawingRaffle) throw new Error("No raffle selected");
          // A manual retry must use the current server status, never a stale row.
          const current = await refetch();
          const selected = current.data?.find((raffle: any) => raffle.id === drawingRaffle.id);
          if (current.isError || !selected) throw new Error(text("تعذر التحقق من السحب. أعد قراءة السجل.", "Could not verify the raffle. Read the list again."));
          if (selected.status !== "active" && selected.status !== "upcoming") throw new Error(text("لم يعد السحب متاحاً. تم تحديث السجل.", "This raffle is no longer available. The list has been refreshed."));
          let result;
          try {
            result = await drawWinnerMutation.mutateAsync({ raffleId: drawingRaffle.id });
          } catch (error) {
            // Reads only: rejection must never resubmit the draw automatically.
            await refetch();
            throw error;
          }
          return {
            winnerName: result.winner?.name || "مجهول",
            winnerPhone: result.winner?.phone || "",
            prize: selected.prizeDescription || "",
          };
        }}
      />
    </div>
  );
}

// ============ PREDICTIONS TAB ============
function PredictionsTab() {
  const uiCopy = useDisplayCopy();
  const canManage = useLoyaltyManage();
  const { text, isRtl, language, locale: dateLanguage } = useWorkspaceLanguage();
  const { data: contestsList, isLoading, isError, refetch } = trpc.loyalty.predictions.list.useQuery();
  const utils = trpc.useUtils();
  const [showCreate, setShowCreate] = useState(false);
  const [showEntries, setShowEntries] = useState<number | null>(null);
  const [closeContest, setCloseContest] = useState<{ id: number; title: string; options: string } | null>(null);
  const [correctOption, setCorrectOption] = useState("");

  const createMutation = trpc.loyalty.predictions.create.useMutation({
    onSuccess: (data) => {
      utils.loyalty.predictions.list.invalidate();
      setShowCreate(false);
      toast.success(text('تم إنشاء المسابقة', 'Contest created'));
    },
    onError: (err: any) => toast.error(err.message),
  });

  const closeMutation = trpc.loyalty.predictions.close.useMutation({
    onSuccess: (data) => {
      utils.loyalty.predictions.list.invalidate();
      setCloseContest(null);
      setCorrectOption("");
      toast.success(text(uiCopy`تم إغلاق المسابقة - ${data.winnersCount} فائز من ${data.totalEntries} مشارك`, `Contest closed — ${data.winnersCount} winners from ${data.totalEntries} participants`));
    },
    onError: (err: any) => toast.error(err.message),
  });

  const deleteMutation = trpc.loyalty.predictions.delete.useMutation({
    onSuccess: () => {
      utils.loyalty.predictions.list.invalidate();
      toast.success(text('تم حذف المسابقة', 'Contest deleted'));
    },
    onError: (err: any) => toast.error(err.message),
  });

  return (
    <div className="space-y-4">
      <CounterPanel
        title={text('مسابقات التوقع', 'Prediction contests')}
        actions={canManage ?
          <Button onClick={() => { if (canManage) setShowCreate(true); }} size="sm" className="counter-action-primary gap-1.5">
            <Plus className="w-4 h-4" />
            {text('مسابقة جديدة', 'New contest')}
          </Button> : undefined
        }
      >
      <div className="counter-summary mb-4 text-sm text-[var(--counter-muted)]">
        {text('أنشئ مسابقات توقع (مثل نتائج مباريات) وشاركها مع الزبائن. عند انتهاء الحدث، أغلق المسابقة وحدد الإجابة الصحيحة ليتم تحديد الفائزين تلقائياً.', 'Create prediction contests and share them with customers. After the event, close the contest and choose the correct answer to determine winners automatically.')}
      </div>

      <div className="space-y-3">
        {isError ? (
          <div role="alert" className="milon-v8-state space-y-2 py-8 text-center"><p>{text("تعذر تحميل السجل. لا تعني هذه الحالة عدم وجود بيانات.", "The register could not be loaded. This does not mean it is empty.")}</p><Button variant="outline" onClick={() => void refetch()}>{text("إعادة المحاولة", "Retry")}</Button></div>
        ) : isLoading ? (
          <div className="text-center py-8">
            <Spinner className="w-5 h-5 mx-auto" />
          </div>
        ) : contestsList && contestsList.length > 0 ? (
          contestsList.map((contest: any) => {
            const options = JSON.parse(contest.options || '[]') as string[];
            const isActive = contest.status === 'active';
            const isCompleted = contest.status === 'completed';
            return (
              <div key={contest.id} className="border border-[var(--counter-line)] bg-[var(--counter-panel)] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <h4 className="font-bold text-foreground">{contest.title}</h4>
                      <span className={`counter-status ${
                        isActive ? 'bg-green-500/10 text-[var(--counter-success)]' : 'bg-[var(--counter-bar)] text-[var(--counter-muted)]'
                      }`}>
                        {isActive ? text('نشط', 'Active') : text('مكتمل', 'Completed')}
                      </span>
                    </div>
                    {contest.description && (
                      <p className="text-xs text-muted-foreground mt-1">{contest.description}</p>
                    )}
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {options.map((opt: string) => (
                        <span key={opt} className={`border px-2 py-1 text-xs ${
                          contest.correctOption === opt
                            ? 'border-green-500/40 bg-green-500/10 text-[var(--counter-success)] font-bold'
                            : 'border-[var(--counter-grid)] bg-[var(--counter-bar)] text-muted-foreground'
                        }`}>
                          {opt} {contest.correctOption === opt && '✓'}
                        </span>
                      ))}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1"><Trophy className="w-3 h-3" />{contest.prizeDescription}</span>
                      <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{new Date(contest.deadline).toLocaleString(dateLanguage === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB")}</span>
                    </div>
                    {contest.contestToken && isActive && (
                      <div className="mt-2 flex items-center gap-2">
                        <code className="counter-num max-w-[200px] overflow-x-auto border border-[var(--counter-line)] bg-[var(--counter-bar)] px-2 py-1 text-xs" dir="ltr">
                          {window.location.origin}/play/{contest.contestToken}
                        </code>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void copyLoyaltyLink(`${window.location.origin}/play/${contest.contestToken}`, text)}
                          className="h-11 w-11 p-0"
                          aria-label={text('نسخ رابط المسابقة', 'Copy contest link')}
                        >
                          <Copy className="w-3 h-3" />
                        </Button>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setShowEntries(contest.id)}
                      className="counter-action-secondary text-xs"
                    >
                      {text('المشاركين', 'Participants')}
                    </Button>
                    {canManage && isActive && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => { if (!canManage) return; setCorrectOption(""); setCloseContest({ id: contest.id, title: contest.title, options: contest.options }); }}
                        className="counter-action-secondary gap-1 text-xs"
                      >
                        <Check className="w-3 h-3" />
                        {text('إغلاق', 'Close')}
                      </Button>
                    )}
                    {canManage && <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => { if (confirm(text('حذف المسابقة؟', 'Delete contest?'))) canManage && deleteMutation.mutate({ id: contest.id }); }}
                      className="h-11 w-11 p-0 text-destructive"
                      aria-label={text(uiCopy`حذف المسابقة ${contest.title}`, `Delete contest ${contest.title}`)}
                    >
                      <Trash2 className="w-3 h-3" />
                    </Button>}
                  </div>
                </div>
              </div>
            );
          })
        ) : (
          <div className="text-center py-8 text-muted-foreground">
            <Target className="w-10 h-10 mx-auto mb-2 opacity-30" />
            <p>{text('لا توجد مسابقات. أنشئ مسابقة توقع جديدة!', 'No contests yet. Create a prediction contest.')}</p>
          </div>
        )}
      </div>
      </CounterPanel>

      {canManage && showCreate && (
        <PredictionContestDialog
          onClose={() => setShowCreate(false)}
          onSave={(data) => canManage && createMutation.mutate(data)}
          isLoading={createMutation.isPending}
        />
      )}

      {canManage && closeContest && (
        <Dialog open onOpenChange={(open) => { if (!open && !closeMutation.isPending) { setCloseContest(null); setCorrectOption(""); } }}>
          <DialogContent showCloseButton={!closeMutation.isPending} className="max-w-sm" dir={isRtl ? "rtl" : "ltr"}>
            <DialogHeader>
              <DialogTitle>{text('إغلاق المسابقة:', 'Close contest:')} {closeContest.title}</DialogTitle>
              <DialogDescription>{text("حدد الإجابة الصحيحة لهذه المسابقة قبل تأكيد الإغلاق.", "Choose the correct answer for this contest before confirming closure.")}</DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">{text('اختر الإجابة الصحيحة:', 'Choose the correct answer:')}</p>
              <div className="grid grid-cols-2 gap-2">
                {(JSON.parse(closeContest.options || '[]') as string[]).map((opt) => (
                  <button
                    key={opt}
                    onClick={() => setCorrectOption(opt)}
                    disabled={closeMutation.isPending}
                    aria-pressed={correctOption === opt}
                    className={`min-h-11 border px-3 py-2 text-sm font-medium transition-colors ${
                      correctOption === opt
                        ? 'border-green-500 bg-green-500/10 text-[var(--counter-success)]'
                        : 'border-[var(--counter-line)] bg-[var(--counter-panel)] text-foreground hover:bg-[var(--counter-hover)]'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>
            <DialogFooter className="milon-v8-dialog-footer">
              <Button variant="outline" disabled={closeMutation.isPending} onClick={() => { setCloseContest(null); setCorrectOption(""); }} className="counter-action-secondary">{text('إلغاء', 'Cancel')}</Button>
              <Button
                onClick={() => canManage && closeMutation.mutate({ contestId: closeContest.id, correctOption })}
                disabled={!correctOption || closeMutation.isPending}
                className="counter-action-primary"
              >
                {closeMutation.isPending && <Spinner className="w-4 h-4 ml-2" />}
                {text('تأكيد وإغلاق', 'Confirm and close')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {showEntries && (
        <PredictionEntriesDialog
          contestId={showEntries}
          onClose={() => setShowEntries(null)}
        />
      )}
    </div>
  );
}

// ============ PREDICTION CONTEST DIALOG ============
function PredictionContestDialog({
  onClose,
  onSave,
  isLoading,
}: {
  onClose: () => void;
  onSave: (data: any) => void;
  isLoading: boolean;
}) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl } = useWorkspaceLanguage();
  const [form, setForm] = useState({
    title: "",
    description: "",
    options: ["" , ""],
    prizeDescription: "",
    prizeCost: "0",
    deadline: "",
    inventoryId: "",
  });
  const [showProductPicker, setShowProductPicker] = useState(false);

  const addOption = () => setForm({ ...form, options: [...form.options, ""] });
  const removeOption = (i: number) => {
    if (form.options.length <= 2) return;
    setForm({ ...form, options: form.options.filter((_, idx) => idx !== i) });
  };
  const updateOption = (i: number, val: string) => {
    const opts = [...form.options];
    opts[i] = val;
    setForm({ ...form, options: opts });
  };

  const handleSubmit = () => {
    if (!form.title) { toast.error(text('أدخل عنوان المسابقة', 'Enter a contest title')); return; }
    if (!form.prizeDescription) { toast.error(text('أدخل وصف الجائزة', 'Enter a prize description')); return; }
    if (!form.deadline) { toast.error(text('حدد الموعد النهائي', 'Choose a deadline')); return; }
    const validOptions = form.options.filter(o => o.trim());
    if (validOptions.length < 2) { toast.error(text('أدخل خيارين على الأقل', 'Enter at least two options')); return; }

    onSave({
      title: form.title,
      description: form.description || undefined,
      options: validOptions,
      prizeDescription: form.prizeDescription,
      prizeCost: parseFloat(form.prizeCost) || 0,
      inventoryId: form.inventoryId || undefined,
      deadline: new Date(form.deadline).getTime(),
    });
  };

  return (
    <>
    {!showProductPicker && (
    <Dialog open onOpenChange={(open) => { if (!open && !isLoading) onClose(); }}>
      <DialogContent showCloseButton={!isLoading} className="max-w-md" dir={isRtl ? "rtl" : "ltr"}>
        <DialogHeader>
          <DialogTitle>{text('مسابقة توقع جديدة', 'New prediction contest')}</DialogTitle>
          <DialogDescription>{text("أدخل تفاصيل المسابقة وخياراتها وجائزتها وموعدها النهائي.", "Enter the contest details, options, prize and deadline.")}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={isLoading} className="milon-v8-dialog-body min-w-0 space-y-4">
          <div>
            <label htmlFor="loyalty-field-2" className="text-xs text-muted-foreground mb-1 block">{text('عنوان المسابقة', 'Contest title')}</label>
            <Input id="loyalty-field-2" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={text('مثال: توقع نتيجة مباراة ريال مدريد vs برشلونة', 'Example: predict Real Madrid vs Barcelona')} />
          </div>
          <div>
            <label htmlFor="loyalty-field-3" className="text-xs text-muted-foreground mb-1 block">{text('وصف (اختياري)', 'Description (optional)')}</label>
            <Input id="loyalty-field-3" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={text('تفاصيل إضافية...', 'Additional details…')} />
          </div>

          {/* Options */}
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">{text('الخيارات (التوقعات الممكنة)', 'Options (possible predictions)')}</label>
            <div className="space-y-2">
              {form.options.map((opt, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    value={opt}
                    onChange={(e) => updateOption(i, e.target.value)}
                    aria-label={text(uiCopy`الخيار ${i + 1}`, `Option ${i + 1}`)} placeholder={text(uiCopy`الخيار ${i + 1}`, `Option ${i + 1}`)}
                    className="flex-1"
                  />
                  {form.options.length > 2 && (
                    <Button size="sm" variant="ghost" onClick={() => removeOption(i)} className="h-11 w-11 p-0 text-destructive" aria-label={text(uiCopy`حذف الخيار ${i + 1}`, `Remove option ${i + 1}`)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              ))}
              {form.options.length < 10 && (
                <Button size="sm" variant="outline" onClick={addOption} className="counter-action-secondary w-full text-xs gap-1">
                  <Plus className="w-3 h-3" />
                  {text('إضافة خيار', 'Add option')}
                </Button>
              )}
            </div>
          </div>

          {/* Prize */}
          <div className="space-y-2">
            <label htmlFor={form.inventoryId ? undefined : "loyalty-prediction-prize"} className="text-xs text-muted-foreground mb-1 block font-medium">{text('الجائزة', 'Prize')}</label>
            {form.inventoryId ? (
              <div className="flex items-center gap-3 border border-[var(--counter-line)] bg-[var(--counter-bar)] p-3">
                <Trophy className="w-5 h-5 text-[var(--counter-orange)]" aria-hidden="true" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium break-words">{form.prizeDescription}</p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setForm(prev => ({ ...prev, prizeDescription: "", prizeCost: "0", inventoryId: "" }))} className="text-xs text-destructive">{text('مسح', 'Clear')}</Button>
              </div>
            ) : (
              <div className="space-y-2">
                <Input id="loyalty-prediction-prize"
                  value={form.prizeDescription}
                  onChange={(e) => setForm({ ...form, prizeDescription: e.target.value })}
                  placeholder={text('اكتب اسم الجائزة...', 'Enter the prize name…')}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowProductPicker(true)}
                  className="counter-action-secondary w-full border-dashed border-2 gap-2 text-xs"
                >
                  <Package className="w-4 h-4 text-primary" />
                  {text('اختر منتج من المخزن كجائزة', 'Select an inventory prize')}
                </Button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="loyalty-field-4" className="text-xs text-muted-foreground mb-1 block">{text('تكلفة الجائزة (IQD)', 'Prize cost (IQD)')}</label>
              <Input id="loyalty-field-4" type="number" value={form.prizeCost} onChange={(e) => setForm({ ...form, prizeCost: e.target.value })} />
            </div>
            <div>
              <label htmlFor="loyalty-field-5" className="text-xs text-muted-foreground mb-1 block">{text('الموعد النهائي', 'Deadline')}</label>
              <Input id="loyalty-field-5" type="datetime-local" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} />
            </div>
          </div>
        </fieldset>
        <DialogFooter className="milon-v8-dialog-footer">
          <Button variant="outline" disabled={isLoading} onClick={onClose} className="counter-action-secondary">{text('إلغاء', 'Cancel')}</Button>
          <Button onClick={handleSubmit} disabled={isLoading} className="counter-action-primary">
            {isLoading && <Spinner className="w-4 h-4 ml-2" />}
            {text('إنشاء', 'Create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    )}

    {showProductPicker && (
      <InventoryProductPicker
        isOpen={showProductPicker}
        onClose={() => setShowProductPicker(false)}
        onSelect={(item) => {
          setForm(prev => ({
            ...prev,
            prizeDescription: `${item.name}${item.model ? ` ${item.model}` : ""}${item.color ? ` - ${item.color}` : ""}${item.storage ? ` ${item.storage}` : ""}`,
            prizeCost: (item.salePriceDinar || item.totalCostDinar || item.purchasePriceDinar || 0).toString(),
            inventoryId: item.id,
          }));
          setShowProductPicker(false);
        }}
        title={text('اختر منتج كجائزة للمسابقة', 'Choose a contest prize')}
      />
    )}
    </>
  );
}

// ============ PREDICTION ENTRIES DIALOG ============
function PredictionEntriesDialog({ contestId, onClose }: { contestId: number; onClose: () => void }) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl } = useWorkspaceLanguage();
  const { data: entries, isLoading, isError, refetch } = trpc.loyalty.predictions.getEntries.useQuery({ contestId });

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md max-h-[80vh] overflow-y-auto" dir={isRtl ? "rtl" : "ltr"}>
        <DialogHeader>
          <DialogTitle>{text('المشاركين', 'Participants')}</DialogTitle>
          <DialogDescription>{text("مشاركات المسابقة المختارة وخيارات العملاء.", "Entries and customer choices for the selected contest.")}</DialogDescription>
        </DialogHeader>
        {isError ? (
          <div role="alert" className="milon-v8-state space-y-2 py-8 text-center"><p>{text("تعذر تحميل السجل. لا تعني هذه الحالة عدم وجود بيانات.", "The register could not be loaded. This does not mean it is empty.")}</p><Button variant="outline" onClick={() => void refetch()}>{text("إعادة المحاولة", "Retry")}</Button></div>
        ) : isLoading ? (
          <div className="text-center py-6">
            <Spinner className="w-5 h-5 mx-auto" />
          </div>
        ) : entries && entries.length > 0 ? (
          <div className="space-y-2">
            {entries.map((entry: any) => (
              <div key={entry.id} className="flex items-center justify-between gap-3 border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3">
                <div>
                  <p className="text-sm font-bold">{entry.customerName}</p>
                  <p className="counter-num text-xs text-muted-foreground" dir="ltr">{entry.customerPhone}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="border border-[var(--counter-line)] bg-[var(--counter-panel)] px-2 py-1 text-xs">{entry.selectedOption}</span>
                  {entry.isWinner && (
                    <span className="counter-status bg-green-500/10 text-[var(--counter-success)]">{text('فائز ✓', 'Winner ✓')}</span>
                  )}
                </div>
              </div>
            ))}
            <p className="text-xs text-muted-foreground text-center pt-2">{text('إجمالي:', 'Total:')} {entries.length}{uiCopy(" مشارك")}</p>
          </div>
        ) : (
          <p className="text-center py-6 text-muted-foreground text-sm">{text('لا يوجد مشاركين بعد', 'No participants yet')}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ============ SETTINGS TAB ============
function SettingsTab() {
  const uiCopy = useDisplayCopy();
  const canManage = useLoyaltyManage();
  const { text, isRtl } = useWorkspaceLanguage();
  const { data: settings, isLoading, isError, refetch } = trpc.loyalty.settings.get.useQuery();
  const utils = trpc.useUtils();

  const [form, setForm] = useState({
    pointsPer1000Iqd: 1,
    pointsFor1000Discount: 8,
    maxDiscountPct: "0.0300",
    minInvoiceForSpin: 25000,
    raffleBudgetPct: "0.0500",
    maxLoyaltyCostPct: "0.4000",
    isActive: true,
    gameEnabled: false,
    gameDisabledMessage: "",
    spinLimitPerDay: 1,
  });

  const [dirty, setDirty] = useState(false);
  const initialized = useRef(false);
  useWorkspaceLeaveGuard(canManage && dirty, text("إعدادات الولاء غير محفوظة. هل تريد الخروج؟", "Loyalty settings are not saved. Leave?"));

  // Sync form with loaded settings (proper useEffect pattern)
  useEffect(() => {
    if (settings && (!initialized.current || !dirty)) {
      initialized.current = true;
      setForm({
        pointsPer1000Iqd: settings.pointsPer1000Iqd,
        pointsFor1000Discount: settings.pointsFor1000Discount,
        maxDiscountPct: settings.maxDiscountPct,
        minInvoiceForSpin: settings.minInvoiceForSpin,
        raffleBudgetPct: settings.raffleBudgetPct,
        maxLoyaltyCostPct: settings.maxLoyaltyCostPct,
        isActive: settings.isActive,
        gameEnabled: (settings as any).gameEnabled ?? false,
        gameDisabledMessage: (settings as any).gameDisabledMessage || "",
        spinLimitPerDay: (settings as any).spinLimitPerDay ?? 1,
      });
    }
  }, [settings]);

  const updateMutation = trpc.loyalty.settings.update.useMutation({
    onSuccess: () => {
      utils.loyalty.settings.get.invalidate();
      setDirty(false);
      toast.success(text('تم حفظ الإعدادات', 'Settings saved'));
    },
    onError: (err) => toast.error(err.message),
  });

  const handleSave = () => {
    if (!canManage || updateMutation.isPending || !settings) return;
    updateMutation.mutate({
      pointsPer1000Iqd: form.pointsPer1000Iqd,
      pointsFor1000Discount: form.pointsFor1000Discount,
      maxDiscountPct: parseFloat(form.maxDiscountPct),
      minInvoiceForSpin: form.minInvoiceForSpin,
      raffleBudgetPct: parseFloat(form.raffleBudgetPct),
      maxLoyaltyCostPct: parseFloat(form.maxLoyaltyCostPct),
      isActive: form.isActive,
      gameEnabled: form.gameEnabled,
      gameDisabledMessage: form.gameDisabledMessage,
      spinLimitPerDay: form.spinLimitPerDay,
    });
  };

  // Game link - token based
  const gameLinkQuery = trpc.loyalty.settings.getGameLink.useQuery();
  const generateLinkMutation = trpc.loyalty.settings.generateGameLink.useMutation({
    onSuccess: () => {
      utils.loyalty.settings.getGameLink.invalidate();
      toast.success(text('تم إنشاء رابط جديد', 'New link created'));
    },
    onError: (err) => toast.error(err.message),
  });
  // Stop link = disable game (which clears token on server)
  const stopLinkMutation = trpc.loyalty.settings.update.useMutation({
    onSuccess: () => {
      utils.loyalty.settings.getGameLink.invalidate();
      utils.loyalty.settings.get.invalidate();
      setForm(prev => ({ ...prev, gameEnabled: false }));
      toast.success(text('تم إيقاف الرابط', 'Link stopped'));
    },
    onError: (err: any) => toast.error(err.message),
  });
  const gameToken = gameLinkQuery.data?.token || null;
  const gameLink = gameToken ? `${window.location.origin}/play/${gameToken}` : '';

  if (isError) {
    return <div className="milon-v8-state space-y-3" role="alert"><p>{text("تعذر تحميل الإعدادات المحفوظة. لم تُعرض القيم الافتراضية كإعدادات محفوظة.", "Saved settings could not be loaded. Defaults are not shown as saved settings.")}</p><Button variant="outline" onClick={() => void refetch()}>{text("إعادة المحاولة", "Retry")}</Button></div>;
  }

  if (isLoading || !settings) {
    return (
      <div className="milon-v8-state text-center py-8" role="status">
        {text("جارٍ تحميل الإعدادات…", "Loading settings…")}
      </div>
    );
  }

  return (
    <fieldset disabled={!canManage} className="max-w-3xl space-y-4" onChangeCapture={() => { if (canManage) setDirty(true); }}>
      {/* Active Toggle */}
      <div className="border border-[var(--counter-line)] bg-[var(--counter-panel)] p-5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-bold text-foreground">{text('تفعيل نظام الولاء', 'Enable loyalty system')}</h3>
            <p className="text-xs text-muted-foreground mt-1">{text('عند التعطيل لن يتم منح نقاط جديدة', 'When disabled, no new points will be granted')}</p>
          </div>
          <button
            onClick={() => { if (canManage) { setDirty(true); setForm({ ...form, isActive: !form.isActive }); } }}
            className={`relative h-11 w-14 shrink-0 rounded-full border transition-colors ${
              form.isActive ? "border-[var(--counter-success)] bg-[var(--counter-success)]" : "border-[var(--counter-line)] bg-[var(--counter-bar)]"
            }`}
            aria-label={text('تفعيل نظام الولاء', 'Enable loyalty system')}
            aria-pressed={form.isActive}
          >
            <div
              className={`absolute top-3 h-5 w-5 rounded-full bg-white transition-all ${
                form.isActive ? "end-2" : "end-7"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Points Settings */}
      <div className="space-y-4 border border-[var(--counter-line)] bg-[var(--counter-panel)] p-5">
        <h3 className="flex items-center gap-2 font-bold text-foreground">
          <Star className="w-4 h-4 text-[var(--counter-orange)]" />
          {text('إعدادات النقاط', 'Points settings')}
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="loyalty-field-6" className="text-xs text-muted-foreground mb-1 block">{text('نقاط لكل 1,000 دينار', 'Points per 1,000 IQD')}</label>
            <Input id="loyalty-field-6"
              type="number"
              value={form.pointsPer1000Iqd}
              onChange={(e) => setForm({ ...form, pointsPer1000Iqd: parseInt(e.target.value) || 1 })}
            />
          </div>
          <div>
            <label htmlFor="loyalty-field-7" className="text-xs text-muted-foreground mb-1 block">{text('نقاط مطلوبة لـ 1,000 دينار خصم', 'Points required for a 1,000 IQD discount')}</label>
            <Input id="loyalty-field-7"
              type="number"
              value={form.pointsFor1000Discount}
              onChange={(e) => setForm({ ...form, pointsFor1000Discount: parseInt(e.target.value) || 8 })}
            />
          </div>
        </div>
      </div>

      {/* Discount Settings */}
      <div className="space-y-4 border border-[var(--counter-line)] bg-[var(--counter-panel)] p-5">
        <h3 className="flex items-center gap-2 font-bold text-foreground">
          <Percent className="w-4 h-4 text-[var(--counter-navy)]" />
          {text('إعدادات الخصم و Auto-Guard', 'Discount and Auto-Guard settings')}
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="loyalty-field-8" className="text-xs text-muted-foreground mb-1 block">{text('أقصى خصم من الفاتورة (%)', 'Maximum invoice discount (%)')}</label>
            <Input id="loyalty-field-8"
              type="number"
              step="0.01"
              value={(parseFloat(form.maxDiscountPct) * 100).toFixed(1)}
              onChange={(e) => setForm({ ...form, maxDiscountPct: (parseFloat(e.target.value) / 100).toFixed(4) })}
            />
          </div>
          <div>
            <label htmlFor="loyalty-field-9" className="text-xs text-muted-foreground mb-1 block">{text('سقف تكلفة الولاء من الربح (%)', 'Loyalty cost ceiling as a share of profit (%)')}</label>
            <Input id="loyalty-field-9"
              type="number"
              step="0.01"
              value={(parseFloat(form.maxLoyaltyCostPct) * 100).toFixed(1)}
              onChange={(e) => setForm({ ...form, maxLoyaltyCostPct: (parseFloat(e.target.value) / 100).toFixed(4) })}
            />
          </div>
        </div>
        <p lang="ar" dir="rtl" className="border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3 text-xs text-muted-foreground">
          <strong>Auto-Guard:</strong>{uiCopy(" يمنع أي عملية خصم تتجاوز ")}{(parseFloat(form.maxLoyaltyCostPct) * 100).toFixed(0)}{uiCopy("% من ربح الفاتورة. هذا يضمن أنك لن تخسر أبداً.")}</p>
        {!isRtl && <p className="text-sm text-[var(--milon-muted)]">{text("النص المعتمد لـ Auto-Guard متاح بالعربية.", "The approved Auto-Guard text is available in Arabic.")}</p>}
      </div>

      {/* Spin Wheel Settings */}
      <div className="space-y-4 border border-[var(--counter-line)] bg-[var(--counter-panel)] p-5">
        <h3 className="flex items-center gap-2 font-bold text-foreground">
          <Gift className="w-4 h-4 text-[var(--counter-navy)]" />
          {text('إعدادات عجلة الحظ', 'Prize wheel settings')}
        </h3>
        <div>
          <label htmlFor="loyalty-field-10" className="text-xs text-muted-foreground mb-1 block">{text('الحد الأدنى للفاتورة (دينار)', 'Minimum invoice amount (IQD)')}</label>
          <Input id="loyalty-field-10"
            type="number"
            value={form.minInvoiceForSpin}
            onChange={(e) => setForm({ ...form, minInvoiceForSpin: parseInt(e.target.value) || 25000 })}
          />
          <p className="text-xs text-muted-foreground mt-1">{text('الفواتير بقيمة أقل من هذا المبلغ لن تؤهل لتدوير العجلة', 'Invoices below this amount are not eligible for a wheel spin')}</p>
        </div>
      </div>

      {/* Raffle Settings */}
      <div className="space-y-4 border border-[var(--counter-line)] bg-[var(--counter-panel)] p-5">
        <h3 className="flex items-center gap-2 font-bold text-foreground">
          <Trophy className="w-4 h-4 text-[var(--counter-success)]" />
          {text('إعدادات السحوبات', 'Raffle settings')}
        </h3>
        <div>
          <label htmlFor="loyalty-field-11" className="text-xs text-muted-foreground mb-1 block">{text('نسبة ميزانية السحب من الربح الشهري (%)', 'Raffle budget as a share of monthly profit (%)')}</label>
          <Input id="loyalty-field-11"
            type="number"
            step="0.01"
            value={(parseFloat(form.raffleBudgetPct) * 100).toFixed(1)}
            onChange={(e) => setForm({ ...form, raffleBudgetPct: (parseFloat(e.target.value) / 100).toFixed(4) })}
          />
        </div>
      </div>

      {/* Game Control */}
      <div className="space-y-4 border border-[var(--counter-line)] bg-[var(--counter-panel)] p-5">
        <h3 className="flex items-center gap-2 font-bold text-foreground">
          <Gift className="w-4 h-4 text-[var(--counter-orange)]" />
          {text('لعبة الزبائن (رابط عام)', 'Customer game (public link)')}
        </h3>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm text-foreground">{text('تشغيل اللعبة', 'Enable game')}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{text('عند التشغيل، يمكن للزبائن فتح الرابط واللعب', 'When enabled, customers can open the link and play')}</p>
            <p className="mt-1 text-sm text-[var(--milon-muted)]">{text("هذا خيار في المسودة ويُطبق عند حفظ الإعدادات.", "This is a draft option applied when settings are saved.")}</p>
            {form.gameEnabled !== ((settings as any).gameEnabled ?? false) && <p className="mt-1 text-sm text-[var(--milon-warning)]" role="status">{text("تغيير تشغيل اللعبة غير محفوظ", "Game enablement change is not saved")}</p>}
            <p className="mt-1 text-sm">{text("التشغيل المحفوظ", "Saved enablement")}: {((settings as any).gameEnabled ?? false) ? text("مفعّل", "Enabled") : text("معطّل", "Disabled")}</p>
          </div>
          <button
            onClick={() => { if (canManage) { setDirty(true); setForm({ ...form, gameEnabled: !form.gameEnabled }); } }}
            className={`relative h-11 w-14 shrink-0 rounded-full border transition-colors ${
              form.gameEnabled ? "border-[var(--counter-success)] bg-[var(--counter-success)]" : "border-[var(--counter-line)] bg-[var(--counter-bar)]"
            }`}
            aria-label={text('تشغيل لعبة الزبائن', 'Enable customer game')}
            aria-pressed={form.gameEnabled}
          >
            <div
              className={`absolute top-3 h-5 w-5 rounded-full bg-white transition-all ${
                form.gameEnabled ? "end-2" : "end-7"
              }`}
            />
          </button>
        </div>

        {form.gameEnabled && (
          <div className="space-y-3">
            {gameToken ? (
              <div className="border border-green-500/30 bg-green-500/10 p-3">
                <p className="mb-1 text-xs font-bold text-[var(--counter-success)]">{text('رابط اللعبة النشط:', 'Active game link:')}</p>
                <div className="flex items-center gap-2">
                  <code className="counter-num flex-1 overflow-x-auto border border-[var(--counter-line)] bg-[var(--counter-panel)] px-2 py-1 text-xs" dir="ltr">
                    {gameLink}
                  </code>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void copyLoyaltyLink(gameLink, text)}
                    className="counter-action-secondary gap-1 text-xs"
                  >
                    <Copy className="w-3 h-3" />
                    {text('نسخ', 'Copy')}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground mt-2">{text('شارك هذا الرابط مع الزبائن عبر QR أو واتساب', 'Share this link with customers using QR or WhatsApp')}</p>
                <p className="mt-2 text-sm text-[var(--milon-muted)]">{text("إجراءات فورية: تغيير الرابط وإيقافه ينفذان مباشرة، ولا ينتظران حفظ الإعدادات.", "Immediate actions: changing or stopping the link runs immediately, without waiting for settings to be saved.")}</p>
                {canManage && <div className="flex gap-2 mt-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => canManage && generateLinkMutation.mutate()}
                    disabled={generateLinkMutation.isPending}
                    className="counter-action-secondary gap-1 text-xs"
                  >
                    <RefreshCw className="w-3 h-3" />
                    {text('تغيير الرابط', 'Change link')}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => canManage && stopLinkMutation.mutate({ gameEnabled: false })}
                    disabled={stopLinkMutation.isPending}
                    className="text-xs"
                  >
                    {text('إيقاف الرابط', 'Stop link')}
                  </Button>
                </div>}
              </div>
            ) : (
              <div className="border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-4 text-center">
                <Link2 className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
                <p className="text-sm text-muted-foreground mb-3">{text('لم يتم إنشاء رابط بعد', 'No link created yet')}</p>
                {canManage && <Button
                  onClick={() => canManage && generateLinkMutation.mutate()}
                  disabled={generateLinkMutation.isPending}
                  className="counter-action-primary gap-1.5"
                  size="sm"
                >
                  {generateLinkMutation.isPending ? <Spinner className="w-4 h-4" /> : <Link2 className="w-4 h-4" />}
                  {text('إنشاء رابط اللعبة', 'Create game link')}
                </Button>}
              </div>
            )}
          </div>
        )}

        {form.gameEnabled && (
          <div>
            <label htmlFor="loyalty-daily-spin-limit" className="text-xs text-muted-foreground mb-1 block">{text('حد الدوران اليومي لكل زبون', 'Daily spin limit per customer')}</label>
            <div className="flex items-center gap-3">
              <Input id="loyalty-daily-spin-limit"
                type="number"
                min={0}
                max={10}
                value={form.spinLimitPerDay}
                onChange={(e) => setForm({ ...form, spinLimitPerDay: parseInt(e.target.value) || 0 })}
                className="w-24"
              />
              <span className="text-xs text-muted-foreground">{text('دورة/يوم (0 = بلا حدود)', 'spins/day (0 = unlimited)')}</span>
            </div>
          </div>
        )}

        {!form.gameEnabled && (
          <div>
            <label htmlFor="loyalty-field-12" className="text-xs text-muted-foreground mb-1 block">{text('رسالة عند إيقاف اللعبة (اختياري)', 'Message when the game is disabled (optional)')}</label>
            <Input id="loyalty-field-12"
              placeholder={text('ترقبوا! ألعاب وجوائز قريباً...', 'Stay tuned! Games and prizes coming soon…')}
              value={form.gameDisabledMessage}
              onChange={(e) => setForm({ ...form, gameDisabledMessage: e.target.value })}
            />
          </div>
        )}
      </div>

      {/* Save Button */}
      {canManage && <Button onClick={handleSave} disabled={updateMutation.isPending} className="counter-action-primary w-full gap-2">
        {updateMutation.isPending && <Spinner className="w-4 h-4" />}
        {text('حفظ الإعدادات', 'Save settings')}
      </Button>}
    </fieldset>
  );
}

// ============ HELPER COMPONENTS ============

function StatCard({ title, value, icon: Icon, gradient }: { title: string; value: string; icon: React.ElementType; gradient: string }) {
  return (
    <div className="border border-[var(--counter-line)] bg-[var(--counter-panel)] p-4">
      <div className="flex items-center gap-3">
        <div className={`flex h-11 w-11 items-center justify-center border border-[var(--counter-grid)] bg-[var(--counter-bar)] ${gradient}`}>
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
        <div>
          <p className="text-sm text-muted-foreground">{title}</p>
          <p className="counter-num text-xl font-bold text-foreground">{value}</p>
        </div>
      </div>
    </div>
  );
}

function MembershipBadge({ level }: { level: string }) {
  const { text } = useWorkspaceLanguage();
  const config: Record<string, { label: string; icon: React.ElementType; className: string }> = {
    bronze: { label: text('برونزي', 'Bronze'), icon: Medal, className: "bg-[var(--counter-bar)] text-[var(--milon-ink)]" },
    silver: { label: text('فضي', 'Silver'), icon: Star, className: "bg-[var(--counter-bar)] text-[var(--counter-navy)]" },
    gold: { label: text('ذهبي', 'Gold'), icon: Crown, className: "bg-[var(--counter-bar)] text-[var(--milon-ink)]" },
  };
  const c = config[level] || config.bronze;
  const Icon = c.icon;
  return (
    <span className={`counter-status ${c.className}`}>
      <Icon className="w-3 h-3" />
      {c.label}
    </span>
  );
}

function RaffleStatusBadge({ status }: { status: string }) {
  const { text } = useWorkspaceLanguage();
  const config: Record<string, { label: string; className: string }> = {
    upcoming: { label: text('قادم', 'Upcoming'), className: "bg-[var(--counter-selected)] text-[var(--counter-navy)]" },
    active: { label: text('نشط', 'Active'), className: "bg-green-500/10 text-[var(--counter-success)]" },
    completed: { label: text('مكتمل', 'Completed'), className: "bg-[var(--counter-bar)] text-[var(--counter-muted)]" },
  };
  const c = config[status] || config.upcoming;
  return (
    <span className={`counter-status ${c.className}`}>
      {c.label}
    </span>
  );
}

function ProbabilityCheck({ prizes }: { prizes: any[] }) {
  const { text } = useWorkspaceLanguage();
  const total = prizes.reduce((sum: number, p: any) => sum + parseFloat(p.probability), 0);
  const isValid = Math.abs(total - 1) < 0.01;
  return (
    <div className={`my-4 border p-3 text-sm ${isValid ? "border-green-500/30 bg-green-500/10 text-[var(--counter-success)]" : "border-red-500/30 bg-red-500/10 text-[var(--counter-danger)]"}`}>
      {text("مجموع الاحتمالات:", "Total probability:")} <span className="counter-num">{(total * 100).toFixed(1)}%</span> {isValid ? text('✓ صحيح', '✓ Valid') : text('✗ يجب أن يكون 100%', '✗ Must equal 100%')}
    </div>
  );
}

function getPrizeTypeLabel(type: string, text: (ar: string, en: string) => string) {
  const labels: Record<string, string> = {
    nothing: text('لا شيء', 'Nothing'),
    bonus_points: text('نقاط إضافية', 'Bonus points'),
    discount_next: text('خصم %', 'Discount %'),
    discount_fixed: text('خصم ثابت', 'Fixed discount'),
    free_item: text('منتج مجاني', 'Free item'),
    inventory_item: text('منتج من المخزن', 'Inventory item'),
  };
  return labels[type] || type;
}

// ============ PRIZE DIALOG ============
function PrizeDialog({
  prize,
  onClose,
  onSave,
  isLoading,
}: {
  prize?: any;
  onClose: () => void;
  onSave: (data: any) => void;
  isLoading: boolean;
}) {
  const { text, isRtl } = useWorkspaceLanguage();
  const { data: inventoryItems } = trpc.inventory.listAvailable.useQuery();
  const [showProductPicker, setShowProductPicker] = useState(false);
  const [form, setForm] = useState({
    name: prize?.name || "",
    nameAr: prize?.nameAr || "",
    realCost: prize?.realCost ? parseFloat(prize.realCost).toString() : "0",
    probability: prize?.probability ? (parseFloat(prize.probability) * 100).toString() : "10",
    prizeType: prize?.prizeType || "nothing",
    prizeValue: prize?.prizeValue || "",
    inventoryId: prize?.inventoryId || "",
    color: prize?.color || "#3b82f6",
    isActive: prize?.isActive ?? true,
  });

  // When inventory item is selected from picker, use item data directly
  const handleInventorySelect = (item: any) => {
    setForm(prev => ({
      ...prev,
      inventoryId: item.id,
      nameAr: item.name || item.model || "منتج من المخزن",
      name: item.name || item.model || "Inventory Item",
      realCost: (item.purchasePriceDinar || item.salePriceDinar || item.totalCostDinar || 0).toString(),
      prizeValue: item.name || item.model || "",
    }));
  };

  const handleSubmit = () => {
    if (!form.nameAr) {
      toast.error(text('أدخل اسم الجائزة', 'Enter a prize name'));
      return;
    }
    if (form.prizeType === "inventory_item" && !form.inventoryId) {
      toast.error(text('اختر منتج من المخزن', 'Choose an inventory product'));
      return;
    }
    const realCostNum = Number(form.realCost);
    const probabilityNum = Number(form.probability);
    onSave({
      name: form.name || form.nameAr,
      nameAr: form.nameAr,
      realCost: isNaN(realCostNum) ? 0 : realCostNum,
      probability: isNaN(probabilityNum) ? 0.1 : Number((probabilityNum / 100).toFixed(4)),
      prizeType: form.prizeType,
      prizeValue: String(form.prizeValue ?? ""),
      inventoryId: form.prizeType === "inventory_item" ? form.inventoryId : undefined,
      color: form.color,
      isActive: form.isActive,
    });
  };

  return (
    <>
    {!showProductPicker && (
    <Dialog open onOpenChange={(open) => { if (!open && !isLoading) onClose(); }}>
      <DialogContent showCloseButton={!isLoading} className="max-w-md" dir={isRtl ? "rtl" : "ltr"}>
        <DialogHeader>
          <DialogTitle>{prize ? text('تعديل الجائزة', 'Edit prize') : text('إضافة جائزة', 'Add prize')}</DialogTitle>
          <DialogDescription>{text("راجع نوع الجائزة وتكلفتها واحتمالها قبل الحفظ.", "Review the prize type, cost and probability before saving.")}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={isLoading} className="milon-v8-dialog-body min-w-0 space-y-4">
          {/* Prize Type */}
          <div>
            <label htmlFor="loyalty-field-13" className="text-xs text-muted-foreground mb-1 block">{text('نوع الجائزة', 'Prize type')}</label>
            <select id="loyalty-field-13"
              value={form.prizeType}
              onChange={(e) => setForm({ ...form, prizeType: e.target.value, inventoryId: "" })}
              className="h-12 w-full rounded-xl border border-[var(--counter-line)] bg-[var(--counter-panel)] px-3 text-base"
            >
              <option value="nothing">{text('لا شيء (حظ أوفر)', 'Nothing (better luck next time)')}</option>
              <option value="bonus_points">{text('نقاط إضافية', 'Bonus points')}</option>
              <option value="discount_next">{text('خصم الفاتورة القادمة', 'Next invoice discount')}</option>
              <option value="discount_fixed">{text('خصم مبلغ ثابت', 'Fixed amount discount')}</option>
              <option value="free_item">{text('منتج مجاني (نصي)', 'Free item (text)')}</option>
              <option value="inventory_item">{getPrizeTypeLabel("inventory_item", text)}</option>
            </select>
          </div>

          {/* Inventory Picker - POS style - only shown for inventory_item type */}
          {form.prizeType === "inventory_item" && (
            <div className="space-y-2">
              <label className="text-xs text-muted-foreground mb-1 block font-medium">{text('اختر المنتج من المخزن', 'Choose a product from inventory')}</label>
              {form.inventoryId ? (
                <div className="flex items-center gap-3 border border-green-500/30 bg-green-500/10 p-3">
                  <div className="flex h-11 w-11 items-center justify-center border border-green-500/30 bg-[var(--counter-panel)]">
                    <Package className="w-5 h-5 text-[var(--counter-success)]" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium break-words">{form.nameAr || form.name || text('منتج مختار', 'Selected product')}</p>
                    <p className="text-xs text-muted-foreground">{text('تكلفة:', 'Cost:')} <span className="counter-num">{Number(form.realCost).toLocaleString("en-US")} IQD</span></p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setShowProductPicker(true)} className="counter-action-secondary gap-1 text-xs">
                    <Package className="w-3 h-3" />
                    {text('تغيير', 'Change')}
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowProductPicker(true)}
                  className="counter-action-secondary h-14 w-full border-dashed border-2 gap-3 text-base"
                >
                  <div className="flex h-8 w-8 items-center justify-center border border-[var(--counter-line)] bg-[var(--counter-bar)]">
                    <Package className="w-5 h-5 text-[var(--counter-navy)]" />
                  </div>
                  {text('اختر منتج من المخزن', 'Choose an inventory product')}
                </Button>
              )}
              <p className="text-xs text-muted-foreground flex items-center gap-1">
                <Check className="w-3 h-3 text-[var(--counter-success)]" />
                {text("يُخصم الصنف تلقائياً عند الفوز.", "The item is deducted automatically from inventory when won.")}
              </p>
            </div>
          )}

          {/* Name fields */}
          <div>
            <label htmlFor="loyalty-field-14" className="text-xs text-muted-foreground mb-1 block">{text('اسم الجائزة (عربي)', 'Prize name (Arabic)')}</label>
            <Input id="loyalty-field-14" dir="rtl" lang="ar" value={form.nameAr} onChange={(e) => setForm({ ...form, nameAr: e.target.value })} />
          </div>
          <div>
            <label htmlFor="loyalty-field-15" className="text-xs text-muted-foreground mb-1 block">{text('اسم الجائزة (إنجليزي)', 'Prize name (English)')}</label>
            <Input id="loyalty-field-15" dir="ltr" lang="en" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>

          {/* Value field - context-dependent */}
          {form.prizeType !== "nothing" && form.prizeType !== "inventory_item" && (
            <div>
              <label htmlFor="loyalty-field-16" className="text-xs text-muted-foreground mb-1 block">
                {form.prizeType === "bonus_points" ? text('عدد النقاط', 'Points count') :
                 form.prizeType === "discount_next" ? text('نسبة الخصم (%)', 'Discount (%)') :
                 form.prizeType === "discount_fixed" ? text('مبلغ الخصم (IQD)', 'Discount amount (IQD)') :
                 text('القيمة', 'Value')}
              </label>
              <Input id="loyalty-field-16"
                value={form.prizeValue}
                onChange={(e) => setForm({ ...form, prizeValue: e.target.value })}
                placeholder={form.prizeType === "bonus_points" ? "5" : form.prizeType === "discount_next" ? "2" : "5000"}
              />
            </div>
          )}

          {/* Cost and Probability */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="loyalty-field-17" className="text-xs text-muted-foreground mb-1 block">{text('التكلفة الحقيقية (IQD)', 'Actual cost (IQD)')}</label>
              <Input id="loyalty-field-17"
                type="number"
                value={form.realCost}
                onChange={(e) => setForm({ ...form, realCost: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="loyalty-field-18" className="text-xs text-muted-foreground mb-1 block">{text('الاحتمال (%)', 'Probability (%)')}</label>
              <Input id="loyalty-field-18"
                type="number"
                step="0.1"
                value={form.probability}
                onChange={(e) => setForm({ ...form, probability: e.target.value })}
              />
            </div>
          </div>

          {/* Color and Active */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="loyalty-prize-color" className="text-xs text-muted-foreground mb-1 block">{text('لون الشريحة', 'Wheel segment color')}</label>
              <div className="flex items-center gap-2">
                <input id="loyalty-prize-color"
                  type="color"
                  value={form.color}
                  onChange={(e) => setForm({ ...form, color: e.target.value })}
                  className="h-11 w-11 cursor-pointer border border-[var(--counter-line)]"
                />
                <Input aria-label={text("رمز لون الشريحة", "Wheel segment color code")} value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} className="flex-1" />
              </div>
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                  className="w-4 h-4 rounded"
                />
                <span className="text-sm">{text('مفعّل', 'Enabled')}</span>
              </label>
            </div>
          </div>
        </fieldset>
        <DialogFooter className="milon-v8-dialog-footer">
          <Button variant="outline" disabled={isLoading} onClick={onClose} className="counter-action-secondary">{text('إلغاء', 'Cancel')}</Button>
          <Button onClick={handleSubmit} disabled={isLoading} className="counter-action-primary">
            {isLoading && <Spinner className="w-4 h-4 ml-2" />}
            {prize ? text('تحديث', 'Update') : text('إضافة', 'Add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    )}

    {showProductPicker && (
      <InventoryProductPicker
        isOpen={showProductPicker}
        onClose={() => setShowProductPicker(false)}
        onSelect={(item) => {
          handleInventorySelect(item);
          setShowProductPicker(false);
        }}
        title={text('اختر منتج كجائزة للعجلة', 'Choose a wheel prize')}
      />
    )}
    </>
  );
}

// ============ RAFFLE DIALOG ============
function RaffleDialog({
  onClose,
  onSave,
  isLoading,
}: {
  onClose: () => void;
  onSave: (data: any) => void;
  isLoading: boolean;
}) {
  const { text, isRtl } = useWorkspaceLanguage();
  const [showProductPicker, setShowProductPicker] = useState(false);
  const [form, setForm] = useState({
    title: "",
    prizeDescription: "",
    prizeCost: "0",
    drawDate: "",
    inventoryId: "",
  });

  const handleSubmit = () => {
    if (!form.title) {
      toast.error(text('أدخل عنوان السحب', 'Enter a raffle title'));
      return;
    }
    onSave({
      title: form.title,
      prizeDescription: form.prizeDescription || null,
      prizeCost: parseFloat(form.prizeCost) || 0,
      inventoryId: form.inventoryId || undefined,
      drawDate: form.drawDate || null,
    });
  };

  return (
    <>
    {!showProductPicker && (
    <Dialog open onOpenChange={(open) => { if (!open && !isLoading) onClose(); }}>
      <DialogContent showCloseButton={!isLoading} className="max-w-md" dir={isRtl ? "rtl" : "ltr"}>
        <DialogHeader>
          <DialogTitle>{text('سحب جديد', 'New raffle')}</DialogTitle>
          <DialogDescription>{text("أدخل عنوان السحب وجائزته وتاريخ السحب.", "Enter the raffle title, prize and draw date.")}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={isLoading} className="milon-v8-dialog-body min-w-0 space-y-4">
          <div>
            <label htmlFor="loyalty-field-19" className="text-xs text-muted-foreground mb-1 block">{text('عنوان السحب', 'Raffle title')}</label>
            <Input id="loyalty-field-19" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={text('مثال: سحب شهر يونيو', 'Example: June raffle')} />
          </div>

          {/* Prize selection - manual or from inventory */}
          <div className="space-y-2">
            <label htmlFor={form.inventoryId ? undefined : "loyalty-raffle-prize"} className="text-xs text-muted-foreground mb-1 block font-medium">{text('جائزة السحب', 'Raffle prize')}</label>
            {form.inventoryId ? (
              <div className="flex items-center gap-3 border border-[var(--counter-line)] bg-[var(--counter-bar)] p-3">
                <div className="flex h-11 w-11 items-center justify-center border border-[var(--counter-line)] bg-[var(--counter-panel)]">
                  <Trophy className="w-5 h-5 text-[var(--counter-orange)]" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium break-words">{form.prizeDescription}</p>
                  {Number(form.prizeCost) > 0 && (
                    <p className="text-xs text-muted-foreground">{text('تكلفة:', 'Cost:')} <span className="counter-num">{Number(form.prizeCost).toLocaleString("en-US")} IQD</span></p>
                  )}
                </div>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setForm(prev => ({ ...prev, prizeDescription: "", prizeCost: "0", inventoryId: "" }))} className="text-xs text-destructive">{text('مسح', 'Clear')}</Button>
                  <Button size="sm" variant="outline" onClick={() => setShowProductPicker(true)} className="counter-action-secondary gap-1 text-xs">
                    <Package className="w-3 h-3" />
                    {text('تغيير', 'Change')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <Input id="loyalty-raffle-prize"
                  value={form.prizeDescription}
                  onChange={(e) => setForm({ ...form, prizeDescription: e.target.value })}
                  placeholder={text('اكتب اسم الجائزة يدوياً...', 'Enter a prize name manually…')}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowProductPicker(true)}
                  className="counter-action-secondary h-12 w-full border-dashed border-2 gap-2"
                >
                  <div className="flex h-7 w-7 items-center justify-center border border-[var(--counter-line)] bg-[var(--counter-bar)]">
                    <Package className="w-4 h-4 text-[var(--counter-navy)]" />
                  </div>
                  {text('اختر منتج من المخزن كجائزة', 'Select an inventory prize')}
                </Button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="loyalty-field-20" className="text-xs text-muted-foreground mb-1 block">{text('تكلفة الجائزة (IQD)', 'Prize cost (IQD)')}</label>
              <Input id="loyalty-field-20" type="number" value={form.prizeCost} onChange={(e) => setForm({ ...form, prizeCost: e.target.value })} />
            </div>
            <div>
              <label htmlFor="loyalty-field-21" className="text-xs text-muted-foreground mb-1 block">{text('تاريخ السحب', 'Draw date')}</label>
              <Input id="loyalty-field-21" type="date" value={form.drawDate} onChange={(e) => setForm({ ...form, drawDate: e.target.value })} />
            </div>
          </div>
        </fieldset>
        <DialogFooter className="milon-v8-dialog-footer">
          <Button variant="outline" disabled={isLoading} onClick={onClose} className="counter-action-secondary">{text('إلغاء', 'Cancel')}</Button>
          <Button onClick={handleSubmit} disabled={isLoading} className="counter-action-primary">
            {isLoading && <Spinner className="w-4 h-4 ml-2" />}
            {text('إنشاء', 'Create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    )}

    {showProductPicker && (
      <InventoryProductPicker
        isOpen={showProductPicker}
        onClose={() => setShowProductPicker(false)}
        onSelect={(item) => {
          setForm(prev => ({
            ...prev,
            prizeDescription: `${item.name}${item.model ? ` ${item.model}` : ""}${item.color ? ` - ${item.color}` : ""}${item.storage ? ` ${item.storage}` : ""}`,
            prizeCost: (item.salePriceDinar || item.totalCostDinar || item.purchasePriceDinar || 0).toString(),
            inventoryId: item.id,
          }));
          setShowProductPicker(false);
        }}
        title={text('اختر منتج كجائزة للسحب', 'Choose a raffle prize')}
      />
    )}
    </>
  );
}
