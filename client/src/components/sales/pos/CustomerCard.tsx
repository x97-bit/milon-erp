import * as React from "react";
import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tabs from "@radix-ui/react-tabs";
import { ArrowLeft, ChevronLeft, ChevronRight, FileText, Pencil, RefreshCw, UserRound } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { CustomerProfileEditor } from "./PosCustomerPicker";
import { CustomerRecord, CustomerRepairs } from "./CustomerRecord";
import type { PosCustomerProfile } from "./customerDirectoryContract";
import "./CustomerCard.css";

type Props = { drawerOnly?: boolean; profile: PosCustomerProfile; onChange: () => void; onSaved: (profile: PosCustomerProfile) => void; onOpenChange: (open: boolean) => void; disabled: boolean };
type RecordTarget = { kind: "statement" | "debt" | "installment" | "warranty" | "repair" | "invoice" | "loyalty"; id: string; payment?: boolean };
const freshness = { staleTime: 0, gcTime: 0, placeholderData: undefined, refetchOnWindowFocus: true, refetchOnReconnect: true } as const;
const money = (value: string | number, currency: string) => `${new Intl.NumberFormat("en-US", { maximumFractionDigits: currency === "USD" ? 2 : 0 }).format(Number(value))} ${currency}`;

/** Keying the inner view prevents even one render of another profile's drawer or history. */
export function CustomerCard(props: Props) { return <CustomerCardView key={props.profile.id} {...props} />; }

