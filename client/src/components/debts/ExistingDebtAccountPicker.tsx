import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { useEffect, useMemo, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePermissions } from "@/hooks/usePermissions";
import {
  debtAccountMatchesIdentity,
  normalizeDebtCustomerName,
  normalizeDebtCustomerPhone,
} from "@/lib/debtAccountIdentity";
import { trpc } from "@/lib/trpc";

export type ExistingDebtAccount = {
  id: string;
  customerName: string;
  customerPhone: string | null;
  currency: "IQD" | "USD";
  direction: "receivable" | "payable";
  remainingAmount: string | number;
  status: string;
  customerProfileId?: string | null;
  publicCode?: string | null;
};

type ExistingDebtAccountPickerProps = {
  /** Empty means the caller will create a new account. */
  value: string;
  onChange: (id: string, account?: ExistingDebtAccount) => void;
  direction: "receivable" | "payable";
  currency: "IQD" | "USD";
  disabled?: boolean;
  /** Explicit debt movements only; other consumers remain legacy-owned. */
  scope?: "manual-adjustment";
  /** Optional identity to constrain candidates (required for immutable targets). */
  customerName?: string;
  customerPhone?: string;
  emptyOptionLabel?: string;
  emptyOptionHint?: string;
  /** False means an existing selection cannot safely be submitted right now. */
  onValidityChange?: (isValid: boolean) => void;
};


