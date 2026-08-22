/**
 * Super Admin - Agents Management
 * Full control over agents: add, edit, disable, view performance, settle payments
 */
import { useState, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { motion, AnimatePresence } from "framer-motion";
import {
  UserPlus, Search, Users, DollarSign, TrendingUp, Wallet,
  Pencil, ToggleLeft, ToggleRight, CheckCircle, Clock,
  Eye, X, Save, Phone, MapPin, Percent, Hash
} from "lucide-react";
import { toast } from "sonner";

export default function SuperAdminAgents() {
  const [searchQuery, setSearchQuery] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingAgent, setEditingAgent] = useState<any>(null);
  const [viewingAgent, setViewingAgent] = useState<any>(null);
  const [settleAgentId, setSettleAgentId] = useState<string | null>(null);
  const [settleAmount, setSettleAmount] = useState("");

  const { data: agents, refetch } = trpc.superAdmin.listAgents.useQuery();
  const { data: agentStats } = trpc.superAdmin.agentStats.useQuery();

  const createMutation = trpc.superAdmin.createAgent.useMutation({
    onSuccess: () => { toast.success("تم إنشاء الوكيل بنجاح"); setShowAddForm(false); refetch(); },
    onError: (e) => toast.error(e.message),
  });

  const updateMutation = trpc.superAdmin.updateAgent.useMutation({
    onSuccess: () => { toast.success("تم تحديث الوكيل"); setEditingAgent(null); refetch(); },
    onError: (e) => toast.error(e.message),
  });

  const toggleMutation = trpc.superAdmin.toggleAgent.useMutation({
    onSuccess: (data) => { toast.success(data.isActive ? "تم تفعيل الوكيل" : "تم تعطيل الوكيل"); refetch(); },
    onError: (e) => toast.error(e.message),
  });

  const settleMutation = trpc.superAdmin.settleCommission.useMutation({
    onSuccess: () => { toast.success("تم تسوية المبلغ بنجاح"); setSettleAgentId(null); setSettleAmount(""); refetch(); },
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

  return (
    <>
      <div className="space-y-6" dir="rtl">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-foreground">إدارة الوكلاء</h1>
            <p className="text-sm text-muted-foreground mt-1">إدارة المسوقين والعمولات</p>
          </div>
          <Button onClick={() => setShowAddForm(true)} className="bg-primary hover:bg-primary text-white">
            <UserPlus className="w-4 h-4 ml-2" />
            إضافة وكيل
          </Button>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center">
                  <Users className="w-5 h-5 text-blue-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">إجمالي الوكلاء</p>
                  <p className="text-xl font-bold">{agentStats?.totalAgents || 0}</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-primary/10 dark:bg-emerald-900/30 flex items-center justify-center">
                  <TrendingUp className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">نشطين</p>
                  <p className="text-xl font-bold">{agentStats?.activeAgents || 0}</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center">
                  <Clock className="w-5 h-5 text-amber-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">عمولات معلّقة</p>
                  <p className="text-lg font-bold">{Number(agentStats?.totalPendingCommissions || 0).toLocaleString()}</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-purple-100 dark:bg-purple-900/30 flex items-center justify-center">
                  <DollarSign className="w-5 h-5 text-purple-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">إجمالي المبيعات</p>
                  <p className="text-lg font-bold">{Number(agentStats?.totalSalesAmount || 0).toLocaleString()}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Search */}
        <div className="relative max-w-md">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="بحث عن وكيل..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pr-10"
          />
        </div>

        {/* Agents List */}
        <div className="space-y-3">
          {filteredAgents.map((agent: any) => (
            <motion.div
              key={agent.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-card border border-border rounded-xl p-4 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className={`w-12 h-12 rounded-xl flex items-center justify-center text-white font-bold text-lg ${agent.isActive ? "bg-gradient-to-br from-emerald-400 to-emerald-600" : "bg-gradient-to-br from-slate-400 to-slate-600"}`}>
                    {agent.name.charAt(0)}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold text-foreground">{agent.name}</h3>
                      <Badge variant={agent.isActive ? "default" : "secondary"} className="text-[10px]">
                        {agent.isActive ? "نشط" : "معطّل"}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{agent.phone}</span>
                      {agent.city && <span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{agent.city}</span>}
                      <span className="flex items-center gap-1"><Percent className="w-3 h-3" />{agent.commissionRate}%</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-6">
                  {/* Financial Summary */}
                  <div className="text-left space-y-1 hidden md:block">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-muted-foreground">عملاء:</span>
                      <span className="font-semibold">{agent.clientCount || 0}</span>
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-amber-600">معلّق:</span>
                      <span className="font-semibold text-amber-600">{Number(agent.pendingBalance || 0).toLocaleString()}</span>
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-primary">مستلم:</span>
                      <span className="font-semibold text-primary">{Number(agent.totalEarnings || 0).toLocaleString()}</span>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="sm" onClick={() => setViewingAgent(agent)} title="عرض التفاصيل">
                      <Eye className="w-4 h-4" />
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setEditingAgent(agent)} title="تعديل">
                      <Pencil className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => toggleMutation.mutate({ agentId: agent.id })}
                      title={agent.isActive ? "تعطيل" : "تفعيل"}
                    >
                      {agent.isActive ? <ToggleRight className="w-4 h-4 text-primary" /> : <ToggleLeft className="w-4 h-4 text-slate-400" />}
                    </Button>
                    {Number(agent.pendingBalance || 0) > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => { setSettleAgentId(agent.id); setSettleAmount(agent.pendingBalance || "0"); }}
                        className="text-xs border-primary/20 text-primary hover:bg-primary/5"
                      >
                        <Wallet className="w-3 h-3 ml-1" />
                        تسوية
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          ))}

          {filteredAgents.length === 0 && (
            <div className="text-center py-12">
              <Users className="w-12 h-12 text-muted-foreground/30 mx-auto mb-3" />
              <p className="text-muted-foreground">لا يوجد وكلاء</p>
            </div>
          )}
        </div>

        {/* Add Agent Modal */}
        <AnimatePresence>
          {showAddForm && <AddAgentModal onClose={() => setShowAddForm(false)} onSubmit={(data) => createMutation.mutate(data)} isLoading={createMutation.isPending} />}
        </AnimatePresence>

        {/* Edit Agent Modal */}
        <AnimatePresence>
          {editingAgent && <EditAgentModal agent={editingAgent} onClose={() => setEditingAgent(null)} onSubmit={(data) => updateMutation.mutate(data)} isLoading={updateMutation.isPending} />}
        </AnimatePresence>

        {/* View Agent Details Modal */}
        <AnimatePresence>
          {viewingAgent && <AgentDetailsModal agent={viewingAgent} onClose={() => setViewingAgent(null)} />}
        </AnimatePresence>

        {/* Settle Modal */}
        <AnimatePresence>
          {settleAgentId && (
            <SettleModal
              agentId={settleAgentId}
              defaultAmount={settleAmount}
              onClose={() => { setSettleAgentId(null); setSettleAmount(""); }}
              onSubmit={(data) => settleMutation.mutate(data)}
              isLoading={settleMutation.isPending}
            />
          )}
        </AnimatePresence>
      </div>
    </>
  );
}