function CustomerCardView({ drawerOnly = false, profile, onChange, onSaved, onOpenChange, disabled }: Props) {
  const { text, isRtl, locale } = useWorkspaceLanguage();
  const repairCopy = (ar: string, en: string, ckb: string) => locale === "ckb" ? ckb : text(ar, en);
  const [drawer, setDrawer] = useState(drawerOnly);
  const [editing, setEditing] = useState(false);
  const [record, setRecord] = useState<RecordTarget | null>(null);
  const [tab, setTab] = useState("overview");
  const [offset, setOffset] = useState(0);
  const [repairDebtId, setRepairDebtId] = useState<string | undefined>();
  const focusRef = useRef<HTMLButtonElement>(null);
  const utils = trpc.useUtils();
  const summary = trpc.customerView.summary.useQuery({ id: profile.id }, freshness);
  const detail = trpc.customerDirectory.detail.useQuery({ id: profile.id }, freshness);
  const history = trpc.customerView.invoices.useQuery({ id: profile.id, offset }, { ...freshness, enabled: drawer && !record && !editing && tab === "invoices" && summary.data?.permissions.salesView === true && !summary.isError });
  const data = !summary.isError && !summary.isPlaceholderData && summary.data?.id === profile.id ? summary.data : undefined;
  const information = !detail.isError && detail.data?.id === profile.id ? detail.data : undefined;
  const invoices = !history.isError && !history.isPlaceholderData && history.data?.id === profile.id ? history.data : undefined;
  const opened = drawer || editing || Boolean(record);
  const notify = useRef(onOpenChange);
  notify.current = onOpenChange;
  useEffect(() => { notify.current(opened); }, [opened]);
  useEffect(() => () => { if (!drawerOnly) notify.current(false); }, [drawerOnly]);
  useEffect(() => {
    if (drawerOnly) return;
    const show = () => { if (!disabled && !editing && !record) setDrawer(true); };
    window.addEventListener("xm:customer-profile", show);
    return () => window.removeEventListener("xm:customer-profile", show);
  }, [disabled, editing, record, drawerOnly]);
  const refresh = () => {
    void utils.customerView.summary.invalidate({ id: profile.id });
    void utils.customerView.invoices.invalidate({ id: profile.id });
    if (tab === "repairs") void utils.customerView.repairs.invalidate({ id: profile.id });
    void utils.customerView.balance.invalidate({ id: profile.id });
    void utils.customerDirectory.detail.invalidate({ id: profile.id });
  };
  const returned = () => {
    refresh();
    window.dispatchEvent(new CustomEvent("xm:customer-return"));
  };
  const close = () => { setDrawer(false); returned(); requestAnimationFrame(() => focusRef.current?.focus()); };
  const openRecord = (target: RecordTarget) => { if (!disabled) setRecord(target); };
  const unknown = text("غير متاح", "Unavailable");
  const warrantyState = (value: string) => value === "active" ? text("ساري", "Active") : value === "expired" ? text("منتهي", "Expired") : value === "voided" ? text("ملغى", "Voided") : value === "claimed" ? text("مطالبة ضمان", "Claimed") : unknown;
  const status = data?.invoices == null ? text("الحالة غير متاحة", "Status unavailable") : data.invoices > 0 ? text("زبون عائد", "Returning") : text("زبون جديد", "New customer");
  const Financial = ({ label, rows }: { label: string; rows: { currency: string; remaining: string }[] | null | undefined }) => <div className="xm-customer-metric"><span>{label}</span>{rows == null ? <strong>{unknown}</strong> : ["IQD", "USD"].map(currency => <bdi key={currency} dir="ltr">{money(rows.find(row => row.currency === currency)?.remaining ?? 0, currency)}</bdi>)}</div>;
  const warning = data?.permissions.debtsView && data.possibleUnlinkedDebt ? <p role="status" className="text-sm font-medium text-amber-800 dark:text-amber-300">
    {repairCopy("يوجد دين مفتوح بلا ملف بنفس الاسم أو الهاتف. مو محسوب بهذا الرصيد؛ راجع الذمم قبل إضافة دين.", "An unlinked open debt has the same name or phone. It is not included here. Review debts before extending credit.", "قەرزێکی کراوەی بێ پەڕگە بە هەمان ناو یان تەلەفۆن هەیە. لەم باڵانسەدا نییە؛ پێش زیادکردنی قەرز بیپشکنە.")}
  </p> : null;
  return <>
    {!drawerOnly && <section className="xm-customer-card" aria-label={text("الزبون المحدد", "Selected customer")}>
      <div className="xm-customer-identity"><UserRound size={20} aria-hidden="true" /><div><strong dir="auto">{profile.name}</strong><div className="xm-customer-subline"><bdi dir="ltr">{profile.phone ? profile.phone : text("بدون هاتف", "No phone")}</bdi><bdi dir="ltr">{profile.publicCode}</bdi><span className="xm-customer-status">{status}</span></div></div></div>
      <div className="xm-customer-card-facts"><span>{text("آخر بيع:", "Last sale:")} <bdi dir="ltr">{data?.invoices == null ? unknown : data.lastSale || text("لا يوجد بيع مسجّل", "No posted sale")}</bdi></span><span className="xm-customer-due" data-open={data?.debts?.some(row=>row.direction === "receivable" && Number(row.remaining)>0)}>{text("المستحق لنا:", "Receivable:")} {data?.debts == null ? unknown : ["IQD", "USD"].map(currency => <bdi key={currency} dir="ltr">{money(data.debts?.find(row => row.direction === "receivable" && row.currency === currency)?.remaining ?? 0, currency)} </bdi>)}</span></div>
      {warning}
      <div className="xm-customer-actions"><button ref={focusRef} type="button" disabled={disabled} onClick={() => setDrawer(true)}><FileText size={16} />{text("عرض الملف", "View profile")} <kbd>F7</kbd></button>{information?.canEdit && <button type="button" disabled={disabled} onClick={() => setEditing(true)}><Pencil size={16} />{text("تعديل", "Edit")}</button>}<button type="button" disabled={disabled || opened} onClick={onChange}>{text("تغيير الزبون", "Change customer")}</button></div>
    </section>}
    <Dialog.Root open={drawer && !record && !editing} onOpenChange={open => open ? setDrawer(true) : close()}>
      <Dialog.Portal><Dialog.Overlay className="xm-customer-overlay" /><Dialog.Content className="xm-customer-drawer" dir={isRtl ? "rtl" : "ltr"} onCloseAutoFocus={event => { event.preventDefault(); if (!record && !editing) focusRef.current?.focus(); }}>
        <header className="xm-customer-drawer-header" style={{flexDirection:isRtl?"row":"row-reverse"}}><button type="button" onClick={close}><ArrowLeft size={18} style={{transform:isRtl?"rotate(180deg)":undefined}} />{text("رجوع", "Back")}</button><button type="button" onClick={refresh} aria-label={text("تحديث الملف", "Refresh profile")}><RefreshCw size={18} /></button></header>
        <div className="xm-customer-drawer-title"><Dialog.Title dir="auto">{information?.name || profile.name}</Dialog.Title><Dialog.Description>{text("سجل موثّق لهذا الملف فقط", "Verified records for this profile only")}</Dialog.Description><div className="xm-customer-subline"><bdi dir="ltr">{(information ? information.phone : profile.phone) || text("بدون هاتف", "No phone")}</bdi><bdi dir="ltr">{information?.publicCode || profile.publicCode}</bdi></div></div>
        {warning}
        <Tabs.Root value={tab} onValueChange={setTab} className="xm-customer-tabs" dir={isRtl ? "rtl" : "ltr"}>
          <Tabs.List className="xm-customer-tablist" aria-label={text("تفاصيل الزبون", "Customer details")}><Tabs.Trigger value="overview">{text("نظرة عامة", "Overview")}</Tabs.Trigger><Tabs.Trigger value="invoices">{text("الفواتير والأجهزة", "Invoices & devices")}</Tabs.Trigger>{data?.permissions.repairsView && <Tabs.Trigger value="repairs">{repairCopy("الصيانة", "Repairs", "چاککردنەوە")}</Tabs.Trigger>}</Tabs.List>
          <Tabs.Content value="overview" className="xm-customer-tabpanel">
            {!data ? <div role="status" className="xm-customer-message">{summary.isError ? text("تعذّر تحميل الملخص. لا يمكن اعتبار الرصيد صفراً.", "Summary unavailable. A missing balance is not zero.") : text("جارٍ التحقق من السجل…", "Verifying records…")}<button type="button" onClick={refresh}>{text("إعادة المحاولة", "Retry")}</button></div> : <>
              <div className="xm-customer-metrics"><div className="xm-customer-metric"><span>{text("الفواتير المسجّلة", "Posted invoices")}</span><strong>{data.invoices ?? unknown}</strong><span>{data.invoices == null ? unknown : data.lastSale || text("لا توجد فواتير", "No invoices")}</span></div><Financial label={text("الزبون مدين للمتجر", "Customer owes store")} rows={data.debts?.filter(row => row.direction === "receivable")} /><Financial label={text("المتجر مدين للزبون", "Store owes customer")} rows={data.debts?.filter(row => row.direction === "payable")} /><Financial label={text("أقساط مفتوحة — منفصلة", "Open installments — separate")} rows={data.installments} /></div>
              <div className="xm-customer-note"><h3>{text("نقاط الولاء", "Loyalty points")}</h3><p>{data.permissions.loyaltyView ? data.loyalty ? <bdi dir="ltr">{data.loyalty.points}</bdi> : text("لا توجد عضوية موثّقة ضمن صلاحيتك", "No verified membership in your scope") : unknown}</p></div>
              <div className="xm-customer-note"><h3>{text("ملاحظة الملف", "Profile note")}</h3><p dir="auto">{information ? information.note || text("لا توجد ملاحظة", "No note") : unknown}</p></div>
              <div className="xm-customer-actions">{data.permissions.statement && <button type="button" disabled={disabled} onClick={() => openRecord({ kind: "statement", id: profile.id })}>{text("كشف حساب الزبون", "Customer statement")}</button>}{data.permissions.loyaltyView && data.loyalty && <button type="button" disabled={disabled} onClick={() => openRecord({ kind: "loyalty", id: profile.id })}>{text("عضوية الولاء", "Loyalty membership")}</button>}{information?.canEdit && <button type="button" disabled={disabled} onClick={() => setEditing(true)}>{text("تعديل الملف", "Edit profile")}</button>}</div>
              {data.permissions.debtsView && <section className="xm-customer-records"><h3>{text("حسابات الديون", "Debt accounts")}</h3>{data.debtAccounts?.length ? data.debtAccounts.map(account => <div className="xm-customer-record" key={account.id}><div><bdi dir="ltr">{money(account.remaining, account.currency)}</bdi><small>{account.direction === "payable" ? text("علينا", "Store owes") : text("لنا", "Customer owes")}</small></div><button type="button" disabled={disabled} onClick={() => openRecord({ kind: "debt", id: account.id })}>{text("فتح", "Open")}</button>{data.permissions.debtsManage && <button type="button" disabled={disabled} onClick={() => openRecord({ kind: "debt", id: account.id, payment: true })}>{text("تسديد", "Payment")}</button>}{data.permissions.repairsView && <button type="button" disabled={disabled} onClick={() => { setRepairDebtId(account.id); setTab("repairs"); }}>{repairCopy("الصيانة المرتبطة", "Linked repairs", "چاککردنەوە بەستراوەکان")}</button>}</div>) : <p>{text("لا توجد ديون مفتوحة", "No open debt accounts")}</p>}{data.moreDebtAccounts && <p>{text("حسابات إضافية في وحدة الديون الأصلية", "More accounts in the original Debts module")}</p>}</section>}
              {data.permissions.installmentsView && <section className="xm-customer-records"><h3>{text("عقود الأقساط", "Installment contracts")}</h3>{data.contracts?.length ? data.contracts.map(contract => <div className="xm-customer-record" key={contract.id}><div><span dir="auto">{contract.description}</span><bdi dir="ltr">{money(contract.remaining, contract.currency)}</bdi></div><button type="button" disabled={disabled} onClick={() => openRecord({ kind: "installment", id: contract.id })}>{text("فتح", "Open")}</button>{data.permissions.installmentsManage && <button type="button" disabled={disabled} onClick={() => openRecord({ kind: "installment", id: contract.id, payment: true })}>{text("تسديد", "Payment")}</button>}</div>) : <p>{text("لا توجد عقود مفتوحة", "No open contracts")}</p>}{data.moreContracts && <p>{text("عقود إضافية في وحدة الأقساط الأصلية", "More contracts in the original Installments module")}</p>}</section>}
            </>}
          </Tabs.Content>
          <Tabs.Content value="invoices" className="xm-customer-tabpanel">
            {!data?.permissions.salesView ? <p className="xm-customer-message">{unknown}</p> : history.isError ? <p role="alert">{text("تعذّر تحميل الفواتير", "Invoice history unavailable")}<button type="button" onClick={() => void history.refetch()}>{text("إعادة المحاولة", "Retry")}</button></p> : !invoices ? <p role="status">{text("جارٍ تحميل الفواتير…", "Loading invoices…")}</p> : <>
              {!invoices.invoices.length && <p>{text("لا توجد فواتير موثّقة", "No verified invoices")}</p>}
              {invoices.invoices.map(invoice => <article className="xm-customer-invoice" key={invoice.id}><header><div><strong><bdi dir="ltr">{invoice.number}</bdi></strong><small><bdi dir="ltr">{invoice.date}</bdi> · {invoice.status === "posted" ? text("مسجّلة", "Posted") : text("ملغاة", "Cancelled")}</small></div><button type="button" disabled={disabled} onClick={() => openRecord({ kind: "invoice", id: invoice.id })}>{text("عرض الفاتورة", "View invoice")}</button></header>
                {invoices.items.filter(item => item.saleId === invoice.id).map(item => <div className="xm-customer-device" key={item.id}><strong dir="auto">{item.name} {item.model !== item.name && item.model}</strong><small>{text("الكمية:", "Quantity:")} {item.quantity} · {text("المرتجع:", "Returned:")} {item.returnedQuantity}</small>{item.imei && <bdi dir="ltr">IMEI {item.imei}</bdi>}{invoices.exchanges.filter(exchange => exchange.saleId === invoice.id && exchange.status === "completed" && (exchange.originalItemId === item.id || exchange.replacementItemId === item.id)).map(exchange => <small key={exchange.id}>{exchange.originalItemId === item.id ? text("الجهاز الأصلي — استبدال", "Original device — exchange") : text("الجهاز البديل", "Replacement device")} <bdi dir="ltr">{exchange.date}</bdi></small>)}</div>)}
                {data.permissions.maintenanceView && invoices.warranties.filter(warranty => warranty.saleId === invoice.id).map(warranty => <div className="xm-customer-record" key={warranty.id}><div><span dir="auto">{warranty.device}</span><small>{text("الضمان:", "Warranty:")} {warrantyState(warranty.status)} · <bdi dir="ltr">{warranty.expiry}</bdi></small></div><button type="button" disabled={disabled} onClick={() => openRecord({ kind: "warranty", id: warranty.id })}>{text("الضمان", "Warranty")}</button></div>)}
                {data.permissions.maintenanceView && invoices.repairs.filter(repair => repair.saleId === invoice.id).map(repair => <button key={repair.id} type="button" disabled={disabled} onClick={() => openRecord({ kind: "repair", id: repair.id })}>{text("صيانة مرتبطة بضمان موثّق", "Repair linked through verified warranty")}</button>)}
              </article>)}
              {invoices.truncated && <p role="status">{text("عرض مختصر؛ افتح الفاتورة الأصلية لبقية السجل", "Bounded preview; open the original invoice for all records")}</p>}
              <nav className="xm-customer-pagination" aria-label={text("صفحات الفواتير", "Invoice pages")}><button type="button" disabled={!offset || history.isFetching} onClick={() => setOffset(value => Math.max(0, value - 20))}><ChevronLeft size={16} />{text("السابق", "Previous")}</button><bdi dir="ltr">{offset / 20 + 1}</bdi><button type="button" disabled={!invoices.hasMore || history.isFetching || offset >= 10000} onClick={() => setOffset(value => value + 20)}>{text("التالي", "Next")}<ChevronRight size={16} /></button></nav>
            </>}
          </Tabs.Content>
          <Tabs.Content value="repairs" className="xm-customer-tabpanel">
            {drawer && !record && !editing && tab === "repairs" && data?.permissions.repairsView && <CustomerRepairs key={profile.id + ":" + (data.permissions.debtsView ? repairDebtId ?? "all" : "all")} profileId={profile.id} disabled={disabled} canDebt={data.permissions.debtsView} debtId={data.permissions.debtsView ? repairDebtId : undefined} onClearDebt={() => setRepairDebtId(undefined)} onOpenDebt={id => { if (data.permissions.debtsView) openRecord({ kind: "debt", id }); }} />}
          </Tabs.Content>
        </Tabs.Root>
        <footer className="xm-customer-drawer-footer">{text("تبقى الفاتورة الحالية محفوظة أثناء مراجعة السجل", "Your current invoice stays intact while reviewing records")}</footer>
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>
    {editing && <CustomerProfileEditor profile={profile} onClose={() => { setEditing(false); returned(); if (!drawer) requestAnimationFrame(() => focusRef.current?.focus()); }} onSaved={saved => { onSaved(saved); setEditing(false); returned(); }} />}
    {record && <CustomerRecord {...record} onClose={() => { setRecord(null); setDrawer(true); returned(); }} />}
  </>;
}
