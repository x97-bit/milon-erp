import { formatDate } from "@/lib/formatDate";
import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  Wallet, DollarSign, ArrowDownCircle, ArrowUpCircle,
  Lock, Unlock, Clock, TrendingUp, TrendingDown, Minus,
  History, RefreshCw, AlertTriangle, CheckCircle2
} from "lucide-react";

const TXN_TYPE_LABELS: Record<string, string> = {
  sale: "مبيعات",
  expense: "مصروف",
  supplier_payment: "دفعة مورد",
  debt_collection: "تحصيل دين",
  installment_collection: "تحصيل قسط",
  delivery_settlement: "تسوية توصيل",
  deposit: "إيداع",
  withdrawal: "سحب",
};

export default function CashRegister() {
  const utils = trpc.useUtils();
  const { data: session, isLoading } = trpc.cashRegister.activeSession.useQuery();
  const { data: transactions } = trpc.cashRegister.transactions.useQuery(undefined, { enabled: !!session });
  const { data: history } = trpc.cashRegister.history.useQuery();

  // Open session state
  const [openIQD, setOpenIQD] = useState("");
  const [openUSD, setOpenUSD] = useState("");
  const [openNotes, setOpenNotes] = useState("");
  const [showOpen, setShowOpen] = useState(false);

  // Close session state
  const [closeIQD, setCloseIQD] = useState("");
  const [closeUSD, setCloseUSD] = useState("");
  const [closeNotes, setCloseNotes] = useState("");
  const [showClose, setShowClose] = useState(false);

  // Deposit/Withdraw state
  const [txnIQD, setTxnIQD] = useState("");
  const [txnUSD, setTxnUSD] = useState("");
  const [txnDesc, setTxnDesc] = useState("");
  const [showDeposit, setShowDeposit] = useState(false);
  const [showWithdraw, setShowWithdraw] = useState(false);

  const openMutation = trpc.cashRegister.openSession.useMutation({
    onSuccess: () => {
      toast.success("تم فتح القاصة بنجاح");
      utils.cashRegister.invalidate();
      setShowOpen(false);
      setOpenIQD(""); setOpenUSD(""); setOpenNotes("");
    },
    onError: (e) => toast.error(e.message),
  });

  const closeMutation = trpc.cashRegister.closeSession.useMutation({
    onSuccess: (result) => {
      const diff = result.differenceIQD;
      const status = diff === 0 ? "متطابق ✓" : diff > 0 ? `فائض: ${diff.toLocaleString()} IQD` : `عجز: ${Math.abs(diff).toLocaleString()} IQD`;
      toast.success(`تم إغلاق القاصة — ${status}`);
      utils.cashRegister.invalidate();
      setShowClose(false);
      setCloseIQD(""); setCloseUSD(""); setCloseNotes("");
    },
    onError: (e) => toast.error(e.message),
  });

  const depositMutation = trpc.cashRegister.deposit.useMutation({
    onSuccess: () => {
      toast.success("تم الإيداع بنجاح");
      utils.cashRegister.invalidate();
      setShowDeposit(false);
      setTxnIQD(""); setTxnUSD(""); setTxnDesc("");
    },
    onError: (e) => toast.error(e.message),
  });

  const withdrawMutation = trpc.cashRegister.withdraw.useMutation({
    onSuccess: () => {
      toast.success("تم السحب بنجاح");
      utils.cashRegister.invalidate();
      setShowWithdraw(false);
      setTxnIQD(""); setTxnUSD(""); setTxnDesc("");
    },
    onError: (e) => toast.error(e.message),
  });

  if (isLoading) return <div className="flex items-center justify-center h-64"><RefreshCw className="w-6 h-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">القاصة</h1>
          <p className="text-muted-foreground text-sm">إدارة الصندوق اليومي — فتح وإغلاق وسحب وإيداع</p>
        </div>
        <div className="flex gap-2">
          {!session ? (
            <Dialog open={showOpen} onOpenChange={setShowOpen}>
              <DialogTrigger asChild>
                <Button className="bg-primary hover:bg-primary/90"><Unlock className="w-4 h-4 ml-2" />فتح القاصة</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader><DialogTitle>فتح القاصة</DialogTitle></DialogHeader>
                <div className="space-y-4 pt-2">
                  <div>
                    <label className="text-sm font-medium mb-1 block">الرصيد الافتتاحي (IQD) *</label>
                    <Input type="number" value={openIQD} onChange={e => setOpenIQD(e.target.value)} placeholder="0" id="open-iqd" name="open-iqd" />
                  </div>
                  <div>
                    <label className="text-sm font-medium mb-1 block">الرصيد الافتتاحي (USD)</label>
                    <Input type="number" value={openUSD} onChange={e => setOpenUSD(e.target.value)} placeholder="0" id="open-usd" name="open-usd" />
                  </div>
                  <div>
                    <label className="text-sm font-medium mb-1 block">ملاحظات</label>
                    <Input value={openNotes} onChange={e => setOpenNotes(e.target.value)} placeholder="ملاحظات اختيارية" id="open-notes" name="open-notes" />
                  </div>
                  <Button className="w-full" onClick={() => openMutation.mutate({
                    openingBalanceIQD: Number(openIQD) || 0,
                    openingBalanceUSD: Number(openUSD) || 0,
                    notes: openNotes || undefined,
                  })} disabled={openMutation.isPending}>
                    {openMutation.isPending ? "جاري الفتح..." : "فتح القاصة"}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          ) : (
            <>
              <Dialog open={showDeposit} onOpenChange={setShowDeposit}>
                <DialogTrigger asChild>
                  <Button variant="outline" className="border-primary/30 text-primary hover:bg-primary/5"><ArrowDownCircle className="w-4 h-4 ml-2" />إيداع</Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader><DialogTitle>إيداع في القاصة</DialogTitle></DialogHeader>
                  <div className="space-y-4 pt-2">
                    <div><label className="text-sm font-medium mb-1 block">المبلغ (IQD)</label><Input type="number" value={txnIQD} onChange={e => setTxnIQD(e.target.value)} placeholder="0" id="dep-iqd" name="dep-iqd" /></div>
                    <div><label className="text-sm font-medium mb-1 block">المبلغ (USD)</label><Input type="number" value={txnUSD} onChange={e => setTxnUSD(e.target.value)} placeholder="0" id="dep-usd" name="dep-usd" /></div>
                    <div><label className="text-sm font-medium mb-1 block">السبب *</label><Input value={txnDesc} onChange={e => setTxnDesc(e.target.value)} placeholder="سبب الإيداع" id="dep-desc" name="dep-desc" /></div>
                    <Button className="w-full bg-primary hover:bg-primary/90" onClick={() => depositMutation.mutate({
                      amountIQD: Number(txnIQD) || 0, amountUSD: Number(txnUSD) || 0, description: txnDesc,
                    })} disabled={depositMutation.isPending || !txnDesc}>
                      {depositMutation.isPending ? "جاري الإيداع..." : "تأكيد الإيداع"}
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>

              <Dialog open={showWithdraw} onOpenChange={setShowWithdraw}>
                <DialogTrigger asChild>
                  <Button variant="outline" className="border-red-300 text-red-700 hover:bg-red-50"><ArrowUpCircle className="w-4 h-4 ml-2" />سحب</Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader><DialogTitle>سحب من القاصة</DialogTitle></DialogHeader>
                  <div className="space-y-4 pt-2">
                    <div><label className="text-sm font-medium mb-1 block">المبلغ (IQD)</label><Input type="number" value={txnIQD} onChange={e => setTxnIQD(e.target.value)} placeholder="0" id="wd-iqd" name="wd-iqd" /></div>
                    <div><label className="text-sm font-medium mb-1 block">المبلغ (USD)</label><Input type="number" value={txnUSD} onChange={e => setTxnUSD(e.target.value)} placeholder="0" id="wd-usd" name="wd-usd" /></div>
                    <div><label className="text-sm font-medium mb-1 block">السبب *</label><Input value={txnDesc} onChange={e => setTxnDesc(e.target.value)} placeholder="سبب السحب" id="wd-desc" name="wd-desc" /></div>
                    <Button className="w-full bg-red-600 hover:bg-red-700 text-white" onClick={() => withdrawMutation.mutate({
                      amountIQD: Number(txnIQD) || 0, amountUSD: Number(txnUSD) || 0, description: txnDesc,
                    })} disabled={withdrawMutation.isPending || !txnDesc}>
                      {withdrawMutation.isPending ? "جاري السحب..." : "تأكيد السحب"}
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>

              <Dialog open={showClose} onOpenChange={setShowClose}>
                <DialogTrigger asChild>
                  <Button variant="destructive"><Lock className="w-4 h-4 ml-2" />إغلاق القاصة</Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader><DialogTitle>إغلاق القاصة</DialogTitle></DialogHeader>
                  <div className="space-y-4 pt-2">
                    <div className="bg-muted/50 rounded-lg p-3 text-sm">
                      <p>الرصيد المتوقع: <strong>{(session?.expectedIQD ?? 0).toLocaleString()} IQD</strong></p>
                      <p>الرصيد المتوقع: <strong>${(session?.expectedUSD ?? 0).toLocaleString()} USD</strong></p>
                    </div>
                    <div><label className="text-sm font-medium mb-1 block">الرصيد الفعلي (IQD) *</label><Input type="number" value={closeIQD} onChange={e => setCloseIQD(e.target.value)} placeholder="عدّ الفلوس وأدخل المبلغ" id="close-iqd" name="close-iqd" /></div>
                    <div><label className="text-sm font-medium mb-1 block">الرصيد الفعلي (USD)</label><Input type="number" value={closeUSD} onChange={e => setCloseUSD(e.target.value)} placeholder="0" id="close-usd" name="close-usd" /></div>
                    <div><label className="text-sm font-medium mb-1 block">ملاحظات</label><Input value={closeNotes} onChange={e => setCloseNotes(e.target.value)} placeholder="ملاحظات اختيارية" id="close-notes" name="close-notes" /></div>
                    <Button className="w-full" variant="destructive" onClick={() => closeMutation.mutate({
                      closingBalanceIQD: Number(closeIQD) || 0, closingBalanceUSD: Number(closeUSD) || 0, notes: closeNotes || undefined,
                    })} disabled={closeMutation.isPending}>
                      {closeMutation.isPending ? "جاري الإغلاق..." : "إغلاق القاصة"}
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>
            </>
          )}
        </div>
      </div>

      {/* Status Banner */}
      {!session ? (
        <Card className="border-dashed border-2 border-muted-foreground/30">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <Wallet className="w-16 h-16 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-semibold text-muted-foreground">القاصة مغلقة</h3>
            <p className="text-sm text-muted-foreground/70 mt-1">افتح القاصة لبدء تسجيل الحركات اليومية</p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Balance Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">الرصيد الحالي (IQD)</p>
                    <p className="text-2xl font-bold mt-1">{(session.expectedIQD ?? 0).toLocaleString()}</p>
                  </div>
                  <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
                    <DollarSign className="w-5 h-5 text-primary" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">الرصيد الحالي (USD)</p>
                    <p className="text-2xl font-bold mt-1">${(session.expectedUSD ?? 0).toLocaleString()}</p>
                  </div>
                  <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center">
                    <DollarSign className="w-5 h-5 text-blue-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">إجمالي الداخل</p>
                    <p className="text-2xl font-bold mt-1 text-primary">{(session.totalInIQD ?? 0).toLocaleString()}</p>
                  </div>
                  <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
                    <TrendingUp className="w-5 h-5 text-primary" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">إجمالي الخارج</p>
                    <p className="text-2xl font-bold mt-1 text-red-600">{(session.totalOutIQD ?? 0).toLocaleString()}</p>
                  </div>
                  <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center">
                    <TrendingDown className="w-5 h-5 text-red-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Session Info */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base flex items-center gap-2">
                  <Clock className="w-4 h-4" /> معلومات الجلسة
                </CardTitle>
                <Badge variant="outline" className="bg-primary/5 text-primary border-primary/20">مفتوحة</Badge>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                <div><span className="text-muted-foreground">التاريخ:</span> <strong>{formatDate(session.sessionDate)}</strong></div>
                <div><span className="text-muted-foreground">فتحها:</span> <strong>{session.openedBy}</strong></div>
                <div><span className="text-muted-foreground">رصيد افتتاحي IQD:</span> <strong>{session.openingBalanceIQD?.toLocaleString()}</strong></div>
                <div><span className="text-muted-foreground">رصيد افتتاحي USD:</span> <strong>${Number(session.openingBalanceUSD || 0).toLocaleString()}</strong></div>
              </div>
            </CardContent>
          </Card>

          {/* Transactions */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">حركات اليوم</CardTitle>
            </CardHeader>
            <CardContent>
              {!transactions || transactions.length === 0 ? (
                <p className="text-center text-muted-foreground py-8">لا توجد حركات بعد</p>
              ) : (
                <div className="space-y-2">
                  {transactions.map((txn) => (
                    <div key={txn.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/30 hover:bg-muted/50 transition-colors">
                      <div className="flex items-center gap-3">
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center ${txn.direction === "in" ? "bg-primary/10" : "bg-red-100"}`}>
                          {txn.direction === "in" ? <ArrowDownCircle className="w-4 h-4 text-primary" /> : <ArrowUpCircle className="w-4 h-4 text-red-600" />}
                        </div>
                        <div>
                          <p className="text-sm font-medium">{TXN_TYPE_LABELS[txn.transactionType] || txn.transactionType}</p>
                          <p className="text-xs text-muted-foreground">{txn.description || "—"}</p>
                        </div>
                      </div>
                      <div className="text-left">
                        {txn.amountIQD > 0 && (
                          <p className={`text-sm font-semibold ${txn.direction === "in" ? "text-primary" : "text-red-600"}`}>
                            {txn.direction === "in" ? "+" : "-"}{txn.amountIQD.toLocaleString()} IQD
                          </p>
                        )}
                        {Number(txn.amountUSD) > 0 && (
                          <p className={`text-xs ${txn.direction === "in" ? "text-primary" : "text-red-500"}`}>
                            {txn.direction === "in" ? "+" : "-"}${Number(txn.amountUSD).toLocaleString()} USD
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {/* History */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><History className="w-4 h-4" /> سجل القاصات السابقة</CardTitle>
        </CardHeader>
        <CardContent>
          {!history || history.length === 0 ? (
            <p className="text-center text-muted-foreground py-6">لا يوجد سجل سابق</p>
          ) : (
            <div className="space-y-2">
              {history.filter(s => s.status === "closed").map((s) => {
                const diff = s.differenceIQD || 0;
                return (
                  <div key={s.id} className="flex items-center justify-between p-3 rounded-lg border hover:bg-muted/30 transition-colors">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-full flex items-center justify-center ${diff === 0 ? "bg-primary/10" : diff > 0 ? "bg-blue-100" : "bg-red-100"}`}>
                        {diff === 0 ? <CheckCircle2 className="w-4 h-4 text-primary" /> : diff > 0 ? <TrendingUp className="w-4 h-4 text-blue-600" /> : <AlertTriangle className="w-4 h-4 text-red-600" />}
                      </div>
                      <div>
                        <p className="text-sm font-medium">{formatDate(s.sessionDate)}</p>
                        <p className="text-xs text-muted-foreground">فتحها: {s.openedBy} | أغلقها: {s.closedBy || "—"}</p>
                      </div>
                    </div>
                    <div className="text-left">
                      <p className="text-sm">إغلاق: {(s.closingBalanceIQD || 0).toLocaleString()} IQD</p>
                      <p className={`text-xs font-medium ${diff === 0 ? "text-primary" : diff > 0 ? "text-blue-600" : "text-red-600"}`}>
                        {diff === 0 ? "متطابق ✓" : diff > 0 ? `فائض: ${diff.toLocaleString()}` : `عجز: ${Math.abs(diff).toLocaleString()}`}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