// ==================== ADD AGENT MODAL ====================
function AddAgentModal({ onClose, onSubmit, isLoading }: { onClose: () => void; onSubmit: (data: any) => void; isLoading: boolean }) {
  const [form, setForm] = useState({
    name: "", username: "", password: "", phone: "", city: "",
    commissionRate: "20", fixedCommission: "", maxStores: "",
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name || !form.username || !form.password || !form.phone) {
      toast.error("يرجى ملء جميع الحقول المطلوبة");
      return;
    }
    onSubmit({
      ...form,
      commissionRate: Number(form.commissionRate),
      fixedCommission: form.fixedCommission ? Number(form.fixedCommission) : undefined,
      maxStores: form.maxStores ? Number(form.maxStores) : null,
    });
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <motion.div initial={{ scale: 0.95 }} animate={{ scale: 1 }} exit={{ scale: 0.95 }} className="bg-card border border-border rounded-2xl p-6 w-full max-w-md shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-bold">إضافة وكيل جديد</h2>
          <Button variant="ghost" size="sm" onClick={onClose}><X className="w-4 h-4" /></Button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الاسم *</label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="اسم الوكيل" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">اسم المستخدم *</label>
              <Input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="username" dir="ltr" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">كلمة المرور *</label>
              <Input value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="password" dir="ltr" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الهاتف *</label>
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="07xxxxxxxxx" dir="ltr" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">المدينة</label>
              <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="بغداد" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">نسبة العمولة %</label>
              <Input type="number" value={form.commissionRate} onChange={(e) => setForm({ ...form, commissionRate: e.target.value })} placeholder="20" dir="ltr" />
            </div>
            <div className="col-span-2">
              <label className="text-xs text-muted-foreground mb-1 block">عمولة ثابتة (اختياري - بدل النسبة)</label>
              <Input type="number" value={form.fixedCommission} onChange={(e) => setForm({ ...form, fixedCommission: e.target.value })} placeholder="15000" dir="ltr" />
            </div>
            <div className="col-span-2">
              <label className="text-xs text-muted-foreground mb-1 block">الحد الأقصى للمتاجر (اختياري - 0 = بلا حد)</label>
              <Input type="number" value={form.maxStores} onChange={(e) => setForm({ ...form, maxStores: e.target.value })} placeholder="بلا حد" dir="ltr" />
            </div>
          </div>
          <Button type="submit" disabled={isLoading} className="w-full bg-primary hover:bg-primary text-white">
            {isLoading ? "جاري الإنشاء..." : "إنشاء الوكيل"}
          </Button>
        </form>
      </motion.div>
    </motion.div>
  );
}

