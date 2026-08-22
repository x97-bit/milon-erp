import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { Truck, Plus, DollarSign, FileText, Building2 } from "lucide-react";

export default function Delivery() {
  const { data: companies = [], refetch } = trpc.delivery.listCompanies.useQuery();
  const { data: stats } = trpc.delivery.stats.useQuery();
  const createCompany = trpc.delivery.createCompany.useMutation({ onSuccess: () => { refetch(); toast.success("تم إضافة الشركة"); } });
  const recordSettlement = trpc.delivery.recordSettlement.useMutation({ onSuccess: () => { refetch(); toast.success("تم تسجيل التسوية"); } });

  const [showAddCompany, setShowAddCompany] = useState(false);
  const [showSettlement, setShowSettlement] = useState(false);
  const [selectedCompanyId, setSelectedCompanyId] = useState("");
  const [companyForm, setCompanyForm] = useState({ name: "", phone: "", contactPerson: "", notes: "" });
  const [settlementForm, setSettlementForm] = useState({ amountDinar: 0, settlementDate: new Date().toISOString().split("T")[0], reference: "", notes: "" });

  const handleAddCompany = () => {
    if (!companyForm.name.trim()) { toast.error("يرجى إدخال اسم الشركة"); return; }
    createCompany.mutate(companyForm);
    setCompanyForm({ name: "", phone: "", contactPerson: "", notes: "" });
    setShowAddCompany(false);
  };

  const handleSettlement = () => {
    if (!selectedCompanyId || settlementForm.amountDinar <= 0) { toast.error("يرجى إدخال المبلغ"); return; }
    recordSettlement.mutate({ companyId: selectedCompanyId, ...settlementForm });
    setSettlementForm({ amountDinar: 0, settlementDate: new Date().toISOString().split("T")[0], reference: "", notes: "" });
    setShowSettlement(false);
  };

  return (
    <div className="p-4 md:p-6 space-y-6" dir="rtl">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
            <Truck className="w-5 h-5" />
            شركات التوصيل
          </h1>
          <p className="text-sm text-muted-foreground mt-1">إدارة شركات التوصيل والأرصدة المعلّقة</p>
        </div>
        <Button onClick={() => setShowAddCompany(true)} size="sm" className="gap-1.5">
          <Plus className="w-4 h-4" />
          إضافة شركة
        </Button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-100 flex items-center justify-center">
              <DollarSign className="w-5 h-5 text-orange-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">الرصيد المعلّق</p>
              <p className="text-lg font-bold text-foreground">{(stats?.totalPending || 0).toLocaleString()} IQD</p>
            </div>
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-100 flex items-center justify-center">
              <Truck className="w-5 h-5 text-blue-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">إجمالي التوصيلات</p>
              <p className="text-lg font-bold text-foreground">{stats?.totalDeliveries || 0}</p>
            </div>
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center">
              <Building2 className="w-5 h-5 text-green-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">عدد الشركات</p>
              <p className="text-lg font-bold text-foreground">{stats?.companiesCount || 0}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Companies List */}
      <div className="space-y-3">
        {companies.length === 0 ? (
          <Card className="p-8 text-center">
            <Truck className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
            <p className="text-muted-foreground">لا توجد شركات توصيل مسجلة</p>
            <Button onClick={() => setShowAddCompany(true)} variant="outline" size="sm" className="mt-3">
              إضافة شركة توصيل
            </Button>
          </Card>
        ) : (
          companies.map((company: any) => (
            <Card key={company.id} className="p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                    <Truck className="w-5 h-5 text-primary" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-foreground">{company.name}</h3>
                    <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
                      {company.phone && <span>{company.phone}</span>}
                      {company.contactPerson && <span>• {company.contactPerson}</span>}
                      <span>• {company.totalDeliveries || 0} توصيلة</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-left">
                    <p className="text-xs text-muted-foreground">رصيد معلّق</p>
                    <p className={`text-sm font-bold ${(company.pendingBalanceDinar || 0) > 0 ? "text-orange-600" : "text-green-600"}`}>
                      {(company.pendingBalanceDinar || 0).toLocaleString()} IQD
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => { setSelectedCompanyId(company.id); setShowSettlement(true); }}
                    disabled={(company.pendingBalanceDinar || 0) <= 0}
                  >
                    <FileText className="w-3.5 h-3.5 ml-1" />
                    تسوية
                  </Button>
                </div>
              </div>
            </Card>
          ))
        )}
      </div>

      {/* Add Company Dialog */}
      <Dialog open={showAddCompany} onOpenChange={setShowAddCompany}>
        <DialogContent className="max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle>إضافة شركة توصيل</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 pt-2">
            <Input
              value={companyForm.name}
              onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })}
              placeholder="اسم الشركة *"
            />
            <Input
              value={companyForm.phone}
              onChange={(e) => setCompanyForm({ ...companyForm, phone: e.target.value })}
              placeholder="رقم الهاتف"
            />
            <Input
              value={companyForm.contactPerson}
              onChange={(e) => setCompanyForm({ ...companyForm, contactPerson: e.target.value })}
              placeholder="اسم المسؤول"
            />
            <Input
              value={companyForm.notes}
              onChange={(e) => setCompanyForm({ ...companyForm, notes: e.target.value })}
              placeholder="ملاحظات"
            />
            <Button onClick={handleAddCompany} className="w-full" disabled={createCompany.isPending}>
              {createCompany.isPending ? "جاري الإضافة..." : "إضافة"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Settlement Dialog */}
      <Dialog open={showSettlement} onOpenChange={setShowSettlement}>
        <DialogContent className="max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle>تسجيل تسوية (استلام كشف حساب)</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 pt-2">
            <p className="text-sm text-muted-foreground">
              الرصيد المعلّق: <span className="font-bold text-orange-600">
                {(companies.find((c: any) => c.id === selectedCompanyId)?.pendingBalanceDinar || 0).toLocaleString()} IQD
              </span>
            </p>
            <Input
              type="number"
              min={0}
              value={settlementForm.amountDinar || ""}
              onChange={(e) => setSettlementForm({ ...settlementForm, amountDinar: parseInt(e.target.value) || 0 })}
              placeholder="المبلغ المستلم (IQD)"
            />
            <Input
              type="date"
              value={settlementForm.settlementDate}
              onChange={(e) => setSettlementForm({ ...settlementForm, settlementDate: e.target.value })}
            />
            <Input
              value={settlementForm.reference}
              onChange={(e) => setSettlementForm({ ...settlementForm, reference: e.target.value })}
              placeholder="رقم مرجعي (اختياري)"
            />
            <Input
              value={settlementForm.notes}
              onChange={(e) => setSettlementForm({ ...settlementForm, notes: e.target.value })}
              placeholder="ملاحظات"
            />
            <Button onClick={handleSettlement} className="w-full" disabled={recordSettlement.isPending}>
              {recordSettlement.isPending ? "جاري التسجيل..." : "تسجيل التسوية"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