function formatRemaining(account: ExistingDebtAccount): string {
  const amount = Number(account.remainingAmount);
  if (!Number.isFinite(amount)) return "—";
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: account.currency === "USD" ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

/**
 * Lets a permitted user explicitly attach a new financial event to one existing
 * debt account. It never infers a choice from a name search: an empty value is
 * always "create a new account".
 */
export function ExistingDebtAccountPicker({
  value,
  onChange,
  direction,
  currency,
  disabled = false,
  scope: pickerScope,
  customerName,
  customerPhone,
  emptyOptionLabel,
  emptyOptionHint,
  onValidityChange,
}: ExistingDebtAccountPickerProps) {
  const { canView, canManage } = usePermissions();
  const { text, isRtl, locale } = useWorkspaceLanguage();
  // New copy stays local to this picker; the shared legacy dictionary is untouched.
  const manualText = (arabic: string, english: string, sorani: string) =>
    locale === "ckb" ? sorani : text(arabic, english);
  const directionLabel = direction === "receivable" ? text("دين لنا", "Owed to us") : text("دين علينا", "Owed by us");
  const optionLabel = emptyOptionLabel ?? text("تحديد الحساب حسب هاتف الزبون", "Determine account by customer phone");
  const optionHint = emptyOptionHint ?? text("من دون اختيار صريح: إذا كان للهاتف حساب واحد متوافق يُضاف إليه الدين؛ وإلا يُفتح حساب جديد. لا يدمج الاسم وحده أي حساب.", "Without explicit selection: if the phone has one compatible account, the debt is added to it; otherwise a new account is opened. A name alone never merges accounts.");
  const manualAdjustment = pickerScope === "manual-adjustment";
  const canViewDebts = canView("debts") && (!manualAdjustment || canManage("debts"));
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedAccount, setSelectedAccount] =
    useState<ExistingDebtAccount | null>(null);
  const [selectionError, setSelectionError] = useState("");
  const scope = `${pickerScope || "legacy"}:${direction}:${currency}`;
  const previousScope = useRef(scope);
  const hasSearch = Boolean(debouncedSearch.trim());
  const searchPending = manualAdjustment && search.trim() !== debouncedSearch;
  const pageKey = `${scope}:${debouncedSearch}`;
  const [page, setPage] = useState({ key: pageKey, offset: 0 });
  const offset = page.key === pageKey ? page.offset : 0;

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearch(search.trim()),
      250
    );
    return () => window.clearTimeout(timer);
  }, [search]);

  const query = trpc.debts.accountOptions.useQuery(
    {
      ...(hasSearch ? { search: debouncedSearch } : {}),
      direction,
      currency,
      ...(manualAdjustment ? { scope: pickerScope } : {}),
      ...(manualAdjustment && hasSearch && offset > 0 ? { offset } : {}),
    },
    { enabled: canViewDebts && hasSearch && !searchPending }
  );

  useEffect(() => {
    if (previousScope.current === scope) return;
    previousScope.current = scope;
    setSelectedAccount(null);
    setSelectionError("");
    if (manualAdjustment) setPage({ key: pageKey, offset: 0 });
    // Never retain an ID or a balance from the previous direction/currency.
    if (value) onChange("");
  }, [manualAdjustment, onChange, pageKey, scope, value]);

  useEffect(() => {
    if (!value) {
      setSelectedAccount(null);
      setSelectionError("");
    }
  }, [value]);

  const identityWasProvided = Boolean(
    normalizeDebtCustomerName(customerName) ||
    normalizeDebtCustomerPhone(customerPhone)
  );
  // The database enum columns reach tRPC as strings; input filtering and this
  // guard establish the narrower UI contract before an account is selectable.
  const responseAccounts = query.data as unknown as
    ExistingDebtAccount[] | undefined;
  const manualResultsBlocked = manualAdjustment && (!hasSearch || searchPending);
  const accounts = useMemo(
    () =>
      (manualResultsBlocked ? [] : responseAccounts || []).filter(
        account =>
          account.direction === direction &&
          account.currency === currency &&
          // An unlabelled profile is not safe to choose among homonyms.
          (!account.customerProfileId || (manualAdjustment && Boolean(account.publicCode?.trim()))) &&
          (!identityWasProvided ||
            debtAccountMatchesIdentity(account, {
              customerName,
              customerPhone,
            }))
      ),
    [
      currency,
      customerName,
      customerPhone,
      direction,
      identityWasProvided,
      manualAdjustment,
      manualResultsBlocked,
      responseAccounts,
    ]
  );

  // A controlled selection can be rehydrated from a current, scoped response,
  // but it is never written back automatically and therefore never auto-selects
  // an account from a name search.
  const selectedInCurrentScope =
    selectedAccount?.direction === direction &&
    selectedAccount.currency === currency &&
    (!selectedAccount.customerProfileId || (manualAdjustment && Boolean(selectedAccount.publicCode?.trim())))
      ? selectedAccount
      : null;
  const resolvedSelected =
    selectedInCurrentScope?.id === value
      ? selectedInCurrentScope
      : accounts.find(account => account.id === value) || null;
  const existingSelectionBlocked =
    Boolean(value) &&
    (manualResultsBlocked || !canViewDebts || query.isLoading || query.isFetching || query.isError || !resolvedSelected);
  const valid = !selectionError && !existingSelectionBlocked;

  useEffect(() => {
    onValidityChange?.(valid);
  }, [onValidityChange, valid]);

  // Do not even render customer debt information for a caller without debt view
  // permission. The query above is disabled under the same authorization gate.
  if (!canViewDebts) return null;

  const selectOptions =
    resolvedSelected &&
    !accounts.some(account => account.id === resolvedSelected.id)
      ? [resolvedSelected, ...accounts]
      : accounts;

  const clearManualSelection = () => {
    setSelectedAccount(null);
    setSelectionError("");
    if (value) onChange("");
  };
  const changePage = (nextOffset: number) => {
    clearManualSelection();
    setPage({ key: pageKey, offset: nextOffset });
  };
  const choose = (id: string) => {
    if (!id) {
      setSelectedAccount(null);
      setSelectionError("");
      onChange("");
      return;
    }
    if (disabled || manualResultsBlocked || query.isLoading || query.isFetching || query.isError) {
      setSelectionError(
        text("تعذر التحقق من الحساب القديم الآن؛ اختر إنشاء حساب جديد أو أعد المحاولة.", "The existing account cannot be verified now; choose a new account or retry.")
      );
      return;
    }
    const account = selectOptions.find(item => item.id === id);
    if (!account) {
      setSelectionError(text("الحساب المحدد غير متاح ضمن نتائج البحث الحالية.", "The selected account is unavailable in the current search results."));
      return;
    }
    if (
      identityWasProvided &&
      !debtAccountMatchesIdentity(account, { customerName, customerPhone })
    ) {
      setSelectionError(
        text("هذا الحساب لا يطابق اسم أو هاتف الزبون المحدد؛ لا يمكن ربط العملية بزبون مختلف.", "This account does not match the specified customer name or phone; this event cannot be linked to another customer.")
      );
      return;
    }
    setSelectedAccount(account);
    setSelectionError("");
    onChange(account.id, account);
  };

  return (
    <section
      className="pearl-08-account-picker space-y-2"
      aria-labelledby="existing-debt-account-label"
      dir={isRtl ? "rtl" : "ltr"}
    >
      <Label
        id="existing-debt-account-label"
        htmlFor="existing-debt-account-search"
        className="font-bold"
      >
        {text("حساب دين سابق —", "Existing debt account —")} {directionLabel} · {currency}
      </Label>
      <Input
        id="existing-debt-account-search"
        value={search}
        disabled={disabled}
        onChange={event => {
          if (manualAdjustment) {
            clearManualSelection();
            setPage({ key: pageKey, offset: 0 });
          }
          setSearch(event.target.value);
        }}
        autoComplete="off"
        maxLength={100}
        placeholder={manualAdjustment
          ? manualText("ابحث بالاسم أو الهاتف أو رمز C- أو الطرف A- أو معرّف الدين", "Search by name, phone, C- profile, A- party or debt ID", "بە ناو، تەلەفۆن، کۆدی C-، لایەنی A- یان ناسنامەی قەرز بگەڕێ")
          : text("ابحث باسم الزبون أو هاتفه", "Search by customer name or phone")}
        aria-describedby="existing-debt-account-help"
        className="h-11"
      />
      <label className="sr-only" htmlFor="existing-debt-account-select">
        {text("اختر حساب دين سابق", "Choose an existing debt account")}
      </label>
      <select
        id="existing-debt-account-select"
        value={value}
        disabled={disabled || (manualAdjustment && (manualResultsBlocked || query.isLoading || query.isFetching || query.isError))}
        onChange={event => choose(event.target.value)}
        aria-invalid={!valid || undefined}
        aria-describedby="existing-debt-account-help existing-debt-account-error"
        className="border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 h-11 w-full rounded-md border bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50"
      >
        <option value="">{optionLabel}</option>
        {selectOptions.map(account => (
          <option key={account.id} value={account.id}>
            {account.customerName}{" "}
            {account.customerPhone ? `· ${account.customerPhone}` : ""} ·{" "}
            {manualAdjustment
              ? account.customerProfileId
                ? `${text("رمز الملف:", "Profile code:")} ${account.publicCode} · `
                : `${text("حساب قديم — بلا ملف", "Legacy account — no profile")} · `
              : ""}
            {account.id} · {text("الرصيد", "Balance")} {formatRemaining(account)} {account.currency}
          </option>
        ))}
      </select>
      {manualAdjustment && hasSearch && !searchPending ? (
        <nav aria-label={manualText("صفحات حسابات الدين", "Debt account pages", "پەڕەکانی هەژماری قەرز")} className="flex items-center justify-between gap-2" data-testid="existing-debt-account-pagination">
          <button type="button" className="rounded-md border px-3 py-2 text-sm disabled:opacity-50"
            disabled={disabled || query.isLoading || query.isFetching || offset === 0}
            onClick={() => changePage(Math.max(0, offset - 50))}>
            {text("السابق", "Previous")}
          </button>
          <span className="text-xs tabular-nums" aria-live="polite">
            {text("الصفحة", "Page")} {offset / 50 + 1}
          </span>
          <button type="button" className="rounded-md border px-3 py-2 text-sm disabled:opacity-50"
            disabled={disabled || query.isLoading || query.isFetching || query.isError || responseAccounts?.length !== 50 || offset >= 100_000}
            onClick={() => changePage(offset + 50)}>
            {text("التالي", "Next")}
          </button>
        </nav>
      ) : null}
      <p
        id="existing-debt-account-help"
        className="text-xs leading-5 text-muted-foreground"
      >
        {!hasSearch
          ? optionHint
          : searchPending || query.isLoading || query.isFetching
            ? text("جارٍ البحث عن الحسابات المطابقة… لا يمكن اختيار حساب قديم قبل اكتمال التحقق.", "Searching for matching accounts… An existing account cannot be selected until verification completes.")
            : query.isError
              ? text("تعذر تحميل الحسابات القديمة. أعد البحث قبل اختيار حساب سابق.", "Existing accounts could not load. Search again before choosing one.")
              : accounts.length === 0
                ? manualAdjustment
                  ? manualText("لا يوجد حساب مطابق في هذه الصفحة. لتسجيل أول دين، افتح نافذة تسجيل الدين واختر ملف الزبون؛ هذه النافذة تضيف إلى حساب سابق فقط. يبقى الحساب القديم بلا ملف متاحاً عند مطابقته للبحث.", "No account matches on this page. To record the first debt, open the Record debt dialog and choose the customer profile; this dialog only adds to an existing account. Matching legacy accounts without a profile remain available.", "لە ئەم پەڕەیە هەژماری گونجاو نییە. بۆ تۆمارکردنی یەکەم قەرز، پەنجەرەی تۆمارکردنی قەرز بکەرەوە و پرۆفایلی کڕیار هەڵبژێرە؛ ئەم پەنجەرەیە تەنها زیاد دەکات بۆ هەژمارێکی پێشوو. هەژمارە کۆنەکانی بێ پرۆفایل لە گەڕاندا بەردەستن.")
                  : text("لا يوجد حساب قديم مطابق للبحث والاتجاه والعملة المحددة.", "No existing account matches the search, direction and currency.")
                : text("الاختيار صريح فقط؛ لا يُربط الحساب تلقائياً من الاسم.", "Selection must be explicit; a name never automatically links an account.")}
      </p>
      {resolvedSelected && !existingSelectionBlocked ? (
        <p
          className="rounded-lg bg-muted px-3 py-2 text-xs text-foreground"
          data-testid="existing-debt-account-summary"
        >
          {text("الحساب المختار:", "Selected account:")} <b>{resolvedSelected.customerName}</b>
          {manualAdjustment ? (
            <span> · {resolvedSelected.customerProfileId
              ? <>{text("رمز الملف:", "Profile code:")} <bdi dir="ltr">{resolvedSelected.publicCode}</bdi></>
              : text("حساب قديم — بلا ملف", "Legacy account — no profile")}</span>
          ) : null}
          {resolvedSelected.customerPhone ? (
            <bdi dir="ltr"> · {resolvedSelected.customerPhone}</bdi>
          ) : null}
          <span className="tabular-nums">
            {" "}
            · {text("الرصيد", "Balance")} {formatRemaining(resolvedSelected)}{" "}
            {resolvedSelected.currency}
          </span>
        </p>
      ) : null}
      {selectionError || (value && existingSelectionBlocked) ? (
        <p
          id="existing-debt-account-error"
          role="alert"
          className="text-xs leading-5 text-destructive"
        >
          {selectionError ||
            text("الحساب القديم المختار غير متحقق حالياً؛ اختر إنشاء حساب جديد أو انتظر اكتمال التحقق.", "The selected existing account is not verified; choose a new account or wait for verification.")}
        </p>
      ) : null}
    </section>
  );
}
