import { useV5BankEnabled } from "@/hooks/useV5BankEnabled";
import { BankDocumentControl } from "@/components/v2/bankDocument";
import { bankSelectionProblem, type BankDocumentSelection } from "@shared/v4bankSelection";
import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { toast } from "sonner";
import { Truck, Plus, DollarSign, FileText, Building2 } from "lucide-react";
import { businessDate } from "@shared/businessDate";
import { GlobalPartySelector } from '@/components/statements/GlobalPartySelector';
import { DeliveryCarrierChange } from "@/components/delivery/DeliveryCarrierChange";

export default function Delivery() {
  const uiCopy = useDisplayCopy();
  const displayLocale = useDisplayLocale();
  const { language, isRtl, text } = useWorkspaceLanguage();
  const utils = trpc.useUtils();
  const { isAdmin, permissions, isLoading: permissionsLoading } = usePermissions();
  const canAddCompany = isAdmin || (!permissionsLoading && permissions.salesAdd === true);
  const canCollect = isAdmin || (!permissionsLoading && permissions.accountingManage === true);
  const invalidateDeliveryFinancialQueries = async () => {
    await Promise.all([
      utils.delivery.listCompanies.invalidate(),
      utils.delivery.stats.invalidate(),
      utils.delivery.listTransactions.invalidate(),
      utils.delivery.statement.invalidate(),
      utils.delivery.listShipments.invalidate(),
      utils.delivery.shipmentHistory.invalidate(),
      utils.cashRegister.activeSession.invalidate(),
      utils.cashRegister.transactions.invalidate(),
      utils.cashRegister.history.invalidate(),
      utils.cashRegister.dailySummary.invalidate(),
      utils.cashRegister.journal.invalidate(),
      utils.accounting.overview.invalidate(),
      utils.accounting.reports.invalidate(),
      utils.accounting.profitAndLoss.invalidate(),
      utils.accounting.cashFlow.invalidate(),
      utils.accounting.receivables.invalidate(),
      utils.accounting.statements.invalidate(),
      utils.accounting.decisionToday.invalidate(),
      ...(bankEnabled ? [utils.v2bank.invalidate()] : []),
    ]);
  };

  const companiesQuery = trpc.delivery.listCompanies.useQuery({ includeInactive: true });
  const statsQuery = trpc.delivery.stats.useQuery();
  const companies = companiesQuery.data ?? [];
  const stats = statsQuery.data;
  const [lastSettlement, setLastSettlement] = useState<{
    companyName: string;
    amountDinar: number;
    recordedInCash: boolean;
    isPayout: boolean;
  } | null>(null);
  const createCompany = trpc.delivery.createCompany.useMutation({
    onSuccess: async () => {
      await invalidateDeliveryFinancialQueries();
      setCompanyForm({ name: "", phone: "", contactPerson: "", notes: "" });
      setShowAddCompany(false);
      toast.success(text("تم إضافة الشركة", "Company added"));
    },
    onError: (error) => toast.error(error.message),
  });
  const recordSettlement = trpc.delivery.recordSettlement.useMutation({
    onSuccess: async (result, variables) => {
      settlementRequest.current=undefined; setSettlementBank(undefined);
      await invalidateDeliveryFinancialQueries();
      setLastSettlement({
        companyName: companies.find((company: any) => company.id === variables.companyId)?.name ?? "",
        amountDinar: variables.amountDinar,
        recordedInCash: Boolean(result.cashTransactionId),
        isPayout: variables.direction === "out",
      });
      setSettlementForm({ amountDinar: 0, feeDinar: 0, feeReason: "", settlementDate: businessDate(), reference: "", notes: "" });
      setShowSettlement(false);
      setSettlementAllocations([]);
      setAllocationDraft({ shipmentId: "", amountDinar: 0 });
      toast.success(variables.direction === "out"
        ? text("تم تسجيل السداد للشركة", "Company payout recorded")
        : result.cashTransactionId
          ? text("تم تسجيل التحصيل في القاصة واليومية", "Collection recorded in the cash register and journal")
          : result.bankPosting
            ? text("تم تسجيل التحصيل في الحساب المالي دون حركة قاصة", "Collection recorded in the financial account without a cash register movement")
            : text("تم تسجيل الاستقطاع غير النقدي دون حركة قاصة", "Noncash deduction recorded without a cash movement"));
    },
    onError: (error) => toast.error(error.message),
  });

  const [settlementAllocations, setSettlementAllocations] = useState<{ shipmentId: string; amountDinar: number }[]>([]);
  const [allocationDraft, setAllocationDraft] = useState({ shipmentId: "", amountDinar: 0 });
  const [showOperations, setShowOperations] = useState(false);
  const [showAddCompany, setShowAddCompany] = useState(false);
  const [showSettlement, setShowSettlement] = useState(false);
  const [selectedCompanyId, setSelectedCompanyId] = useState("");
  const [settlementDirection, setSettlementDirection] = useState<"in" | "out">("in");
  const [companyForm, setCompanyForm] = useState({ name: "", phone: "", contactPerson: "", notes: "" });
  const bankEnabled = useV5BankEnabled();
  const [settlementBank,setSettlementBank] = useState<BankDocumentSelection>();
  const [settlementMethod,setSettlementMethod] = useState<"cash"|"bank_transfer">("cash");
  const settlementRequest=useRef<string | undefined>(undefined);
  const [settlementForm, setSettlementForm] = useState({ amountDinar: 0, feeDinar: 0, feeReason: "", settlementDate: businessDate(), reference: "", notes: "" });
  const selectionRequest = useRef(0);
  const [selectionPending, setSelectionPending] = useState(false);
  const cancelCompanySelection = () => {
    selectionRequest.current += 1;
    setSelectionPending(false);
  };
  useEffect(() => {
    selectionRequest.current += 1;
    setSelectionPending(false);
    return () => { selectionRequest.current += 1; };
  }, [canAddCompany, canCollect]);
  const selectedCompany = companies.find((company: any) => company.id === selectedCompanyId);
  const pendingBalance = selectedCompany?.pendingBalanceDinar || 0;
  const settlementLimit = Math.abs(pendingBalance);
  const isPayout = settlementDirection === "out";
  const directionInvalid = isPayout ? pendingBalance >= 0 : pendingBalance <= 0;
  const grossDinar = settlementForm.amountDinar + settlementForm.feeDinar;
  const feeInvalid = !Number.isInteger(settlementForm.feeDinar) || settlementForm.feeDinar < 0 || (settlementForm.feeDinar > 0 && (isPayout || settlementForm.feeReason.trim().length < 3));
  const allocationInvalid = settlementAllocations.length > 0 && (isPayout || settlementAllocations.reduce((n,a) => n + a.amountDinar, 0) !== grossDinar);
  const amountInvalid = directionInvalid || feeInvalid || allocationInvalid || !Number.isInteger(settlementForm.amountDinar) || settlementForm.amountDinar < 0 || grossDinar <= 0 || grossDinar > settlementLimit;
  const companiesRefreshing = companiesQuery.isFetching && companiesQuery.data !== undefined;
  const statsRefreshing = statsQuery.isFetching && stats !== undefined;

  const selectUnifiedCompany = async (profileId: string, target: "creation" | "settlement") => {
    if (createCompany.isPending || recordSettlement.isPending) return;
    if (target === "creation" ? !canAddCompany || !showAddCompany : !canCollect || !showSettlement) return;
    const request = ++selectionRequest.current;
    setSelectionPending(true);
    try {
      // Read the store-scoped operational API again, using the delivery profile
      // ID supplied by the selector, never the party ID or party balances.
      const result = await companiesQuery.refetch();
      if (request !== selectionRequest.current) return;
      const company = result.data?.find((item) => item.id === profileId);
      if (result.isError || !company) {
        toast.error(text("تعذر التحقق من شركة التوصيل. أعد تحميل الشركات وحاول مجدداً.", "Could not verify the delivery company. Reload companies and try again."));
        return;
      }
      if (target === "creation") {
        setCompanyForm({ name: "", phone: "", contactPerson: "", notes: "" });
        setShowAddCompany(false);
        toast.success(text("تم العثور على شركة التوصيل الموجودة دون إنشاء نسخة جديدة", "Existing delivery company found; no duplicate was created"));
        return;
      }
      if (!Number.isFinite(company.pendingBalanceDinar) || company.pendingBalanceDinar === 0) {
        toast.error(text("لا يوجد رصيد معلّق لتسوية هذه الشركة. حدّث البحث.", "No pending balance to settle for this company. Refresh search."));
        return;
      }
      setSettlementAllocations([]);
      setAllocationDraft({ shipmentId: "", amountDinar: 0 });
      setSelectedCompanyId(company.id);
      setSettlementDirection((company.pendingBalanceDinar || 0) < 0 ? "out" : "in");
      setSettlementForm({ amountDinar: Math.abs(company.pendingBalanceDinar || 0), feeDinar: 0, feeReason: "", settlementDate: businessDate(), reference: "", notes: "" });
      recordSettlement.reset();
    } catch {
      if (request === selectionRequest.current) {
        toast.error(text("تعذر التحقق من شركة التوصيل. أعد تحميل الشركات وحاول مجدداً.", "Could not verify the delivery company. Reload companies and try again."));
      }
    } finally {
      if (request === selectionRequest.current) setSelectionPending(false);
    }
  };

  const handleAddCompany = async () => {
    if (!canAddCompany || createCompany.isPending || selectionPending) return;
    if (!companyForm.name.trim()) { toast.error(text("يرجى إدخال اسم الشركة", "Enter the company name")); return; }
    try {
      await createCompany.mutateAsync(companyForm);
    } catch {
      // onError keeps the form open and displays the server-authoritative message.
    }
  };

  const handleSettlement = async () => {
    if (!canCollect || recordSettlement.isPending || selectionPending || companiesQuery.isFetching || companiesQuery.isError) return;
    if(bankEnabled) { const problem=bankSelectionProblem(settlementMethod,"IQD",settlementMethod === "bank_transfer" ? settlementBank : undefined,settlementMethod==="bank_transfer"); if(problem) { toast.error(problem); return; } }
    settlementRequest.current ??= crypto.randomUUID();
    const bankPayment = bankEnabled ? {requestId:settlementRequest.current,paymentMethod:settlementMethod,...(settlementMethod === "bank_transfer" && settlementBank ? {bank:settlementBank} : {})} : {};
    const selectedCompany = companies.find((company: any) => company.id === selectedCompanyId);
    const pendingBalance = selectedCompany?.pendingBalanceDinar || 0;
    if (!selectedCompanyId || amountInvalid) { toast.error(text("يرجى التحقق من مبلغ واتجاه التسوية", "Check the settlement amount and direction")); return; }
    if (grossDinar > Math.abs(pendingBalance)) { toast.error(text(uiCopy`المبلغ أكبر من الرصيد المعلّق (${Math.abs(pendingBalance).toLocaleString("en-US")} د.ع)`, `Amount exceeds the pending balance (${Math.abs(pendingBalance).toLocaleString("en-US")} IQD)`)); return; }
    try {
      if (isPayout) {
        await recordSettlement.mutateAsync({ companyId: selectedCompanyId, ...settlementForm, ...bankPayment, direction: "out" });
      } else if (settlementAllocations.length) {
        await recordSettlement.mutateAsync({ companyId: selectedCompanyId, ...settlementForm, ...bankPayment, allocations: settlementAllocations });
      } else {
        await recordSettlement.mutateAsync({ companyId: selectedCompanyId, ...settlementForm, ...bankPayment });
      }
    } catch {
      // onError keeps the settlement visible and preserves the operator's input.
    }
  };

  return (
    <CounterPage page="delivery" className="milon-v8-page">
      <main data-milon-page="Delivery" dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language} className="min-w-0 space-y-4 md:space-y-5">
        <CounterPageHeader
          className="milon-v8-title"
          eyebrow={text("التوصيل والتحصيل", "Delivery and collection")}
          title={text("شركات التوصيل", "Delivery companies")}
          subtitle={text("إدارة شركات التوصيل والأرصدة المعلّقة والتحصيل المسجل.", "Manage delivery companies, pending balances and recorded collections.")}
          icon={Truck}
          actions={canAddCompany ? (
            <Button onClick={() => setShowAddCompany(true)} className="counter-action-primary min-h-12 min-w-40">
              <Plus className="size-4" aria-hidden="true" />
              {text("إضافة شركة", "Add company")}
            </Button>
          ) : undefined}
        />

        {lastSettlement && (
          <div role="status" className="milon-v8-state milon-v8-status--success flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[var(--milon-line)] p-4">
            <div className="min-w-0 space-y-1">
              <p className="font-bold">{lastSettlement.isPayout ? text("تم تسجيل السداد للشركة", "Company payout recorded") : text("تم تسجيل التحصيل", "Collection recorded")}: <bdi>{lastSettlement.companyName}</bdi> — <bdi dir="ltr" className="milon-v8-number">{lastSettlement.amountDinar.toLocaleString("en-US")} IQD</bdi></p>
              <p>{lastSettlement.recordedInCash
                ? text("تم تسجيل المبلغ في القاصة واليومية.", "The amount was recorded in the cash register and journal.")
                : text("سُجّل الاستقطاع غير النقدي دون قبض أو صرف وهمي.", "The noncash deduction was recorded without fictional cash movements.")}</p>
            </div>
            <Button variant="outline" className="counter-action-secondary min-h-11" onClick={() => setLastSettlement(null)}>{text("إخفاء التأكيد", "Dismiss confirmation")}</Button>
          </div>
        )}

        <CounterPanel title={text("ملخص الحسابات", "Account summary")} className="milon-v8-panel">
          <p className="milon-v8-muted mb-3 text-sm">{text("النطاق: جميع شركات التوصيل", "Scope: all delivery companies")}</p>
          {statsQuery.isError ? (
            <div role="alert" className="milon-v8-state milon-v8-status--danger space-y-3">
              <p>{text("تعذر تحميل ملخص الحسابات. لا تعني هذه الحالة أن الرصيد صفر.", "Account summary could not be loaded. This does not mean the balance is zero.")}</p>
              <Button variant="outline" onClick={() => void statsQuery.refetch()} disabled={statsQuery.isFetching} className="counter-action-secondary min-h-11">{text("إعادة تحميل الملخص", "Reload summary")}</Button>
            </div>
          ) : stats === undefined ? (
            <div role="status" aria-busy="true" className="milon-v8-state min-h-24 p-4">{text("جارٍ تحميل ملخص الحسابات…", "Loading account summary…")}</div>
          ) : (
            <>
              {statsRefreshing && <p role="status" className="milon-v8-status--warning mb-3">{text("جارٍ تحديث الملخص؛ القيم المعروضة آخر قراءة ناجحة.", "Updating summary; displayed values are the last successful reading.")}</p>}
              <div className={`grid divide-y divide-[var(--counter-grid)] sm:grid-cols-3 sm:divide-x sm:divide-y-0 ${isRtl ? "sm:divide-x-reverse" : ""}`} aria-busy={statsQuery.isFetching}>
                <div className="flex min-h-24 items-center gap-3 p-4">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--milon-muted)]">
                    <DollarSign className="size-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--counter-muted)]">{text("الرصيد المعلّق", "Pending balance")}</p>
                    <p className="milon-v8-number mt-1 text-xl font-extrabold text-[var(--milon-ink)]"><bdi dir="ltr">{(stats.totalPending || 0).toLocaleString("en-US")} IQD</bdi></p>
                    <p className="milon-v8-muted mt-1 text-sm">{text("المستحق للشركات", "Payable to companies")}: <bdi dir="ltr">{(stats.totalPayable || 0).toLocaleString("en-US")} IQD</bdi></p>
                  </div>
                </div>
                <div className="flex min-h-24 items-center gap-3 p-4">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--milon-muted)]">
                    <Truck className="size-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--counter-muted)]">{text("فواتير التوصيل القائمة", "Outstanding delivery invoices")}</p>
                    <p className="counter-num milon-v8-number mt-1 text-xl font-extrabold text-[var(--counter-text)]">{stats.totalDeliveries || 0}</p>
                  </div>
                </div>
                <div className="flex min-h-24 items-center gap-3 p-4">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--milon-muted)]">
                    <Building2 className="size-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--counter-muted)]">{text("عدد الشركات", "Company count")}</p>
                    <p className="counter-num milon-v8-number mt-1 text-xl font-extrabold text-[var(--counter-text)]">{stats.companiesCount || 0}</p>
                  </div>
                </div>
              </div>
            </>
          )}
        </CounterPanel>

        <CounterPanel title={text("سجل شركات التوصيل", "Delivery company register")} className="milon-v8-panel min-w-0">
          <CounterToolbar label={text("ملخص سجل شركات التوصيل", "Delivery company register summary")} className="milon-v8-toolbar justify-between text-sm">
            {companiesQuery.data !== undefined && !companiesQuery.isError && <span className="font-bold text-[var(--counter-text)]">{text("الشركات المسجلة:", "Registered companies:")} <span className="counter-num">{companies.length}</span></span>}
            <span className="text-[var(--counter-muted)]">{text("الرصيد المعلّق يظهر لكل شركة قبل تسجيل التحصيل.", "Each company's pending balance is shown before recording collection.")}</span>
          </CounterToolbar>

          <div className="mt-3">
            {companiesQuery.isError ? (
              <div role="alert" className="milon-v8-state milon-v8-status--danger space-y-3 p-4">
                <p>{text("تعذر تحميل شركات التوصيل. أعد القراءة للتحقق من الأرصدة.", "Delivery companies could not be loaded. Reload to verify their balances.")}</p>
                <Button onClick={() => void companiesQuery.refetch()} variant="outline" disabled={companiesQuery.isFetching} className="counter-action-secondary min-h-11">{text("إعادة تحميل الشركات", "Reload companies")}</Button>
              </div>
            ) : companiesQuery.data === undefined ? (
              <div role="status" aria-busy="true" className="milon-v8-state flex min-h-56 items-center justify-center p-4">{text("جارٍ تحميل شركات التوصيل…", "Loading delivery companies…")}</div>
            ) : (
              <>
                {companiesRefreshing && <p role="status" className="milon-v8-status--warning mb-3">{text("جارٍ تحديث الشركات؛ الأرصدة آخر قراءة ناجحة والتحصيل متوقف حتى اكتمال التحديث.", "Updating companies; balances are the last successful reading and collection is paused until the refresh completes.")}</p>}
                {companies.length === 0 ? (
                  <div className="milon-v8-state flex min-h-56 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--counter-line)] bg-[var(--counter-bar)] px-5 py-8 text-center">
                    <div className="mb-3 flex size-12 items-center justify-center rounded-xl border border-[var(--counter-line)] bg-[var(--milon-surface)] text-[var(--milon-muted)]">
                      <Truck className="size-6" aria-hidden="true" />
                    </div>
                    <p className="text-base font-bold text-[var(--counter-text)]">{text("لا توجد شركات توصيل مسجلة", "No delivery companies registered")}</p>
                    <p className="mt-1 text-base text-[var(--counter-muted)]">{text("أضف شركة لبدء متابعة التوصيلات والتحصيل.", "Add a company to start tracking deliveries and collections.")}</p>
                    {canAddCompany && <Button onClick={() => { if (canAddCompany) setShowAddCompany(true); }} variant="outline" className="counter-action-secondary mt-4 min-h-12">
                      <Plus className="size-4" aria-hidden="true" />
                      {text("إضافة شركة توصيل", "Add delivery company")}
                    </Button>}
                  </div>
                ) : (
                  <>
                    <p id="delivery-table-help" className="milon-v8-muted mb-2 text-sm">{text("إذا لم تظهر جميع الأعمدة، مرّر السجل أفقياً للاطلاع على التواصل والإجراء.", "If all columns are not visible, scroll the register horizontally to see contact details and actions.")}</p>
                    <div className="counter-table-wrap milon-v8-scroll max-w-full focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)]" role="region" tabIndex={0} aria-label={text("سجل شركات التوصيل القابل للتمرير", "Scrollable delivery company register")} aria-describedby="delivery-table-help" aria-busy={companiesQuery.isFetching}>
                      <table className="w-full min-w-[760px] text-start text-base">
                        <caption className="sr-only">{text("الشركات وبيانات التواصل والتوصيلات والأرصدة المعلّقة وإجراء التحصيل", "Companies, contacts, deliveries, pending balances and collection action")}</caption>
                        <thead className="bg-[var(--counter-bar)] text-[var(--counter-text)]">
                          <tr className="border-b border-[var(--counter-line)]">
                            <th scope="col" className="px-4 py-3 text-start text-sm font-extrabold">{text("الشركة", "Company")}</th>
                            <th scope="col" className="px-4 py-3 text-start text-sm font-extrabold">{text("بيانات التواصل", "Contact details")}</th>
                            <th scope="col" className="px-4 py-3 text-start text-sm font-extrabold">{text("التوصيلات", "Deliveries")}</th>
                            <th scope="col" className="px-4 py-3 text-start text-sm font-extrabold">{text("الرصيد المعلّق", "Pending balance")}</th>
                            <th scope="col" className="px-4 py-3 text-end text-sm font-extrabold">{text("الإجراء", "Action")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {companies.map((company: any) => (
                            <tr key={company.id} className="border-b border-[var(--counter-grid)] last:border-b-0 hover:bg-[var(--counter-hover)]">
                              <td className="px-4 py-4 align-middle">
                                <div className="flex items-center gap-3">
                                  <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-[var(--counter-line)] bg-[var(--counter-bar)] text-[var(--milon-muted)]">
                                    <Truck className="size-4" aria-hidden="true" />
                                  </div>
                                  <bdi className="break-words font-extrabold text-[var(--counter-text)]">{company.name}</bdi>
                                  {company.isActive === false && <span className="counter-status text-sm">{text("غير نشط", "Inactive")}</span>}
                                </div>
                              </td>
                              <td className="px-4 py-4 align-middle text-[var(--counter-muted)]">
                                <div className="space-y-0.5">
                                  {company.phone && <p className="text-start"><bdi dir="ltr" className="counter-num">{company.phone}</bdi></p>}
                                  {company.contactPerson && <p><bdi>{company.contactPerson}</bdi></p>}
                                  {!company.phone && !company.contactPerson && <span>—</span>}
                                </div>
                              </td>
                              <td className="px-4 py-4 align-middle">
                                <span className="counter-num font-bold text-[var(--counter-text)]">{company.totalDeliveries || 0}</span>
                                <span className="ms-1 text-sm text-[var(--counter-muted)]">{text("توصيلة", "deliveries")}</span>
                              </td>
                              <td className="px-4 py-4 align-middle">
                                <span className={`counter-status border ${(company.pendingBalanceDinar || 0) > 0 ? "milon-v8-status--warning border-[var(--milon-warning)] text-[var(--milon-warning)]" : "milon-v8-status--success border-[var(--milon-success)] text-[var(--milon-success)]"}`}>
                                  <bdi dir="ltr" className="counter-num">{company.pendingBalanceDinar == null ? "—" : company.pendingBalanceDinar.toLocaleString("en-US")} IQD</bdi>
                                  {company.pendingBalanceUSD != null && company.pendingBalanceUSD !== 0 && <bdi dir="ltr" className="counter-num ms-2">{company.pendingBalanceUSD.toLocaleString("en-US")} USD</bdi>}{(company.pendingBalanceDinar || 0) < 0 && <span className="ms-1 text-xs">{text("رصيد دائن للشركة", "Company credit")}</span>}
                                </span>
                              </td>
                              <td className="px-4 py-4 text-end align-middle">
                                {canCollect && <Button
                                  variant="outline"
                                  onClick={() => {
                                    if (!canCollect || companiesQuery.isFetching || companiesQuery.isError) return;
                                    cancelCompanySelection();
                                    setSettlementAllocations([]);
                                    setAllocationDraft({ shipmentId: "", amountDinar: 0 });
                                    setSelectedCompanyId(company.id);
                                    setSettlementDirection((company.pendingBalanceDinar || 0) < 0 ? "out" : "in");
                                    setSettlementForm({ amountDinar: Math.abs(company.pendingBalanceDinar || 0), feeDinar: 0, feeReason: "", settlementDate: businessDate(), reference: "", notes: "" });
                                    recordSettlement.reset();
                                    setShowSettlement(true);
                                  }}
                                  disabled={(company.pendingBalanceDinar || 0) === 0 || companiesQuery.isFetching}
                                  aria-label={(company.pendingBalanceDinar || 0) < 0 ? `${text("سداد للشركة", "Pay company")}: ${company.name}` : text(uiCopy`تسجيل تحصيل من ${company.name}`, `Record collection from ${company.name}`)}
                                  aria-describedby={company.pendingBalanceDinar === 0 ? `delivery-no-balance-${company.id}` : undefined}
                                  className="counter-action-secondary min-h-11"
                                >
                                  <FileText className="size-4" aria-hidden="true" />
                                  {(company.pendingBalanceDinar || 0) < 0 ? text("سداد للشركة", "Pay company") : text("تحصيل من الشركة", "Collect from company")}
                                </Button>}
                                {company.pendingBalanceDinar === 0 && <p id={`delivery-no-balance-${company.id}`} className="milon-v8-muted mt-1 text-sm">{text("لا يوجد رصيد معلّق للتحصيل", "No pending balance to collect")} <bdi dir="ltr">(IQD)</bdi></p>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </CounterPanel>

        <Button variant="outline" onClick={() => setShowOperations(open => !open)} aria-expanded={showOperations}>{text("كشف الشركة والشحنات", "Company statement and shipments")}</Button>
        {showOperations && <DeliveryOperations canManage={canCollect} companies={companies} />}

        <Dialog open={canAddCompany && showAddCompany} onOpenChange={(open) => { if (!createCompany.isPending) { cancelCompanySelection(); setShowAddCompany(open); } }}>
          <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-md flex-col gap-0 rounded-2xl border-[var(--milon-line)] bg-[var(--milon-surface)] p-0 text-[var(--milon-ink)]" dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language} showCloseButton={!createCompany.isPending}>
            <DialogHeader className="shrink-0 border-b border-[var(--counter-grid)] bg-[var(--counter-bar)] px-5 py-4 pe-12 text-start">
              <DialogTitle className="text-xl font-extrabold">{text("إضافة شركة توصيل", "Add delivery company")}</DialogTitle>
              <DialogDescription>{text("اسم الشركة مطلوب. باقي الحقول اختيارية.", "Company name is required. Other fields are optional.")}</DialogDescription>
            </DialogHeader>
            <div className="milon-v8-dialog-body min-h-0 overflow-y-auto p-5">
              <GlobalPartySelector role="delivery" disabled={createCompany.isPending || selectionPending} onSelect={(profileId) => { void selectUnifiedCompany(profileId, "creation"); }} />
              <fieldset disabled={createCompany.isPending || selectionPending} className="min-w-0 space-y-3" aria-busy={createCompany.isPending || selectionPending}>
                <div className="space-y-1.5">
                  <label htmlFor="delivery-company-name" className="block font-semibold">{text("اسم الشركة (مطلوب)", "Company name (required)")}</label>
                  <Input id="delivery-company-name" name="deliveryCompanyName" value={companyForm.name} onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })} placeholder={text("اسم الشركة", "Company name")} aria-required="true" dir="auto" className="min-h-12 text-base" />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="delivery-company-phone" className="block font-semibold">{text("رقم الهاتف (اختياري)", "Phone number (optional)")}</label>
                  <Input id="delivery-company-phone" name="deliveryCompanyPhone" type="tel" inputMode="tel" dir="ltr" value={companyForm.phone} onChange={(e) => setCompanyForm({ ...companyForm, phone: e.target.value })} placeholder={text("رقم الهاتف", "Phone number")} className="min-h-12 text-base" />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="delivery-company-contact" className="block font-semibold">{text("اسم المسؤول (اختياري)", "Contact person (optional)")}</label>
                  <Input id="delivery-company-contact" name="deliveryCompanyContact" value={companyForm.contactPerson} onChange={(e) => setCompanyForm({ ...companyForm, contactPerson: e.target.value })} placeholder={text("اسم المسؤول", "Contact person")} dir="auto" className="min-h-12 text-base" />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="delivery-company-notes" className="block font-semibold">{text("ملاحظات (اختياري)", "Notes (optional)")}</label>
                  <Input id="delivery-company-notes" name="deliveryCompanyNotes" value={companyForm.notes} onChange={(e) => setCompanyForm({ ...companyForm, notes: e.target.value })} placeholder={text("ملاحظات", "Notes")} dir="auto" className="min-h-12 text-base" />
                </div>
              </fieldset>
              {createCompany.isError && <p role="alert" dir="auto" className="milon-v8-status--danger mt-3">{createCompany.error.message}</p>}
            </div>
            <div className="milon-v8-dialog-footer shrink-0 border-t border-[var(--milon-line)] p-5">
              <Button onClick={handleAddCompany} className="counter-action-primary min-h-12 w-full" disabled={createCompany.isPending || selectionPending}>
                <Plus className="size-4" aria-hidden="true" />
                {createCompany.isPending ? text("جارٍ الإضافة…", "Adding…") : text("إضافة", "Add")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={canCollect && showSettlement} onOpenChange={(open) => { if (!recordSettlement.isPending) { cancelCompanySelection(); setShowSettlement(open); } }}>
          <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-md flex-col gap-0 rounded-2xl border-[var(--milon-line)] bg-[var(--milon-surface)] p-0 text-[var(--milon-ink)]" dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language} showCloseButton={!recordSettlement.isPending}>
            <DialogHeader className="shrink-0 border-b border-[var(--counter-grid)] bg-[var(--counter-bar)] px-5 py-4 pe-12 text-start">
              <DialogTitle className="text-xl font-extrabold">{isPayout ? text("تسجيل سداد للشركة", "Record company payout") : text("تسجيل تحصيل", "Record collection")}</DialogTitle>
              <DialogDescription>{isPayout ? text("دفع مبلغ إلى شركة التوصيل المحددة لتسوية رصيدها الدائن.", "Pay the selected delivery company to settle its credit balance.") : text("استلام مبلغ من شركة التوصيل المحددة.", "Receive an amount from the selected delivery company.")}</DialogDescription>
            </DialogHeader>
            <div className="milon-v8-dialog-body min-h-0 space-y-3 overflow-y-auto p-5">
              <GlobalPartySelector role="delivery" context="delivery-settlement" disabled={recordSettlement.isPending || selectionPending} onSelect={(profileId) => { void selectUnifiedCompany(profileId, "settlement"); }} />
              <p className="break-words font-bold">{text("الشركة:", "Company:")} <bdi>{selectedCompany?.name}</bdi></p>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--counter-line)] bg-[var(--counter-bar)] px-3 py-2.5">
                <span className="font-bold text-[var(--counter-muted)]">{text("الرصيد المعلّق", "Pending balance")}</span>
                <bdi dir="ltr" className="counter-num font-extrabold text-[var(--milon-ink)]">{pendingBalance.toLocaleString("en-US")} IQD</bdi>
              </div>
              <p className="rounded-xl border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3 text-base leading-7 text-[var(--counter-muted)]">{text("تتطلب التسوية قاصة مفتوحة وتسجل في القاصة واليومية.", "Settlement requires an open cash session and posts to the cash register and journal.")}</p>
              {directionInvalid && <p role="alert" className="milon-v8-status--danger">{text("تغير اتجاه الرصيد؛ أغلق النافذة وأعد اختيار الشركة.", "The balance direction changed; close this dialog and select the company again.")}</p>}
              {(companiesQuery.isFetching || companiesQuery.isError) && <p role="status" className="milon-v8-status--warning">{text("التحصيل متوقف حتى اكتمال قراءة الشركات والأرصدة بنجاح.", "Collection is paused until companies and balances are read successfully.")}</p>}
              <fieldset disabled={recordSettlement.isPending || selectionPending} className="min-w-0 space-y-3" aria-busy={recordSettlement.isPending || selectionPending}>
                <div className="space-y-1.5">
                  <label htmlFor="delivery-settlement-amount" className="block font-semibold">{isPayout ? text("المبلغ المدفوع (IQD)", "Amount paid (IQD)") : text("المبلغ المستلم (IQD)", "Amount received (IQD)")}</label>
                  <Input id="delivery-settlement-amount" name="deliverySettlementAmount" type="number" min={0} max={settlementLimit} step={1} value={settlementForm.amountDinar || ""} onChange={(e) => setSettlementForm({ ...settlementForm, amountDinar: Number(e.target.value) || 0 })} placeholder={isPayout ? text("المبلغ المدفوع (IQD)", "Amount paid (IQD)") : text("المبلغ المستلم (IQD)", "Amount received (IQD)")} dir="ltr" aria-invalid={amountInvalid} aria-describedby="delivery-amount-help delivery-amount-validation" className="min-h-12 text-base" />
                  <p id="delivery-amount-help" className="milon-v8-muted text-sm">{text("المبلغ المعبأ هو كامل الرصيد المعلّق؛ يمكن تخفيضه قبل التسجيل.", "The prefilled amount is the full pending balance; you can reduce it before recording.")}</p>
                  <p id="delivery-amount-validation" className={amountInvalid ? "milon-v8-status--danger text-sm" : "milon-v8-muted text-sm"}>{grossDinar <= 0
                    ? text("أدخل نقداً أو استقطاعاً معتمداً أكبر من صفر.", "Enter positive cash or an approved deduction.")
                    : !Number.isInteger(settlementForm.amountDinar)
                      ? text("أدخل مبلغاً صحيحاً بالدينار.", "Enter a whole IQD amount.")
                    : grossDinar > settlementLimit
                      ? text("المبلغ يتجاوز الرصيد المعلّق.", "The amount exceeds the pending balance.")
                      : text("المبلغ ضمن الرصيد المعلّق.", "The amount is within the pending balance.")}</p>
                </div>
                {!isPayout && <div className="space-y-1.5">
                  <label htmlFor="delivery-settlement-fee" className="block font-semibold">{text("استقطاع جديد تتحمله المنشأة (IQD)", "New store-borne deduction (IQD)")}</label>
                  <Input id="delivery-settlement-fee" type="number" min={0} max={settlementLimit} step={1} value={settlementForm.feeDinar} onChange={e => setSettlementForm({ ...settlementForm, feeDinar: Number(e.target.value) })} dir="ltr" aria-invalid={feeInvalid} />
                  <label htmlFor="delivery-settlement-fee-reason" className="block font-semibold">{text("سبب الاستقطاع المعتمد", "Approved deduction reason")}</label>
                  <Input id="delivery-settlement-fee-reason" value={settlementForm.feeReason} maxLength={500} onChange={e => setSettlementForm({ ...settlementForm, feeReason: e.target.value })} dir="auto" aria-required={settlementForm.feeDinar > 0} />
                  <p className="text-sm">{text("لا تُدخل أجرة العميل أو الشركة أو مصروفاً سبق تسجيله. أجرة الفاتورة القديمة مرجعية ولا تُرحّل تلقائياً. النقد أعلاه هو الصافي المستلم فعلاً.", "Do not enter customer/company-borne fees or an expense already posted. Historical invoice fees remain reference-only. Cash above is the actual net receipt.")}</p>
                  <p>{text("تخفيض ذمة الشركة:", "Company balance reduction:")} <bdi dir="ltr">{grossDinar.toLocaleString("en-US")} IQD</bdi></p>
                </div>}
                {!isPayout && <div className="space-y-2 rounded border p-3">
                  <p className="font-semibold">{text("توزيع اختياري على شحنات محصلة", "Optional allocation to collected shipments")}</p>
                  <p className="text-sm">{text("اتركه فارغاً للتسوية الإجمالية القديمة. أدخل معرّف الشحنة من سجل الشحنات؛ مجموع التوزيع يشمل النقد والاستقطاع معاً ولا يغير أصل الفاتورة.", "Leave empty for legacy aggregate settlement. Copy shipment IDs from the shipment register; allocations cover cash plus deduction and do not change the invoice.")}</p>
                  <label htmlFor="delivery-allocation-shipment">{text("معرّف الشحنة", "Shipment ID")}</label>
                  <Input id="delivery-allocation-shipment" value={allocationDraft.shipmentId} maxLength={64} onChange={e => setAllocationDraft({ ...allocationDraft, shipmentId: e.target.value.trim() })} dir="ltr" />
                  <label htmlFor="delivery-allocation-amount">{text("المبلغ الموزع (IQD)", "Allocated amount (IQD)")}</label>
                  <Input id="delivery-allocation-amount" type="number" min={1} step={1} value={allocationDraft.amountDinar || ""} onChange={e => setAllocationDraft({ ...allocationDraft, amountDinar: Number(e.target.value) })} dir="ltr" />
                  <Button type="button" variant="outline" disabled={!allocationDraft.shipmentId || !Number.isInteger(allocationDraft.amountDinar) || allocationDraft.amountDinar <= 0 || settlementAllocations.some(a => a.shipmentId === allocationDraft.shipmentId) || settlementAllocations.length >= 100} onClick={() => { setSettlementAllocations([...settlementAllocations, allocationDraft]); setAllocationDraft({ shipmentId: "", amountDinar: 0 }); }}>{text("إضافة توزيع", "Add allocation")}</Button>
                  {settlementAllocations.map(a => <p key={a.shipmentId}><bdi dir="ltr">{a.shipmentId}: {a.amountDinar} IQD</bdi> <Button type="button" variant="outline" onClick={() => setSettlementAllocations(settlementAllocations.filter(item => item.shipmentId !== a.shipmentId))}>{text("إزالة التوزيع", "Remove allocation")}</Button></p>)}
                  {allocationInvalid && <p role="alert">{text("مجموع التوزيع لا يطابق النقد والاستقطاع.", "Allocation total does not match cash plus deduction.")}</p>}
                </div>}
                <div className="space-y-1.5">
                  <label htmlFor="delivery-settlement-date" className="block font-semibold">{isPayout ? text("تاريخ السداد", "Payout date") : text("تاريخ التحصيل", "Collection date")}</label>
                  <Input id="delivery-settlement-date" name="deliverySettlementDate" type="date" value={settlementForm.settlementDate} onChange={(e) => setSettlementForm({ ...settlementForm, settlementDate: e.target.value })} dir="ltr" className="min-h-12 text-base" />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="delivery-settlement-reference" className="block font-semibold">{text("رقم مرجعي (اختياري)", "Reference number (optional)")}</label>
                  <Input id="delivery-settlement-reference" name="deliverySettlementReference" value={settlementForm.reference} onChange={(e) => setSettlementForm({ ...settlementForm, reference: e.target.value })} placeholder={text("رقم مرجعي", "Reference number")} dir="auto" className="min-h-12 text-base" />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="delivery-settlement-notes" className="block font-semibold">{text("ملاحظات (اختياري)", "Notes (optional)")}</label>
                  <Input id="delivery-settlement-notes" name="deliverySettlementNotes" value={settlementForm.notes} onChange={(e) => setSettlementForm({ ...settlementForm, notes: e.target.value })} placeholder={text("ملاحظات", "Notes")} dir="auto" className="min-h-12 text-base" />
                </div>
              </fieldset>
              {bankEnabled && <><label>قناة التسوية<select value={settlementMethod} disabled={recordSettlement.isPending} onChange={e=>setSettlementMethod(e.target.value as "cash"|"bank_transfer")}><option value="cash">نقد</option><option value="bank_transfer">بنك / محفظة</option></select></label><BankDocumentControl enabled disabled={recordSettlement.isPending} currency="IQD" paymentMethod={settlementMethod} value={settlementBank} onChange={setSettlementBank} required /></>}
              {recordSettlement.isError && <p role="alert" dir="auto" className="milon-v8-status--danger">{recordSettlement.error.message}</p>}
            </div>
            <div className="milon-v8-dialog-footer shrink-0 border-t border-[var(--milon-line)] p-5">
              <Button onClick={handleSettlement} className="counter-action-primary min-h-12 w-full" disabled={recordSettlement.isPending || selectionPending || amountInvalid || companiesQuery.isFetching || companiesQuery.isError}>
                <FileText className="size-4" aria-hidden="true" />
                {recordSettlement.isPending ? text("جارٍ التسجيل…", "Recording…") : isPayout ? text("تسجيل سداد للشركة", "Record company payout") : text("تسجيل التحصيل", "Record collection")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </main>
    </CounterPage>
  );
}


// This operational register does not change invoice recognition or return stock.
function DeliveryOperations({ canManage, companies }: { canManage: boolean; companies: readonly { id: string; name: string }[] }) {
  const { text } = useWorkspaceLanguage();
  const { permissions, isAdmin, isLoading } = usePermissions();
  const canRead = isAdmin || (!isLoading && permissions.accountingView === true);
  const utils = trpc.useUtils();
  const [companyId, setCompanyId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [shipmentPage, setShipmentPage] = useState(1);
  const [saleId, setSaleId] = useState("");
  const [eventDate, setEventDate] = useState(businessDate());
  const [reason, setReason] = useState("");
  const [shipmentId, setShipmentId] = useState("");
  const [shipmentState, setShipmentState] = useState<"assigned" | "dispatched" | "delivered" | "collection_pending" | "collected" | "settlement_pending" | "failed" | "returned" | "cancelled">("assigned");
  const [collectedDinar, setCollectedDinar] = useState(0);
  const [historyId, setHistoryId] = useState("");
  const statement = trpc.delivery.statement.useQuery({ companyId, from: from || undefined, to: to || undefined, page, limit: 50 }, { enabled: canRead && !!companyId && (!from || !to || from <= to) });
  const shipments = trpc.delivery.listShipments.useQuery({ companyId: companyId || undefined, page: shipmentPage, limit: 20 }, { enabled: canRead });
  const history = trpc.delivery.shipmentHistory.useQuery({ id: historyId }, { enabled: canRead && !!historyId });
  const refresh = async () => { await Promise.all([utils.delivery.listShipments.invalidate(), utils.delivery.shipmentHistory.invalidate(), utils.delivery.statement.invalidate()]); };
  const register = trpc.delivery.registerShipment.useMutation({ onSuccess: async () => { await refresh(); setSaleId(""); toast.success(text("سُجلت الشحنة دون أثر مالي أو مخزني جديد", "Shipment registered without new financial or stock effects")); }, onError: e => toast.error(e.message) });
  const transition = trpc.delivery.transitionShipment.useMutation({ onSuccess: refresh, onError: e => toast.error(e.message) });
  const reversal = trpc.delivery.voidSettlement.useMutation({ onSuccess: async () => { await refresh(); await utils.delivery.listCompanies.invalidate(); await utils.delivery.stats.invalidate(); await utils.accounting.invalidate(); await utils.cashRegister.invalidate(); }, onError: e => toast.error(e.message) });
  const selected = shipments.data?.items.find(s => s.id === shipmentId);
  const stateLabel = (state: string) => ({
    pending_assignment: text("بانتظار الإسناد", "Pending assignment"), assigned: text("مسندة", "Assigned"),
    dispatched: text("خرجت للتوصيل", "Dispatched"), delivered: text("تم التسليم", "Delivered"),
    collection_pending: text("بانتظار استكمال التحصيل", "Collection pending"), collected: text("تم التحصيل", "Collected"),
    settlement_pending: text("بانتظار التسوية", "Settlement pending"), settled: text("تمت التسوية", "Settled"),
    failed: text("فشل التوصيل", "Failed delivery"), returned: text("مرتجعة لوجستياً", "Logistically returned"), cancelled: text("ملغاة لوجستياً", "Logistically cancelled"),
  } as Record<string,string>)[state] || state;
  const rowLabel = (type: string) => ({ sale: text("فاتورة توصيل", "Delivery invoice"), settlement: text("تسوية", "Settlement"),
    adjustment: text("استقطاع / تعديل", "Deduction / adjustment"), delivery_settlement_reversal: text("عكس تسوية", "Settlement reversal"),
    return: text("مرتجع", "Return"), void: text("إلغاء فاتورة", "Voided invoice") } as Record<string,string>)[type] || type;
  if (!canRead) return null;
  return <CounterPanel title={text("كشف الشركة والشحنات", "Company statement and shipments")}>
    <div className="space-y-3">
      <p>{text("عهدة الشركة التشغيلية = التحصيل الفعلي من العميل. ذمة الشركة الإجمالية تُسند وقت البيع ولا تتغير بتسجيل حالة لوجستية. الفشل والمرتجع هنا لا يعيدان المخزون؛ استخدم المرتجع المالي المعتاد.", "Courier custody is actual customer collection. Aggregate receivables remain assigned at sale, independent of logistics. Failed/returned logistics never restore stock; use the normal financial return workflow.")}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label>{text("شركة الكشف", "Statement company")}<select className="min-h-11 w-full border p-2" value={companyId} onChange={e => { setCompanyId(e.target.value); setPage(1); setShipmentPage(1); }}><option value="">—</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>{text("من", "From")}<Input type="date" value={from} onChange={e => { setFrom(e.target.value); setPage(1); }} /></label>
        <label>{text("إلى", "To")}<Input type="date" value={to} onChange={e => { setTo(e.target.value); setPage(1); }} /></label>
      </div>
      {from && to && from > to && <p role="alert">{text("نهاية الفترة تسبق بدايتها", "End date precedes start date")}</p>}
      {statement.isError && <p role="alert">{statement.error.message}</p>}
      {statement.isFetching && companyId && <p role="status">{text("جارٍ قراءة الكشف", "Loading statement")}</p>}
      {companyId && statement.data && !statement.isFetching && !statement.isError && (!from || !to || from <= to) && <>
        {!statement.data.complete && <p role="alert">{text("الدليل غير مطابق بالكامل؛ لا يُعتمد رصيد افتتاح أو إقفال تخميني.", "Evidence is not fully reconciled; no assumed opening/closing balance is certified.")}</p>}
        {statement.data.totals.map(t => <p key={t.currency}><bdi dir="ltr">{t.currency}</bdi> — {text("افتتاح", "Opening")}: {t.opening ?? "—"} · {text("حركة", "Movement")}: {t.movement} · {text("إقفال", "Closing")}: {t.closing ?? "—"} · {text("حالي", "Current")}: {t.current}</p>)}
        <div className="overflow-x-auto"><table className="w-full text-start"><thead><tr>{[text("التاريخ", "Date"), text("النوع والمرجع", "Type/reference"), text("الأثر", "Effect"), text("الرصيد", "Balance"), text("الإجراء", "Action")].map(t => <th key={t} className="p-2 text-start">{t}</th>)}</tr></thead><tbody>
          {statement.data.items.map(row => <tr key={row.eventKey}><td className="p-2">{row.date ?? "—"}</td><td className="p-2">{rowLabel(row.type)} <bdi>{row.reference}</bdi>{row.reversalOf && <p>{row.reversalOf}</p>}</td><td className="p-2"><bdi dir="ltr">{row.amount ?? "—"} {row.currency}</bdi></td><td className="p-2">{row.balance ?? "—"}</td><td className="p-2">{canManage && row.type === "settlement" && <Button variant="outline" disabled={reversal.isPending || reason.trim().length < 3} onClick={() => reversal.mutate({ id: row.sourceId, reason, reversalDate: eventDate })}>{text("عكس التسوية", "Reverse settlement")}</Button>}</td></tr>)}
        </tbody></table></div>
        <div className="flex gap-2"><Button variant="outline" disabled={page === 1} onClick={() => setPage(n => n - 1)}>{text("السابق", "Previous")}</Button><span>{page}</span><Button variant="outline" disabled={!statement.data.hasMore} onClick={() => setPage(n => n + 1)}>{text("التالي", "Next")}</Button></div>
      </>}
      {canManage && <fieldset className="space-y-3" disabled={register.isPending || transition.isPending || reversal.isPending}>
        <label className="block">{text("تاريخ الحدث أو العكس", "Event/reversal date")}<Input type="date" value={eventDate} onChange={e => setEventDate(e.target.value)} /></label>
        <label className="block">{text("السبب (مطلوب)", "Reason (required)")}<Input value={reason} onChange={e => setReason(e.target.value)} maxLength={500} dir="auto" /></label>
        <label className="block">{text("معرّف فاتورة توصيل معتمدة", "Posted delivery invoice ID")}<Input value={saleId} onChange={e => setSaleId(e.target.value)} dir="ltr" /></label>
        <Button disabled={!saleId || reason.trim().length < 3} onClick={() => register.mutate({ saleId, eventDate, reason })}>{text("تسجيل شحنة جديدة", "Register shipment")}</Button>
        <label className="block">{text("الشحنة", "Shipment")}<select className="min-h-11 w-full border p-2" value={shipmentId} onChange={e => { setShipmentId(e.target.value); setCollectedDinar(shipments.data?.items.find(s => s.id === e.target.value)?.collectedDinar ?? 0); }}><option value="">—</option>{shipments.data?.items.map(s => <option key={s.id} value={s.id}>{s.saleId} · {stateLabel(s.state)}</option>)}</select></label>
        <label className="block">{text("الحالة الجديدة", "New state")}<select className="min-h-11 w-full border p-2" value={shipmentState} onChange={e => setShipmentState(e.target.value as typeof shipmentState)}>{(["assigned", "dispatched", "delivered", "collection_pending", "collected", "settlement_pending", "failed", "returned", "cancelled"] as const).map(state => <option key={state} value={state}>{stateLabel(state)}</option>)}</select></label>
        <label className="block">{text("التحصيل التراكمي من العميل (IQD)", "Cumulative customer collection (IQD)")}<Input type="number" min={0} step={1} value={collectedDinar} onChange={e => setCollectedDinar(Number(e.target.value))} dir="ltr" /></label>
        <Button disabled={!selected || reason.trim().length < 3} onClick={() => { if (selected) transition.mutate({ id: selected.id, version: selected.version, state: shipmentState, collectedDinar, eventDate, reason }); }}>{text("تسجيل انتقال الشحنة", "Record shipment transition")}</Button>
        {selected && <DeliveryCarrierChange key={selected.id} shipment={selected} companies={companies} eventDate={eventDate} reason={reason}
          canManage={canManage} refreshing={shipments.isFetching || shipments.isError} onCommitted={async () => {
            await refresh(); await utils.delivery.listCompanies.invalidate(); await utils.delivery.stats.invalidate();
          }} />}
      </fieldset>}
      {shipments.isError && <p role="alert">{shipments.error.message}</p>}
      {shipments.isFetching && <p role="status">{text("جارٍ قراءة الشحنات", "Loading shipments")}</p>}
      {shipments.data?.items.map(s => <div key={s.id} className="rounded border p-3"><bdi>{s.saleId}</bdi> · <bdi dir="ltr">{s.id}</bdi> — {stateLabel(s.state)} · {text("المطلوب / المحصل / الموزع", "Expected / collected / allocated")}: <bdi dir="ltr">{s.expectedDinar} / {s.collectedDinar} / {s.settledDinar} IQD</bdi> <Button variant="outline" onClick={() => setHistoryId(s.id)}>{text("التاريخ", "History")}</Button></div>)}
      <div className="flex gap-2"><Button variant="outline" disabled={shipmentPage === 1 || shipments.isFetching} onClick={() => setShipmentPage(n => n - 1)}>{text("السابق", "Previous")}</Button><span>{shipmentPage}</span><Button variant="outline" disabled={!shipments.data?.hasMore || shipments.isFetching} onClick={() => setShipmentPage(n => n + 1)}>{text("التالي", "Next")}</Button></div>
      {history.isError && <p role="alert">{history.error.message}</p>}
      {historyId && history.data?.map(e => <p key={e.id}>{e.eventDate}: {e.fromState ? stateLabel(e.fromState) : "—"} → {stateLabel(e.toState)} · {e.collectedDinar} IQD · {e.reason}</p>)}
    </div>
  </CounterPanel>;
}
