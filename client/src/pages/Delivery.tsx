import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import { useState } from "react";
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
      await invalidateDeliveryFinancialQueries();
      setLastSettlement({
        companyName: companies.find((company: any) => company.id === variables.companyId)?.name ?? "",
        amountDinar: variables.amountDinar,
        recordedInCash: Boolean(result.cashTransactionId),
        isPayout: variables.direction === "out",
      });
      setSettlementForm({ amountDinar: 0, settlementDate: businessDate(), reference: "", notes: "" });
      setShowSettlement(false);
      toast.success(variables.direction === "out"
        ? text("تم تسجيل السداد للشركة", "Company payout recorded")
        : result.cashTransactionId
          ? text("تم تسجيل التحصيل في القاصة واليومية", "Collection recorded in the cash register and journal")
          : text("تم تسجيل التحصيل في اليومية؛ افتح القاصة لتسجيله فيها أيضاً", "Collection recorded in the journal; open the cash register to record it there too"));
    },
    onError: (error) => toast.error(error.message),
  });

  const [showAddCompany, setShowAddCompany] = useState(false);
  const [showSettlement, setShowSettlement] = useState(false);
  const [selectedCompanyId, setSelectedCompanyId] = useState("");
  const [settlementDirection, setSettlementDirection] = useState<"in" | "out">("in");
  const [companyForm, setCompanyForm] = useState({ name: "", phone: "", contactPerson: "", notes: "" });
  const [settlementForm, setSettlementForm] = useState({ amountDinar: 0, settlementDate: businessDate(), reference: "", notes: "" });
  const selectedCompany = companies.find((company: any) => company.id === selectedCompanyId);
  const pendingBalance = selectedCompany?.pendingBalanceDinar || 0;
  const settlementLimit = Math.abs(pendingBalance);
  const isPayout = settlementDirection === "out";
  const directionInvalid = isPayout ? pendingBalance >= 0 : pendingBalance <= 0;
  const amountInvalid = directionInvalid || !Number.isInteger(settlementForm.amountDinar) || settlementForm.amountDinar <= 0 || settlementForm.amountDinar > settlementLimit;
  const companiesRefreshing = companiesQuery.isFetching && companiesQuery.data !== undefined;
  const statsRefreshing = statsQuery.isFetching && stats !== undefined;

  const handleAddCompany = async () => {
    if (!canAddCompany || createCompany.isPending) return;
    if (!companyForm.name.trim()) { toast.error(text("يرجى إدخال اسم الشركة", "Enter the company name")); return; }
    try {
      await createCompany.mutateAsync(companyForm);
    } catch {
      // onError keeps the form open and displays the server-authoritative message.
    }
  };

  const handleSettlement = async () => {
    if (!canCollect || recordSettlement.isPending || companiesQuery.isFetching || companiesQuery.isError) return;
    const selectedCompany = companies.find((company: any) => company.id === selectedCompanyId);
    const pendingBalance = selectedCompany?.pendingBalanceDinar || 0;
    if (!selectedCompanyId || amountInvalid) { toast.error(text("يرجى التحقق من مبلغ واتجاه التسوية", "Check the settlement amount and direction")); return; }
    if (settlementForm.amountDinar > Math.abs(pendingBalance)) { toast.error(text(uiCopy`المبلغ أكبر من الرصيد المعلّق (${Math.abs(pendingBalance).toLocaleString("en-US")} د.ع)`, `Amount exceeds the pending balance (${Math.abs(pendingBalance).toLocaleString("en-US")} IQD)`)); return; }
    try {
      if (isPayout) {
        await recordSettlement.mutateAsync({ companyId: selectedCompanyId, ...settlementForm, direction: "out" });
      } else {
        await recordSettlement.mutateAsync({ companyId: selectedCompanyId, ...settlementForm });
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
                : text("تم تسجيل المبلغ في اليومية فقط؛ افتح القاصة لتسجيله فيها أيضاً.", "The amount was recorded in the journal only; open the cash register to record it there too.")}</p>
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
                    <p className="text-sm font-semibold text-[var(--counter-muted)]">{text("إجمالي التوصيلات", "Total deliveries")}</p>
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
                                  <bdi dir="ltr" className="counter-num">{(company.pendingBalanceDinar || 0).toLocaleString("en-US")} IQD</bdi>{(company.pendingBalanceDinar || 0) < 0 && <span className="ms-1 text-xs">{text("رصيد دائن للشركة", "Company credit")}</span>}
                                </span>
                              </td>
                              <td className="px-4 py-4 text-end align-middle">
                                {canCollect && <Button
                                  variant="outline"
                                  onClick={() => {
                                    if (!canCollect || companiesQuery.isFetching || companiesQuery.isError) return;
                                    setSelectedCompanyId(company.id);
                                    setSettlementDirection((company.pendingBalanceDinar || 0) < 0 ? "out" : "in");
                                    setSettlementForm({ amountDinar: Math.abs(company.pendingBalanceDinar || 0), settlementDate: businessDate(), reference: "", notes: "" });
                                    recordSettlement.reset();
                                    setShowSettlement(true);
                                  }}
                                  disabled={(company.pendingBalanceDinar || 0) === 0 || companiesQuery.isFetching}
                                  aria-label={(company.pendingBalanceDinar || 0) < 0 ? `${text("سداد للشركة", "Pay company")}: ${company.name}` : text(uiCopy`تسجيل تحصيل من ${company.name}`, `Record collection from ${company.name}`)}
                                  aria-describedby={(company.pendingBalanceDinar || 0) === 0 ? `delivery-no-balance-${company.id}` : undefined}
                                  className="counter-action-secondary min-h-11"
                                >
                                  <FileText className="size-4" aria-hidden="true" />
                                  {(company.pendingBalanceDinar || 0) < 0 ? text("سداد للشركة", "Pay company") : text("تحصيل من الشركة", "Collect from company")}
                                </Button>}
                                {(company.pendingBalanceDinar || 0) === 0 && <p id={`delivery-no-balance-${company.id}`} className="milon-v8-muted mt-1 text-sm">{text("لا يوجد رصيد معلّق للتحصيل", "No pending balance to collect")}</p>}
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

        <Dialog open={canAddCompany && showAddCompany} onOpenChange={(open) => { if (!createCompany.isPending) setShowAddCompany(open); }}>
          <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-md flex-col gap-0 rounded-2xl border-[var(--milon-line)] bg-[var(--milon-surface)] p-0 text-[var(--milon-ink)]" dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language} showCloseButton={!createCompany.isPending}>
            <DialogHeader className="shrink-0 border-b border-[var(--counter-grid)] bg-[var(--counter-bar)] px-5 py-4 pe-12 text-start">
              <DialogTitle className="text-xl font-extrabold">{text("إضافة شركة توصيل", "Add delivery company")}</DialogTitle>
              <DialogDescription>{text("اسم الشركة مطلوب. باقي الحقول اختيارية.", "Company name is required. Other fields are optional.")}</DialogDescription>
            </DialogHeader>
            <div className="milon-v8-dialog-body min-h-0 overflow-y-auto p-5">
              <fieldset disabled={createCompany.isPending} className="min-w-0 space-y-3" aria-busy={createCompany.isPending}>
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
              <Button onClick={handleAddCompany} className="counter-action-primary min-h-12 w-full" disabled={createCompany.isPending}>
                <Plus className="size-4" aria-hidden="true" />
                {createCompany.isPending ? text("جارٍ الإضافة…", "Adding…") : text("إضافة", "Add")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={canCollect && showSettlement} onOpenChange={(open) => { if (!recordSettlement.isPending) setShowSettlement(open); }}>
          <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-md flex-col gap-0 rounded-2xl border-[var(--milon-line)] bg-[var(--milon-surface)] p-0 text-[var(--milon-ink)]" dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language} showCloseButton={!recordSettlement.isPending}>
            <DialogHeader className="shrink-0 border-b border-[var(--counter-grid)] bg-[var(--counter-bar)] px-5 py-4 pe-12 text-start">
              <DialogTitle className="text-xl font-extrabold">{isPayout ? text("تسجيل سداد للشركة", "Record company payout") : text("تسجيل تحصيل", "Record collection")}</DialogTitle>
              <DialogDescription>{isPayout ? text("دفع مبلغ إلى شركة التوصيل المحددة لتسوية رصيدها الدائن.", "Pay the selected delivery company to settle its credit balance.") : text("استلام مبلغ من شركة التوصيل المحددة.", "Receive an amount from the selected delivery company.")}</DialogDescription>
            </DialogHeader>
            <div className="milon-v8-dialog-body min-h-0 space-y-3 overflow-y-auto p-5">
              <p className="break-words font-bold">{text("الشركة:", "Company:")} <bdi>{selectedCompany?.name}</bdi></p>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--counter-line)] bg-[var(--counter-bar)] px-3 py-2.5">
                <span className="font-bold text-[var(--counter-muted)]">{text("الرصيد المعلّق", "Pending balance")}</span>
                <bdi dir="ltr" className="counter-num font-extrabold text-[var(--milon-ink)]">{pendingBalance.toLocaleString("en-US")} IQD</bdi>
              </div>
              <p className="rounded-xl border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3 text-base leading-7 text-[var(--counter-muted)]">{text("تتطلب التسوية قاصة مفتوحة وتسجل في القاصة واليومية.", "Settlement requires an open cash session and posts to the cash register and journal.")}</p>
              {directionInvalid && <p role="alert" className="milon-v8-status--danger">{text("تغير اتجاه الرصيد؛ أغلق النافذة وأعد اختيار الشركة.", "The balance direction changed; close this dialog and select the company again.")}</p>}
              {(companiesQuery.isFetching || companiesQuery.isError) && <p role="status" className="milon-v8-status--warning">{text("التحصيل متوقف حتى اكتمال قراءة الشركات والأرصدة بنجاح.", "Collection is paused until companies and balances are read successfully.")}</p>}
              <fieldset disabled={recordSettlement.isPending} className="min-w-0 space-y-3" aria-busy={recordSettlement.isPending}>
                <div className="space-y-1.5">
                  <label htmlFor="delivery-settlement-amount" className="block font-semibold">{isPayout ? text("المبلغ المدفوع (IQD)", "Amount paid (IQD)") : text("المبلغ المستلم (IQD)", "Amount received (IQD)")}</label>
                  <Input id="delivery-settlement-amount" name="deliverySettlementAmount" type="number" min={1} max={settlementLimit} step={1} value={settlementForm.amountDinar || ""} onChange={(e) => setSettlementForm({ ...settlementForm, amountDinar: Number(e.target.value) || 0 })} placeholder={isPayout ? text("المبلغ المدفوع (IQD)", "Amount paid (IQD)") : text("المبلغ المستلم (IQD)", "Amount received (IQD)")} dir="ltr" aria-invalid={amountInvalid} aria-describedby="delivery-amount-help delivery-amount-validation" className="min-h-12 text-base" />
                  <p id="delivery-amount-help" className="milon-v8-muted text-sm">{text("المبلغ المعبأ هو كامل الرصيد المعلّق؛ يمكن تخفيضه قبل التسجيل.", "The prefilled amount is the full pending balance; you can reduce it before recording.")}</p>
                  <p id="delivery-amount-validation" className={amountInvalid ? "milon-v8-status--danger text-sm" : "milon-v8-muted text-sm"}>{settlementForm.amountDinar <= 0
                    ? text("أدخل مبلغاً أكبر من صفر.", "Enter an amount greater than zero.")
                    : !Number.isInteger(settlementForm.amountDinar)
                      ? text("أدخل مبلغاً صحيحاً بالدينار.", "Enter a whole IQD amount.")
                    : settlementForm.amountDinar > settlementLimit
                      ? text("المبلغ يتجاوز الرصيد المعلّق.", "The amount exceeds the pending balance.")
                      : text("المبلغ ضمن الرصيد المعلّق.", "The amount is within the pending balance.")}</p>
                </div>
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
              {recordSettlement.isError && <p role="alert" dir="auto" className="milon-v8-status--danger">{recordSettlement.error.message}</p>}
            </div>
            <div className="milon-v8-dialog-footer shrink-0 border-t border-[var(--milon-line)] p-5">
              <Button onClick={handleSettlement} className="counter-action-primary min-h-12 w-full" disabled={recordSettlement.isPending || amountInvalid || companiesQuery.isFetching || companiesQuery.isError}>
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