// ==================== EDIT AGENT MODAL ====================
function EditAgentModal({ agent, onClose, onSubmit, isLoading }: { agent: any; onClose: () => void; onSubmit: (data: any) => void; isLoading: boolean }) {
  const [form, setForm] = useState({
    name: agent.name, phone: agent.phone, city: agent.city || "",
    commissionRate: agent.commissionRate, fixedCommission: agent.fixedCommission || "",
    maxStores: agent.maxStores ? String(agent.maxStores) : "",
    newPassword: "",
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({
      agentId: agent.id,
      ...form,
      commissionRate: Number(form.commissionRate),
      fixedCommission: form.fixedCommission ? Number(form.fixedCommission) : null,
      maxStores: form.maxStores ? Number(form.maxStores) : null,
      newPassword: form.newPassword || undefined,
    });
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <motion.div initial={{ scale: 0.95 }} animate={{ scale: 1 }} exit={{ scale: 0.95 }} className="bg-card border border-border rounded-2xl p-6 w-full max-w-md shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-bold">تعديل الوكيل: {agent.name}</h2>
          <Button variant="ghost" size="sm" onClick={onClose}><X className="w-4 h-4" /></Button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الاسم</label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الهاتف</label>
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} dir="ltr" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">المدينة</label>
              <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">نسبة العمولة %</label>
              <Input type="number" value={form.commissionRate} onChange={(e) => setForm({ ...form, commissionRate: e.target.value })} dir="ltr" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">عمولة ثابتة</label>
              <Input type="number" value={form.fixedCommission} onChange={(e) => setForm({ ...form, fixedCommission: e.target.value })} dir="ltr" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">الحد الأقصى للمتاجر</label>
              <Input type="number" value={form.maxStores} onChange={(e) => setForm({ ...form, maxStores: e.target.value })} placeholder="بلا حد" dir="ltr" />
            </div>
            <div className="col-span-2">
              <label className="text-xs text-muted-foreground mb-1 block">كلمة مرور جديدة</label>
              <Input value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} placeholder="اتركه فارغاً" dir="ltr" />
            </div>
          </div>
          <Button type="submit" disabled={isLoading} className="w-full bg-blue-500 hover:bg-blue-600 text-white">
            {isLoading ? "جاري الحفظ..." : "حفظ التعديلات"}
          </Button>
        </form>
      </motion.div>
    </motion.div>
  );
}

