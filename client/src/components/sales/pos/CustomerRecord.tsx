import * as React from "react";
import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { usePermissions } from "@/hooks/usePermissions";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";

const Statement = lazy(() =>
  import("@/pages/AccountStatements").then((m) => ({
    default: m.CustomerStatement,
  })),
);
const Debt = lazy(() => import("@/pages/Debts"));
const Contract = lazy(() => import("@/pages/Installments"));
const Warranty = lazy(() => import("@/pages/Warranties"));
const Service = lazy(() => import("@/pages/ExternalMaintenanceTab"));
const Invoice = lazy(() => import("@/pages/Home"));
const Points = lazy(() =>
  import("@/pages/Loyalty").then((m) => ({ default: m.CustomerLoyaltyPoints })),
);
const view = {
  statement: "accounting",
  debt: "debts",
  installment: "installments",
  warranty: "maintenance",
  repair: "maintenance",
  invoice: "sales",
  loyalty: "loyalty",
} as const;
export type RecordTarget = {
  kind: keyof typeof view;
  id: string;
  payment?: boolean;
};

/** Mounted only for the selected, authorized tab. This is not the full maintenance record. */
export function CustomerRepairs({ profileId, disabled, canDebt, debtId, onClearDebt, onOpenDebt }: {
  profileId: string;
  disabled: boolean;
  canDebt: boolean;
  debtId?: string;
  onClearDebt: () => void;
  onOpenDebt: (id: string) => void;
}) {
  const { text, locale } = useWorkspaceLanguage();
  const copy = (ar: string, en: string, ckb: string) => locale === "ckb" ? ckb : text(ar, en);
  const [offset, setOffset] = useState(0);
  const history = trpc.customerView.repairs.useQuery({ id: profileId, offset, debtId }, {
    retry: false, staleTime: 0, gcTime: 0, placeholderData: undefined,
    refetchOnWindowFocus: true, refetchOnReconnect: true,
  });
  const data = !history.isError && !history.isPlaceholderData && history.data?.id === profileId &&
    history.data.offset === offset && history.data.debtId === (debtId ?? null) ? history.data : undefined;
  const unknown = copy("غير متاح", "Unavailable", "بەردەست نییە");
  const repairState = (status: string) => ({
    received: copy("مستلمة", "Received", "وەرگیراو"),
    in_progress: copy("قيد الصيانة", "In progress", "لە چاککردنەوەدایە"),
    waiting_for_parts: copy("بانتظار القطع", "Waiting for parts", "چاوەڕوانی پارچەکان"),
    awaiting_approval: copy("بانتظار الموافقة", "Awaiting approval", "چاوەڕوانی پەسەندکردن"),
    qa_pending: copy("فحص الجودة", "Quality check", "پشکنینی کوالێتی"),
    completed: copy("مكتملة", "Completed", "تەواوکراو"),
    delivered: copy("مسلّمة", "Delivered", "ڕادەستکراو"),
    cancelled: copy("ملغاة", "Cancelled", "هەڵوەشێنراوە"),
  } as Record<string, string>)[status] ?? unknown;
  const debtState = (status: string) => ({
    active: copy("مفتوح", "Open", "کراوە"),
    paid: copy("مسدد", "Paid", "دراوە"),
    overdue: copy("متأخر", "Overdue", "دواکەوتوو"),
  } as Record<string, string>)[status] ?? unknown;
  return <section className="xm-customer-repairs" aria-label={copy("سجل الصيانة", "Repair history", "تۆماری چاککردنەوە")}>
    {debtId && <div className="xm-customer-repair-filter"><span>{copy("صيانة مرتبطة بحساب الدين", "Repairs linked to debt account", "چاککردنەوەی بەستراو بە هەژماری قەرز")} <bdi dir="ltr">{debtId}</bdi></span><button type="button" onClick={onClearDebt}>{copy("عرض كل الصيانة", "Show all repairs", "پیشاندانی هەموو چاککردنەوەکان")}</button></div>}
    {history.isError ? <p role="alert">{copy("تعذّر تحميل الصيانة", "Repair history unavailable", "تۆماری چاککردنەوە بەردەست نییە")} <button type="button" onClick={() => void history.refetch()}>{copy("إعادة المحاولة", "Retry", "هەوڵدانەوە")}</button></p> : !data ? <p role="status">{copy("جارٍ تحميل الصيانة…", "Loading repairs…", "چاککردنەوەکان بار دەکرێن…")}</p> : <>
      {!data.repairs.length && <p>{copy("لا توجد صيانة مرتبطة بهذا الملف صراحةً", "No explicitly linked repairs for this profile", "هیچ چاککردنەوەیەک بە ڕوونی بە ئەم پڕۆفایلە نەبەستراوە")}</p>}
      {data.repairs.map(repair => <article className="xm-customer-invoice" key={repair.id}>
        <header><strong dir="auto">{repair.device}</strong><span>{repairState(repair.status)}</span></header>
        <p className="xm-customer-subline"><span>{copy("المرجع:", "Reference:", "سەرچاوە:")} <bdi dir="ltr">{repair.reference}</bdi></span><bdi dir="ltr">{repair.date}</bdi></p>
        {canDebt && data.permissions.debtsView && repair.debt && <div className="xm-customer-record"><div><span>{copy("حساب الدين المرتبط:", "Linked debt account:", "هەژماری قەرزی بەستراو:")} <bdi dir="ltr">{repair.debt.reference}</bdi></span><small>{debtState(repair.debt.status)}</small></div><button type="button" disabled={disabled} onClick={() => onOpenDebt(repair.debt!.id)}>{copy("فتح حساب الدين", "Open debt account", "کردنەوەی هەژماری قەرز")}</button></div>}
      </article>)}
      <p className="xm-customer-repair-note">{copy("مراجع فقط؛ الرصيد في حساب الدين وقد يشمل مبيعات وصيانة أخرى. لا يُضاف مبلغ صيانة إلى الرصيد هنا.", "References only; the debt account balance may include sales and other repairs. No repair amount is added here.", "تەنها سەرچاوەکان؛ باڵانسی هەژماری قەرز لەوانەیە فرۆشتن و چاککردنەوەی تر لەخۆ بگرێت. لێرە هیچ بڕێکی چاککردنەوە زیاد ناکرێت.")}</p>
      <nav className="xm-customer-pagination" aria-label={copy("صفحات الصيانة", "Repair pages", "لاپەڕەکانی چاککردنەوە")}><button type="button" disabled={!offset || history.isFetching} onClick={() => setOffset(value => Math.max(0, value - 20))}>{copy("السابق", "Previous", "پێشوو")}</button><bdi dir="ltr">{offset / 20 + 1}</bdi><button type="button" disabled={!data.hasMore || history.isFetching || offset >= 10000} onClick={() => setOffset(value => value + 20)}>{copy("التالي", "Next", "دواتر")}</button></nav>
    </>}
  </section>;
}

