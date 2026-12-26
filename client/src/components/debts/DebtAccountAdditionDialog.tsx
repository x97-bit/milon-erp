import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Plus, WalletCards } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { ExistingDebtAccountPicker } from "@/components/debts/ExistingDebtAccountPicker";
import { usePermissions } from "@/hooks/usePermissions";
import { trpc } from "@/lib/trpc";
import { parseDebtAccountAmount } from "@/lib/debtAccountForm";
import { businessDate } from "@shared/businessDate";
import { isCanonicalFinancialDate } from "@shared/financialStatementCalculations";
import {
  normalizeDebtDirection,
  type DebtDirection,
} from "@shared/debtDirection";
import { toast } from "sonner";

export type DebtAccountSummary = {
  id: string;
  customerName: string;
  customerPhone: string | null;
  customerProfileId?: string | null;
  publicCode?: string | null;
  direction: string;
  currency: string;
  remainingAmount: string | number;
  status: string;
};
type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialAccount?: DebtAccountSummary | null;
  initialDirection?: DebtDirection;
  initialCurrency?: "IQD" | "USD";
  initialMovement?: {
    amount: string;
    description: string;
    notes: string;
  } | null;
  onSaved?: () => void | Promise<void>;
};

export function DebtAccountAdditionDialog({
  open,
  onOpenChange,
  initialAccount,
  initialDirection = "receivable",
  initialCurrency = "IQD",
  initialMovement,
  onSaved,
}: Props) {
  const { canView, canManage } = usePermissions();
  const { text, isRtl } = useWorkspaceLanguage();
  const allowed = canView("debts") && canManage("debts");
  const utils = trpc.useUtils();
  const mutation = trpc.debts.addTransaction.useMutation();
  const [account, setAccount] = useState<DebtAccountSummary | null>(
    initialAccount || null
  );
  const [direction, setDirection] = useState<DebtDirection>(initialDirection);
  const [currency, setCurrency] = useState<"IQD" | "USD">(
    initialAccount ? initialAccount.currency === "USD" ? "USD" : "IQD" : initialCurrency
  );
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(businessDate);
  const [notes, setNotes] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const [selectionValid, setSelectionValid] = useState(true);
  const lock = useRef(false);

  useEffect(() => {
    if (!open) return;
    setAccount(initialAccount || null);
    setDirection(
      initialAccount
        ? normalizeDebtDirection(initialAccount.direction)
        : initialDirection
    );
    setCurrency(initialAccount ? initialAccount.currency === "USD" ? "USD" : "IQD" : initialCurrency);
    setAmount(initialMovement?.amount || "");
    setDescription(initialMovement?.description || "");
    setNotes(initialMovement?.notes || "");
    setDate(businessDate());
    setRequestId(crypto.randomUUID());
    setError("");
  }, [open, initialAccount?.id, initialAccount?.customerProfileId, initialAccount?.currency, initialAccount?.direction, initialDirection, initialCurrency]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!allowed || lock.current || mutation.isPending) return;
    const value = parseDebtAccountAmount(amount);
    if (!account) {
      setError(text("اختر حساب الزبون السابق أولاً.", "Choose the existing customer account first."));
      return;
    }
    if (!initialAccount && !selectionValid) {
      setError(text("تعذر التحقق من الحساب المختار. أعد البحث قبل حفظ الحركة.", "The selected account could not be verified. Search again before saving the movement."));
      return;
    }
    if (value === null) {
      setError(
        text("أدخل مبلغاً أكبر من صفر، بحد أقصى منزلتين عشريتين ودون رموز أو فواصل تجميع.", "Enter a positive amount, up to two decimal places, without symbols or thousands separators.")
      );
      return;
    }
    if (!isCanonicalFinancialDate(date)) {
      setError(text("اختر تاريخاً صحيحاً للحركة.", "Choose a valid movement date."));
      return;
    }
    if (!description.trim()) {
      setError(text("اكتب سبب الدين أو تفاصيل البضاعة لتظهر بوضوح في كشف الحساب.", "Describe the debt or goods so the statement is clear."));
      return;
    }
    lock.current = true;
    setError("");
    try {
      await mutation.mutateAsync({
        debtId: account.id,
        customerProfileId: account.customerProfileId || undefined,
        amount: value,
        description: description.trim(),
        transactionDate: date,
        notes: notes.trim() || undefined,
        requestId,
      });
      toast.success(
        text("تم حفظ الحركة على الحساب نفسه دون إنشاء دين منفصل أو تسجيل تحصيل.", "Movement saved to the same account without creating a separate debt or recording collection.")
      );
      onOpenChange(false);
      try {
        await utils.debts.invalidate();
        await utils.accounting?.statements?.invalidate?.();
        await onSaved?.();
      } catch {
        toast.warning(
          text("تم حفظ الحركة، لكن تعذر تحديث العرض. حدّث الصفحة ولا تضفها مرة ثانية.", "Movement saved, but the display could not refresh. Refresh the page; do not add it again.")
        );
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : text("تعذر الحفظ. بيانات الحركة محفوظة؛ أعد المحاولة من النافذة نفسها.", "Unable to save. Your entered fields remain; retry from this dialog.")
      );
    } finally {
      lock.current = false;
    }
  };

  if (!allowed) return null;
  const accountMoney = account
    ? new Intl.NumberFormat("en-US", {
        minimumFractionDigits: account.currency === "USD" ? 2 : 0,
        maximumFractionDigits: 2,
      }).format(Number(account.remainingAmount))
    : "";
  return (
    <Dialog
      open={open}
      onOpenChange={value => {
        if (!mutation.isPending && !lock.current) onOpenChange(value);
      }}
    >
      <DialogContent
        dir={isRtl ? "rtl" : "ltr"}
        className="pearl-08-dialog pearl-08-addition max-w-2xl max-h-[92dvh] overflow-y-auto text-[var(--milon-ink)]"
        data-milon-page="Debts"
        aria-describedby="debt-account-add-description"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <WalletCards className="h-5 w-5 text-primary" />
            {text("إضافة دين إلى حساب سابق", "Add debt to an existing account")}
          </DialogTitle>
          <DialogDescription
            id="debt-account-add-description"
            className="text-start leading-6"
          >
            {text("تُضاف الحركة إلى رصيد الحساب نفسه، وتبقى الزيادات والدفعات السابقة محفوظة. لا تُجمع العملات أو ديون لنا وعلينا معاً.", "The movement is added to the same account, preserving previous additions and payments. Currencies and opposite debt directions are never combined.")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="milon-v8-dialog-body min-w-0 space-y-5" aria-busy={mutation.isPending} aria-describedby={error ? "debt-account-add-error" : undefined}>
          {!initialAccount && (
            <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="account-add-direction">{text("نوع الحساب", "Account direction")}</Label>
                <Select
                  value={direction}
                  disabled={mutation.isPending}
                  onValueChange={value => {
                    setDirection(value as DebtDirection);
                    setAccount(null);
                  }}
                >
                  <SelectTrigger id="account-add-direction">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="receivable">{text("دين لنا", "Owed to us")}</SelectItem>
                    <SelectItem value="payable">{text("دين علينا", "Owed by us")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="account-add-currency">{text("عملة الحساب", "Account currency")}</Label>
                <Select
                  value={currency}
                  disabled={mutation.isPending}
                  onValueChange={value => {
                    setCurrency(value as "IQD" | "USD");
                    setAccount(null);
                  }}
                >
                  <SelectTrigger id="account-add-currency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="IQD">{text("دينار IQD", "Iraqi dinar IQD")}</SelectItem>
                    <SelectItem value="USD">{text("دولار USD", "US dollar USD")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          {!initialAccount && (
            <ExistingDebtAccountPicker
              value={account?.id || ""}
              onChange={(_id, selected) => setAccount(selected || null)}
              direction={direction}
              currency={currency}
              scope="manual-adjustment"
              disabled={mutation.isPending}
              onValidityChange={setSelectionValid}
              emptyOptionLabel={text("اختر حساباً سابقاً", "Choose an existing account")}
              emptyOptionHint={text("ابحث بالاسم أو الهاتف أو رمز الملف ثم اختر الحساب صراحةً. ميّز الأسماء المتشابهة برمز الملف؛ الحساب القديم يبقى بلا ملف. هذه النافذة لا تنشئ حساباً جديداً.", "Search by name, phone or profile code, then explicitly choose the account. Distinguish matching names by profile code; a legacy account stays without a profile. This dialog does not create a new account.")}
            />
          )}
          {account && (
            <section
              className="pearl-08-selected-account"
              data-testid="debt-account-add-target"
            >
              <p className="font-bold text-foreground">
                <bdi dir="auto">{account.customerName}</bdi>
              </p>
              {account.publicCode ? (
                <p className="mt-1 text-sm font-semibold">
                  {text("رمز الملف:", "Profile code:")} <bdi dir="ltr">{account.publicCode}</bdi>
                </p>
              ) : !account.customerProfileId ? (
                <p className="mt-1 text-sm text-muted-foreground">{text("حساب قديم — بلا ملف", "Legacy account — no profile")}</p>
              ) : null}
              <p className="mt-1 text-sm text-muted-foreground">
                <bdi dir="ltr">{account.customerPhone || text("هاتف غير مسجل", "Phone not registered")}</bdi>{" "}
                ·{" "}
                {normalizeDebtDirection(account.direction) === "payable"
                  ? text("دين علينا", "Owed by us")
                  : text("دين لنا", "Owed to us")}{" "}
                · {account.currency}
              </p>
              <p className="mt-2 text-sm">
                {text("الرصيد الحالي:", "Current balance:")}{" "}
                <bdi dir="ltr" className="font-bold">
                  {accountMoney} {account.currency}
                </bdi>
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                {text("معرّف الحساب:", "Account ID:")} <bdi dir="ltr" className="break-all">{account.id}</bdi>
                {account.status === "paid"
                  ? text(" — يُعاد تنشيط الحساب بزيادة جديدة مع إبقاء تسديداته السابقة.", " — A new addition reactivates this account while preserving its previous payments.")
                  : ""}
              </p>
            </section>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="account-add-amount">
                {text("مبلغ الزيادة", "Addition amount")} {account?.currency || currency} *
              </Label>
              <Input
                id="account-add-amount"
                inputMode="decimal"
                dir="ltr"
                value={amount}
                onChange={event => setAmount(event.target.value)}
                autoComplete="off"
                disabled={mutation.isPending}
                placeholder="0"
                className="h-12 text-base"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="account-add-date">{text("تاريخ الحركة *", "Movement date *")}</Label>
              <Input
                id="account-add-date"
                type="date"
                value={date}
                onChange={event => setDate(event.target.value)}
                disabled={mutation.isPending}
                className="h-12"
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="account-add-description">
              {text("تفاصيل الدين الجديد *", "New debt details *")}
            </Label>
            <Input
              id="account-add-description"
              value={description}
              onChange={event => setDescription(event.target.value)}
              disabled={mutation.isPending}
              maxLength={2000}
              placeholder={text("مثال: قطعة غيار أو بضاعة أُخذت بالدين", "Example: a spare part or goods taken on credit")}
              className="h-12 text-base"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="account-add-notes">{text("ملاحظات إضافية", "Additional notes")}</Label>
            <Input
              id="account-add-notes"
              value={notes}
              onChange={event => setNotes(event.target.value)}
              disabled={mutation.isPending}
              maxLength={2000}
              className="h-12 text-base"
            />
          </div>
          <p className="rounded-lg bg-muted p-3 text-sm leading-6 text-muted-foreground">
            {text("هذه زيادة دين وليست دفعة نقدية؛ لا تتحرك القاصة إلا عند التحصيل أو السداد. الرصيد النهائي يُحسب ويحفظ في الخادم.", "This is a debt addition, not a cash payment. The register only moves upon collection or payment. The final balance is calculated and saved by the server.")}
          </p>
          {error && (
            <p
              id="debt-account-add-error"
              role="alert"
              className="milon-v8-state milon-v8-status--danger rounded-lg border p-3 text-base"
            >
              {error}
            </p>
          )}
          <DialogFooter className="milon-v8-dialog-footer gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={mutation.isPending}
              onClick={() => onOpenChange(false)}
              className="h-12"
            >
              {text("رجوع", "Back")}
            </Button>
            <Button
              type="submit"
              disabled={
                mutation.isPending ||
                !account ||
                (!initialAccount && !selectionValid)
              }
              className="h-12"
            >
              <Plus className="h-4 w-4" />
              {mutation.isPending ? text("جارٍ الحفظ…", "Saving…") : text("إضافة إلى رصيد الحساب", "Add to account balance")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