// ==================== AGENT DETAILS MODAL ====================
function AgentDetailsModal({ agent, onClose }: { agent: any; onClose: () => void }) {
  const { data: details } = trpc.superAdmin.agentDetails.useQuery({ agentId: agent.id });

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <motion.div initial={{ scale: 0.95 }} animate={{ scale: 1 }} exit={{ scale: 0.95 }} className="bg-card border border-border rounded-2xl p-6 w-full max-w-2xl shadow-2xl max-h-[80vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-bold">تفاصيل الوكيل: {agent.name}</h2>
          <Button variant="ghost" size="sm" onClick={onClose}><X className="w-4 h-4" /></Button>
        </div>

        {/* Agent Info */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
          <div className="bg-muted/50 rounded-lg p-3">
            <p className="text-[10px] text-muted-foreground">اسم المستخدم</p>
            <p className="text-sm font-semibold">{agent.username}</p>
          </div>
          <div className="bg-muted/50 rounded-lg p-3">
            <p className="text-[10px] text-muted-foreground">الهاتف</p>
            <p className="text-sm font-semibold">{agent.phone}</p>
          </div>
          <div className="bg-muted/50 rounded-lg p-3">
            <p className="text-[10px] text-muted-foreground">المدينة</p>
            <p className="text-sm font-semibold">{agent.city || "-"}</p>
          </div>
          <div className="bg-muted/50 rounded-lg p-3">
            <p className="text-[10px] text-muted-foreground">نسبة العمولة</p>
            <p className="text-sm font-semibold">{agent.fixedCommission ? `${Number(agent.fixedCommission).toLocaleString()} ثابت` : `${agent.commissionRate}%`}</p>
          </div>
        </div>

        {/* Commissions History */}
        <h3 className="font-semibold text-sm mb-3">سجل العمولات</h3>
        {details?.commissions?.length ? (
          <div className="space-y-2 max-h-[300px] overflow-y-auto">
            {details.commissions.map((comm: any) => (
              <div key={comm.id} className="flex items-center justify-between p-3 bg-muted/30 rounded-lg border border-border/50">
                <div>
                  <p className="text-sm font-medium">{comm.storeName}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {comm.type === "new_subscription" ? "اشتراك جديد" : "تجديد"} • {new Date(comm.createdAt).toLocaleDateString("ar-IQ")}
                  </p>
                </div>
                <div className="text-left">
                  <p className="text-sm font-bold">{Number(comm.commissionAmount).toLocaleString()} د.ع</p>
                  <Badge variant={comm.status === "settled" ? "default" : "secondary"} className="text-[10px]">
                    {comm.status === "settled" ? "تم التسوية" : "معلّق"}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-center text-muted-foreground text-sm py-6">لا توجد عمولات بعد</p>
        )}
      </motion.div>
    </motion.div>
  );
}

// ==================== SETTLE MODAL ====================
function SettleModal({ agentId, defaultAmount, onClose, onSubmit, isLoading }: {
  agentId: string; defaultAmount: string; onClose: () => void; onSubmit: (data: any) => void; isLoading: boolean;
}) {
  const [amount, setAmount] = useState(defaultAmount);
  const [notes, setNotes] = useState("");

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <motion.div initial={{ scale: 0.95 }} animate={{ scale: 1 }} exit={{ scale: 0.95 }} className="bg-card border border-border rounded-2xl p-6 w-full max-w-sm shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-bold">تسوية عمولات</h2>
          <Button variant="ghost" size="sm" onClick={onClose}><X className="w-4 h-4" /></Button>
        </div>
        <div className="space-y-4">
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">المبلغ المراد تسويته (د.ع)</label>
            <Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} dir="ltr" />
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">ملاحظات (اختياري)</label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="مثال: تم الاستلام كاش" />
          </div>
          <Button
            onClick={() => onSubmit({ agentId, amount: Number(amount), notes })}
            disabled={isLoading || !amount}
            className="w-full bg-primary hover:bg-primary text-white"
          >
            {isLoading ? "جاري التسوية..." : "تأكيد التسوية"}
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}
