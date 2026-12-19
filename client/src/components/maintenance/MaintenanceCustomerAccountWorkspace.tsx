import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { serviceRepairStatus } from "./ServiceNavigation";
import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  ReceiptText,
  Smartphone,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  MaintenanceCustomerAccountDebtPaymentPlan,
  MaintenanceCustomerAccountDevice,
  MaintenanceCustomerAccountGetOutput,
  MaintenanceCustomerAccountGroupSummary,
  MaintenanceCustomerAccountKey,
  MaintenanceCustomerAccountSettlementPlan,
} from "@shared/maintenanceCustomerAccount";
import {
  createMaintenanceCustomerRequestId,
  describeMaintenanceCustomerReview,
  maintenanceCustomerKeyToken,
  isMaintenanceCustomerUnknownWriteResult,
  maintenanceCustomerDeviceIdentity,
  maintenanceReceiptSessionScope,
  readMaintenanceReceiptFollowUp,
  saveMaintenanceReceiptFollowUp,
  type MaintenanceReceiptFollowUp,
} from "@/lib/maintenanceCustomerAccount";
import { toast } from "sonner";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { ReceiptPlanReview } from "./ReceiptPlanReview";
import "@/styles/workspace-v7.css";
type CustomerAccountsApi = {
  list: {
    useQuery: (input: unknown, options: unknown) => QueryResult<ListOutput>;
  };
  get: {
    useQuery: (
      input: unknown,
      options: unknown,
    ) => QueryResult<MaintenanceCustomerAccountGetOutput>;
  };
  previewSettlement: {
    useMutation: (options?: { retry: false }) => MutationResult;
  };
  executeSettlement: {
    useMutation: (options?: { retry: false }) => MutationResult;
  };
  previewDebtPayment: {
    useMutation: (options?: { retry: false }) => MutationResult;
  };
  executeDebtPayment: {
    useMutation: (options?: { retry: false }) => MutationResult;
  };
  receiptStatus: {
    useQuery: (
      input: MaintenanceReceiptFollowUp,
      options: unknown,
    ) => {
      refetch: () => Promise<{
        data?:
          { status: "unconfirmed" } | { status: "applied"; receiptId: string };
        error?: unknown;
      }>;
    };
  };
};
type ListOutput = {
  items: MaintenanceCustomerAccountGroupSummary[];
  nextCursor: string | null;
  complete: boolean;
};
type QueryResult<T> = {
  data?: T;
  isLoading?: boolean;
  isFetching?: boolean;
  isError?: boolean;
  error?: { message?: string };
  refetch: () => unknown;
};
type MutationResult = {
  isPending?: boolean;
  mutateAsync: (input: any) => Promise<any>;
};
type ReceiptKind = "settlement" | "debt_payment";
type DraftReceipt = {
  kind: ReceiptKind;
  selectionMode: "selected" | "all_remaining";
};
type PreviewedReceipt = DraftReceipt & {
  requestId: string;
  previewRevision: string;
  plan:
    | MaintenanceCustomerAccountSettlementPlan
    | MaintenanceCustomerAccountDebtPaymentPlan;
};
type ActiveReceipt = {
  account: MaintenanceCustomerAccountGroupSummary;
  devices: MaintenanceCustomerAccountDevice[];
  draft: DraftReceipt;
  readyIds: string[];
  creditIds: string[];
  aggregateDebtIds: string[];
  noPhone: boolean;
  detailsUnavailable: boolean;
  reloadDetails: () => Promise<MaintenanceCustomerAccountDevice[] | undefined>;
};
type AppliedReceipt = {
  receiptId: string;
  kind: ReceiptKind;
  count?: number;
  recovered: boolean;
  customerKey?: MaintenanceCustomerAccountKey;
};

export type MaintenanceCustomerInvoiceRequest = {
  /** Omitted means a complete customer statement; values are server reprojected. */
  maintenanceIds?: string[];
  /** A successful grouped receipt may be highlighted without creating anything. */
  receiptId?: string;
};

export type MaintenanceCustomerAccountWorkspaceProps = {
  api: CustomerAccountsApi;
  canView: boolean;
  canSettle: boolean;
  canCollectDebt: boolean;
  loadingDeviceId?: string | null;
  onOpenDevice: (maintenanceId: string) => void;
  onInvalidateFinancialEffects: () => Promise<void>;
  onExportInvoice: (
    customerKey: MaintenanceCustomerAccountKey,
    request?: MaintenanceCustomerInvoiceRequest,
  ) => Promise<void>;
  onPrintInvoice: (
    customerKey: MaintenanceCustomerAccountKey,
    request?: MaintenanceCustomerInvoiceRequest,
  ) => Promise<void>;
};

const financialStateLabels: Record<
  MaintenanceCustomerAccountDevice["financialState"],
  string
> = {
  ready_to_settle: "جاهز للتحصيل",
  settled: "مسدّد",
  credit_collectible_exact: "دين قابل للتحصيل",
  credit_account_aggregate_only: "رصيد الحساب فقط",
  needs_review: "يحتاج مراجعة",
  not_collectible: "لا يوجد تحصيل",
};
const deliveryMethodLabels: Record<string, string> = {
  cash: "نقدي",
  card: "بطاقة",
  credit: "آجل / دين لنا",
};

function ServerMoney({ value }: { value: number | null }) {
  const { text } = useWorkspaceLanguage();
  return value === null ? (
    <span className="text-muted-foreground">
      {text("يحتاج مراجعة", "Needs review")}
    </span>
  ) : (
    <bdi
      dir="ltr"
      className="milon-v8-number inline-block max-w-full overflow-x-auto whitespace-nowrap align-bottom text-foreground"
    >
      {value.toLocaleString("en-US")} {text("د.ع", "IQD")}
    </bdi>
  );
}

function ReviewNotice({
  reasons,
}: {
  reasons: Parameters<typeof describeMaintenanceCustomerReview>[0];
}) {
  if (!reasons.length) return null;
  return (
    <p className="mt-2 flex gap-2 rounded-lg bg-muted/70 px-3 py-2 text-sm leading-6 text-muted-foreground">
      <TriangleAlert className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{describeMaintenanceCustomerReview(reasons)}</span>
    </p>
  );
}

/**
 * The complete account totals in these cards are server-projected. Device pages
 * are never summed in React, which prevents incomplete paging from becoming a
 * financial total.
 */
export function MaintenanceCustomerAccountWorkspace(
  props: MaintenanceCustomerAccountWorkspaceProps,
) {
  // A login/store/role change remounts all in-memory financial presentation state.
  return (
    <MaintenanceCustomerAccountWorkspaceSession
      key={maintenanceReceiptSessionScope()}
      {...props}
    />
  );
}