function Membership({ id, onClose }: { id: string; onClose: () => void }) {
  const { text } = useWorkspaceLanguage();
  const detail = trpc.customerDirectory.detail.useQuery(
    { id },
    { retry: false, gcTime: 0 },
  );
  if (detail.isError || detail.data?.id !== id)
    return (
      <p role="status">
        {detail.isLoading
          ? text("جارٍ التحميل…", "Loading…")
          : text("الملف غير متاح", "Profile unavailable")}
      </p>
    );
  return (
    <Points
      customer={{ ...detail.data, customerProfileId: id }}
      onClose={onClose}
    />
  );
}

/** Nested actions use their actual owners. Never unmount or serialize the in-progress sale. */
export function CustomerRecord({
  kind,
  id,
  payment,
  onClose,
}: RecordTarget & { onClose: () => void }) {
  const { text, isRtl } = useWorkspaceLanguage();
  const { canView, isLoading, isError, permissions } = usePermissions();
  const pending = useIsMutating();
  const closed = useRef(false);
  const close = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  }, [onClose]);
  const allowed =
    !!id &&
    !isLoading &&
    !isError &&
    canView(view[kind]) &&
    (!payment ||
      (kind === "debt" && permissions.debtsManage) ||
      (kind === "installment" && permissions.installmentsManage));
  const title = {
    statement: text("كشف حساب العميل", "Customer statement"),
    debt: text("الديون", "Debts"),
    installment: text("الأقساط", "Installments"),
    warranty: text("الضمان", "Warranty"),
    repair: text("الصيانة", "Maintenance"),
    invoice: text("مراجعة الفاتورة", "Invoice review"),
    loyalty: text("أعضاء الولاء", "Loyalty members"),
  }[kind];
  const loading = <p role="status">{text("جارٍ التحميل…", "Loading…")}</p>;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogContent
        showCloseButton={false}
        dir={isRtl ? "rtl" : "ltr"}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => {
          if (pending) e.preventDefault();
        }}
        className="flex max-h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-h-[94dvh] sm:w-[94vw] sm:max-w-[1180px] sm:rounded-xl"
      >
        <div
          className="flex shrink-0 items-center gap-3 border-b p-2"
          style={{ flexDirection: isRtl ? "row" : "row-reverse" }}
        >
          <Button
            variant="outline"
            disabled={!!pending}
            onClick={close}
            className="min-h-11"
          >
            {text("العودة", "Back")}
          </Button>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">
            {text(
              "العودة إلى ملف الزبون دون إغلاق الفاتورة",
              "Return to the customer without closing the sale",
            )}
          </DialogDescription>
        </div>
        <div
          className="min-h-0 min-w-0 overflow-auto overscroll-contain p-3 sm:p-5"
          key={kind + ":" + id}
        >
          {!allowed ? (
            isLoading ? (
              loading
            ) : (
              <p role="alert">{text("السجل غير متاح", "Record unavailable")}</p>
            )
          ) : (
            <Suspense fallback={loading}>
              {kind === "statement" && <Statement profileId={id} />}
              {kind === "debt" && (
                <Debt targetId={id} startPayment={payment} onSettled={close} />
              )}
              {kind === "installment" && (
                <Contract
                  targetId={id}
                  startPayment={payment}
                  onSettled={close}
                />
              )}
              {kind === "warranty" && (
                <Warranty targetId={id} onDismiss={close} />
              )}
              {kind === "repair" && <Service repairId={id} />}
              {kind === "invoice" && <Invoice targetId={id} />}
              {kind === "loyalty" && <Membership id={id} onClose={close} />}
            </Suspense>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
