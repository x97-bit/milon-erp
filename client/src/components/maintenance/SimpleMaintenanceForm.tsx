import { useDisplayCopy } from "@/lib/displayCopy";
import React, { type FormEvent } from "react";
import { Save, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { CustomerAutocomplete } from "@/components/CustomerAutocomplete";
import { SimpleMaintenanceStockPicker } from "./SimpleMaintenanceStockPicker";
import {
  parseRepairAmount,
  previewRepairTotal,
  repairStockSelectionError,
  type SimpleRepairForm,
  type SimplePartOption,
} from "@/lib/simpleMaintenanceForm";

export type { SimplePartOption } from "@/lib/simpleMaintenanceForm";
const fieldClass =
  "pearl-maintenance-field h-12 border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)] text-base";
export function SimpleMaintenanceForm({
  form,
  customerIdentityLocked = false,
  editing,
  canPrice,
  canParts,
  pending,
  partOptions,
  partsError,
  partsLoading = false,
  partsRefreshing = false,
  partSearch = "",
  onPartSearch = () => {},
  onPartsRetry,
  onChange,
  onSubmit,
  onClose,
}: {
  form: SimpleRepairForm;
  customerIdentityLocked?: boolean;
  editing: boolean;
  canPrice: boolean;
  canParts: boolean;
  pending: boolean;
  partOptions: SimplePartOption[];
  partsError: boolean;
  partsLoading?: boolean;
  partsRefreshing?: boolean;
  partSearch?: string;
  onPartSearch?: (value: string) => void;
  onPartsRetry: () => void;
  onChange: (patch: Partial<SimpleRepairForm>) => void;
  onSubmit: (event: FormEvent) => void;
  onClose: () => void;
}) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const money = (amount: number | null) =>
    amount === null
      ? "—"
      : `${amount.toLocaleString("en-US")} ${text("د.ع", "IQD")}`;
  const total = previewRepairTotal(form);
  const stockError = canPrice
    ? repairStockSelectionError(form, {
        canParts,
        busy: partsLoading || partsRefreshing,
        error: partsError,
        options: partOptions,
      })
    : null;
  const stockErrorEnglish: Record<string, string> = {
    "استخدام قطعة المخزون يحتاج صلاحية صرف واسترجاع قطع الصيانة.":
      "Inventory part use requires permission to issue and return maintenance parts.",
    "انتظر التحقق من قطع المخزون والكمية المتاحة قبل الحفظ.":
      "Wait for inventory parts and availability to be verified before saving.",
    "تعذر التحقق من قطع المخزون؛ أعد تحميلها قبل الحفظ.":
      "Inventory parts could not be verified; reload them before saving.",
    "اختر قطعة غيار متاحة من مخزون المتجر.":
      "Choose an available spare part from store inventory.",
    "كمية القطعة يجب أن تكون عدداً صحيحاً بين 1 و1000.":
      "Part quantity must be a whole number from 1 to 1000.",
    "كمية قطعة الغيار المطلوبة أكبر من المتاح حالياً.":
      "Requested spare part quantity exceeds current availability.",
  };
  const saveBlockReason = stockError
    ? text(
        stockError,
        stockErrorEnglish[stockError] ||
          "Review the selected inventory part before saving."
      )
    : total === null
      ? text(
          "راجع سعر القطعة وأجرة العمل: يلزم مبالغ صحيحة غير سالبة دون كسور أو رموز، ضمن الحد المسموح للإجمالي.",
          "Review part and labor charges: use non-negative whole amounts without fractions or symbols, within the allowed total limit."
        )
      : null;
  return (
    <section
      className="pearl-maintenance-form milon-v8-panel"
      aria-labelledby="simple-repair-form-title"
      aria-busy={pending}
    >
      <header className="pearl-maintenance-form-header">
        <h2
          id="simple-repair-form-title"
          className="milon-v8-section-title text-xl font-extrabold text-foreground"
        >
          {editing
            ? text("تعديل طلب الصيانة", "Edit repair request")
            : text("استلام جهاز جديد", "Receive a new device")}
        </h2>
        <Button
          type="button"
          variant="ghost"
          className="counter-action-secondary h-11 w-11 shrink-0 p-0"
          disabled={pending}
          onClick={onClose}
          aria-label={text("إغلاق نموذج الصيانة", "Close repair form")}
        >
          <X className="h-5 w-5" />
        </Button>
      </header>
      <form
        onSubmit={onSubmit}
        aria-describedby={
          saveBlockReason ? "simple-repair-save-help" : undefined
        }
      >
        <fieldset
          disabled={pending}
          className="pearl-maintenance-form-grid milon-v8-dialog-body grid min-w-0 gap-6 p-5 lg:grid-cols-[minmax(0,1fr)_280px] sm:p-6"
        >
          <div className="min-w-0">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="simple-repair-customer" className="mb-2 block">
                  {text("اسم الزبون", "Customer name")}
                </Label>
                <CustomerAutocomplete
                  id="simple-repair-customer"
                  name="customerName"
                  value={form.customerName}
                  onChange={(name, phone) =>
                    onChange({
                      customerName: name,
                      ...(phone ? { customerPhone: phone } : {}),
                    })
                  }
                  className={fieldClass}
                  disabled={pending || customerIdentityLocked}
                />
              </div>
              <div>
                <Label htmlFor="simple-repair-phone" className="mb-2 block">
                  {text("رقم الهاتف", "Phone number")}{" "}
                  <span className="font-normal text-muted-foreground">
                    {text("— اختياري", "\u2014 optional")}
                  </span>
                </Label>
                <Input
                  id="simple-repair-phone"
                  name="customerPhone"
                  readOnly={customerIdentityLocked}
                  autoComplete="tel"
                  inputMode="tel"
                  dir="ltr"
                  maxLength={50}
                  value={form.customerPhone}
                  onChange={event =>
                    onChange({ customerPhone: event.target.value })
                  }
                  placeholder="07xx xxx xxxx"
                  className={fieldClass}
                />
              </div>
              <div>
                <Label htmlFor="simple-repair-device" className="mb-2 block">
                  {text("نوع / موديل الجهاز", "Device type / model")}
                </Label>
                <Input
                  id="simple-repair-device"
                  name="deviceModel"
                  required
                  maxLength={255}
                  value={form.deviceModel}
                  onChange={event =>
                    onChange({ deviceModel: event.target.value })
                  }
                  placeholder={text(
                    "مثلاً: iPhone 13 Pro",
                    "For example: iPhone 13 Pro"
                  )}
                  className={fieldClass}
                />
              </div>
              <div>
                <Label htmlFor="simple-repair-issue" className="mb-2 block">
                  {text("العطل المحتمل", "Reported issue")}
                </Label>
                <Input
                  id="simple-repair-issue"
                  name="issueDescription"
                  required
                  maxLength={2000}
                  value={form.issueDescription}
                  onChange={event =>
                    onChange({ issueDescription: event.target.value })
                  }
                  placeholder={text(
                    "مثلاً: تبديل شاشة / عطل شحن",
                    "For example: screen replacement / charging issue"
                  )}
                  className={fieldClass}
                />
              </div>
            </div>
            <div className="my-5 border-t border-[var(--counter-grid)]" />
            <h3 className="mb-4 text-base font-extrabold text-foreground">
              {text("المبلغ المطلوب من الزبون", "Customer charge")}
            </h3>
            {!canPrice ? (
              <p className="mb-4 text-sm text-muted-foreground">
                {text(
                  "يمكنك تسجيل الجهاز والعطل. تحديد أو تغيير المبلغ يحتاج صلاحية «تسعير الصيانة».",
                  "You may record the device and issue. Setting or changing the charge requires the maintenance pricing permission."
                )}
              </p>
            ) : null}
            {canPrice ? (
              <SimpleMaintenanceStockPicker
                form={form}
                canParts={canParts}
                options={partOptions}
                loading={partsLoading}
                refreshing={partsRefreshing}
                error={partsError}
                search={partSearch}
                onSearch={onPartSearch}
                onRetry={onPartsRetry}
                onChange={onChange}
              />
            ) : null}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="simple-repair-part" className="mb-2 block">
                  {text("القطعة المطلوبة", "Required part")}{" "}
                  <span className="font-normal text-muted-foreground">
                    {text("— إن وجدت", "\u2014 if applicable")}
                  </span>
                </Label>
                <Input
                  id="simple-repair-part"
                  name="partDescription"
                  maxLength={500}
                  value={form.partDescription}
                  readOnly={!canPrice || form.partSource === "inventory"}
                  onChange={event =>
                    onChange({ partDescription: event.target.value })
                  }
                  placeholder={text("اسم قطعة الغيار", "Spare part name")}
                  className={fieldClass}
                />
              </div>
              <MoneyField
                id="simple-repair-part-charge"
                label={text("سعر القطعة للزبون", "Customer part charge")}
                value={form.partCharge}
                readOnly={!canPrice}
                onChange={partCharge => onChange({ partCharge })}
              />
              <MoneyField
                id="simple-repair-labor-charge"
                label={text("أجرة العمل", "Labor charge")}
                value={form.laborCharge}
                readOnly={!canPrice}
                onChange={laborCharge => onChange({ laborCharge })}
              />
              <div>
                <Label htmlFor="simple-repair-total" className="mb-2 block">
                  {text("الإجمالي المطلوب", "Total charge")}
                </Label>
                <Input
                  id="simple-repair-total"
                  readOnly
                  value={money(total)}
                  aria-live="polite"
                  dir="ltr"
                  aria-invalid={total === null}
                  aria-describedby={
                    total === null ? "simple-repair-save-help" : undefined
                  }
                  className="pearl-maintenance-total h-12 font-semibold text-foreground"
                />
              </div>
            </div>
            <details className="pearl-maintenance-optional mt-5 p-3">
              <summary className="cursor-pointer font-semibold text-muted-foreground">
                {text(
                  "معلومات إضافية — اختياري",
                  "Additional details \u2014 optional"
                )}
              </summary>
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="simple-repair-imei" className="mb-2 block">
                    {text("IMEI / الرقم التسلسلي", "IMEI / serial number")}
                  </Label>
                  <Input
                    id="simple-repair-imei"
                    dir="ltr"
                    maxLength={50}
                    value={form.deviceImei}
                    onChange={event =>
                      onChange({ deviceImei: event.target.value })
                    }
                    className={fieldClass}
                  />
                </div>
                <div>
                  <Label htmlFor="simple-repair-color" className="mb-2 block">
                    {text("اللون", "Color")}
                  </Label>
                  <Input
                    id="simple-repair-color"
                    maxLength={100}
                    value={form.deviceColor}
                    onChange={event =>
                      onChange({ deviceColor: event.target.value })
                    }
                    className={fieldClass}
                  />
                </div>
                <div>
                  <Label htmlFor="simple-repair-due" className="mb-2 block">
                    {text("موعد التسليم المتوقع", "Expected delivery date")}
                  </Label>
                  <Input
                    id="simple-repair-due"
                    type="date"
                    value={form.expectedCompletionDate}
                    onChange={event =>
                      onChange({ expectedCompletionDate: event.target.value })
                    }
                    className={fieldClass}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="simple-repair-notes" className="mb-2 block">
                    {text("ملاحظات مختصرة عن الاستلام", "Reception notes")}
                  </Label>
                  <Textarea
                    id="simple-repair-notes"
                    maxLength={1000}
                    value={form.notes}
                    onChange={event => onChange({ notes: event.target.value })}
                    className="pearl-maintenance-field min-h-20 border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)] text-base"
                    placeholder={text(
                      "لا تسجّل رمز قفل الجهاز أو كلمة مرور الحساب.",
                      "Do not record a device lock code or account password."
                    )}
                  />
                </div>
              </div>
            </details>
            {canPrice ? (
              <details className="pearl-maintenance-optional mt-3 p-3">
                <summary className="cursor-pointer font-semibold text-muted-foreground">
                  {text(
                    "الكلفة الفعلية على المتجر — اختياري",
                    "Actual store cost \u2014 optional"
                  )}
                </summary>
                <p className="mt-3 text-sm text-muted-foreground">
                  {text(
                    "سعر القطعة أعلاه وأجرة العمل هما على الزبون. الكلفة هنا مصروف المتجر ولا تغيّر الإجمالي المطلوب.",
                    "The part and labor charges above are paid by the customer. This cost is a store expense and does not change the customer total."
                  )}
                </p>
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {form.partSource === "inventory" ? (
                    <p className="text-sm text-muted-foreground sm:col-span-2">
                      {text(
                        "كلفة القطعة تُقرأ تلقائياً من المخزون عند استخدامها، ولا تحتاج إدخالها هنا.",
                        "The part cost is read automatically from inventory when used; no cost entry is required here."
                      )}
                    </p>
                  ) : (
                    <>
                      <MoneyField
                        id="simple-repair-actual-part"
                        label={text(
                          "كلفة القطعة الفعلية على المتجر",
                          "Actual store part cost"
                        )}
                        value={form.actualPartCost}
                        onChange={actualPartCost =>
                          onChange({ actualPartCost })
                        }
                        allowEmpty
                        placeholder={text("غير مسجلة", "Not recorded")}
                      />
                      <p className="text-sm text-muted-foreground sm:col-span-2">
                        {text(
                          "اتركها فارغة إذا لم تعرفها بعد؛ لا تُعامل كلفة غير مسجلة كربح مؤكد.",
                          "Leave it blank if unknown; an unrecorded cost is not treated as confirmed profit."
                        )}
                      </p>
                    </>
                  )}
                  <MoneyField
                    id="simple-repair-actual-labor"
                    label={text(
                      "مصروف فني مدفوع فعلياً — إن وجد",
                      "Actual technician expense \u2014 if applicable"
                    )}
                    value={form.actualLaborCost}
                    onChange={actualLaborCost => onChange({ actualLaborCost })}
                  />
                </div>
              </details>
            ) : null}
            {!editing ? (
              <label className="pearl-maintenance-consent mt-4 flex items-start gap-3 p-3 text-foreground">
                <input
                  type="checkbox"
                  name="privacyAcknowledged"
                  required
                  checked={form.privacyAcknowledged}
                  onChange={event =>
                    onChange({ privacyAcknowledged: event.target.checked })
                  }
                  className="mt-1 h-5 w-5 shrink-0 accent-primary"
                />
                <span>
                  <span lang="ar" dir="rtl" className="block">{uiCopy("أقرّ بأن الزبون اطّلع على تعليمات النسخ والخصوصية، وأن المتجر لم يطلب أو يخزن رمز القفل أو كلمة مرور الحساب.")}</span>
                  <span className="mt-1 block text-sm text-muted-foreground">
                    {text(
                      "",
                      "The approved privacy acknowledgement is available in Arabic."
                    )}
                  </span>
                </span>
              </label>
            ) : null}
          </div>
          <aside
            className="pearl-intake-summary self-start p-5"
            aria-label={text("ملخص المبلغ", "Charge summary")}
          >
            <h3 className="text-base font-extrabold">
              {text("ملخص المبلغ", "Charge summary")}
            </h3>
            <div className="mt-5 flex justify-between gap-2 text-sm">
              <span>{text("سعر القطعة", "Part charge")}</span>
              <strong>{money(parseRepairAmount(form.partCharge))}</strong>
            </div>
            <div className="mt-3 flex justify-between gap-2 text-sm">
              <span>{text("أجرة العمل", "Labor charge")}</span>
              <strong>{money(parseRepairAmount(form.laborCharge))}</strong>
            </div>
            <div className="mt-5 border-t border-border pt-4">
              <p className="text-sm text-muted-foreground">
                {text("الإجمالي على الزبون", "Customer total")}
              </p>
              <p
                dir="ltr"
                className="milon-v8-number mt-2 max-w-full overflow-x-auto whitespace-nowrap text-3xl font-extrabold text-foreground"
              >
                {money(total)}
              </p>
            </div>
            <p className="mt-4 text-sm leading-7 text-muted-foreground">
              {text(
                "هذا المبلغ مطلوب عند التسليم. الحفظ والاستلام لا يسجّلان تحصيلاً نقدياً.",
                "This charge is due upon delivery. Saving and receiving do not record a cash collection."
              )}
            </p>
          </aside>
        </fieldset>
        <footer className="pearl-maintenance-form-footer milon-v8-dialog-footer flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">
              {text(
                "التحصيل يتسجل عند التسليم فقط، حسب طريقة الدفع.",
                "Collection is recorded only upon delivery, according to payment method."
              )}
            </p>
            {saveBlockReason ? (
              <p
                id="simple-repair-save-help"
                role="status"
                className="mt-2 text-sm leading-6 text-destructive"
              >
                {saveBlockReason}
              </p>
            ) : null}
          </div>
          <Button
            type="submit"
            disabled={pending || total === null || Boolean(stockError)}
            aria-describedby={
              saveBlockReason ? "simple-repair-save-help" : undefined
            }
            className="counter-action-primary h-12 shrink-0 px-6 text-base font-bold"
          >
            <Save className="pearl-icon-gap h-4 w-4" />
            {pending
              ? text("جاري الحفظ…", "Saving…")
              : editing
                ? text("حفظ التعديل", "Save changes")
                : text("حفظ واستلام الجهاز", "Save & receive device")}
          </Button>
        </footer>
      </form>
    </section>
  );
}
function MoneyField({
  id,
  label,
  value,
  onChange,
  readOnly = false,
  allowEmpty = false,
  placeholder = "0",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  allowEmpty?: boolean;
  placeholder?: string;
}) {
  const { text } = useWorkspaceLanguage();
  const invalid =
    !readOnly &&
    !(allowEmpty && !value.trim()) &&
    parseRepairAmount(value) === null;
  const errorId = `${id}-error`;
  return (
    <div>
      <Label htmlFor={id} className="mb-2 block">
        {label}
      </Label>
      <div className="relative" dir="ltr">
        <Input
          id={id}
          value={value}
          onChange={event => onChange(event.target.value)}
          readOnly={readOnly}
          placeholder={placeholder}
          inputMode="numeric"
          dir="ltr"
          maxLength={12}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          className={`${fieldClass} pearl-money-input`}
        />
        <span className="pearl-money-currency pointer-events-none absolute text-sm text-muted-foreground">
          {text("د.ع", "IQD")}
        </span>
      </div>
      {invalid ? (
        <p
          id={errorId}
          role="status"
          className="mt-2 text-sm leading-6 text-destructive"
        >
          {text(
            "أدخل مبلغاً صحيحاً غير سالب دون كسور أو رموز وضمن الحد المسموح.",
            "Enter a non-negative whole amount without fractions or symbols, within the allowed limit."
          )}
        </p>
      ) : null}
    </div>
  );
}