function MaintenanceCustomerAccountWorkspaceSession({
  api,
  canView,
  canSettle,
  canCollectDebt,
  loadingDeviceId = null,
  onOpenDevice,
  onInvalidateFinancialEffects,
  onExportInvoice,
  onPrintInvoice,
}: MaintenanceCustomerAccountWorkspaceProps) {
  const { text } = useWorkspaceLanguage();
  const sessionScope = useRef(maintenanceReceiptSessionScope()).current;
  const [searchText, setSearchText] = useState("");
  const [selectionEpoch, setSelectionEpoch] = useState(0);
  const [invoiceSelectionEpoch, setInvoiceSelectionEpoch] = useState(0);
  const [selectionNotice, setSelectionNotice] = useState(false);
  const selectionAccounts = useRef(new Set<string>());
  const [activeReceipt, setActiveReceipt] = useState<ActiveReceipt | null>(
    null,
  );
  const [receiptHidden, setReceiptHidden] = useState(false);
  const [followUp, setFollowUp] = useState(readMaintenanceReceiptFollowUp);
  const [appliedReceipt, setAppliedReceipt] = useState<AppliedReceipt | null>(
    null,
  );
  const [refreshingEffects, setRefreshingEffects] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [receiptPrintPending, setReceiptPrintPending] = useState(false);
  const [reviewAccount, setReviewAccount] = useState<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const receiptBusyRef = useRef(false);
  const receiptOpener = useRef<HTMLElement | null>(null);
  const selectionChange = React.useCallback(
    (token: string, selected: boolean) => {
      if (selected) selectionAccounts.current.add(token);
      else selectionAccounts.current.delete(token);
    },
    [],
  );
  const refreshEffects = async () => {
    setRefreshingEffects(true);
    setRefreshFailed(false);
    try {
      await onInvalidateFinancialEffects();
    } catch {
      setRefreshFailed(true);
    } finally {
      setRefreshingEffects(false);
    }
  };
  useEffect(() => {
    if (!canView) {
      setActiveReceipt(null);
      setAppliedReceipt(null);
      setReceiptHidden(true);
      receiptBusyRef.current = false;
    }
  }, [canView]);
  useEffect(() => {
    if (appliedReceipt && canView) resultRef.current?.focus();
  }, [appliedReceipt, canView]);
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string | undefined>();
  const [previousCursors, setPreviousCursors] = useState<
    (string | undefined)[]
  >([]);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const list = api.list.useQuery(
    { cursor, limit: 25, search: search || undefined },
    { enabled: canView, keepPreviousData: false },
  );

  const searchUpdating =
    searchText.trim() !== search || Boolean(list.isFetching);

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      setCursor(undefined);
      setPreviousCursors([]);
      setSearch(searchText.trim());
    }, 250);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [searchText]);

  return (
    <section
      aria-labelledby="maintenance-customer-accounts-title"
      className="pearl-customer-workspace workspace-v7 milon-v8-page space-y-4"
      data-milon-page="ExternalMaintenanceTab"
    >
      <div className="milon-v8-toolbar flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2
            id="maintenance-customer-accounts-title"
            className="milon-v8-section-title text-xl font-extrabold text-foreground"
          >
            {text("حسابات الصيانة", "Service accounts")}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {text(
              "كل أجهزة الزبون بحساب واحد؛ حدد المطلوب للتسديد أو الفاتورة المجمعة.",
              "One customer account for all devices. Select devices separately for settlement or a grouped invoice.",
            )}
          </p>
        </div>
        <div className="relative w-full sm:w-80">
          <Input
            name="maintenanceCustomerAccountSearch"
            aria-label={text(
              "بحث في حسابات زبائن الصيانة",
              "Search maintenance customer accounts",
            )}
            placeholder={text(
              "بحث بالزبون أو الهاتف أو الجهاز…",
              "Search customer, phone or device…",
            )}
            value={searchText}
            onChange={(event) => {
              setSearchText(event.target.value);
              if (selectionAccounts.current.size) setSelectionNotice(true);
              selectionAccounts.current.clear();
              setSelectionEpoch((value) => value + 1);
              setInvoiceSelectionEpoch((value) => value + 1);
            }}
            className="h-12 rounded-xl bg-card"
          />
        </div>
      </div>
      {canView && searchUpdating ? (
        <p role="status" className="text-sm text-muted-foreground">
          {text("جارٍ تحديث النتائج…", "Updating results…")}
        </p>
      ) : null}
      {canView && selectionNotice ? (
        <p
          role="status"
          className="rounded-lg border border-border bg-muted p-3 text-sm"
        >
          {text(
            "أُلغي تحديد الأجهزة عند تغيير البحث. اختر الأجهزة من الحساب المعروض. لا تتغير متابعة الإيصال غير المؤكد.",
            "Device selections were cleared when search changed. Select devices from the displayed account. Unconfirmed receipt follow-up is unchanged.",
          )}
        </p>
      ) : null}
      {canView && followUp ? (
        <div
          role="status"
          className="rounded-xl border border-border bg-muted p-3 text-sm leading-6"
        >
          <p className="font-bold">
            {followUp.operation === "settlement"
              ? text(
                  "نتيجة التسليم غير مؤكدة. تحقّق من الإيصال قبل تسليم الجهاز.",
                  "Delivery is unconfirmed. Verify the receipt before handing over the device.",
                )
              : text(
                  "نتيجة التحصيل غير مؤكدة. لا تسجّل دفعة ثانية. راجع سجل الإيصالات.",
                  "Collection is unconfirmed. Do not record another payment. Review the receipt records.",
                )}
          </p>
          <p>
            {text("مرجع المتابعة", "Follow-up reference")}:{" "}
            <bdi dir="ltr" className="select-all break-all">
              {followUp.requestId}
            </bdi>
          </p>
          <Button
            variant="outline"
            className="mt-2 min-h-11 whitespace-normal"
            data-follow-up-opener=""
            onClick={(event) => { receiptOpener.current = event.currentTarget; setReceiptHidden(false); }}
          >
            {text("فتح متابعة الإيصال", "Open receipt follow-up")}
          </Button>
        </div>
      ) : null}
      {canView && appliedReceipt ? (
        <div
          ref={resultRef}
          tabIndex={-1}
          role="status"
          className="rounded-xl border border-border bg-muted p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
        >
          <p className="font-bold">
            {appliedReceipt.recovered
              ? text(
                  "تمت استعادة إيصال مسجّل سابقاً، دون تنفيذ جديد.",
                  "A previously recorded receipt was recovered, without new execution.",
                )
              : text("تم تسجيل إيصال جديد.", "A new receipt was recorded.")}
          </p>
          <p>
            {appliedReceipt.kind === "settlement"
              ? text(
                  "اكتمل إيصال تسليم الجاهز فقط. لم يشمل تحصيل ديون الأجهزة المسلّمة.",
                  "Only the ready-device delivery receipt is complete. Delivered-device debt collection was not included.",
                )
              : text(
                  "اكتمل إيصال تحصيل الدين فقط. لم يشمل تسليم الأجهزة الجاهزة.",
                  "Only the debt collection receipt is complete. Ready-device delivery was not included.",
                )}
          </p>
          {appliedReceipt.count !== undefined ? (
            <p>
              {text("البنود المشمولة", "Included allocations")}:{" "}
              {appliedReceipt.count}
            </p>
          ) : null}
          <p>
            {text(
              "أُلغي التحديد المالي السابق؛ راجع المتبقي قبل اختيار جديد. لم يتغير تحديد الفاتورة.",
              "Previous financial selections were cleared; review what remains before selecting again. Invoice selections are unchanged.",
            )}
          </p>
          <p>
            {text("المرجع", "Reference")}:{" "}
            <bdi dir="ltr" className="select-all break-all">
              {appliedReceipt.receiptId}
            </bdi>
          </p>
          {refreshingEffects ? (
            <p>
              {text(
                "جاري تحديث الأرصدة بعد العملية…",
                "Updating balances after the operation…",
              )}
            </p>
          ) : null}
          {refreshFailed ? (
            <div role="alert">
              <p>
                {text(
                  "الإيصال مؤكد، لكن تعذر تحديث الأرصدة. لا تكرر العملية.",
                  "The receipt is confirmed, but balances could not refresh. Do not repeat the operation.",
                )}
              </p>
              <Button
                variant="outline"
                className="mt-2 min-h-11"
                onClick={() => void refreshEffects()}
              >
                {text("إعادة تحميل الحسابات", "Reload accounts")}
              </Button>
            </div>
          ) : null}
          {appliedReceipt.customerKey ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="outline"
                className="min-h-11 whitespace-normal"
                disabled={receiptPrintPending}
                onClick={async () => {
                  if (receiptPrintPending || !appliedReceipt.customerKey)
                    return;
                  setReceiptPrintPending(true);
                  try {
                    await onPrintInvoice(appliedReceipt.customerKey, {
                      receiptId: appliedReceipt.receiptId,
                    });
                  } catch {
                    toast.error(
                      text(
                        "تعذر تجهيز طباعة الإيصال.",
                        "Could not prepare receipt printing.",
                      ),
                    );
                  } finally {
                    setReceiptPrintPending(false);
                  }
                }}
              >
                {text("طباعة إيصال الدفعة", "Print payment receipt")}
              </Button>
              <Button
                variant="outline"
                className="min-h-11 whitespace-normal"
                disabled={refreshingEffects || refreshFailed}
                onClick={() => {
                  setReviewAccount(
                    maintenanceCustomerKeyToken(appliedReceipt.customerKey!),
                  );
                  setSearchText("");
                  setCursor(undefined);
                  setPreviousCursors([]);
                }}
              >
                {appliedReceipt.kind === "debt_payment"
                  ? text(
                      "راجع الجاهز المتبقي",
                      "Review remaining ready devices",
                    )
                  : text(
                      "راجع ديون المسلّم المتبقية",
                      "Review remaining delivered debts",
                    )}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {!canView ? (
        <p
          role="status"
          className="milon-v8-state rounded-xl bg-muted p-4 text-sm text-muted-foreground"
        >
          {text(
            "لا تملك صلاحية عرض الصيانة.",
            "You do not have permission to view maintenance.",
          )}
        </p>
      ) : list.isError ? (
        <div
          role="alert"
          className="milon-v8-state rounded-xl border border-destructive/30 bg-destructive/5 p-4"
        >
          <p className="font-bold">
            {text(
              "تعذر تحميل حسابات الزبائن",
              "Could not load customer accounts",
            )}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {list.error?.message ||
              text(
                "أعد المحاولة دون عرض بيانات ناقصة.",
                "Retry without displaying incomplete data.",
              )}
          </p>
          <Button
            variant="outline"
            className="mt-3 min-h-11"
            onClick={() => void list.refetch()}
          >
            {text("إعادة تحميل الحسابات", "Reload accounts")}
          </Button>
        </div>
      ) : list.isLoading || (list.isFetching && !list.data) ? (
        <p
          role="status"
          className="rounded-xl bg-muted/60 p-6 text-center text-muted-foreground"
        >
          {text("جاري تحميل حسابات الزبائن…", "Loading customer accounts…")}
        </p>
      ) : !list.data?.items.length ? (
        <div className="milon-v8-state rounded-xl bg-muted/60 p-6 text-center text-muted-foreground">
          <p role="status">
            {search
              ? text(
                  "لا توجد حسابات مطابقة للبحث. امسح البحث لعرض الحسابات المتاحة.",
                  "No accounts match this search. Clear search to view available accounts.",
                )
              : text(
                  "لا توجد حسابات صيانة ضمن هذا العرض حتى الآن. استلام الأجهزة متاح للمخوّل من إجراء الاستلام أعلى التبويب.",
                  "No maintenance accounts are available in this view yet. Authorized staff can use the receive-device action above this tab.",
                )}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {list.isFetching ? (
            <p className="text-sm text-muted-foreground" role="status">
              {text(
                "جاري تحديث الأرصدة بعد العملية…",
                "Updating balances after the operation…",
              )}
            </p>
          ) : null}
          {list.data.items.map((account) => (
            <MaintenanceCustomerAccountCard
              key={maintenanceCustomerKeyToken(account.customerKey)}
              api={api}
              account={account}
              canSettle={
                !searchUpdating &&
                !followUp &&
                !activeReceipt &&
                !refreshingEffects &&
                !refreshFailed &&
                canSettle &&
                account.capabilities.canSettleReady
              }
              canCollectDebt={
                !searchUpdating &&
                !followUp &&
                !activeReceipt &&
                !refreshingEffects &&
                !refreshFailed &&
                canCollectDebt &&
                account.capabilities.canCollectDeliveredCredit
              }
              selectionEpoch={selectionEpoch}
              invoiceSelectionEpoch={invoiceSelectionEpoch}
              selectionsDisabled={
                searchUpdating || Boolean(followUp || activeReceipt)
              }
              reviewRequested={
                reviewAccount ===
                maintenanceCustomerKeyToken(account.customerKey)
              }
              onSelectionChange={selectionChange}
              onStartReceipt={(value) => {
                if (
                  followUp ||
                  activeReceipt ||
                  searchUpdating ||
                  receiptBusyRef.current
                )
                  return;
                receiptOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                receiptBusyRef.current = true;
                setActiveReceipt(value);
                setReceiptHidden(false);
              }}
              loadingDeviceId={loadingDeviceId}
              onOpenDevice={onOpenDevice}
              onExportInvoice={onExportInvoice}
              onPrintInvoice={onPrintInvoice}
            />
          ))}
        </div>
      )}
      {canView &&
      list.data &&
      (previousCursors.length > 0 || list.data.nextCursor) ? (
        <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-4">
          <Button
            variant="outline"
            className="min-h-11"
            disabled={!previousCursors.length}
            onClick={() => {
              const next = [...previousCursors];
              const previous = next.pop();
              setPreviousCursors(next);
              setCursor(previous);
            }}
          >
            <ChevronRight
              className="pearl-icon-gap-sm h-4 w-4"
              aria-hidden="true"
            />{" "}
            {text("السابق", "Previous")}
          </Button>
          <Button
            variant="outline"
            className="min-h-11"
            disabled={!list.data.nextCursor}
            onClick={() => {
              setPreviousCursors((values) => [...values, cursor]);
              setCursor(list.data?.nextCursor || undefined);
            }}
          >
            {text("التالي", "Next")}{" "}
            <ChevronLeft
              className="pearl-icon-gap-sm h-4 w-4"
              aria-hidden="true"
            />
          </Button>
        </div>
      ) : null}
      {canView && (activeReceipt || followUp) ? (
        <ReceiptDialog
          api={api}
          active={activeReceipt}
          followUp={followUp}
          visible={!receiptHidden && Boolean(activeReceipt || followUp)}
          canExecute={Boolean(
            activeReceipt &&
            (activeReceipt.draft.kind === "settlement"
              ? canSettle
              : canCollectDebt),
          )}
          onFollowUp={(value) => {
            setFollowUp(value);
            saveMaintenanceReceiptFollowUp(value, sessionScope);
          }}
          onClose={() => {
            const opener = receiptOpener.current;
            window.setTimeout(() => {
              const target = followUp ? document.querySelector<HTMLElement>("[data-follow-up-opener]") : opener;
              const restored = target?.isConnected && target !== document.body && !target.matches(":disabled")
                ? target
                : document.querySelector<HTMLElement>(".pearl-account-toggle[aria-expanded=true]");
              restored?.focus({ preventScroll: true });
              restored?.scrollIntoView?.({ block: "center", behavior: "instant" });
            }, 60);
            if (followUp) setReceiptHidden(true);
            else {
              setActiveReceipt(null);
              receiptBusyRef.current = false;
            }
          }}
          onResultFocus={() => resultRef.current?.focus()}
          onApplied={async (result) => {
            receiptBusyRef.current = false;
            setAppliedReceipt(result);
            setActiveReceipt(null);
            setFollowUp(null);
            saveMaintenanceReceiptFollowUp(null, sessionScope);
            setReceiptHidden(true);
            setSelectionEpoch((value) => value + 1);
            selectionAccounts.current.clear();
            await refreshEffects();
          }}
        />
      ) : null}
    </section>
  );
}

function MaintenanceCustomerAccountCard({
  api,
  account,
  canSettle,
  canCollectDebt,
  loadingDeviceId,
  onOpenDevice,
  onExportInvoice,
  onPrintInvoice,
  selectionEpoch,
  invoiceSelectionEpoch,
  selectionsDisabled,
  onSelectionChange,
  onStartReceipt,
  reviewRequested,
}: {
  api: CustomerAccountsApi;
  account: MaintenanceCustomerAccountGroupSummary;
  canSettle: boolean;
  canCollectDebt: boolean;
  selectionEpoch: number;
  invoiceSelectionEpoch: number;
  selectionsDisabled: boolean;
  onSelectionChange: (token: string, selected: boolean) => void;
  onStartReceipt: (value: ActiveReceipt) => void;
  reviewRequested: boolean;
  loadingDeviceId: string | null;
  onOpenDevice: (maintenanceId: string) => void;
  onExportInvoice: (
    customerKey: MaintenanceCustomerAccountKey,
    request?: MaintenanceCustomerInvoiceRequest,
  ) => Promise<void>;
  onPrintInvoice: (
    customerKey: MaintenanceCustomerAccountKey,
    request?: MaintenanceCustomerInvoiceRequest,
  ) => Promise<void>;
}) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const [open, setOpen] = useState(false);
  const [deviceCursor, setDeviceCursor] = useState<string | undefined>();
  const [previousDeviceCursors, setPreviousDeviceCursors] = useState<
    (string | undefined)[]
  >([]);
  const [selectedReadyIds, setSelectedReadyIds] = useState<string[]>([]);
  const [selectedCreditIds, setSelectedCreditIds] = useState<string[]>([]);
  const [selectedAggregateDebtIds, setSelectedAggregateDebtIds] = useState<
    string[]
  >([]);
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
  const previousSelectionEpoch = useRef(selectionEpoch);
  const previousInvoiceSelectionEpoch = useRef(invoiceSelectionEpoch);
  useEffect(() => {
    if (previousInvoiceSelectionEpoch.current === invoiceSelectionEpoch) return;
    previousInvoiceSelectionEpoch.current = invoiceSelectionEpoch;
    setSelectedInvoiceIds([]);
  }, [invoiceSelectionEpoch]);
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (previousSelectionEpoch.current === selectionEpoch) return;
    previousSelectionEpoch.current = selectionEpoch;
    setSelectedReadyIds([]);
    setSelectedCreditIds([]);
    setSelectedAggregateDebtIds([]);
    // Search clears all selections; a confirmed receipt clears financial selection only.
  }, [selectionEpoch]);
  useEffect(() => {
    onSelectionChange(
      maintenanceCustomerKeyToken(account.customerKey),
      Boolean(
        selectedReadyIds.length ||
        selectedCreditIds.length ||
        selectedAggregateDebtIds.length ||
        selectedInvoiceIds.length,
      ),
    );
  }, [
    selectedReadyIds,
    selectedCreditIds,
    selectedAggregateDebtIds,
    selectedInvoiceIds,
    onSelectionChange,
    account.customerKey,
  ]);
  useEffect(
    () => () =>
      onSelectionChange(
        maintenanceCustomerKeyToken(account.customerKey),
        false,
      ),
    [onSelectionChange, account.customerKey],
  );
  useEffect(() => {
    if (!reviewRequested) return;
    setOpen(true);
    cardRef.current?.focus();
    cardRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [reviewRequested]);
  const [invoicePending, setInvoicePending] = useState(false);
  const detail = api.get.useQuery(
    { customerKey: account.customerKey, deviceCursor, deviceLimit: 50 },
    { enabled: open, keepPreviousData: false },
  );
  const accountData = detail.data?.account || account;
  const devices = detail.data?.devices || [];
  const identityCache = useRef(
    new Map<string, MaintenanceCustomerAccountDevice>(),
  );
  useEffect(() => {
    if (detail.isError) return;
    for (const device of devices)
      identityCache.current.set(device.maintenanceId, device);
  }, [devices, detail.isError]);
  const startReceipt = (draft: DraftReceipt) =>
    onStartReceipt({
      account: accountData,
      devices: [...identityCache.current.values()],
      draft,
      readyIds: [...selectedReadyIds],
      creditIds: [...selectedCreditIds],
      aggregateDebtIds: [...selectedAggregateDebtIds],
      noPhone: account.customerKey.kind === "repair",
      detailsUnavailable: Boolean(detail.isError || !detail.data),
      reloadDetails: async () => {
        const result = (await detail.refetch()) as {
          data?: MaintenanceCustomerAccountGetOutput;
          error?: unknown;
        };
        return result.error ? undefined : result.data?.devices;
      },
    });

  const toggle = (
    ids: string[],
    id: string,
    setIds: (value: string[]) => void,
  ) =>
    setIds(
      ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id],
    );
  const selectedMixed =
    selectedReadyIds.length > 0 &&
    (selectedCreditIds.length > 0 || selectedAggregateDebtIds.length > 0);
  const runInvoice = async (
    action: (
      customerKey: MaintenanceCustomerAccountKey,
      request?: MaintenanceCustomerInvoiceRequest,
    ) => Promise<void>,
    receiptId?: string,
  ) => {
    if (invoicePending) return;
    setInvoicePending(true);
    try {
      await action(account.customerKey, {
        ...(selectedInvoiceIds.length
          ? { maintenanceIds: selectedInvoiceIds }
          : {}),
        ...(receiptId ? { receiptId } : {}),
      });
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : text(
              "تعذر تجهيز الفاتورة المجمعة.",
              "Could not prepare the grouped invoice.",
            ),
      );
    } finally {
      setInvoicePending(false);
    }
  };

  return (
    <article
      ref={cardRef}
      tabIndex={-1}
      className="pearl-customer-account milon-v8-panel min-w-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
    >
      <button
        type="button"
        className="pearl-account-toggle"
        aria-expanded={open}
        aria-controls={`maintenance-account-${maintenanceCustomerKeyToken(account.customerKey)}`}
        onClick={() => {
          setOpen((value) => !value);
          if (!open) {
            setDeviceCursor(undefined);
            setPreviousDeviceCursors([]);
          }
        }}
      >
        <span className="min-w-0">
          <span className="block break-words text-lg font-extrabold">
            {account.displayName}
          </span>
          <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <ServiceProfileCode account={account} />
            <span className="block text-sm text-muted-foreground">
              {account.displayPhone ? (
                <bdi dir="ltr">{account.displayPhone}</bdi>
              ) : account.customerKey.kind === "profile" ? (
                "—"
              ) : (
                text(
                  "جهاز بلا هاتف موثّق — اختيار مستقل",
                  "Device without a verified phone — independent selection",
                )
              )}{" "}
              · {account.totals.deviceCount} {text("جهاز", "devices")}
              {text(
                uiCopy` · ${account.totals.readyToSettleDeviceCount} جاهز · ${account.totals.deliveredCreditDeviceCount} آجل`,
                ` · ${account.totals.readyToSettleDeviceCount} ready · ${account.totals.deliveredCreditDeviceCount} credit`,
              )}
            </span>
          </span>
        </span>
        <ChevronDown
          className={`mt-1 h-5 w-5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>
      <div
        data-account-totals=""
        className="grid grid-cols-1 gap-2 border-t border-border px-4 py-3 sm:grid-cols-3 sm:gap-4"
      >
        <div className="hidden min-w-0 sm:block">
          <p className="text-sm text-muted-foreground">
            {text("إجمالي الإصلاح", "Repair total")}
          </p>
          <strong className="mt-1 block text-xl">
            <ServerMoney value={account.totals.serviceTotalIqd} />
          </strong>
        </div>
        <div className="hidden min-w-0 sm:block">
          <p className="text-sm text-muted-foreground">
            {text("المدفوع", "Paid")}
          </p>
          <strong className="mt-1 block text-xl">
            <ServerMoney value={account.totals.statementPaidIqd} />
          </strong>
        </div>
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">
            {text("المتبقي على الحساب كله", "Remaining on the whole account")}
          </p>
          <strong className="mt-1 block text-xl">
            <ServerMoney value={account.totals.statementRemainingIqd} />
          </strong>
        </div>
        <details className="min-w-0 sm:hidden">
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
            {text("تفاصيل المبالغ", "Amount details")}
          </summary>
          <div className="grid grid-cols-1 gap-3">
            <div className="min-w-0">
              <p className="text-sm text-muted-foreground">
                {text("إجمالي الإصلاح", "Repair total")}
              </p>
              <strong className="block text-xl">
                <ServerMoney value={account.totals.serviceTotalIqd} />
              </strong>
            </div>
            <div className="min-w-0">
              <p className="text-sm text-muted-foreground">
                {text("المدفوع", "Paid")}
              </p>
              <strong className="block text-xl">
                <ServerMoney value={account.totals.statementPaidIqd} />
              </strong>
            </div>
          </div>
        </details>
      </div>
      <ReviewNotice reasons={account.review.reasons} />
      {open ? (
        <div
          id={`maintenance-account-${maintenanceCustomerKeyToken(account.customerKey)}`}
          className="pearl-account-task"
        >
          <div className="pearl-account-devices">
            <header className="pearl-device-list-heading">
              <h3>{text("أجهزة هذا الحساب", "Devices in this account")}</h3>
              <span className="pearl-maintenance-pill">
                {text("الفاتورة", "Invoice")}: {selectedInvoiceIds.length}{" "}
                {text("أجهزة محددة", "selected devices")}
              </span>
            </header>
            {detail.isError ? (
              <div className="rounded-xl border border-destructive/30 p-4">
                <p className="font-bold">
                  {text(
                    "تعذر تحميل أجهزة هذا الزبون",
                    "Could not load customer devices",
                  )}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {detail.error?.message ||
                    text("أعد المحاولة.", "Please retry.")}
                </p>
                <Button
                  variant="outline"
                  className="mt-3 min-h-11"
                  onClick={() => void detail.refetch()}
                >
                  {text("إعادة تحميل التفاصيل", "Reload details")}
                </Button>
              </div>
            ) : detail.isLoading || detail.isFetching ? (
              <p
                role="status"
                className="rounded-xl bg-muted p-4 text-center text-sm text-muted-foreground"
              >
                {text("جاري تحميل الأجهزة…", "Loading devices…")}
              </p>
            ) : (
              <>
                <div className="space-y-2">
                  {devices.map((device) => (
                    <DeviceRow
                      key={device.maintenanceId}
                      device={device}
                      selectionDisabled={selectionsDisabled}
                      readySelected={selectedReadyIds.includes(
                        device.maintenanceId,
                      )}
                      creditSelected={selectedCreditIds.includes(
                        device.maintenanceId,
                      )}
                      aggregateSelected={
                        device.linkedDebtId
                          ? selectedAggregateDebtIds.includes(
                              device.linkedDebtId,
                            )
                          : false
                      }
                      onToggleReady={() =>
                        toggle(
                          selectedReadyIds,
                          device.maintenanceId,
                          setSelectedReadyIds,
                        )
                      }
                      onToggleCredit={() =>
                        toggle(
                          selectedCreditIds,
                          device.maintenanceId,
                          setSelectedCreditIds,
                        )
                      }
                      onToggleAggregate={() =>
                        device.linkedDebtId &&
                        toggle(
                          selectedAggregateDebtIds,
                          device.linkedDebtId,
                          setSelectedAggregateDebtIds,
                        )
                      }
                      invoiceSelected={selectedInvoiceIds.includes(
                        device.maintenanceId,
                      )}
                      onToggleInvoice={() =>
                        toggle(
                          selectedInvoiceIds,
                          device.maintenanceId,
                          setSelectedInvoiceIds,
                        )
                      }
                      detailsLoading={loadingDeviceId === device.maintenanceId}
                      detailsDisabled={Boolean(loadingDeviceId)}
                      onOpen={() => onOpenDevice(device.maintenanceId)}
                    />
                  ))}
                </div>
                {detail.data &&
                (previousDeviceCursors.length > 0 ||
                  detail.data.nextDeviceCursor) ? (
                  <div className="flex justify-between gap-2">
                    <Button
                      variant="outline"
                      className="min-h-11"
                      disabled={!previousDeviceCursors.length}
                      onClick={() => {
                        const next = [...previousDeviceCursors];
                        const previous = next.pop();
                        setPreviousDeviceCursors(next);
                        setDeviceCursor(previous);
                      }}
                    >
                      {text("السابق", "Previous")}
                    </Button>
                    <Button
                      variant="outline"
                      className="min-h-11"
                      disabled={!detail.data.nextDeviceCursor}
                      onClick={() => {
                        setPreviousDeviceCursors((values) => [
                          ...values,
                          deviceCursor,
                        ]);
                        setDeviceCursor(
                          detail.data?.nextDeviceCursor || undefined,
                        );
                      }}
                    >
                      {text("المزيد من الأجهزة", "More devices")}
                    </Button>
                  </div>
                ) : null}
                {!detail.data?.devicesComplete ? (
                  <p className="text-xs text-muted-foreground">
                    {text(
                      "الأجهزة معروضة على صفحات؛ المجاميع أعلاه تخص الحساب كاملاً من الخادم.",
                      "Devices are paginated; totals above are server-projected for the complete account.",
                    )}
                  </p>
                ) : null}
              </>
            )}
          </div>
          <aside
            className="pearl-account-actions"
            aria-label={text("إجراءات حساب العميل", "Customer account actions")}
          >
            <h3>{text("إجراءات الحساب", "Account actions")}</h3>
            <p className="pearl-task-note">
              {text(
                "الفاتورة للعرض والطباعة فقط. التسوية وتحصيل الدين إيصالان مستقلان.",
                "Invoices are read-only. Ready-device settlement and delivered-debt collection create separate receipts.",
              )}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                className="min-h-11"
                disabled={invoicePending}
                onClick={() => void runInvoice(onExportInvoice)}
              >
                {invoicePending ? (
                  <Spinner className="pearl-icon-gap h-4 w-4" />
                ) : (
                  <FileText className="pearl-icon-gap h-4 w-4" />
                )}
                {text("تنزيل فاتورة مجمعة", "Download grouped invoice")}
              </Button>
              <Button
                variant="outline"
                className="min-h-11"
                disabled={invoicePending}
                onClick={() => void runInvoice(onPrintInvoice)}
              >
                <ReceiptText className="pearl-icon-gap h-4 w-4" />{" "}
                {text("طباعة فاتورة مجمعة", "Print grouped invoice")}
              </Button>
            </div>
            <p className="pearl-invoice-scope text-muted-foreground">
              {selectedInvoiceIds.length
                ? text(
                    uiCopy`نطاق الفاتورة: الأجهزة المحددة (${selectedInvoiceIds.length}) — يعيد الخادم تحديد الخطوط والمجاميع.`,
                    `Invoice scope: selected devices (${selectedInvoiceIds.length}) — lines and totals are server-reprojected.`,
                  )
                : text(
                    "نطاق الفاتورة: كل أجهزة حساب الزبون — اختر أجهزة لطباعة بيان محدود.",
                    "Invoice scope: all devices in this account — select devices to print a limited statement.",
                  )}
            </p>
            <div className="pearl-account-confirmed">
              <p>
                <strong>{text("المدفوع المؤكد: ", "Confirmed paid: ")}</strong>
                <ServerMoney value={accountData.totals.statementPaidIqd} />
              </p>
              <p className="mt-1">
                <strong>
                  {text(
                    "المتبقي على الحساب كله: ",
                    "Remaining on the whole account: ",
                  )}
                </strong>
                <ServerMoney value={accountData.totals.statementRemainingIqd} />
              </p>
              {accountData.review.required ? (
                <ReviewNotice reasons={accountData.review.reasons} />
              ) : null}
            </div>
            {selectedMixed ? (
              <p role="status" className="pearl-maintenance-notice">
                {text(
                  "الأجهزة الجاهزة والديون المسلّمة عمليتا محاسبيتان منفصلتان. أنشئ إيصالاً مستقلاً لكل نوع.",
                  "Ready devices and delivered debts are separate financial operations. Create an independent receipt for each kind.",
                )}
              </p>
            ) : null}
            <div className="grid gap-2">
              {canSettle && accountData.totals.readyToSettleDeviceCount > 0 ? (
                <ReceiptActions
                  label={text(
                    "مراجعة تسليم الجاهز",
                    "Review ready-device delivery",
                  )}
                  allLabel={text(
                    "مراجعة كل الجاهز",
                    "Review all ready devices",
                  )}
                  disabled={!canSettle}
                  selectedCount={selectedReadyIds.length}
                  onSelected={() =>
                    startReceipt({
                      kind: "settlement",
                      selectionMode: "selected",
                    })
                  }
                  onAll={() =>
                    startReceipt({
                      kind: "settlement",
                      selectionMode: "all_remaining",
                    })
                  }
                />
              ) : null}
              {canCollectDebt &&
              accountData.totals.deliveredCreditDeviceCount > 0 ? (
                <ReceiptActions
                  label={text("مراجعة تحصيل الدَّين", "Review debt collection")}
                  allLabel={text(
                    "مراجعة كل ديون المسلّم",
                    "Review all delivered-device debts",
                  )}
                  disabled={!canCollectDebt}
                  selectedCount={
                    selectedCreditIds.length + selectedAggregateDebtIds.length
                  }
                  onSelected={() =>
                    startReceipt({
                      kind: "debt_payment",
                      selectionMode: "selected",
                    })
                  }
                  onAll={() =>
                    startReceipt({
                      kind: "debt_payment",
                      selectionMode: "all_remaining",
                    })
                  }
                />
              ) : null}
            </div>
          </aside>
        </div>
      ) : null}
    </article>
  );
}

function ReceiptActions({
  label,
  allLabel,
  disabled,
  selectedCount,
  onSelected,
  onAll,
}: {
  label: string;
  allLabel: string;
  disabled: boolean;
  selectedCount: number;
  onSelected: () => void;
  onAll: () => void;
}) {
  const { text } = useWorkspaceLanguage();
  return (
    <div className="pearl-receipt-actions">
      <Button
        variant="outline"
        className="min-h-12 w-full whitespace-normal rounded-xl"
        disabled={disabled || !selectedCount}
        onClick={(event) => { event.currentTarget.focus({preventScroll:true}); onSelected(); }}
      >
        {label}
        {selectedCount ? ` (${selectedCount})` : ""}
      </Button>
      {!selectedCount ? (
        <p className="text-sm text-muted-foreground">
          {text("حدّد جهازاً من هذا النوع", "Select a device of this type")}
        </p>
      ) : null}
      <Button
        variant="outline"
        className="min-h-11 w-full whitespace-normal rounded-xl"
        disabled={disabled}
        onClick={(event) => { event.currentTarget.focus({preventScroll:true}); onAll(); }}
      >
        {allLabel}
      </Button>
    </div>
  );
}

function DeviceRow({
  device,
  selectionDisabled,
  readySelected,
  creditSelected,
  aggregateSelected,
  invoiceSelected,
  onToggleInvoice,
  onToggleReady,
  onToggleCredit,
  onToggleAggregate,
  detailsLoading,
  detailsDisabled,
  onOpen,
}: {
  device: MaintenanceCustomerAccountDevice;
  selectionDisabled: boolean;
  readySelected: boolean;
  creditSelected: boolean;
  aggregateSelected: boolean;
  invoiceSelected: boolean;
  onToggleInvoice: () => void;
  onToggleReady: () => void;
  onToggleCredit: () => void;
  onToggleAggregate: () => void;
  detailsLoading: boolean;
  detailsDisabled: boolean;
  onOpen: () => void;
}) {
  const { text } = useWorkspaceLanguage();
  const identity = maintenanceCustomerDeviceIdentity(device, text);
  const eligibleReady = device.financialState === "ready_to_settle";
  const eligibleCredit = device.financialState === "credit_collectible_exact";
  const aggregateOnly =
    device.financialState === "credit_account_aggregate_only" &&
    Boolean(device.linkedDebtId);
  return (
    <article
      className="pearl-device-row"
      data-invoice-selected={invoiceSelected}
      data-financial-selected={
        readySelected || creditSelected || aggregateSelected
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="break-words font-bold">
            <Smartphone className="pearl-icon-gap-sm inline h-4 w-4" />
            {device.deviceModel}
          </h4>
          <p className="pearl-device-reference">
            <bdi dir="ltr">
              {device.deviceImei
                ? `${text("IMEI ينتهي بـ", "IMEI ending in")} ${device.deviceImei.slice(-4)}`
                : text("IMEI غير متاح", "IMEI unavailable")}
            </bdi>
            {device.issueDescription ? <> · {device.issueDescription}</> : null}
          </p>
          <p className="break-all text-xs text-muted-foreground">
            {text("المرجع", "Reference")}:{" "}
            <bdi dir="ltr">{device.maintenanceId}</bdi>
          </p>
          <div className="pearl-device-statuses">
            <span
              className="pearl-maintenance-status"
              data-status={device.status}
            >
              <span>{text("الإصلاح", "Repair")}: </span>
              {text(...serviceRepairStatus(device.status))}
            </span>
            <span
              className="pearl-maintenance-status"
              data-financial-state={device.financialState}
            >
              <span>{text("المال", "Financial")}: </span>
              {text(
                financialStateLabels[device.financialState],
                {
                  ready_to_settle: "Ready to settle",
                  settled: "Paid",
                  credit_collectible_exact: "Collectible debt",
                  credit_account_aggregate_only: "Account balance only",
                  needs_review: "Needs review",
                  not_collectible: "Not collectible",
                }[device.financialState],
              )}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {text("طريقة التسليم الأصلية", "Original delivery method")}:{" "}
            {device.originalPaymentMethod
              ? text(
                  deliveryMethodLabels[device.originalPaymentMethod],
                  { cash: "Cash", card: "Card", credit: "Credit / receivable" }[
                    device.originalPaymentMethod
                  ] || device.originalPaymentMethod,
                )
              : "—"}
          </p>
        </div>
        <Button
          variant="outline"
          className="min-h-11"
          aria-label={`${text("التفاصيل", "Details")} — ${identity}`}
          onClick={onOpen}
          disabled={detailsDisabled}
          aria-busy={detailsLoading}
        >
          {detailsLoading ? (
            <Spinner className="pearl-icon-gap h-4 w-4"
              aria-hidden="true"
            />
          ) : null}
          {detailsLoading
            ? text("تحميل التفاصيل…", "Loading details…")
            : text("التفاصيل", "Details")}
        </Button>
      </div>
      <div className="pearl-device-money">
        <div>
          <p className="text-muted-foreground">{text("الإجمالي", "Total")}</p>
          <strong>
            <ServerMoney value={device.chargeAmountIqd} />
          </strong>
        </div>
        <div>
          <p className="text-muted-foreground">
            {text("المتبقي", "Remaining")}
          </p>
          <strong>
            <ServerMoney
              value={
                eligibleReady
                  ? device.deliveryDueIqd
                  : device.confirmedRemainingIqd
              }
            />
          </strong>
        </div>
        <div className="pearl-device-review">
          <ReviewNotice reasons={device.review.reasons} />
        </div>
      </div>
      <div className="pearl-device-selections" onFocusCapture={(event) => {
        event.target.closest("label")?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
      }}>
        <label className="pearl-device-choice pearl-invoice-choice">
          <input
            type="checkbox"
            aria-label={`${text("اختيار الجهاز للفاتورة", "Select for invoice")} — ${identity}`}
            disabled={selectionDisabled}
            checked={invoiceSelected}
            onChange={onToggleInvoice}
          />{" "}
          {text("اختيار الجهاز للفاتورة", "Select for invoice")}
        </label>
        {eligibleReady ? (
          <label className="pearl-device-choice pearl-financial-choice">
            <input
              type="checkbox"
              aria-label={`${text("اختيار لتسوية الجهاز الجاهز", "Select for ready-device settlement")} — ${identity}`}
              disabled={selectionDisabled}
              checked={readySelected}
              onChange={onToggleReady}
            />{" "}
            {text(
              "اختيار لتسوية الجهاز الجاهز",
              "Select for ready-device settlement",
            )}
          </label>
        ) : null}
        {eligibleCredit ? (
          <label className="pearl-device-choice pearl-financial-choice">
            <input
              type="checkbox"
              aria-label={`${text("اختيار لتسديد دين هذا الجهاز", "Select to collect this device’s debt")} — ${identity}`}
              disabled={selectionDisabled}
              checked={creditSelected}
              onChange={onToggleCredit}
            />{" "}
            {text(
              "اختيار لتسديد دين هذا الجهاز",
              "Select to collect this device’s debt",
            )}
          </label>
        ) : null}
        {aggregateOnly ? (
          <label className="pearl-device-choice pearl-financial-choice">
            <input
              type="checkbox"
              aria-label={`${text("اختيار رصيد حساب الدين فقط (ليس مبلغاً خاصاً بالجهاز)", "Select debt-account balance only (not a device-specific amount)")} — ${identity}`}
              disabled={selectionDisabled}
              checked={aggregateSelected}
              onChange={onToggleAggregate}
            />{" "}
            {text(
              "اختيار رصيد حساب الدين فقط (ليس مبلغاً خاصاً بالجهاز)",
              "Select debt-account balance only (not a device-specific amount)",
            )}
          </label>
        ) : null}
      </div>
    </article>
  );
}

function ReceiptDialog({
  api,
  active,
  followUp,
  visible,
  canExecute,
  onFollowUp,
  onClose,
  onApplied,
  onResultFocus,
}: {
  api: CustomerAccountsApi;
  active: ActiveReceipt | null;
  followUp: MaintenanceReceiptFollowUp | null;
  visible: boolean;
  canExecute: boolean;
  onFollowUp: (value: MaintenanceReceiptFollowUp | null) => void;
  onClose: () => void;
  onApplied: (result: AppliedReceipt) => Promise<void>;
  onResultFocus: () => void;
}) {
  const { text, isRtl } = useWorkspaceLanguage();
  const previewSettlement = api.previewSettlement.useMutation({ retry: false });
  const executeSettlement = api.executeSettlement.useMutation({ retry: false });
  const previewDebt = api.previewDebtPayment.useMutation({ retry: false });
  const executeDebt = api.executeDebtPayment.useMutation({ retry: false });
  // Never enable this query: even mounting, reconnecting, invalidation or window
  // focus must not verify implicitly. Only the explicit Verify button refetches.
  const receiptStatus = api.receiptStatus.useQuery(
    followUp || {
      operation: "settlement",
      requestId: "00000000-0000-4000-8000-000000000000",
      previewRevision: "0".repeat(64),
    },
    {
      enabled: false,
      retry: false,
      refetchOnMount: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchInterval: false,
      staleTime: Infinity,
      gcTime: 0,
    },
  );
  const [method, setMethod] = useState<"cash" | "card" | "credit" | "transfer">(
    "cash",
  );
  const [confirmedNoPhone, setConfirmedNoPhone] = useState(false);
  const [preview, setPreview] = useState<PreviewedReceipt | null>(null);
  const [phase, setPhase] = useState<
    "idle" | "previewing" | "sending" | "verifying"
  >("idle");
  const [message, setMessage] = useState("");
  const [details, setDetails] = useState<MaintenanceCustomerAccountDevice[]>(
    [],
  );
  const [detailsUnavailable, setDetailsUnavailable] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const activeRef = useRef(active);
  const followUpRef = useRef(followUp);
  const busyRef = useRef(false);
  const submittedRef = useRef<string | null>(null);
  const resolvedRef = useRef(false);
  const identityConfirmationRef = useRef(false);
  const statusRef = useRef<HTMLDivElement>(null);
  const warningRef = useRef<HTMLParagraphElement>(null);
  activeRef.current = active;
  followUpRef.current = followUp;
  useEffect(() => {
    if (active) resolvedRef.current = false;
    setPreview(null);
    setMethod("cash");
    setConfirmedNoPhone(false);
    setDetails(active?.devices || []);
    setDetailsUnavailable(Boolean(active?.detailsUnavailable));
    setMessage("");
    setCopied(false);
    submittedRef.current = null;
    identityConfirmationRef.current = false;
  }, [active]);
  useEffect(() => {
    if (!visible) return;
    const target = warningRef.current ?? statusRef.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
  }, [visible, preview, message, followUp]);
  const busy =
    phase !== "idle" ||
    Boolean(
      previewSettlement.isPending ||
      previewDebt.isPending ||
      executeSettlement.isPending ||
      executeDebt.isPending,
    );
  const kind = followUp?.operation || active?.draft.kind;
  const methods =
    kind === "settlement"
      ? (["cash", "card", "credit"] as const)
      : (["cash", "card", "transfer"] as const);
  const methodName = (value: typeof method) =>
    ({
      cash: text("نقدي", "Cash"),
      card: text("بطاقة", "Card"),
      credit: text("آجل / دين لنا", "Credit / receivable"),
      transfer: text("تحويل", "Transfer"),
    })[value];
  const effectLabel = (value: typeof method) =>
    ({
      cash: text("قبض نقدي الآن", "Cash collection now"),
      card: text("قبض بالبطاقة الآن", "Card collection now"),
      transfer: text("قبض بتحويل الآن", "Transfer collection now"),
      credit: text("سيُضاف إلى الدَّين", "To be added to receivable debt"),
    })[value];
  const confirmLabel = (value: typeof method) =>
    ({
      cash: text("تأكيد القبض نقداً", "Confirm cash collection"),
      card: text("تأكيد القبض بالبطاقة", "Confirm card collection"),
      transfer: text("تأكيد القبض بالتحويل", "Confirm transfer collection"),
      credit: text(
        "تسليم آجل وإضافة الدَّين",
        "Deliver on credit and add debt",
      ),
    })[value];
  const uncertainMessage =
    kind === "settlement"
      ? text(
          "نتيجة التسليم غير مؤكدة. تحقّق من الإيصال قبل تسليم الجهاز.",
          "Delivery is unconfirmed. Verify the receipt before handing over the device.",
        )
      : text(
          "نتيجة التحصيل غير مؤكدة. لا تسجّل دفعة ثانية. راجع سجل الإيصالات.",
          "Collection is unconfirmed. Do not record another payment. Review the receipt records.",
        );
  const runPreview = async () => {
    if (!active || !canExecute || busyRef.current || followUpRef.current)
      return;
    if (active.noPhone && !confirmedNoPhone) {
      setMessage(
        text(
          "أكد اختيار هذا الجهاز بلا هاتف قبل المتابعة.",
          "Confirm selection of this device without a phone before continuing.",
        ),
      );
      return;
    }
    busyRef.current = true;
    setPhase("previewing");
    setMessage("");
    const snapshot = active;
    try {
      const result =
        active.draft.kind === "settlement"
          ? await previewSettlement.mutateAsync({
              customerKey: active.account.customerKey,
              selectionMode: active.draft.selectionMode,
              maintenanceIds:
                active.draft.selectionMode === "selected"
                  ? active.readyIds
                  : [],
              paymentMethod: method,
              confirmSelectedRepairWithoutPhone: confirmedNoPhone,
            })
          : await previewDebt.mutateAsync({
              customerKey: active.account.customerKey,
              selectionMode: active.draft.selectionMode,
              paymentMethod: method,
              confirmSelectedRepairWithoutPhone: confirmedNoPhone,
              targets:
                active.draft.selectionMode === "selected"
                  ? [
                      ...active.creditIds.map((maintenanceId) => ({
                        target: "repair" as const,
                        maintenanceId,
                      })),
                      ...active.aggregateDebtIds.map((debtId) => ({
                        target: "debt_account" as const,
                        debtId,
                      })),
                    ]
                  : [],
            });
      if (activeRef.current !== snapshot || followUpRef.current) return;
      identityConfirmationRef.current = confirmedNoPhone;
      setPreview({
        ...snapshot.draft,
        requestId: createMaintenanceCustomerRequestId(),
        previewRevision: result.previewRevision,
        plan: result.plan,
      });
    } catch {
      if (activeRef.current === snapshot)
        setMessage(
          text(
            "تعذر معاينة التحصيل من الخادم. لم يُرسل طلب تنفيذ.",
            "Could not preview collection from the server. No execution was requested.",
          ),
        );
    } finally {
      busyRef.current = false;
      setPhase("idle");
    }
  };
  const execute = async () => {
    if (
      !active ||
      !preview ||
      !canExecute ||
      busyRef.current ||
      followUpRef.current ||
      submittedRef.current === preview.requestId
    )
      return;
    // Synchronous latch closes the same-tick double-click gap. Persist the opaque
    // tuple BEFORE sending so even a lost page can only restore read-only follow-up.
    busyRef.current = true;
    submittedRef.current = preview.requestId;
    const lookup: MaintenanceReceiptFollowUp = {
      operation: preview.kind,
      requestId: preview.requestId,
      previewRevision: preview.previewRevision,
    };
    followUpRef.current = lookup;
    onFollowUp(lookup);
    setPhase("sending");
    setMessage("");
    let result: { receiptId: string; alreadyApplied?: boolean };
    try {
      const input = {
        requestId: preview.requestId,
        previewRevision: preview.previewRevision,
        plan: preview.plan,
        confirmSelectedRepairWithoutPhone: identityConfirmationRef.current,
      };
      result =
        preview.kind === "settlement"
          ? await executeSettlement.mutateAsync(input)
          : await executeDebt.mutateAsync(input);
    } catch (error) {
      if (isMaintenanceCustomerUnknownWriteResult(error)) {
        setMessage(
          text(
            "لم يُحسم تسجيل الإيصال. المتابعة تقرأ النتيجة فقط ولا تعيد التنفيذ.",
            "Receipt recording is not confirmed. Follow-up only reads the outcome and never executes again.",
          ),
        );
      } else {
        // A known rejection is not an uncertain write. Permit a fresh preview,
        // never resubmit the rejected plan or leave payment controls locked.
        followUpRef.current = null;
        onFollowUp(null);
        setPreview(null);
        setMessage(
          text(
            "رُفض الطلب ولم يُسجّل إيصال بهذا الطلب. راجع البيانات والصلاحيات ثم اطلب معاينة جديدة.",
            "The request was refused and no receipt was recorded for it. Review data and permissions, then request a fresh preview.",
          ),
        );
      }
      busyRef.current = false;
      setPhase("idle");
      return;
    }
    // Refresh/printing errors are outside the write catch: they must never turn
    // a confirmed receipt into an uncertain result or enable another execution.
    resolvedRef.current = true;
    await onApplied({
      receiptId: result.receiptId,
      kind: preview.kind,
      count: preview.plan.allocations.length,
      recovered: Boolean(result.alreadyApplied),
      customerKey: active.account.customerKey,
    });
    busyRef.current = false;
    setPhase("idle");
  };
  const verify = async () => {
    const lookup = followUpRef.current;
    if (!lookup || busyRef.current) return;
    busyRef.current = true;
    setPhase("verifying");
    setMessage("");
    try {
      const result = await receiptStatus.refetch();
      if (followUpRef.current?.requestId !== lookup.requestId) return;
      if (result.error || !result.data) throw new Error("unavailable");
      if (result.data.status === "applied") {
        resolvedRef.current = true;
        await onApplied({
          receiptId: result.data.receiptId,
          kind: lookup.operation,
          recovered: true,
          count: preview?.plan.allocations.length,
          customerKey: active?.account.customerKey,
        });
      } else {
        setMessage(
          text(
            "لم تتأكد النتيجة بعد. عدم العثور على إيصال ليس إذناً بإعادة التحصيل أو التسليم. راجع المخوّل بهذا المرجع.",
            "The outcome is still unconfirmed. Not finding a receipt does not authorize another collection or delivery. Ask authorized staff to review this reference.",
          ),
        );
      }
    } catch {
      setMessage(
        text(
          "تعذر قراءة النتيجة. تبقى غير مؤكدة؛ راجع المخوّل مع مرجع المتابعة، ولا تكرر العملية.",
          "Could not read the outcome. It remains unconfirmed; give the follow-up reference to authorized staff and do not repeat the operation.",
        ),
      );
    } finally {
      busyRef.current = false;
      setPhase("idle");
    }
  };
  const reloadDetails = async () => {
    if (!active || detailsLoading) return;
    setDetailsLoading(true);
    try {
      const result = await active.reloadDetails();
      if (result) {
        setDetails((current) => [
          ...current.filter(
            (device) =>
              !result.some(
                (next) => next.maintenanceId === device.maintenanceId,
              ),
          ),
          ...result,
        ]);
        setDetailsUnavailable(false);
      } else setDetailsUnavailable(true);
    } catch {
      setDetailsUnavailable(true);
    } finally {
      setDetailsLoading(false);
    }
  };
  const copyReference = async () => {
    if (!followUp) return;
    try {
      await navigator.clipboard.writeText(followUp.requestId);
      setCopied(true);
    } catch {
      setMessage(
        text(
          "تعذر النسخ التلقائي. حدد مرجع المتابعة وانسخه يدوياً.",
          "Automatic copy is unavailable. Select the follow-up reference and copy it manually.",
        ),
      );
    }
  };
  return (
    <Dialog
      open={visible}
      onOpenChange={(open) => {
        if (!open && !busy && !busyRef.current) onClose();
      }}
    >
      <DialogContent
        className="pearl-maintenance-dialog pearl-receipt-dialog workspace-v7 sm:max-w-lg"
        style={{
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          padding: 0,
          gap: 0,
          maxHeight:
            "calc(100dvh - 32px - env(safe-area-inset-top) - env(safe-area-inset-bottom))",
        }}
        data-milon-page="ExternalMaintenanceTab"
        dir={isRtl ? "rtl" : "ltr"}
        showCloseButton={false}
        aria-busy={busy}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (warningRef.current ?? statusRef.current)?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (resolvedRef.current) onResultFocus();
        }}
        onEscapeKeyDown={(event) => {
          if (busy || busyRef.current) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy || busyRef.current) event.preventDefault();
        }}
        onFocusCapture={(event) => {
          (event.target as HTMLElement).scrollIntoView?.({
            block: "nearest",
            inline: "nearest",
          });
        }}
      >
        <DialogHeader className="shrink-0 border-b border-border px-4 py-3 text-start">
          <DialogTitle>
            {kind === "settlement"
              ? text("مراجعة تسليم الجاهز", "Review ready-device delivery")
              : text("مراجعة تحصيل الدَّين", "Review debt collection")}
          </DialogTitle>
          <DialogDescription>
            {text(
              "راجع المبلغ وطريقة الدفع",
              "Review the amount and payment method",
            )}
          </DialogDescription>
        </DialogHeader>
        <div
          className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-4"
          style={{ scrollPaddingBlock: "12px" }}
        >
          <div
            ref={statusRef}
            tabIndex={-1}
            role="status"
            className="rounded-lg p-1 text-sm leading-6 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
          >
            {active ? (
              <div className="mb-2">
                <strong className="block break-words text-base">
                  {active.account.displayName}
                </strong>
                <ServiceProfileCode account={active.account} />
                {active.account.displayPhone ? (
                  <bdi dir="ltr">{active.account.displayPhone}</bdi>
                ) : null}
                <p>
                  {text("نطاق العملية", "Operation scope")}:{" "}
                  {active.draft.selectionMode === "selected"
                    ? text("المحدد فقط", "Selected only")
                    : text(
                        "جميع المتبقي — يحدده الخادم",
                        "All remaining — server-derived",
                      )}
                </p>
              </div>
            ) : null}
            {followUp ? (
              <div className="rounded-lg border border-border bg-muted p-3">
                <p ref={warningRef} tabIndex={-1} role="status" className="font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                  {phase === "sending"
                    ? text(
                        "جاري التأكيد… لا تكرر العملية.",
                        "Confirming… Do not repeat the operation.",
                      )
                    : uncertainMessage}
                </p>
                <label
                  className="mt-2 block"
                  htmlFor="maintenance-receipt-follow-up"
                >
                  {text("مرجع المتابعة", "Follow-up reference")}
                </label>
                {message ? <p role="alert" className="my-1 text-sm">{message}</p> : null}
                <textarea rows={2}
                  id="maintenance-receipt-follow-up"
                  readOnly
                  dir="ltr"
                  value={followUp.requestId}
                  className="mt-1 block min-h-16 w-full resize-none break-all rounded-md border bg-background p-2 font-mono text-sm leading-6"
                  onFocus={(event) => event.currentTarget.select()}
                />
                <Button
                  variant="outline"
                  className="mt-2 min-h-11 whitespace-normal"
                  onClick={() => void copyReference()}
                >
                  {copied
                    ? text("تم نسخ المرجع", "Reference copied")
                    : text("نسخ مرجع المتابعة", "Copy follow-up reference")}
                </Button>
                <p className="mt-2">
                  {text(
                    "يمكنك إغلاق النافذة والعودة للمتابعة. لا يُرسل طلب تنفيذ جديد.",
                    "You can close this window and return to follow up. No new execution request is sent.",
                  )}
                </p>
              </div>
            ) : null}
            {message && !followUp ? (
              <p
                role="alert"
                className="mt-2 rounded-lg border border-border bg-muted p-3"
              >
                {message}
              </p>
            ) : null}
          </div>
          {active ? (
            <p className="text-sm leading-6 text-muted-foreground">
              {kind === "settlement"
                ? text(
                    "تسوية وتسليم أجهزة جاهزة؛ لا تشمل ديون الأجهزة المسلّمة.",
                    "Settle and deliver ready devices; delivered-device debts are not included.",
                  )
                : text(
                    "تحصيل دين أجهزة مسلّمة؛ لا يسلّم أجهزة جاهزة.",
                    "Collect delivered-device debt; this does not deliver ready devices.",
                  )}
            </p>
          ) : null}
          {!preview && active && !followUp ? (
            <div className="space-y-3">
              <Label htmlFor="maintenance-customer-payment-method">
                {text("طريقة الدفع", "Payment method")}
              </Label>
              <Select
                value={method}
                disabled={busy || !canExecute}
                onValueChange={(value) => setMethod(value as typeof method)}
              >
                <SelectTrigger
                  id="maintenance-customer-payment-method"
                  className="h-12"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {methods.map((value) => (
                    <SelectItem key={value} value={value}>
                      {methodName(value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {active.noPhone ? (
                <label className="flex min-h-11 gap-2 rounded-xl bg-muted p-3 text-sm leading-6">
                  <input
                    type="checkbox"
                    checked={confirmedNoPhone}
                    disabled={busy || !canExecute}
                    onChange={(event) =>
                      setConfirmedNoPhone(event.target.checked)
                    }
                  />
                  {text(
                    "أؤكد أن هذا جهاز محدد بلا هاتف ولا يتم دمجه باسم الزبون.",
                    "I confirm this is a specific device without a phone and is not merged by customer name.",
                  )}
                </label>
              ) : null}
            </div>
          ) : null}
          {preview ? (
            <>
              <ReceiptPlanReview
                plan={preview.plan}
                devices={details}
                detailsUnavailable={detailsUnavailable}
                detailsLoading={detailsLoading}
                onReloadDetails={() => void reloadDetails()}
              />
              <ReviewNotice reasons={preview.plan.review.reasons} />
            </>
          ) : null}
          {!canExecute && !followUp ? (
            <p role="alert" className="text-sm">
              {text(
                "لا تملك صلاحية تنفيذ هذه العملية.",
                "You do not have permission to execute this operation.",
              )}
            </p>
          ) : null}
        </div>
        <footer
          className="shrink-0 space-y-3 border-t border-border bg-background p-4"
          style={{
            paddingBottom: "max(16px, env(safe-area-inset-bottom))",
            maxHeight: "45dvh",
            overflowY: "auto",
          }}
        >
          {preview ? (
            <div className="min-w-0">
              <p className="text-sm font-semibold">
                {followUp
                  ? text(
                      "مبلغ الخطة الأصلية — ليس إثبات قبض أو تسليم",
                      "Original plan amount — not proof of collection or delivery",
                    )
                  : effectLabel(preview.plan.paymentMethod)}
              </p>
              <strong className="block max-w-full overflow-x-auto text-xl">
                <ServerMoney value={preview.plan.totalIqd} />
              </strong>
              <p className="text-sm text-muted-foreground">
                {text("طريقة الدفع", "Payment method")}:{" "}
                {methodName(preview.plan.paymentMethod)}
              </p>
            </div>
          ) : null}
          <div className="receipt-review-actions">
            <Button variant="outline" disabled={busy} onClick={onClose}>
              {followUp
                ? text("إغلاق مع حفظ المتابعة", "Close and keep follow-up")
                : text("إلغاء", "Cancel")}
            </Button>
            {followUp ? (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void verify()}
              >
                {phase === "verifying"
                  ? text("جاري قراءة النتيجة…", "Reading outcome…")
                  : text("تحقق من نتيجة الإيصال", "Check receipt outcome")}
              </Button>
            ) : preview ? (
              <>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setPreview(null);
                    setMessage("");
                  }}
                >
                  {text("تعديل المعاينة", "Edit preview")}
                </Button>
                <Button
                  disabled={busy || !canExecute}
                  onClick={() => void execute()}
                >
                  {phase === "sending"
                    ? text("جاري التأكيد…", "Confirming…")
                    : confirmLabel(preview.plan.paymentMethod)}
                </Button>
              </>
            ) : active ? (
              <Button
                variant="outline"
                disabled={
                  busy || !canExecute || (active.noPhone && !confirmedNoPhone)
                }
                onClick={() => void runPreview()}
              >
                {phase === "previewing"
                  ? text("جاري المعاينة…", "Loading preview…")
                  : text("معاينة من الخادم", "Preview from server")}
              </Button>
            ) : null}
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

function ServiceProfileCode({
  account,
}: {
  account: MaintenanceCustomerAccountGroupSummary;
}) {
  const { locale, text } = useWorkspaceLanguage();
  if (account.customerKey.kind !== "profile") return null;
  return (
    <span className="block break-all text-sm font-semibold">
      {locale === "ckb"
        ? "پەڕگەی کڕیار"
        : text("ملف الزبون", "Customer profile")}
      {" · "}
      <bdi dir="ltr">
        {account.profileCode || account.customerKey.customerProfileId}
      </bdi>
    </span>
  );
}
