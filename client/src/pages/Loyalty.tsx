/**
 * Loyalty & Rewards System Admin Page
 * Tabs: Dashboard, Customers, Wheel Prizes, Raffles, Settings
 */

import { useState, useMemo, useEffect } from "react";
import { trpc } from "@/lib/trpc";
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
  Loader2,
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
  DialogFooter,
} from "@/components/ui/dialog";
import { RaffleDrawGame } from "@/components/RaffleDrawGame";
import { InventoryProductPicker } from "@/components/InventoryProductPicker";

type Tab = "dashboard" | "customers" | "wheel" | "raffles" | "predictions" | "settings";

export default function Loyalty() {
  const [activeTab, setActiveTab] = useState<Tab>("dashboard");

  const tabs: { id: Tab; label: string; icon: React.ElementType }[] = [
    { id: "dashboard", label: "لوحة التحكم", icon: TrendingUp },
    { id: "customers", label: "العملاء", icon: Users },
    { id: "wheel", label: "عجلة الحظ", icon: Gift },
    { id: "raffles", label: "السحوبات", icon: Trophy },
    { id: "predictions", label: "التوقعات", icon: Target },
    { id: "settings", label: "الإعدادات", icon: SettingsIcon },
  ];

  return (
    <>
      <div className="space-y-6">
        {/* Page Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-foreground">نظام الولاء والمكافآت</h1>
            <p className="text-sm text-muted-foreground mt-1">إدارة نقاط العملاء، عجلة الحظ، والسحوبات</p>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 bg-muted/50 p-1 rounded-xl overflow-x-auto">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium whitespace-nowrap transition-all ${
                  activeTab === tab.id
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground hover:bg-background/50"
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        {activeTab === "dashboard" && <DashboardTab />}
        {activeTab === "customers" && <CustomersTab />}
        {activeTab === "wheel" && <WheelTab />}
        {activeTab === "raffles" && <RafflesTab />}
        {activeTab === "predictions" && <PredictionsTab />}
        {activeTab === "settings" && <SettingsTab />}
      </div>
    </>
  );
}

// ============ DASHBOARD TAB ============
function DashboardTab() {
  const { data: settings } = trpc.loyalty.settings.get.useQuery();
  const { data: stats } = trpc.loyalty.stats.overview.useQuery();
  const { data: customers } = trpc.loyalty.customers.list.useQuery();

  const totalCustomers = stats?.totalCustomers || 0;
  const totalPoints = stats?.pointsDistributed || 0;
  const spinsCount = stats?.spinsCount || 0;

  return (
    <div className="space-y-6">
      {/* Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="إجمالي العملاء"
          value={totalCustomers.toLocaleString()}
          icon={Users}
          gradient="from-emerald-500 to-teal-400"
        />
        <StatCard
          title="نقاط هذا الشهر"
          value={totalPoints.toLocaleString()}
          icon={Star}
          gradient="from-amber-500 to-yellow-400"
        />
        <StatCard
          title="دورات العجلة"
          value={spinsCount.toLocaleString()}
          icon={Gift}
          gradient="from-teal-500 to-emerald-400"
        />
        <StatCard
          title="حالة النظام"
          value={settings?.isActive ? "مفعّل" : "معطّل"}
          icon={Target}
          gradient={settings?.isActive ? "from-emerald-500 to-emerald-400" : "from-amber-600 to-amber-400"}
        />
      </div>

      {/* Leaderboard */}
      <div className="bg-card border border-border rounded-xl p-5">
        <h3 className="text-lg font-semibold text-foreground mb-4">أفضل العملاء</h3>
        {stats?.leaderboard && stats.leaderboard.length > 0 ? (
          <div className="space-y-3">
            {stats.leaderboard.map((customer: any, idx: number) => (
              <div key={customer.id} className="flex items-center justify-between p-3 bg-muted/30 rounded-lg">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-gradient-to-br from-amber-500 to-yellow-400 flex items-center justify-center text-white text-xs font-bold">
                    {idx + 1}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">{customer.name || customer.phone}</p>
                    <p className="text-xs text-muted-foreground">{customer.phone}</p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-500/10 text-amber-600 rounded-full text-xs font-medium">
                  <Star className="w-3 h-3" />
                  {customer.totalPoints.toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground text-center py-8">لا يوجد عملاء بعد</p>
        )}
      </div>
    </div>
  );
}

// ============ CUSTOMERS TAB ============
function CustomersTab() {
  const [search, setSearch] = useState("");
  const { data: allCustomers, isLoading } = trpc.loyalty.customers.list.useQuery();

  const customers = useMemo(() => {
    if (!allCustomers) return [];
    if (!search) return allCustomers;
    const s = search.toLowerCase();
    return allCustomers.filter((c: any) =>
      (c.name && c.name.toLowerCase().includes(s)) ||
      c.phone.includes(s)
    );
  }, [allCustomers, search]);

  return (
    <div className="space-y-4">
      {/* Search */}
      <div className="relative max-w-md">
        <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          placeholder="بحث بالاسم أو رقم الهاتف..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pr-10"
        />
      </div>

      {/* Info Banner */}
      <div className="bg-primary/10 border border-primary/20 rounded-xl p-3 text-xs text-primary dark:text-emerald-300">
        العملاء يُضافون تلقائياً من فواتير المبيعات عند إدخال رقم الهاتف. لا حاجة لإضافتهم يدوياً.
      </div>

      {/* Customers Table */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                <th className="text-right px-4 py-3 font-medium text-muted-foreground">العميل</th>
                <th className="text-right px-4 py-3 font-medium text-muted-foreground">الهاتف</th>
                <th className="text-right px-4 py-3 font-medium text-muted-foreground">المشتريات</th>
                <th className="text-right px-4 py-3 font-medium text-muted-foreground">إجمالي الإنفاق</th>
                <th className="text-right px-4 py-3 font-medium text-muted-foreground">النقاط</th>
                <th className="text-right px-4 py-3 font-medium text-muted-foreground">المستوى</th>
                <th className="text-right px-4 py-3 font-medium text-muted-foreground">آخر زيارة</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="text-center py-8">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" />
                  </td>
                </tr>
              ) : customers && customers.length > 0 ? (
                customers.map((customer: any) => (
                  <tr key={customer.id} className="border-b border-border/50 hover:bg-muted/20">
                    <td className="px-4 py-3 font-medium text-foreground">{customer.name || "—"}</td>
                    <td className="px-4 py-3 text-muted-foreground" dir="ltr">{customer.phone}</td>
                    <td className="px-4 py-3 text-foreground">{customer.purchaseCount || 0} فاتورة</td>
                    <td className="px-4 py-3 text-foreground">{(customer.totalSpent || 0).toLocaleString()} IQD</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-500/10 text-amber-600 rounded-full text-xs font-medium">
                        <Star className="w-3 h-3" />
                        {customer.totalPoints.toLocaleString()}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <MembershipBadge level={customer.membershipLevel} />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {customer.lastVisit ? new Date(customer.lastVisit).toLocaleDateString("ar-IQ") : "—"}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="text-center py-8 text-muted-foreground">
                    لا يوجد عملاء بعد. سيتم إضافتهم تلقائياً عند إنشاء فواتير مبيعات مع رقم الهاتف.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ============ WHEEL TAB ============
function WheelTab() {
  const { data: prizes, isLoading } = trpc.loyalty.wheel.prizes.useQuery();
  const utils = trpc.useUtils();
  const [showAddPrize, setShowAddPrize] = useState(false);
  const [editingPrize, setEditingPrize] = useState<any>(null);

  const addPrizeMutation = trpc.loyalty.wheel.addPrize.useMutation({
    onSuccess: () => {
      utils.loyalty.wheel.prizes.invalidate();
      setShowAddPrize(false);
      toast.success("تم إضافة الجائزة");
    },
    onError: (err) => toast.error(err.message),
  });

  const updatePrizeMutation = trpc.loyalty.wheel.updatePrize.useMutation({
    onSuccess: () => {
      utils.loyalty.wheel.prizes.invalidate();
      setEditingPrize(null);
      toast.success("تم تحديث الجائزة");
    },
    onError: (err) => toast.error(err.message),
  });

  const deletePrizeMutation = trpc.loyalty.wheel.deletePrize.useMutation({
    onSuccess: () => {
      utils.loyalty.wheel.prizes.invalidate();
      toast.success("تم حذف الجائزة");
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h3 className="text-lg font-semibold text-foreground">جوائز العجلة</h3>
        <div className="flex gap-2">
          <Button onClick={() => { setShowAddPrize(true); }} size="sm" className="gap-1.5">
            <Plus className="w-4 h-4" />
            إضافة جائزة
          </Button>
        </div>
      </div>

      {/* Quick tip */}
      <div className="bg-primary/10 border border-primary/20 rounded-xl p-3 text-xs text-primary dark:text-emerald-300 flex items-start gap-2">
        <Package className="w-4 h-4 mt-0.5 shrink-0" />
        <span>عند إضافة جائزة، اختر نوع "منتج من المخزن" لاختيار منتج مباشرة من المخزن كجائزة. سيتم خصمه تلقائياً عند الفوز.</span>
      </div>

      {/* Total Probability Check */}
      {prizes && prizes.length > 0 && (
        <ProbabilityCheck prizes={prizes} />
      )}

      {/* Prizes Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {isLoading ? (
          <div className="col-span-full text-center py-8">
            <Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" />
          </div>
        ) : prizes && prizes.length > 0 ? (
          prizes.map((prize: any) => (
            <div
              key={prize.id}
              className="bg-card border border-border rounded-xl p-4 space-y-3"
              style={{ borderRightColor: prize.color, borderRightWidth: "4px" }}
            >
              <div className="flex items-center justify-between">
                <h4 className="font-medium text-foreground">{prize.nameAr}</h4>
                <div className="flex gap-1">
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditingPrize(prize)}>
                    <Pencil className="w-3.5 h-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-destructive"
                    onClick={() => {
                      if (confirm("هل تريد حذف هذه الجائزة؟")) {
                        deletePrizeMutation.mutate({ id: prize.id });
                      }
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
              <div className="flex items-center gap-4 text-xs text-muted-foreground">
                <span>النوع: {getPrizeTypeLabel(prize.prizeType)}</span>
                <span>الاحتمال: {(parseFloat(prize.probability) * 100).toFixed(1)}%</span>
              </div>
              <div className="flex items-center gap-4 text-xs text-muted-foreground">
                <span>التكلفة: {parseFloat(prize.realCost).toLocaleString()} IQD</span>
                {prize.prizeValue && <span>القيمة: {prize.prizeValue}</span>}
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 rounded-full" style={{ backgroundColor: prize.color }} />
                <span className="text-xs text-muted-foreground">{prize.isActive ? "مفعّل" : "معطّل"}</span>
              </div>
            </div>
          ))
        ) : (
          <div className="col-span-full text-center py-8 text-muted-foreground">
            <Gift className="w-10 h-10 mx-auto mb-2 opacity-30" />
            <p>لا توجد جوائز. أضف جوائز لعجلة الحظ.</p>
          </div>
        )}
      </div>

      {/* Add Prize Dialog */}
      {showAddPrize && (
        <PrizeDialog
          onClose={() => setShowAddPrize(false)}
          onSave={(data) => addPrizeMutation.mutate(data)}
          isLoading={addPrizeMutation.isPending}
        />
      )}

      {/* Edit Prize Dialog */}
      {editingPrize && (
        <PrizeDialog
          prize={editingPrize}
          onClose={() => setEditingPrize(null)}
          onSave={(data) => updatePrizeMutation.mutate({ id: editingPrize.id, ...data })}
          isLoading={updatePrizeMutation.isPending}
        />
      )}
    </div>
  );
}

// ============ RAFFLE LINK SECTION ============
function RaffleLinkSection({ raffleId, raffleToken }: { raffleId: number; raffleToken: string | null }) {
  const utils = trpc.useUtils();
  const generateLinkMutation = trpc.loyalty.raffles.generateLink.useMutation({
    onSuccess: () => {
      utils.loyalty.raffles.list.invalidate();
      toast.success("تم إنشاء رابط السحب");
    },
    onError: (err: any) => toast.error(err.message),
  });

  if (raffleToken) {
    const link = `${window.location.origin}/play/${raffleToken}`;
    return (
      <div className="mt-3 flex items-center gap-2 bg-muted/30 rounded-lg p-2">
        <Link2 className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
        <code className="text-xs bg-background px-2 py-1 rounded border overflow-x-auto max-w-[220px] flex-1" dir="ltr">
          {link}
        </code>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            navigator.clipboard.writeText(link);
            toast.success("تم نسخ الرابط");
          }}
          className="h-6 w-6 p-0"
        >
          <Copy className="w-3 h-3" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => generateLinkMutation.mutate({ raffleId })}
          disabled={generateLinkMutation.isPending}
          className="h-6 w-6 p-0"
          title="إعادة إنشاء الرابط"
        >
          <RefreshCw className={`w-3 h-3 ${generateLinkMutation.isPending ? 'animate-spin' : ''}`} />
        </Button>
      </div>
    );
  }

  return (
    <div className="mt-3">
      <Button
        size="sm"
        variant="outline"
        onClick={() => generateLinkMutation.mutate({ raffleId })}
        disabled={generateLinkMutation.isPending}
        className="gap-1.5 text-xs"
      >
        {generateLinkMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Link2 className="w-3 h-3" />}
        إنشاء رابط السحب
      </Button>
    </div>
  );
}

// ============ RAFFLES TAB ============
function RafflesTab() {
  const { data: rafflesList, isLoading } = trpc.loyalty.raffles.list.useQuery();
  const { data: stats } = trpc.loyalty.stats.overview.useQuery();
  const utils = trpc.useUtils();
  const [showAddRaffle, setShowAddRaffle] = useState(false);
  const [drawingRaffle, setDrawingRaffle] = useState<{ id: number; title: string } | null>(null);

  const createRaffleMutation = trpc.loyalty.raffles.create.useMutation({
    onSuccess: () => {
      utils.loyalty.raffles.list.invalidate();
      setShowAddRaffle(false);
      toast.success("تم إنشاء السحب");
    },
    onError: (err: any) => toast.error(err.message),
  });

  const drawWinnerMutation = trpc.loyalty.raffles.draw.useMutation({
    onSuccess: (data: any) => {
      utils.loyalty.raffles.list.invalidate();
    },
    onError: (err: any) => toast.error(err.message),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold text-foreground">السحوبات</h3>
        <Button onClick={() => setShowAddRaffle(true)} size="sm" className="gap-1.5">
          <Plus className="w-4 h-4" />
          سحب جديد
        </Button>
      </div>

      {/* Info Banner */}
      <div className="bg-green-500/10 border border-green-500/20 rounded-xl p-3 text-xs text-green-700 dark:text-green-300">
        السحوبات متاحة فقط للعملاء الذين اشتروا فعلاً (لديهم فواتير مبيعات). العملاء ذوي المشتريات الأكثر لديهم فرصة أعلى للفوز.
      </div>

      {/* Raffles List */}
      <div className="space-y-3">
        {isLoading ? (
          <div className="text-center py-8">
            <Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" />
          </div>
        ) : rafflesList && rafflesList.length > 0 ? (
          rafflesList.map((raffle: any) => (
            <div key={raffle.id} className="bg-card border border-border rounded-xl p-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-medium text-foreground">{raffle.title}</h4>
                  <p className="text-xs text-muted-foreground mt-1">{raffle.prizeDescription || "—"}</p>
                </div>
                <div className="flex items-center gap-2">
                  <RaffleStatusBadge status={raffle.status} />
                  {(raffle.status === "active" || raffle.status === "upcoming") && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setDrawingRaffle({ id: raffle.id, title: raffle.title })}
                      disabled={drawWinnerMutation.isPending}
                      className="gap-1"
                    >
                      <Trophy className="w-3.5 h-3.5" />
                      سحب الفائز
                    </Button>
                  )}
                </div>
              </div>
              {raffle.winnerPhone && (
                <div className="mt-3 p-2 bg-green-500/10 rounded-lg flex items-center gap-2">
                  <Crown className="w-4 h-4 text-green-600" />
                  <span className="text-sm text-green-700">الفائز: {raffle.winnerName || raffle.winnerPhone}</span>
                </div>
              )}
              {/* Raffle Link */}
              {(raffle.status === "active" || raffle.status === "upcoming") && (
                <RaffleLinkSection raffleId={raffle.id} raffleToken={raffle.raffleToken} />
              )}
              <div className="flex items-center gap-4 mt-3 text-xs text-muted-foreground">
                {raffle.drawDate && <span>تاريخ السحب: {raffle.drawDate}</span>}
                {raffle.prizeCost && <span>تكلفة الجائزة: {parseFloat(raffle.prizeCost).toLocaleString()} IQD</span>}
              </div>
            </div>
          ))
        ) : (
          <div className="text-center py-8 text-muted-foreground">
            <Trophy className="w-10 h-10 mx-auto mb-2 opacity-30" />
            <p>لا توجد سحوبات. أنشئ سحب جديد لمكافأة عملائك.</p>
          </div>
        )}
      </div>

      {/* Add Raffle Dialog */}
      {showAddRaffle && (
        <RaffleDialog
          onClose={() => setShowAddRaffle(false)}
          onSave={(data) => createRaffleMutation.mutate(data)}
          isLoading={createRaffleMutation.isPending}
        />
      )}

      {/* Raffle Draw Game */}
      <RaffleDrawGame
        isOpen={!!drawingRaffle}
        onClose={() => setDrawingRaffle(null)}
        raffleTitle={drawingRaffle?.title || ""}
        participantCount={stats?.totalCustomers || 0}
        onDraw={async () => {
          if (!drawingRaffle) throw new Error("No raffle selected");
          const result = await drawWinnerMutation.mutateAsync({ raffleId: drawingRaffle.id });
          return {
            winnerName: result.winner?.name || "مجهول",
            winnerPhone: result.winner?.phone || "",
            prize: (rafflesList as any[])?.find((r: any) => r.id === drawingRaffle.id)?.prizeDescription || "",
          };
        }}
      />
    </div>
  );
}

// ============ PREDICTIONS TAB ============
function PredictionsTab() {
  const { data: contestsList, isLoading } = trpc.loyalty.predictions.list.useQuery();
  const utils = trpc.useUtils();
  const [showCreate, setShowCreate] = useState(false);
  const [showEntries, setShowEntries] = useState<number | null>(null);
  const [closeContest, setCloseContest] = useState<{ id: number; title: string; options: string } | null>(null);
  const [correctOption, setCorrectOption] = useState("");

  const createMutation = trpc.loyalty.predictions.create.useMutation({
    onSuccess: (data) => {
      utils.loyalty.predictions.list.invalidate();
      setShowCreate(false);
      toast.success("تم إنشاء المسابقة");
    },
    onError: (err: any) => toast.error(err.message),
  });

  const closeMutation = trpc.loyalty.predictions.close.useMutation({
    onSuccess: (data) => {
      utils.loyalty.predictions.list.invalidate();
      setCloseContest(null);
      toast.success(`تم إغلاق المسابقة - ${data.winnersCount} فائز من ${data.totalEntries} مشارك`);
    },
    onError: (err: any) => toast.error(err.message),
  });

  const deleteMutation = trpc.loyalty.predictions.delete.useMutation({
    onSuccess: () => {
      utils.loyalty.predictions.list.invalidate();
      toast.success("تم حذف المسابقة");
    },
    onError: (err: any) => toast.error(err.message),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold text-foreground">مسابقات التوقع</h3>
        <Button onClick={() => setShowCreate(true)} size="sm" className="gap-1.5">
          <Plus className="w-4 h-4" />
          مسابقة جديدة
        </Button>
      </div>

      {/* Info Banner */}
      <div className="bg-primary/10 border border-primary/20 rounded-xl p-3 text-xs text-primary dark:text-emerald-300">
        أنشئ مسابقات توقع (مثل نتائج مباريات) وشاركها مع الزبائن. عند انتهاء الحدث، أغلق المسابقة وحدد الإجابة الصحيحة ليتم تحديد الفائزين تلقائياً.
      </div>

      {/* Contests List */}
      <div className="space-y-3">
        {isLoading ? (
          <div className="text-center py-8">
            <Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" />
          </div>
        ) : contestsList && contestsList.length > 0 ? (
          contestsList.map((contest: any) => {
            const options = JSON.parse(contest.options || '[]') as string[];
            const isActive = contest.status === 'active';
            const isCompleted = contest.status === 'completed';
            return (
              <div key={contest.id} className="bg-card border border-border rounded-xl p-4">
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <h4 className="font-medium text-foreground">{contest.title}</h4>
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                        isActive ? 'bg-green-500/10 text-green-600' : 'bg-muted text-muted-foreground'
                      }`}>
                        {isActive ? 'نشط' : 'مكتمل'}
                      </span>
                    </div>
                    {contest.description && (
                      <p className="text-xs text-muted-foreground mt-1">{contest.description}</p>
                    )}
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {options.map((opt: string) => (
                        <span key={opt} className={`px-2 py-0.5 rounded text-xs border ${
                          contest.correctOption === opt
                            ? 'bg-green-500/20 border-green-500/40 text-green-700 dark:text-green-300 font-bold'
                            : 'bg-muted/50 border-border text-muted-foreground'
                        }`}>
                          {opt} {contest.correctOption === opt && '✓'}
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-4 mt-2 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1"><Trophy className="w-3 h-3" />{contest.prizeDescription}</span>
                      <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{new Date(contest.deadline).toLocaleString('ar-IQ')}</span>
                    </div>
                    {contest.contestToken && isActive && (
                      <div className="mt-2 flex items-center gap-2">
                        <code className="text-xs bg-background px-2 py-1 rounded border overflow-x-auto max-w-[200px]" dir="ltr">
                          {window.location.origin}/play/{contest.contestToken}
                        </code>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            navigator.clipboard.writeText(`${window.location.origin}/play/${contest.contestToken}`);
                            toast.success("تم نسخ الرابط");
                          }}
                          className="h-6 w-6 p-0"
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
                      className="h-7 text-xs"
                    >
                      المشاركين
                    </Button>
                    {isActive && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setCloseContest({ id: contest.id, title: contest.title, options: contest.options })}
                        className="h-7 text-xs gap-1"
                      >
                        <Check className="w-3 h-3" />
                        إغلاق
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => { if (confirm('حذف المسابقة؟')) deleteMutation.mutate({ id: contest.id }); }}
                      className="h-7 text-xs text-destructive"
                    >
                      <Trash2 className="w-3 h-3" />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })
        ) : (
          <div className="text-center py-8 text-muted-foreground">
            <Target className="w-10 h-10 mx-auto mb-2 opacity-30" />
            <p>لا توجد مسابقات. أنشئ مسابقة توقع جديدة!</p>
          </div>
        )}
      </div>

      {/* Create Contest Dialog */}
      {showCreate && (
        <PredictionContestDialog
          onClose={() => setShowCreate(false)}
          onSave={(data) => createMutation.mutate(data)}
          isLoading={createMutation.isPending}
        />
      )}

      {/* Close Contest Dialog */}
      {closeContest && (
        <Dialog open onOpenChange={() => setCloseContest(null)}>
          <DialogContent className="max-w-sm" dir="rtl">
            <DialogHeader>
              <DialogTitle>إغلاق المسابقة: {closeContest.title}</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">اختر الإجابة الصحيحة:</p>
              <div className="grid grid-cols-2 gap-2">
                {(JSON.parse(closeContest.options || '[]') as string[]).map((opt) => (
                  <button
                    key={opt}
                    onClick={() => setCorrectOption(opt)}
                    className={`px-3 py-2 rounded-lg text-sm font-medium border transition-all ${
                      correctOption === opt
                        ? 'bg-green-500/20 border-green-500 text-green-700 dark:text-green-300'
                        : 'bg-muted/50 border-border text-foreground hover:bg-muted'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setCloseContest(null)}>إلغاء</Button>
              <Button
                onClick={() => closeMutation.mutate({ contestId: closeContest.id, correctOption })}
                disabled={!correctOption || closeMutation.isPending}
              >
                {closeMutation.isPending && <Loader2 className="w-4 h-4 animate-spin ml-2" />}
                تأكيد وإغلاق
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Entries Dialog */}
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
    if (!form.title) { toast.error("أدخل عنوان المسابقة"); return; }
    if (!form.prizeDescription) { toast.error("أدخل وصف الجائزة"); return; }
    if (!form.deadline) { toast.error("حدد الموعد النهائي"); return; }
    const validOptions = form.options.filter(o => o.trim());
    if (validOptions.length < 2) { toast.error("أدخل خيارين على الأقل"); return; }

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
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto" dir="rtl">
        <DialogHeader>
          <DialogTitle>مسابقة توقع جديدة</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">عنوان المسابقة</label>
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="مثال: توقع نتيجة مباراة ريال مدريد vs برشلونة" />
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">وصف (اختياري)</label>
            <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="تفاصيل إضافية..." />
          </div>

          {/* Options */}
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">الخيارات (التوقعات الممكنة)</label>
            <div className="space-y-2">
              {form.options.map((opt, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    value={opt}
                    onChange={(e) => updateOption(i, e.target.value)}
                    placeholder={`الخيار ${i + 1}`}
                    className="flex-1"
                  />
                  {form.options.length > 2 && (
                    <Button size="sm" variant="ghost" onClick={() => removeOption(i)} className="h-8 w-8 p-0 text-destructive">
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              ))}
              {form.options.length < 10 && (
                <Button size="sm" variant="outline" onClick={addOption} className="w-full h-8 text-xs gap-1">
                  <Plus className="w-3 h-3" />
                  إضافة خيار
                </Button>
              )}
            </div>
          </div>

          {/* Prize */}
          <div className="space-y-2">
            <label className="text-xs text-muted-foreground mb-1 block font-medium">الجائزة</label>
            {form.prizeDescription ? (
              <div className="flex items-center gap-3 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl">
                <Trophy className="w-5 h-5 text-amber-500" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{form.prizeDescription}</p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setForm(prev => ({ ...prev, prizeDescription: "", prizeCost: "0", inventoryId: "" }))} className="h-7 text-xs text-destructive">مسح</Button>
              </div>
            ) : (
              <div className="space-y-2">
                <Input
                  value={form.prizeDescription}
                  onChange={(e) => setForm({ ...form, prizeDescription: e.target.value })}
                  placeholder="اكتب اسم الجائزة..."
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowProductPicker(true)}
                  className="w-full h-10 border-dashed border-2 gap-2 hover:bg-primary/5 hover:border-primary/50 transition-all text-xs"
                >
                  <Package className="w-4 h-4 text-primary" />
                  اختر منتج من المخزن كجائزة
                </Button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">تكلفة الجائزة (IQD)</label>
              <Input type="number" value={form.prizeCost} onChange={(e) => setForm({ ...form, prizeCost: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الموعد النهائي</label>
              <Input type="datetime-local" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>إلغاء</Button>
          <Button onClick={handleSubmit} disabled={isLoading}>
            {isLoading && <Loader2 className="w-4 h-4 animate-spin ml-2" />}
            إنشاء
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
        title="اختر منتج كجائزة للمسابقة"
      />
    )}
    </>
  );
}

// ============ PREDICTION ENTRIES DIALOG ============
function PredictionEntriesDialog({ contestId, onClose }: { contestId: number; onClose: () => void }) {
  const { data: entries, isLoading } = trpc.loyalty.predictions.getEntries.useQuery({ contestId });

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md max-h-[80vh] overflow-y-auto" dir="rtl">
        <DialogHeader>
          <DialogTitle>المشاركين</DialogTitle>
        </DialogHeader>
        {isLoading ? (
          <div className="text-center py-6">
            <Loader2 className="w-5 h-5 animate-spin mx-auto" />
          </div>
        ) : entries && entries.length > 0 ? (
          <div className="space-y-2">
            {entries.map((entry: any) => (
              <div key={entry.id} className="flex items-center justify-between p-3 bg-muted/50 rounded-lg">
                <div>
                  <p className="text-sm font-medium">{entry.customerName}</p>
                  <p className="text-xs text-muted-foreground" dir="ltr">{entry.customerPhone}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs bg-background px-2 py-1 rounded border">{entry.selectedOption}</span>
                  {entry.isWinner && (
                    <span className="text-xs bg-green-500/20 text-green-600 px-2 py-0.5 rounded-full">فائز ✓</span>
                  )}
                </div>
              </div>
            ))}
            <p className="text-xs text-muted-foreground text-center pt-2">إجمالي: {entries.length} مشارك</p>
          </div>
        ) : (
          <p className="text-center py-6 text-muted-foreground text-sm">لا يوجد مشاركين بعد</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ============ SETTINGS TAB ============
function SettingsTab() {
  const { data: settings, isLoading } = trpc.loyalty.settings.get.useQuery();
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

  // Sync form with loaded settings (proper useEffect pattern)
  useEffect(() => {
    if (settings) {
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
      toast.success("تم حفظ الإعدادات");
    },
    onError: (err) => toast.error(err.message),
  });

  const handleSave = () => {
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
      toast.success("تم إنشاء رابط جديد");
    },
    onError: (err) => toast.error(err.message),
  });
  // Stop link = disable game (which clears token on server)
  const stopLinkMutation = trpc.loyalty.settings.update.useMutation({
    onSuccess: () => {
      utils.loyalty.settings.getGameLink.invalidate();
      utils.loyalty.settings.get.invalidate();
      setForm(prev => ({ ...prev, gameEnabled: false }));
      toast.success("تم إيقاف الرابط");
    },
    onError: (err: any) => toast.error(err.message),
  });
  const gameToken = gameLinkQuery.data?.token || null;
  const gameLink = gameToken ? `${window.location.origin}/play/${gameToken}` : '';

  if (isLoading) {
    return (
      <div className="text-center py-8">
        <Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-2xl">
      {/* Active Toggle */}
      <div className="bg-card border border-border rounded-xl p-5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-medium text-foreground">تفعيل نظام الولاء</h3>
            <p className="text-xs text-muted-foreground mt-1">عند التعطيل لن يتم منح نقاط جديدة</p>
          </div>
          <button
            onClick={() => setForm({ ...form, isActive: !form.isActive })}
            className={`relative w-12 h-6 rounded-full transition-colors ${
              form.isActive ? "bg-green-500" : "bg-muted"
            }`}
          >
            <div
              className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${
                form.isActive ? "right-1" : "right-7"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Points Settings */}
      <div className="bg-card border border-border rounded-xl p-5 space-y-4">
        <h3 className="font-medium text-foreground flex items-center gap-2">
          <Star className="w-4 h-4 text-amber-500" />
          إعدادات النقاط
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">نقاط لكل 1,000 دينار</label>
            <Input
              type="number"
              value={form.pointsPer1000Iqd}
              onChange={(e) => setForm({ ...form, pointsPer1000Iqd: parseInt(e.target.value) || 1 })}
            />
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">نقاط مطلوبة لـ 1,000 دينار خصم</label>
            <Input
              type="number"
              value={form.pointsFor1000Discount}
              onChange={(e) => setForm({ ...form, pointsFor1000Discount: parseInt(e.target.value) || 8 })}
            />
          </div>
        </div>
      </div>

      {/* Discount Settings */}
      <div className="bg-card border border-border rounded-xl p-5 space-y-4">
        <h3 className="font-medium text-foreground flex items-center gap-2">
          <Percent className="w-4 h-4 text-primary" />
          إعدادات الخصم و Auto-Guard
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">أقصى خصم من الفاتورة (%)</label>
            <Input
              type="number"
              step="0.01"
              value={(parseFloat(form.maxDiscountPct) * 100).toFixed(1)}
              onChange={(e) => setForm({ ...form, maxDiscountPct: (parseFloat(e.target.value) / 100).toFixed(4) })}
            />
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">سقف تكلفة الولاء من الربح (%)</label>
            <Input
              type="number"
              step="0.01"
              value={(parseFloat(form.maxLoyaltyCostPct) * 100).toFixed(1)}
              onChange={(e) => setForm({ ...form, maxLoyaltyCostPct: (parseFloat(e.target.value) / 100).toFixed(4) })}
            />
          </div>
        </div>
        <p className="text-xs text-muted-foreground bg-muted/50 p-3 rounded-lg">
          <strong>Auto-Guard:</strong> يمنع أي عملية خصم تتجاوز {(parseFloat(form.maxLoyaltyCostPct) * 100).toFixed(0)}% من ربح الفاتورة. هذا يضمن أنك لن تخسر أبداً.
        </p>
      </div>

      {/* Spin Wheel Settings */}
      <div className="bg-card border border-border rounded-xl p-5 space-y-4">
        <h3 className="font-medium text-foreground flex items-center gap-2">
          <Gift className="w-4 h-4 text-primary" />
          إعدادات عجلة الحظ
        </h3>
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">الحد الأدنى للفاتورة (دينار)</label>
          <Input
            type="number"
            value={form.minInvoiceForSpin}
            onChange={(e) => setForm({ ...form, minInvoiceForSpin: parseInt(e.target.value) || 25000 })}
          />
          <p className="text-xs text-muted-foreground mt-1">الفواتير بقيمة أقل من هذا المبلغ لن تؤهل لتدوير العجلة</p>
        </div>
      </div>

      {/* Raffle Settings */}
      <div className="bg-card border border-border rounded-xl p-5 space-y-4">
        <h3 className="font-medium text-foreground flex items-center gap-2">
          <Trophy className="w-4 h-4 text-green-500" />
          إعدادات السحوبات
        </h3>
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">نسبة ميزانية السحب من الربح الشهري (%)</label>
          <Input
            type="number"
            step="0.01"
            value={(parseFloat(form.raffleBudgetPct) * 100).toFixed(1)}
            onChange={(e) => setForm({ ...form, raffleBudgetPct: (parseFloat(e.target.value) / 100).toFixed(4) })}
          />
        </div>
      </div>

      {/* Game Control */}
      <div className="bg-card border border-border rounded-xl p-5 space-y-4">
        <h3 className="font-medium text-foreground flex items-center gap-2">
          <Gift className="w-4 h-4 text-amber-500" />
          لعبة الزبائن (رابط عام)
        </h3>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm text-foreground">تشغيل اللعبة</p>
            <p className="text-xs text-muted-foreground mt-0.5">عند التشغيل، يمكن للزبائن فتح الرابط واللعب</p>
          </div>
          <button
            onClick={() => setForm({ ...form, gameEnabled: !form.gameEnabled })}
            className={`relative w-12 h-6 rounded-full transition-colors ${
              form.gameEnabled ? "bg-green-500" : "bg-muted"
            }`}
          >
            <div
              className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${
                form.gameEnabled ? "right-1" : "right-7"
              }`}
            />
          </button>
        </div>

        {form.gameEnabled && (
          <div className="space-y-3">
            {gameToken ? (
              <div className="bg-green-500/10 border border-green-500/20 rounded-lg p-3">
                <p className="text-xs text-green-600 font-medium mb-1">رابط اللعبة النشط:</p>
                <div className="flex items-center gap-2">
                  <code className="text-xs bg-background px-2 py-1 rounded border flex-1 overflow-x-auto" dir="ltr">
                    {gameLink}
                  </code>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      navigator.clipboard.writeText(gameLink);
                      toast.success("تم نسخ الرابط");
                    }}
                    className="text-xs h-7 gap-1"
                  >
                    <Copy className="w-3 h-3" />
                    نسخ
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground mt-2">شارك هذا الرابط مع الزبائن عبر QR أو واتساب</p>
                <div className="flex gap-2 mt-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => generateLinkMutation.mutate()}
                    disabled={generateLinkMutation.isPending}
                    className="text-xs h-7 gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    تغيير الرابط
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => stopLinkMutation.mutate({ gameEnabled: false })}
                    disabled={stopLinkMutation.isPending}
                    className="text-xs h-7"
                  >
                    إيقاف الرابط
                  </Button>
                </div>
              </div>
            ) : (
              <div className="bg-muted/50 border border-border rounded-lg p-4 text-center">
                <Link2 className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
                <p className="text-sm text-muted-foreground mb-3">لم يتم إنشاء رابط بعد</p>
                <Button
                  onClick={() => generateLinkMutation.mutate()}
                  disabled={generateLinkMutation.isPending}
                  className="gap-1.5"
                  size="sm"
                >
                  {generateLinkMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
                  إنشاء رابط اللعبة
                </Button>
              </div>
            )}
          </div>
        )}

        {form.gameEnabled && (
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">حد الدوران اليومي لكل زبون</label>
            <div className="flex items-center gap-3">
              <Input
                type="number"
                min={0}
                max={10}
                value={form.spinLimitPerDay}
                onChange={(e) => setForm({ ...form, spinLimitPerDay: parseInt(e.target.value) || 0 })}
                className="w-24"
              />
              <span className="text-xs text-muted-foreground">دورة/يوم (0 = بلا حدود)</span>
            </div>
          </div>
        )}

        {!form.gameEnabled && (
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">رسالة عند إيقاف اللعبة (اختياري)</label>
            <Input
              placeholder="ترقبوا! ألعاب وجوائز قريباً..."
              value={form.gameDisabledMessage}
              onChange={(e) => setForm({ ...form, gameDisabledMessage: e.target.value })}
            />
          </div>
        )}
      </div>

      {/* Save Button */}
      <Button onClick={handleSave} disabled={updateMutation.isPending} className="w-full gap-2">
        {updateMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
        حفظ الإعدادات
      </Button>
    </div>
  );
}

// ============ HELPER COMPONENTS ============

function StatCard({ title, value, icon: Icon, gradient }: { title: string; value: string; icon: React.ElementType; gradient: string }) {
  return (
    <div className="bg-card border border-border rounded-xl p-4">
      <div className="flex items-center gap-3">
        <div className={`w-10 h-10 rounded-lg bg-gradient-to-br ${gradient} flex items-center justify-center`}>
          <Icon className="w-5 h-5 text-white" />
        </div>
        <div>
          <p className="text-xs text-muted-foreground">{title}</p>
          <p className="text-lg font-bold text-foreground">{value}</p>
        </div>
      </div>
    </div>
  );
}

function MembershipBadge({ level }: { level: string }) {
  const config: Record<string, { label: string; icon: React.ElementType; className: string }> = {
    bronze: { label: "برونزي", icon: Medal, className: "bg-amber-500/10 text-amber-600" },
    silver: { label: "فضي", icon: Star, className: "bg-slate-500/10 text-slate-600" },
    gold: { label: "ذهبي", icon: Crown, className: "bg-yellow-500/10 text-yellow-600" },
  };
  const c = config[level] || config.bronze;
  const Icon = c.icon;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${c.className}`}>
      <Icon className="w-3 h-3" />
      {c.label}
    </span>
  );
}

function RaffleStatusBadge({ status }: { status: string }) {
  const config: Record<string, { label: string; className: string }> = {
    upcoming: { label: "قادم", className: "bg-primary/10 text-primary" },
    active: { label: "نشط", className: "bg-green-500/10 text-green-600" },
    completed: { label: "مكتمل", className: "bg-muted text-muted-foreground" },
  };
  const c = config[status] || config.upcoming;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${c.className}`}>
      {c.label}
    </span>
  );
}

function ProbabilityCheck({ prizes }: { prizes: any[] }) {
  const total = prizes.reduce((sum: number, p: any) => sum + parseFloat(p.probability), 0);
  const isValid = Math.abs(total - 1) < 0.01;
  return (
    <div className={`p-3 rounded-lg text-xs ${isValid ? "bg-green-500/10 text-green-700" : "bg-red-500/10 text-red-700"}`}>
      مجموع الاحتمالات: {(total * 100).toFixed(1)}% {isValid ? "✓ صحيح" : "✗ يجب أن يكون 100%"}
    </div>
  );
}

function getPrizeTypeLabel(type: string) {
  const labels: Record<string, string> = {
    nothing: "لا شيء",
    bonus_points: "نقاط إضافية",
    discount_next: "خصم %",
    discount_fixed: "خصم ثابت",
    free_item: "منتج مجاني",
    inventory_item: "منتج من المخزن",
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
      toast.error("أدخل اسم الجائزة");
      return;
    }
    if (form.prizeType === "inventory_item" && !form.inventoryId) {
      toast.error("اختر منتج من المخزن");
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
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto" dir="rtl">
        <DialogHeader>
          <DialogTitle>{prize ? "تعديل الجائزة" : "إضافة جائزة"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {/* Prize Type */}
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">نوع الجائزة</label>
            <select
              value={form.prizeType}
              onChange={(e) => setForm({ ...form, prizeType: e.target.value, inventoryId: "" })}
              className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="nothing">لا شيء (حظ أوفر)</option>
              <option value="bonus_points">نقاط إضافية</option>
              <option value="discount_next">خصم الفاتورة القادمة</option>
              <option value="discount_fixed">خصم مبلغ ثابت</option>
              <option value="free_item">منتج مجاني (نصي)</option>
              <option value="inventory_item">منتج من المخزن</option>
            </select>
          </div>

          {/* Inventory Picker - POS style - only shown for inventory_item type */}
          {form.prizeType === "inventory_item" && (
            <div className="space-y-2">
              <label className="text-xs text-muted-foreground mb-1 block font-medium">اختر المنتج من المخزن</label>
              {form.inventoryId ? (
                <div className="flex items-center gap-3 p-3 bg-green-500/10 border border-green-500/30 rounded-xl">
                  <div className="w-9 h-9 rounded-lg bg-green-500/20 flex items-center justify-center">
                    <Package className="w-5 h-5 text-green-500" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{form.nameAr || form.name || "منتج مختار"}</p>
                    <p className="text-xs text-muted-foreground">تكلفة: {Number(form.realCost).toLocaleString()} IQD</p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setShowProductPicker(true)} className="h-8 text-xs rounded-lg gap-1">
                    <Package className="w-3 h-3" />
                    تغيير
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowProductPicker(true)}
                  className="w-full h-14 border-dashed border-2 gap-3 text-base hover:bg-primary/5 hover:border-primary/50 transition-all"
                >
                  <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Package className="w-5 h-5 text-primary" />
                  </div>
                  اختر منتج من المخزن
                </Button>
              )}
              <p className="text-xs text-muted-foreground flex items-center gap-1">
                <Check className="w-3 h-3 text-green-500" />
                سيتم خصم المنتج من المخزن تلقائياً عند الفوز
              </p>
            </div>
          )}

          {/* Name fields */}
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">اسم الجائزة (عربي)</label>
            <Input value={form.nameAr} onChange={(e) => setForm({ ...form, nameAr: e.target.value })} />
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">اسم الجائزة (إنجليزي)</label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>

          {/* Value field - context-dependent */}
          {form.prizeType !== "nothing" && form.prizeType !== "inventory_item" && (
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">
                {form.prizeType === "bonus_points" ? "عدد النقاط" :
                 form.prizeType === "discount_next" ? "نسبة الخصم (%)" :
                 form.prizeType === "discount_fixed" ? "مبلغ الخصم (IQD)" :
                 "القيمة"}
              </label>
              <Input
                value={form.prizeValue}
                onChange={(e) => setForm({ ...form, prizeValue: e.target.value })}
                placeholder={form.prizeType === "bonus_points" ? "5" : form.prizeType === "discount_next" ? "2" : "5000"}
              />
            </div>
          )}

          {/* Cost and Probability */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">التكلفة الحقيقية (IQD)</label>
              <Input
                type="number"
                value={form.realCost}
                onChange={(e) => setForm({ ...form, realCost: e.target.value })}
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الاحتمال (%)</label>
              <Input
                type="number"
                step="0.1"
                value={form.probability}
                onChange={(e) => setForm({ ...form, probability: e.target.value })}
              />
            </div>
          </div>

          {/* Color and Active */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">لون الشريحة</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={form.color}
                  onChange={(e) => setForm({ ...form, color: e.target.value })}
                  className="w-8 h-8 rounded cursor-pointer"
                />
                <Input value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} className="flex-1" />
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
                <span className="text-sm">مفعّل</span>
              </label>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>إلغاء</Button>
          <Button onClick={handleSubmit} disabled={isLoading}>
            {isLoading && <Loader2 className="w-4 h-4 animate-spin ml-2" />}
            {prize ? "تحديث" : "إضافة"}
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
        title="اختر منتج كجائزة للعجلة"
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
      toast.error("أدخل عنوان السحب");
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
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md" dir="rtl">
        <DialogHeader>
          <DialogTitle>سحب جديد</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">عنوان السحب</label>
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="مثال: سحب شهر يونيو" />
          </div>

          {/* Prize selection - manual or from inventory */}
          <div className="space-y-2">
            <label className="text-xs text-muted-foreground mb-1 block font-medium">جائزة السحب</label>
            {form.prizeDescription ? (
              <div className="flex items-center gap-3 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl">
                <div className="w-9 h-9 rounded-lg bg-amber-500/20 flex items-center justify-center">
                  <Trophy className="w-5 h-5 text-amber-500" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{form.prizeDescription}</p>
                  {Number(form.prizeCost) > 0 && (
                    <p className="text-xs text-muted-foreground">تكلفة: {Number(form.prizeCost).toLocaleString()} IQD</p>
                  )}
                </div>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setForm(prev => ({ ...prev, prizeDescription: "", prizeCost: "0", inventoryId: "" }))} className="h-7 text-xs text-destructive">مسح</Button>
                  <Button size="sm" variant="outline" onClick={() => setShowProductPicker(true)} className="h-7 text-xs gap-1">
                    <Package className="w-3 h-3" />
                    تغيير
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <Input
                  value={form.prizeDescription}
                  onChange={(e) => setForm({ ...form, prizeDescription: e.target.value })}
                  placeholder="اكتب اسم الجائزة يدوياً..."
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowProductPicker(true)}
                  className="w-full h-12 border-dashed border-2 gap-2 hover:bg-primary/5 hover:border-primary/50 transition-all"
                >
                  <div className="w-7 h-7 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Package className="w-4 h-4 text-primary" />
                  </div>
                  اختر منتج من المخزن كجائزة
                </Button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">تكلفة الجائزة (IQD)</label>
              <Input type="number" value={form.prizeCost} onChange={(e) => setForm({ ...form, prizeCost: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">تاريخ السحب</label>
              <Input type="date" value={form.drawDate} onChange={(e) => setForm({ ...form, drawDate: e.target.value })} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>إلغاء</Button>
          <Button onClick={handleSubmit} disabled={isLoading}>
            {isLoading && <Loader2 className="w-4 h-4 animate-spin ml-2" />}
            إنشاء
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
        title="اختر منتج كجائزة للسحب"
      />
    )}
    </>
  );
}
