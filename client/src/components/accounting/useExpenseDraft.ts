import { parseUnits, limits } from "@shared/operationMoney";
import { useState, useRef } from "react";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { toast } from "sonner";
import { businessDate } from "@shared/businessDate";

export type ExpensePayload = {
  category: string;
  description?: string;
  amountDinar: number;
  expenseDate: string;
  paymentMethod: "cash" | "transfer" | "card";
  notes?: string;
};

export type ExpenseInitialData = Partial<ExpensePayload>;

export function useExpenseDraft({
  isLoading,
  initialData,
  onSubmit,
  text,
}: {
  isLoading: boolean;
  initialData?: ExpenseInitialData;
  onSubmit: (data: ExpensePayload) => Promise<unknown>;
  text: (ar: string, en: string) => string;
}) {
  const [category, setCategory] = useState(initialData?.category || "other");
  const [description, setDescription] = useState(
    initialData?.description || ""
  );
  const [amountDinar, setAmountDinar] = useState(
    initialData?.amountDinar?.toString() || ""
  );
  const [expenseDate, setExpenseDate] = useState(
    initialData?.expenseDate || businessDate()
  );
  const [paymentMethod, setPaymentMethod] = useState<
    ExpensePayload["paymentMethod"]
  >(initialData?.paymentMethod || "cash");
  const [notes, setNotes] = useState(initialData?.notes || "");
  const [submitting, setSubmitting] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [amountError, setAmountError] = useState(false);
  const submitLock = useRef(false);
  const amountInput = useRef<HTMLInputElement>(null);
  const pending = isLoading || submitting;
  const initialDraft = useRef(
    JSON.stringify([
      category,
      description,
      amountDinar,
      expenseDate,
      paymentMethod,
      notes,
    ])
  );
  const dirty =
    JSON.stringify([
      category,
      description,
      amountDinar,
      expenseDate,
      paymentMethod,
      notes,
    ]) !== initialDraft.current;
  // Cancel keeps the add draft in this page. Only leaving the workspace discards it.
  useWorkspaceLeaveGuard(
    dirty,
    text(
      "مسودة المصروف غير محفوظة. هل تريد مغادرة الصفحة؟",
      "Your expense draft is unsaved. Leave this page?"
    )
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLock.current || isLoading) return;
    let parsedAmount = 0;
    try {
      parsedAmount = Number(parseUnits(amountDinar, "IQD", limits.int));
    } catch {
      setAmountError(true);
    }
    if (!parsedAmount) {
      setAmountError(true);
      amountInput.current?.focus();
      toast.error(
        text("الرجاء إدخال مبلغ صحيح", "Enter a valid positive amount")
      );
      return;
    }
    setAmountError(false);
    setSaveError("");
    submitLock.current = true;
    setSubmitting(true);
    try {
      await onSubmit({
        category,
        description: description || undefined,
        amountDinar: parsedAmount,
        expenseDate,
        paymentMethod,
        notes: notes || undefined,
      });
      // Only a confirmed response may clear the persistent add-dialog draft.
      if (!initialData) {
        setCategory("other");
        setDescription("");
        setAmountDinar("");
        setExpenseDate(businessDate());
        setPaymentMethod("cash");
        setNotes("");
      }
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? error.message
          : text(
              "تعذر حفظ المصروف. بقيت المسودة دون تغيير.",
              "The expense could not be saved. Your draft is unchanged."
            )
      );
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  };

  return {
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
  };
}
