import * as React from "react";
/** POS-local presentation of the existing debt selector; scoped query, identity checks and explicit-selection semantics are preserved. */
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
};

type ExistingDebtAccountPickerProps = {
  /** Empty means the caller will create a new account. */
  value: string;
  onChange: (id: string, account?: ExistingDebtAccount) => void;
  direction: "receivable" | "payable";
  currency: "IQD" | "USD";
  disabled?: boolean;
  /** Optional identity to constrain candidates (required for immutable targets). */
  customerName?: string;
  customerPhone?: string;
  emptyOptionLabel?: string;
  emptyOptionHint?: string;
  /** False means an existing selection cannot safely be submitted right now. */
  onValidityChange?: (isValid: boolean) => void;
};


export function formatRemaining(account: ExistingDebtAccount): string {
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
export function PosDebtAccountPicker({
  value,
  onChange,
  direction,
  currency,
  disabled = false,
  customerName,
  customerPhone,
  emptyOptionLabel,
  emptyOptionHint,
  onValidityChange,
}: ExistingDebtAccountPickerProps) {
  const { text, isRtl } = useWorkspaceLanguage();
  const { canView } = usePermissions();
  const directionLabel = direction === "receivable" ? text("دين لنا", "Owed to us") : text("دين علينا", "Owed by us");
  const optionLabel = emptyOptionLabel ?? text("تحديد الحساب حسب هاتف الزبون", "Determine account by customer phone");
  const optionHint = emptyOptionHint ?? text("من دون اختيار صريح: إذا كان للهاتف حساب واحد متوافق يُضاف إليه الدين؛ وإلا يُفتح حساب جديد. لا يدمج الاسم وحده أي حساب.", "Without explicit selection: if the phone has one compatible account, the debt is added to it; otherwise a new account is opened. A name alone never merges accounts.");
  const canViewDebts = canView("debts");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedAccount, setSelectedAccount] =
    useState<ExistingDebtAccount | null>(null);
  const [selectionError, setSelectionError] = useState("");
  const previousScope = useRef(`${direction}:${currency}`);
  const scope = `${direction}:${currency}`;
  const hasSearch = Boolean(debouncedSearch.trim());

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
    },
    { enabled: canViewDebts && hasSearch }
  );

  useEffect(() => {
    if (previousScope.current === scope) return;
    previousScope.current = scope;
    setSelectedAccount(null);
    setSelectionError("");
    // Never retain an ID or a balance from the previous direction/currency.
    if (value) onChange("");
  }, [onChange, scope, value]);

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
  const accounts = useMemo(
    () =>
      (responseAccounts || []).filter(
        account =>
          account.direction === direction &&
          account.currency === currency &&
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
      responseAccounts,
    ]
  );

  // A controlled selection can be rehydrated from a current, scoped response,
  // but it is never written back automatically and therefore never auto-selects
  // an account from a name search.
  const selectedInCurrentScope =
    selectedAccount?.direction === direction &&
    selectedAccount.currency === currency
      ? selectedAccount
      : null;
  const resolvedSelected =
    selectedInCurrentScope?.id === value
      ? selectedInCurrentScope
      : accounts.find(account => account.id === value) || null;
  const existingSelectionBlocked =
    Boolean(value) &&
    (query.isLoading || query.isFetching || query.isError || !resolvedSelected);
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

  const choose = (id: string) => {
    if (!id) {
      setSelectedAccount(null);
      setSelectionError("");
      onChange("");
      return;
    }
    if (query.isLoading || query.isFetching || query.isError) {
      setSelectionError(
        text("تعذر التحقق من الحساب القديم الآن؛ اختر إنشاء حساب جديد أو أعد المحاولة.", "The previous account cannot be verified now. Clear the selection or retry.")
      );
      return;
    }
    const account = selectOptions.find(item => item.id === id);
    if (!account) {
      setSelectionError(text("الحساب المحدد غير متاح ضمن نتائج البحث الحالية.", "The selected account is not available in the current results."));
      return;
    }
    if (
      identityWasProvided &&
      !debtAccountMatchesIdentity(account, { customerName, customerPhone })
    ) {
      setSelectionError(
        text("هذا الحساب لا يطابق اسم أو هاتف الزبون المحدد؛ لا يمكن ربط العملية بزبون مختلف.", "This account does not match the selected customer\u2019s name or phone. You cannot link a different customer.")
      );
      return;
    }
    setSelectedAccount(account);
    setSelectionError("");
    onChange(account.id, account);
  };

  return (
    <section
      className="pearl-03-account-picker milon-v8-panel space-y-2"
      aria-labelledby="existing-debt-account-label"
      dir={isRtl ? "rtl" : "ltr"}
    >
      <Label
        id="existing-debt-account-label"
        htmlFor="existing-debt-account-search"
        className="font-bold"
      >
        {text("حساب دين سابق", "Existing debt account")} — {directionLabel} · {currency}
      </Label>
      <Input
        id="existing-debt-account-search" dir="auto"
        value={search}
        disabled={disabled}
        onChange={event => setSearch(event.target.value)}
        autoComplete="off"
        maxLength={100}
        placeholder={text("ابحث باسم الزبون أو هاتفه", "Search customer name or phone")}
        aria-describedby="existing-debt-account-help"
        className="h-11"
      />
      <label className="sr-only" htmlFor="existing-debt-account-select">
        {text("اختر حساب دين سابق", "Select an existing debt account")}
      </label>
      <select
        id="existing-debt-account-select"
        value={value}
        disabled={disabled}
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
            {account.id} · {text("الرصيد", "Balance")} {formatRemaining(account)} {account.currency}
          </option>
        ))}
      </select>
      <p
        id="existing-debt-account-help"
        className="text-base leading-6 text-muted-foreground"
      >
        {!hasSearch
          ? optionHint
          : query.isLoading || query.isFetching
            ? text("جارٍ البحث عن الحسابات المطابقة… لا يمكن اختيار حساب قديم قبل اكتمال التحقق.", "Searching matching accounts\u2026 wait for verification before selecting an account.")
            : query.isError
              ? text("تعذر تحميل الحسابات القديمة. أعد البحث قبل اختيار حساب سابق.", "Could not load existing accounts. Search again before selecting an account.")
              : accounts.length === 0
                ? text("لا يوجد حساب قديم مطابق للبحث والاتجاه والعملة المحددة.", "No existing account matches this search, direction and currency.")
                : text("الاختيار صريح فقط؛ لا يُربط الحساب تلقائياً من الاسم.", "Selection must be explicit; a name search does not link an account.")}
      </p>
      {resolvedSelected && !existingSelectionBlocked ? (
        <p
          className="rounded-lg bg-muted px-3 py-2 text-base text-foreground"
          data-testid="existing-debt-account-summary"
        >
          {text("الحساب المختار:", "Selected account:")} <b dir="auto">{resolvedSelected.customerName}</b>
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
          className="text-base leading-6 text-destructive"
        >
          {selectionError ||
            text("الحساب القديم المختار غير متحقق حالياً؛ اختر إنشاء حساب جديد أو انتظر اكتمال التحقق.", "The selected account is not currently verified. Clear the selection or wait for verification.")}
        </p>
      ) : null}
    </section>
  );
}
