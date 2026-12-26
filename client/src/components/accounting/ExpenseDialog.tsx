import { useV5BankEnabled } from "@/hooks/useV5BankEnabled";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Edit } from "lucide-react";
import { CATEGORY_LABELS, CATEGORY_EN } from "./accountingModel";
import { useState, useRef } from "react";
import { BankDocumentControl } from "@/components/v2/bankDocument";
import { bankSelectionProblem, type BankDocumentSelection } from "@shared/v4bankSelection";
import {
  useExpenseDraft,
  type ExpensePayload,
  type ExpenseInitialData,
} from "./useExpenseDraft";

export function ExpenseDialog({
  open,
  onClose,
  onSubmit,
  isLoading,
  initialData,
  bankSelectionEnabled: bankSelectionOverride,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (data: ExpensePayload & { bank?: BankDocumentSelection; requestId?: string }) => Promise<unknown>;
  isLoading: boolean;
  initialData?: ExpenseInitialData;
  /** Enable only after atomic server integration; editing old expenses never guesses an account. */
  bankSelectionEnabled?: boolean;
}) {
  const { text, isRtl } = useWorkspaceLanguage();
  const bankCapability = useV5BankEnabled();
  const bankSelectionEnabled = bankSelectionOverride ?? bankCapability;
  const [bank, setBank] = useState<BankDocumentSelection>();
  const bankRequest = useRef<{fingerprint:string;requestId:string} | undefined>(undefined);
  const saveWithAccount = async (data: ExpensePayload) => {
    if (!bankSelectionEnabled || initialData) return onSubmit(data);
    const problem = bankSelectionProblem(data.paymentMethod, "IQD", bank, data.paymentMethod !== "cash");
    if (problem) throw new Error(problem);
    const fingerprint=JSON.stringify([data,bank]);
    if(bankRequest.current?.fingerprint!==fingerprint) bankRequest.current={fingerprint,requestId:crypto.randomUUID()};
    const result = await onSubmit({ ...data, ...(bank ? { bank } : {}),requestId:bankRequest.current.requestId });
    bankRequest.current=undefined;
    setBank(undefined);
    return result;
  };
  const {
    category,
    setCategory,
    description,
    setDescription,
    amountDinar,
    setAmountDinar,
    expenseDate,
    setExpenseDate,
    paymentMethod,
    setPaymentMethod,
    notes,
    setNotes,
    saveError,
    amountError,
    setAmountError,
    submitLock,
    amountInput,
    pending,
    handleSubmit,
  } = useExpenseDraft({ isLoading, initialData, onSubmit: saveWithAccount, text });

  return (
    <Dialog
      open={open}
      onOpenChange={nextOpen => {
        if (!nextOpen && !pending && !submitLock.current) onClose();
      }}
    >
      <DialogContent
        data-milon-page="Accounting"
        dir={isRtl ? "rtl" : "ltr"}
        className="pearl-09 pearl-09-expense-dialog max-w-md border-[var(--counter-line)] bg-[var(--counter-panel)]"
        showCloseButton={!pending}
        onEscapeKeyDown={event => {
          if (pending || submitLock.current) event.preventDefault();
        }}
        onPointerDownOutside={event => {
          if (pending || submitLock.current) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {initialData
              ? text("تعديل مصروف", "Edit expense")
              : text("إضافة مصروف جديد", "Add a new expense")}
          </DialogTitle>
        </DialogHeader>
        <DialogDescription
          id="expense-dialog-description"
          className="text-sm text-muted-foreground"
        >
          {text(
            "مصروف مستقل بعملة IQD فقط. لا يُحفظ إلا عند تأكيد الإضافة؛ الإقفال في قسم منفصل.",
            "An independent expense in IQD only. It is saved only on confirmation; period close is a separate section."
          )}
        </DialogDescription>
        <form
          aria-describedby="expense-dialog-description"
          aria-busy={pending}
          onSubmit={handleSubmit}
          className="space-y-4"
        >
          <fieldset
            disabled={pending}
            className="milon-v8-dialog-body min-w-0 space-y-4"
          >
            <div>
              <label
                htmlFor="expense-category"
                className="text-sm text-muted-foreground mb-1 block"
              >
                {text("الفئة", "Category")}
              </label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger
                  id="expense-category"
                  aria-label={text("الفئة", "Category")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {text(label, CATEGORY_EN[value] || value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {category === "salaries" && (
                <p
                  className="mt-2 border border-[var(--milon-warning)] bg-[var(--milon-header)] px-3 py-2 text-xs text-[var(--milon-muted)]"
                  role="note"
                >
                  {text(
                    "رواتب الموظفين المصروفة من «الموارد البشرية» تُحتسب تلقائياً في الأرباح والقاصة. سجّل هنا فقط الرواتب غير المسجلة في الموارد البشرية حتى لا تُحتسب مرتين.",
                    "Payroll paid through HR is automatically included in profit and the cash register. Only record salaries not already recorded in HR to avoid counting them twice."
                  )}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="expense-description"
                className="text-sm text-muted-foreground mb-1 block"
              >
                {text("الوصف", "Description")}
              </label>
              <Input
                id="expense-description"
                name="expense-description"
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder={text(
                  "وصف المصروف (اختياري)",
                  "Expense description (optional)"
                )}
              />
            </div>

            <div>
              <label
                htmlFor="expense-amount"
                className="text-sm text-muted-foreground mb-1 block"
              >
                {text("المبلغ (دينار)", "Amount (IQD)")}
              </label>
              <Input
                id="expense-amount"
                name="expense-amount"
                ref={amountInput}
                type="text"
                inputMode="numeric"
                value={amountDinar}
                onChange={e => {
                  setAmountDinar(e.target.value);
                  setAmountError(false);
                }}
                placeholder="0"
                min="0"
                aria-invalid={amountError || undefined}
                aria-describedby={
                  amountError ? "expense-amount-error" : undefined
                }
              />
              {amountError && (
                <p
                  id="expense-amount-error"
                  role="alert"
                  className="milon-v8-status--danger mt-2 text-sm"
                >
                  {text(
                    "الرجاء إدخال مبلغ صحيح",
                    "Enter a valid positive amount"
                  )}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="expense-date"
                className="text-sm text-muted-foreground mb-1 block"
              >
                {text("التاريخ", "Date")}
              </label>
              <Input
                id="expense-date"
                name="expense-date"
                type="date"
                value={expenseDate}
                onChange={e => setExpenseDate(e.target.value)}
              />
            </div>

            <div>
              <label
                htmlFor="expense-payment-method"
                className="text-sm text-muted-foreground mb-1 block"
              >
                {text("طريقة الدفع", "Payment method")}
              </label>
              <Select
                value={paymentMethod}
                onValueChange={value =>
                  setPaymentMethod(value as ExpensePayload["paymentMethod"])
                }
              >
                <SelectTrigger
                  id="expense-payment-method"
                  aria-label={text("طريقة الدفع", "Payment method")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">{text("نقد", "Cash")}</SelectItem>
                  <SelectItem value="transfer">
                    {text("تحويل", "Transfer")}
                  </SelectItem>
                  <SelectItem value="card">{text("بطاقة", "Card")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {bankSelectionEnabled && !initialData && <BankDocumentControl enabled={open} disabled={pending} paymentMethod={paymentMethod} currency="IQD" value={bank} onChange={setBank} required />}

            <div>
              <label
                htmlFor="expense-notes"
                className="text-sm text-muted-foreground mb-1 block"
              >
                {text("ملاحظات", "Notes")}
              </label>
              <Input
                id="expense-notes"
                name="expense-notes"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder={text(
                  "ملاحظات إضافية (اختياري)",
                  "Additional notes (optional)"
                )}
              />
            </div>
          </fieldset>

          {saveError && (
            <p role="alert" className="milon-v8-status--danger text-sm">
              {saveError}
            </p>
          )}
          {pending && (
            <p role="status" className="milon-v8-muted text-sm">
              {text(
                "جارٍ تأكيد الحفظ من الخادم؛ لا تكرر الإجراء أو تغلق النموذج.",
                "Waiting for server confirmation; do not repeat the action or close the form."
              )}
            </p>
          )}
          <DialogFooter className="milon-v8-dialog-footer">
            <Button
              type="button"
              variant="outline"
              className="counter-action-secondary"
              disabled={pending}
              onClick={onClose}
            >
              {text("إلغاء", "Cancel")}
            </Button>
            <Button
              type="submit"
              disabled={pending}
              className="counter-action-primary"
            >
              {pending
                ? text("جاري الحفظ...", "Saving\u2026")
                : initialData
                  ? text("تحديث", "Update")
                  : text("إضافة", "Add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
