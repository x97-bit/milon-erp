import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * «إضافة مخزون موجود» — enter devices and products the store already owns
 * (opening balance, count surplus, prior ownership, transfer) with no purchase,
 * supplier, debt or cash movement. Manager-only; the server enforces it and
 * takes the store from the session (the client never sends a store).
 *
 * Rendered only while open so its tRPC hooks never run on the inventory page
 * by default. Three tabs: single add, Excel import (preview then atomic save),
 * and history (manager list with a documented void).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Ban, Box, CheckCircle2, Download, FileSpreadsheet, Headphones, History, Plus, Smartphone, Upload, Warehouse, Wrench, X } from "lucide-react";
import { toast } from "sonner";
import { StockDiscardDialog } from "@/components/inventory/StockDiscardDialog";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ModelCombobox } from "@/components/ModelCombobox";
import { ColorCombobox } from "@/components/ColorCombobox";
import { IPHONE_COLORS, IPHONE_MODELS } from "@shared/iphone-models";
import { normalizeImei } from "@shared/customerPurchase";
import {
  EXISTING_STOCK_CONDITIONS,
  EXISTING_STOCK_CONDITION_LABELS,
  EXISTING_STOCK_DESTINATION_LABELS,
  EXISTING_STOCK_MAX_IMPORT_ROWS,
  EXISTING_STOCK_REASONS,
  EXISTING_STOCK_REASON_LABELS,
  EXISTING_STOCK_SOURCE_LABELS,
  EXISTING_STOCK_TEMPLATE_COLUMNS,
  existingStockColumnKey,
  normalizeExistingStockRow,
  type ExistingStockCondition,
  type ExistingStockRawRow,
  type ExistingStockReason,
  type ExistingStockSource,
} from "@shared/existingStock";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/workspace-v7.css";
import "@/styles/pearl-05-purchases.css";

type Tab = "single" | "excel" | "history";
type ProductType = "phone" | "accessory" | "spare_part" | "other";
type Currency = "IQD" | "USD";
type Destination = "inventory" | "maintenance";

interface FormState {
  productType: ProductType;
  model: string;
  name: string;
  color: string;
  storage: string;
  category: string;
  imei: string;
  quantity: string;
  unitCost: string;
  currency: Currency;
  salePriceDinar: string;
  condition: ExistingStockCondition;
  reason: ExistingStockReason;
  reasonNote: string;
  destination: Destination;
}
const emptyForm = (reason: ExistingStockReason = "opening_balance", imei = ""): FormState => ({
  productType: "phone", model: "", name: "", color: "", storage: "", category: "", imei, quantity: "1", unitCost: "", currency: "IQD",
  salePriceDinar: "", condition: "used", reason, reasonNote: "", destination: "inventory",
});
const newRequestId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `r${Date.now()}${Math.random().toString(36).slice(2, 10)}`);
const TYPE_OPTIONS: Array<{ value: ProductType; ar: string; en: string; icon: React.ComponentType<{ className?: string }> }> = [
  { value: "phone", ar: "هاتف", en: "Phone", icon: Smartphone },
  { value: "accessory", ar: "إكسسوار", en: "Accessory", icon: Headphones },
  { value: "spare_part", ar: "قطعة غيار", en: "Spare part", icon: Wrench },
  { value: "other", ar: "أخرى", en: "Other", icon: Box },
];
const fieldLabel = "text-[0.8125rem] font-medium text-foreground/80";

function useDebounced<T>(value: T, delay = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function Segmented<T extends string>({ name, legend, value, options, onChange }: {
  name: string; legend: string; value: T; onChange: (value: T) => void;
  options: Array<{ value: T; label: string; icon?: React.ComponentType<{ className?: string }> }>;
}) {
  return (
    <div role="radiogroup" aria-label={legend} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map(option => {
        const active = option.value === value;
        const Icon = option.icon;
        return (
          <label
            key={option.value}
            className={`flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-2 text-center text-[0.8125rem] font-semibold transition-colors ${
              active ? "border-[var(--milon-focus)] bg-[var(--milon-selected)] text-[var(--counter-navy)]" : "border-[var(--counter-line)] text-muted-foreground hover:border-[var(--milon-focus)] hover:bg-[var(--milon-hover)]"
            }`}
          >
            <input type="radio" name={name} value={option.value} checked={active} onChange={() => onChange(option.value)} className="sr-only" />
            {Icon && <Icon className="h-4 w-4 shrink-0" />}
            <span className="min-w-0 break-words">{option.label}</span>
          </label>
        );
      })}
    </div>
  );
}

function NativeSelect({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange: (value: string) => void; options: Array<{ value: string; label: string }> }) {
  return (
    <div>
      <Label htmlFor={id} className={fieldLabel}>{label}</Label>
      <select id={id} value={value} onChange={event => onChange(event.target.value)} className="mt-1.5 h-11 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground">
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
}

export function ExistingStockDialog({ open, onClose, initialReason, initialImei, onDone }: {
  open: boolean;
  onClose: () => void;
  /** «تسجيل كزيادة جرد» opens the same form with the reason pre-filled. */
  initialReason?: ExistingStockReason;
  initialImei?: string;
  /** Called after a successful save/void so the caller can refresh its lists. */
  onDone?: () => void;
}) {
  const { text, isRtl, language } = useWorkspaceLanguage();
  const { isAdmin } = usePermissions();
  const lang: "ar" | "en" = language === "en" ? "en" : "ar";
  const [tab, setTab] = useState<Tab>("single");
  const [form, setForm] = useState<FormState>(() => emptyForm(initialReason, initialImei));
  const [requestId, setRequestId] = useState(newRequestId);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saved, setSaved] = useState<{ itemCount: number; replayed: boolean; destination: Destination } | null>(null);
  const utils = trpc.useUtils();

  useEffect(() => {
    if (!open) return;
    setTab("single");
    setForm(emptyForm(initialReason, initialImei));
    setRequestId(newRequestId());
    setDirty(false);
    setError(null);
    setSaved(null);
    setConfirmDiscard(false);
  }, [open, initialReason, initialImei]);

  const refreshLists = () => {
    void utils.inventory.invalidate();
    void utils.existingStock.invalidate();
    void utils.reports.stock.invalidate();
    onDone?.();
  };
  const create = trpc.existingStock.create.useMutation();
  const busy = create.isPending;
  const isPhone = form.productType === "phone";
  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm(previous => {
      const next = { ...previous, [key]: value };
      if (key === "productType") {
        if (value === "phone") next.quantity = "1";
        if (value !== "phone") next.destination = "inventory";
      }
      return next;
    });
    setDirty(true);
    setError(null);
  };

  const imei = normalizeImei(form.imei);
  const debouncedImei = useDebounced(imei);
  const imeiReady = debouncedImei.length >= 8;
  const imeiCheck = trpc.existingStock.imeiCheck.useQuery({ imei: debouncedImei }, { enabled: open && tab === "single" && imeiReady, staleTime: 5_000, retry: false });

  const raw: ExistingStockRawRow = useMemo(() => ({
    productType: form.productType,
    name: isPhone ? form.model || form.name : form.name,
    model: isPhone ? form.model || form.name : form.model,
    color: form.color, storage: form.storage, category: isPhone ? "" : form.category,
    imei: form.imei, quantity: isPhone ? 1 : form.quantity, unitCost: form.unitCost, currency: form.currency,
    salePriceDinar: form.salePriceDinar, condition: form.condition, reason: form.reason, reasonNote: form.reasonNote, destination: form.destination,
  }), [form, isPhone]);
  const validation = useMemo(() => normalizeExistingStockRow(raw), [raw]);
  const validationError = validation.ok ? null : validation.issues[0]?.message ?? null;

  useWorkspaceLeaveGuard(open && dirty && !saved, text("تجاهل البيانات غير المحفوظة؟", "Discard unsaved data?"));

  const requestClose = () => {
    if (busy) return;
    if (dirty && !saved) { setConfirmDiscard(true); return; }
    onClose();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isAdmin || busy) return;
    if (validationError) { setError(validationError); return; }
    setError(null);
    try {
      const result = await create.mutateAsync({ requestId, item: raw as never });
      setSaved({ itemCount: result.itemCount, replayed: result.replayed, destination: form.destination });
      setDirty(false);
      toast.success(text("تمت إضافة المخزون الموجود", "Existing stock added"));
      refreshLists();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : text("تعذر حفظ الإضافة", "Unable to save");
      setError(message);
      toast.error(message);
    }
  };
  const startAnother = () => {
    setSaved(null);
    setForm(emptyForm(form.reason));
    setRequestId(newRequestId());
    setDirty(false);
    setError(null);
  };

  const typeLabel = (value: ProductType) => { const o = TYPE_OPTIONS.find(item => item.value === value)!; return lang === "ar" ? o.ar : o.en; };
  const reasonOptions = EXISTING_STOCK_REASONS.map(value => ({ value, label: EXISTING_STOCK_REASON_LABELS[value][lang] }));
  const conditionOptions = EXISTING_STOCK_CONDITIONS.map(value => ({ value, label: EXISTING_STOCK_CONDITION_LABELS[value][lang] }));

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) requestClose(); }}>
      <DialogContent
        data-milon-page="ExistingStock"
        className="pearl05 pearl05-modal milon-v8-panel workspace-v7 workspace-v7-dialog workspace-v7-purchase-dialog counter-system"
        showCloseButton={false}
        aria-labelledby="exs-dialog-title"
        aria-describedby="exs-dialog-description"
        dir={isRtl ? "rtl" : "ltr"}
        onEscapeKeyDown={event => { if (busy || confirmDiscard) event.preventDefault(); }}
        onPointerDownOutside={event => event.preventDefault()}
      >
        <div className="shrink-0 border-b border-border bg-card p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--counter-selected)]"><Warehouse className="h-5 w-5 text-[var(--counter-navy)]" /></div>
              <div className="min-w-0">
                <DialogTitle id="exs-dialog-title" className="text-lg font-bold">{text("إضافة مخزون موجود", "Add existing stock")}</DialogTitle>
                <DialogDescription id="exs-dialog-description" className="text-sm text-muted-foreground">
                  {text("أصناف يملكها المتجر أصلاً — بلا شراء ولا مورد ولا دين ولا حركة نقدية.", "Items the store already owns — no purchase, supplier, debt or cash movement.")}
                </DialogDescription>
              </div>
            </div>
            <Button type="button" variant="ghost" size="icon" onClick={requestClose} disabled={busy} aria-label={text("إغلاق", "Close")}><X className="h-5 w-5" /></Button>
          </div>
          <div role="tablist" aria-label={text("طريقة الإضافة", "Entry method")} className="mt-4 grid grid-cols-3 gap-2 rounded-2xl bg-[var(--milon-hover,#f1f5f9)] p-1">
            {([["single", Plus, "إضافة فردية", "Single add"], ["excel", FileSpreadsheet, "استيراد Excel", "Excel import"], ["history", History, "السجل", "History"]] as const).map(([key, Icon, ar, en]) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} disabled={busy} data-exs-tab={key} onClick={() => setTab(key)}
                className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl text-sm font-semibold transition-colors ${tab === key ? "bg-[var(--milon-surface,#fff)] text-[var(--counter-navy)] shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                <Icon className="h-4 w-4" />{text(ar, en)}
              </button>
            ))}
          </div>
        </div>

        {tab === "single" && saved && (
          <div className="workspace-v7-dialog-body space-y-4" data-exs-saved>
            <div className="flex items-start gap-3 rounded-xl border border-[var(--counter-line)] bg-[var(--counter-selected)] p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <div>
                <p className="font-bold">{saved.replayed ? text("الطلب نُفّذ سابقاً — لم تُنشأ نسخة ثانية", "Already saved — no second copy was created") : text("تمت الإضافة", "Added")}</p>
                <p className="text-sm text-muted-foreground">
                  {saved.destination === "maintenance"
                    ? text("الجهاز بانتظار الفحص في الصيانة الداخلية، ويدخل المخزن عند اكتمال الصيانة.", "The device waits for inspection in internal maintenance and enters stock when it completes.")
                    : text("الصنف الآن في المخزن وقابل للبيع. سُجّلت كلفته كرصيد افتتاحي دون أي أثر على القاصة.", "The item is in stock and sellable. Its cost was recorded as an opening balance with no till effect.")}
                </p>
              </div>
            </div>
            <div className="flex gap-3">
              <Button type="button" variant="outline" className="counter-action-secondary h-11 flex-1" onClick={onClose}>{text("إغلاق", "Close")}</Button>
              <Button type="button" className="counter-action-primary h-11 flex-1" onClick={startAnother}>{text("إضافة صنف آخر", "Add another")}</Button>
            </div>
          </div>
        )}

        {tab === "single" && !saved && (
          <form onSubmit={submit} className="workspace-v7-dialog-form flex min-h-0 flex-1 flex-col" noValidate>
            <fieldset disabled={busy} className="workspace-v7-dialog-body milon-v8-dialog-body space-y-6">
              <div className="pearl05-form-section">
                <Segmented<ProductType> name="exs-type" legend={text("نوع الصنف", "Item type")} value={form.productType} onChange={value => update("productType", value)}
                  options={TYPE_OPTIONS.map(option => ({ value: option.value, label: lang === "ar" ? option.ar : option.en, icon: option.icon }))} />
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {isPhone ? (
                    <div>
                      <Label className={fieldLabel}>{text("الموديل *", "Model *")}</Label>
                      <div className="mt-1.5"><ModelCombobox models={IPHONE_MODELS} value={form.model} onValueChange={value => update("model", value)} placeholder={text("ابحث واختر الموديل...", "Search and select model…")} /></div>
                    </div>
                  ) : (
                    <div>
                      <Label htmlFor="exs-name" className={fieldLabel}>{text("اسم الصنف *", "Item name *")}</Label>
                      <Input id="exs-name" className="mt-1.5 h-11" maxLength={255} autoComplete="off" value={form.name} onChange={event => update("name", event.target.value)} />
                    </div>
                  )}
                  <div>
                    <Label className={fieldLabel}>{text("اللون", "Color")}</Label>
                    <div className="mt-1.5">
                      {isPhone
                        ? <ColorCombobox colors={IPHONE_COLORS} value={form.color} onValueChange={value => update("color", value)} placeholder={text("ابحث واختر اللون...", "Search and select color…")} />
                        : <Input aria-label={text("اللون", "Color")} className="h-11" maxLength={100} value={form.color} onChange={event => update("color", event.target.value)} />}
                    </div>
                  </div>
                  {isPhone ? (
                    <div>
                      <Label htmlFor="exs-storage" className={fieldLabel}>{text("السعة", "Storage")}</Label>
                      <Input id="exs-storage" className="mt-1.5 h-11" dir="ltr" maxLength={50} placeholder="128GB" value={form.storage} onChange={event => update("storage", event.target.value)} />
                    </div>
                  ) : (
                    <div>
                      <Label htmlFor="exs-category" className={fieldLabel}>{text("الفئة", "Category")}</Label>
                      <Input id="exs-category" className="mt-1.5 h-11" maxLength={100} value={form.category} onChange={event => update("category", event.target.value)} />
                    </div>
                  )}
                  <div>
                    <Label htmlFor="exs-imei" className={fieldLabel}>{isPhone ? text("IMEI / SN *", "IMEI / SN *") : text("IMEI / SN (اختياري)", "IMEI / SN (optional)")}</Label>
                    <Input id="exs-imei" className="mt-1.5 h-11 font-mono" dir="ltr" autoComplete="off" maxLength={40} placeholder="35xxxxxxxxxxxxx" value={form.imei} onChange={event => update("imei", event.target.value)} aria-describedby="exs-imei-status" />
                    <p id="exs-imei-status" role="status" className="mt-1 min-h-4 text-[0.6875rem]">
                      {imeiReady && imeiCheck.data?.taken
                        ? <span className="flex items-center gap-1 font-semibold text-[#b42318]"><AlertTriangle className="h-3.5 w-3.5" />{text("هذا الـ IMEI موجود في مخزون نشط — لن يُقبل.", "This IMEI is already in active stock — it will be rejected.")}</span>
                        : imeiReady && imeiCheck.data ? <span className="text-emerald-700">{text("غير مسجّل في مخزون نشط.", "Not in active stock.")}</span> : null}
                    </p>
                  </div>
                </div>
              </div>

              <div className="pearl05-form-section">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {!isPhone && (
                    <div>
                      <Label htmlFor="exs-quantity" className={fieldLabel}>{text("الكمية *", "Quantity *")}</Label>
                      <Input id="exs-quantity" className="mt-1.5 h-11 font-mono" dir="ltr" inputMode="numeric" value={form.quantity} onChange={event => update("quantity", event.target.value.replace(/[^0-9]/g, ""))} />
                    </div>
                  )}
                  <div>
                    <Label htmlFor="exs-cost" className={fieldLabel}>{isPhone ? text("الكلفة *", "Cost *") : text("كلفة القطعة الواحدة *", "Unit cost *")}</Label>
                    <div className="mt-1.5 flex gap-2">
                      <Input id="exs-cost" className="h-11 flex-1 font-mono" dir="ltr" inputMode="decimal" value={form.unitCost} onChange={event => update("unitCost", event.target.value.replace(/[^0-9.]/g, ""))} placeholder="0" />
                      <select aria-label={text("العملة", "Currency")} value={form.currency} onChange={event => update("currency", event.target.value as Currency)} className="h-11 w-24 rounded-md border border-input bg-background px-2 text-sm">
                        <option value="IQD">IQD</option>
                        <option value="USD">USD</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="exs-sale" className={fieldLabel}>{text("سعر البيع المقترح (دينار، اختياري)", "Suggested sale price (IQD, optional)")}</Label>
                    <Input id="exs-sale" className="mt-1.5 h-11 font-mono" dir="ltr" inputMode="numeric" value={form.salePriceDinar} onChange={event => update("salePriceDinar", event.target.value.replace(/[^0-9]/g, ""))} placeholder="0" />
                  </div>
                  <NativeSelect id="exs-condition" label={text("الحالة *", "Condition *")} value={form.condition} onChange={value => update("condition", value as ExistingStockCondition)} options={conditionOptions} />
                  <NativeSelect id="exs-reason" label={text("السبب *", "Reason *")} value={form.reason} onChange={value => update("reason", value as ExistingStockReason)} options={reasonOptions} />
                  {form.reason === "other" && (
                    <div className="sm:col-span-2">
                      <Label htmlFor="exs-reason-note" className={fieldLabel}>{text("ملاحظة السبب *", "Reason note *")}</Label>
                      <Textarea id="exs-reason-note" className="mt-1.5" rows={2} maxLength={500} value={form.reasonNote} onChange={event => update("reasonNote", event.target.value)} />
                    </div>
                  )}
                </div>
              </div>

              {isPhone && (
                <div className="pearl05-form-section">
                  <Label className={fieldLabel}>{text("التوجيه", "Routing")}</Label>
                  <div className="mt-1.5">
                    <Segmented<Destination> name="exs-destination" legend={text("التوجيه", "Routing")} value={form.destination} onChange={value => update("destination", value)}
                      options={[
                        { value: "inventory", label: EXISTING_STOCK_DESTINATION_LABELS.inventory[lang], icon: Warehouse },
                        { value: "maintenance", label: EXISTING_STOCK_DESTINATION_LABELS.maintenance[lang], icon: Wrench },
                      ]} />
                  </div>
                  <p className="mt-2 text-[0.6875rem] text-muted-foreground">
                    {form.destination === "maintenance"
                      ? text("يدخل الصيانة الداخلية بانتظار الفحص، ولا يظهر في المخزن حتى اكتمال الصيانة (مثل المشتريات).", "Goes to internal maintenance for assessment and is not in stock until it completes (same as purchases).")
                      : text("يدخل المخزن مباشرة وقابلاً للبيع.", "Goes straight into stock, sellable.")}
                  </p>
                </div>
              )}
              <p className="rounded-xl bg-[var(--milon-hover,#f1f5f9)] p-3 text-[0.75rem] text-muted-foreground">
                {text("تُسجَّل الكلفة قيداً افتتاحياً للمخزون (مدين مخزون) فقط: لا تدخل القاصة ولا تقرير اليوم ولا المشتريات ولا ذمم الموردين.", "The cost is posted as an opening inventory entry only: it never touches the till, the daily report, purchases or supplier balances.")}
              </p>
            </fieldset>
            {error && <p className="workspace-v7-inline-error mx-4" role="alert">{error}</p>}
            <div className="pearl05-form-footer workspace-v7-dialog-footer milon-v8-dialog-footer">
              <div className="flex gap-3">
                <Button type="button" variant="outline" onClick={requestClose} disabled={busy} className="counter-action-secondary h-11 flex-1">{text("إلغاء", "Cancel")}</Button>
                <Button type="submit" disabled={busy || Boolean(imeiReady && imeiCheck.data?.taken)} className="counter-action-primary h-11 flex-[2] rounded-xl font-semibold">
                  {busy ? text("جارِ الحفظ…", "Saving…") : text("إضافة إلى المخزون", "Add to stock")}
                </Button>
              </div>
            </div>
          </form>
        )}

        {tab === "excel" && <ExcelImportPanel lang={lang} onDone={() => { refreshLists(); }} onClose={onClose} />}
        {tab === "history" && <HistoryPanel lang={lang} onChanged={refreshLists} />}

        <StockDiscardDialog open={confirmDiscard} onKeep={() => setConfirmDiscard(false)}
          description={text("لم تُحفظ هذه الإضافة بعد.", "This entry has not been saved yet.")}
          onDiscard={() => { setConfirmDiscard(false); setDirty(false); onClose(); }} />
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ Excel */

type PreviewRow = { index: number; ok: boolean; issues: Array<{ field: string; message: string }>; summary: { name: string; productType: string; imei: string | null; quantity: number; unitCost: number; currency: string } | null };

function ExcelImportPanel({ lang, onDone, onClose }: { lang: "ar" | "en"; onDone: () => void; onClose: () => void }) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const { isAdmin } = usePermissions();
  const fileInput = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<ExistingStockRawRow[] | null>(null);
  const [fileName, setFileName] = useState("");
  const [parseError, setParseError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ total: number; errors: number; canCommit: boolean; rows: PreviewRow[] } | null>(null);
  const [done, setDone] = useState<{ itemCount: number; replayed: boolean } | null>(null);
  const previewMutation = trpc.existingStock.previewImport.useMutation();
  const commit = trpc.existingStock.commitImport.useMutation();
  const busy = previewMutation.isPending || commit.isPending;

  const downloadTemplate = async () => {
    const { createExcelWorkbook, addWorksheetFromRows, downloadExcelWorkbook } = await import("@/utils/excelWorkbook");
    const workbook = await createExcelWorkbook();
    const header = EXISTING_STOCK_TEMPLATE_COLUMNS.map(column => column.ar);
    const hint = EXISTING_STOCK_TEMPLATE_COLUMNS.map(column => column.en);
    const example: Array<string | number> = ["هاتف", "iPhone 13", "iPhone 13", "أسود", "128GB", "", "350000000000000", 1, 450000, "IQD", 520000, "مستعمل", "رصيد افتتاحي", "", "المخزن"];
    addWorksheetFromRows(workbook, text("المخزون الموجود", "Existing stock"), [header, example], EXISTING_STOCK_TEMPLATE_COLUMNS.map(column => column.width));
    const help = [
      [text("الحقل", "Field"), text("القيم المسموحة", "Allowed values")],
      [text("النوع", "Type"), "هاتف / إكسسوار / قطعة غيار / أخرى — phone / accessory / spare_part / other"],
      [text("الحالة", "Condition"), "جديد / مستعمل / يحتاج فحص — new / used / needs_inspection"],
      [text("السبب", "Reason"), "رصيد افتتاحي / زيادة جرد / ملكية سابقة / نقل / أخرى (مع ملاحظة) — opening_balance / inventory_surplus / prior_ownership / transfer / other"],
      [text("التوجيه", "Routing"), "المخزن / الصيانة (للهواتف فقط) — inventory / maintenance (phones only)"],
      [text("العملة", "Currency"), "IQD (دينار صحيح) / USD (منزلتان عشريتان)"],
      [text("الكمية", "Quantity"), text("الهاتف دائماً 1، وغيره عدد صحيح موجب", "Phones are always 1; others a positive integer")],
      [text("الحد الأقصى", "Row cap"), String(EXISTING_STOCK_MAX_IMPORT_ROWS)],
    ];
    addWorksheetFromRows(workbook, text("تعليمات", "Instructions"), help, [20, 90]);
    await downloadExcelWorkbook(workbook, "existing-stock-template.xlsx");
  };

  const onFile = async (file: File | undefined) => {
    if (!isAdmin || busy || !file) return;
    setParseError(null); setPreview(null); setRows(null); setDone(null);
    setFileName(file.name);
    if (file.size > 5 * 1024 * 1024) { setParseError(text("الملف أكبر من 5 ميغابايت", "The file is larger than 5 MB")); return; }
    try {
      const { createExcelWorkbook, worksheetToObjectRows } = await import("@/utils/excelWorkbook");
      const workbook = await createExcelWorkbook();
      await workbook.xlsx.load(await file.arrayBuffer());
      const sheet = workbook.worksheets[0];
      if (!sheet) { setParseError(text("الملف لا يحتوي ورقة", "The file has no worksheet")); return; }
      const objectRows = worksheetToObjectRows(sheet);
      if (objectRows.length === 0) { setParseError(text("لا توجد صفوف بيانات", "No data rows found")); return; }
      if (objectRows.length > EXISTING_STOCK_MAX_IMPORT_ROWS) { setParseError(text(uiCopy`الحد الأقصى ${EXISTING_STOCK_MAX_IMPORT_ROWS} صف في الملف الواحد (الملف فيه ${objectRows.length}).`, `At most ${EXISTING_STOCK_MAX_IMPORT_ROWS} rows per file (this file has ${objectRows.length}).`)); return; }
      const unknown = new Set<string>();
      const mapped = objectRows.map(objectRow => {
        const out: ExistingStockRawRow = {};
        for (const [header, value] of Object.entries(objectRow)) {
          const key = existingStockColumnKey(header);
          if (key) out[key] = value; else if (header.trim()) unknown.add(header.trim());
        }
        return out;
      });
      if (!mapped.some(row => row.unitCost !== undefined)) { setParseError(text("لم يُتعرّف على أعمدة القالب. حمّل القالب واستخدمه.", "Template columns not recognised. Download and use the template.")); return; }
      setRows(mapped);
      if (!isAdmin) return;
      const result = await previewMutation.mutateAsync({ rows: mapped as never });
      setPreview(result as never);
      if (unknown.size) toast.message(text(uiCopy`أعمدة تم تجاهلها: ${Array.from(unknown).slice(0, 5).join("، ")}`, `Ignored columns: ${Array.from(unknown).slice(0, 5).join(", ")}`));
    } catch (cause) {
      setParseError(cause instanceof Error ? cause.message : text("تعذر قراءة الملف", "Unable to read the file"));
    }
  };

  const save = async () => {
    if (!isAdmin || !rows || !preview?.canCommit || busy) return;
    try {
      const result = await commit.mutateAsync({ rows: rows as never });
      setDone({ itemCount: result.itemCount, replayed: result.replayed });
      toast.success(text("تم حفظ الدفعة", "Batch saved"));
      onDone();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : text("تعذر الحفظ", "Unable to save");
      setParseError(message);
      toast.error(message);
    }
  };

  if (done) {
    return (
      <div className="workspace-v7-dialog-body space-y-4" data-exs-import-done>
        <div className="flex items-start gap-3 rounded-xl border border-[var(--counter-line)] bg-[var(--counter-selected)] p-4">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          <div>
            <p className="font-bold">{done.replayed ? text("هذا الملف حُفظ سابقاً — لم تُنشأ نسخة ثانية", "This file was already saved — no second copy was created") : text(uiCopy`تمت إضافة ${done.itemCount} صنف في دفعة واحدة`, `${done.itemCount} items added in one batch`)}</p>
            <p className="text-sm text-muted-foreground">{text("قيد افتتاحي واحد للدفعة، بلا أي أثر على القاصة.", "One opening entry for the batch, no till effect.")}</p>
          </div>
        </div>
        <Button type="button" className="counter-action-primary h-11 w-full" onClick={onClose}>{text("إغلاق", "Close")}</Button>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="workspace-v7-dialog-body space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" className="counter-action-secondary h-11 gap-2" onClick={() => void downloadTemplate()}><Download className="h-4 w-4" />{text("تنزيل القالب", "Download template")}</Button>
          <input ref={fileInput} type="file" accept=".xlsx" className="sr-only" aria-label={text("اختيار ملف Excel", "Choose Excel file")} onChange={event => { void onFile(event.target.files?.[0]); event.target.value = ""; }} />
          <Button type="button" className="counter-action-primary h-11 gap-2" disabled={busy} onClick={() => fileInput.current?.click()}><Upload className="h-4 w-4" />{text("رفع الملف ومعاينته", "Upload and preview")}</Button>
          {fileName && <span className="min-w-0 truncate text-xs text-muted-foreground" dir="ltr">{fileName}</span>}
        </div>
        <p className="text-[0.75rem] text-muted-foreground">
          {text(uiCopy`الحد الأقصى ${EXISTING_STOCK_MAX_IMPORT_ROWS} صف للملف. الحفظ ذري: إن بقي أي خطأ لا يُحفظ أي صف. إعادة رفع الملف نفسه لا تنشئ نسخة ثانية.`, `Up to ${EXISTING_STOCK_MAX_IMPORT_ROWS} rows per file. Saving is atomic: if any error remains, no row is saved. Re-uploading the same file never creates a second copy.`)}
        </p>
        {parseError && <p className="workspace-v7-inline-error" role="alert">{parseError}</p>}
        {busy && !preview && <p className="text-sm text-muted-foreground" role="status">{text("جارِ التحقق…", "Validating…")}</p>}
        {preview && (
          <div data-exs-preview>
            <p className={`mb-2 text-sm font-semibold ${preview.canCommit ? "text-emerald-700" : "text-[#b42318]"}`} role="status">
              {preview.canCommit
                ? text(uiCopy`${preview.total} صف صالح وجاهز للحفظ`, `${preview.total} valid rows ready to save`)
                : text(uiCopy`${preview.errors} صف فيه أخطاء من ${preview.total} — صحّح الملف وأعد رفعه؛ لن يُحفظ شيء.`, `${preview.errors} of ${preview.total} rows have errors — fix the file and upload again; nothing will be saved.`)}
            </p>
            <div className="max-h-[40vh] overflow-auto rounded-xl border border-[var(--counter-line)]">
              <table className="w-full min-w-[520px] text-sm">
                <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
                  <tr>
                    <th className="p-2 text-start">#</th>
                    <th className="p-2 text-start">{text("الصنف", "Item")}</th>
                    <th className="p-2 text-start">IMEI</th>
                    <th className="p-2 text-start">{text("الكمية", "Qty")}</th>
                    <th className="p-2 text-start">{text("الكلفة", "Cost")}</th>
                    <th className="p-2 text-start">{text("الحالة", "Status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map(row => (
                    <tr key={row.index} data-exs-row-ok={row.ok} className={`border-t border-[var(--counter-line)] align-top ${row.ok ? "" : "bg-[#fdf1f0]"}`}>
                      <td className="p-2 font-mono text-xs">{row.index + 2}</td>
                      <td className="p-2"><bdi dir="auto">{row.summary?.name ?? "—"}</bdi></td>
                      <td className="p-2 font-mono text-xs" dir="ltr">{row.summary?.imei ?? "—"}</td>
                      <td className="p-2 font-mono">{row.summary?.quantity ?? "—"}</td>
                      <td className="p-2 font-mono" dir="ltr">{row.summary ? `${row.summary.unitCost.toLocaleString("en-US")} ${row.summary.currency}` : "—"}</td>
                      <td className="p-2">
                        {row.ok
                          ? <span className="flex items-center gap-1 text-emerald-700"><CheckCircle2 className="h-4 w-4" />{text("صالح", "Valid")}</span>
                          : <ul className="space-y-0.5 text-[#b42318]">{row.issues.map((issue, i) => <li key={i} className="flex items-start gap-1"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>{issue.message}</span></li>)}</ul>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[0.6875rem] text-muted-foreground">{text("رقم الصف يطابق رقم السطر في Excel.", "The row number matches the line number in Excel.")}</p>
          </div>
        )}
      </div>
      <div className="pearl05-form-footer workspace-v7-dialog-footer milon-v8-dialog-footer">
        <div className="flex gap-3">
          <Button type="button" variant="outline" className="counter-action-secondary h-11 flex-1" disabled={commit.isPending} onClick={onClose}>{text("إغلاق", "Close")}</Button>
          <Button type="button" className="counter-action-primary h-11 flex-[2] rounded-xl font-semibold" disabled={!preview?.canCommit || busy} onClick={() => void save()}>
            {commit.isPending ? text("جارِ الحفظ…", "Saving…") : text("حفظ الدفعة كاملة", "Save the whole batch")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- History */

function HistoryPanel({ lang, onChanged }: { lang: "ar" | "en"; onChanged: () => void }) {
  const { text } = useWorkspaceLanguage();
  const { isAdmin } = usePermissions();
  const list = trpc.existingStock.list.useQuery({ limit: 100 }, { staleTime: 0, retry: false });
  const [voiding, setVoiding] = useState<{ id: string; name: string } | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const voidMutation = trpc.existingStock.void.useMutation({
    onSuccess: () => {
      toast.success(text("تم الإلغاء وعكس القيد الافتتاحي", "Voided and the opening entry reversed"));
      setVoiding(null); setReason(""); setError(null);
      void list.refetch();
      onChanged();
    },
    onError: cause => setError(cause.message),
  });
  return (
    <div className="workspace-v7-dialog-body space-y-3" data-exs-history>
      {list.isLoading && <p className="text-sm text-muted-foreground" role="status">{text("جارِ التحميل…", "Loading…")}</p>}
      {list.isError && <p className="workspace-v7-inline-error" role="alert">{list.error.message}</p>}
      {list.data && list.data.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{text("لا توجد إضافات بعد.", "No entries yet.")}</p>}
      {list.data && list.data.length > 0 && (
        <div className="overflow-auto rounded-xl border border-[var(--counter-line)]">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-card text-xs text-muted-foreground">
              <tr>
                <th className="p-2 text-start">{text("الصنف", "Item")}</th>
                <th className="p-2 text-start">{text("المصدر", "Source")}</th>
                <th className="p-2 text-start">{text("الكمية", "Qty")}</th>
                <th className="p-2 text-start">{text("الكلفة", "Cost")}</th>
                <th className="p-2 text-start">{text("التاريخ", "Date")}</th>
                <th className="p-2 text-start" />
              </tr>
            </thead>
            <tbody>
              {list.data.map(entry => (
                <tr key={entry.id} className="border-t border-[var(--counter-line)] align-top">
                  <td className="p-2"><bdi dir="auto">{entry.name}</bdi>{entry.imei && <div className="font-mono text-[0.6875rem] text-muted-foreground" dir="ltr">{entry.imei}</div>}</td>
                  <td className="p-2 text-xs">{EXISTING_STOCK_SOURCE_LABELS[entry.source as ExistingStockSource]?.[lang] ?? entry.source}</td>
                  <td className="p-2 font-mono">{entry.quantity}</td>
                  <td className="p-2 font-mono" dir="ltr">{entry.currency === "USD" ? `$${Number(entry.totalCostUsd).toFixed(2)}` : `${Number(entry.totalCostIqd).toLocaleString("en-US")} IQD`}</td>
                  <td className="p-2 font-mono text-xs" dir="ltr">{new Date(entry.createdAt).toLocaleDateString("en-GB")}</td>
                  <td className="p-2">
                    {entry.status === "voided"
                      ? <span className="text-xs font-semibold text-[#b42318]">{text("ملغى", "Voided")}</span>
                      : <Button type="button" variant="outline" size="sm" className="h-9 gap-1" onClick={() => { if (!isAdmin || list.isError || list.isFetching) return; setVoiding({ id: entry.id, name: entry.name }); setReason(""); setError(null); }}><Ban className="h-3.5 w-3.5" />{text("إلغاء", "Void")}</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {voiding && (
        <div className="space-y-3 rounded-xl border border-[#f1c7c3] bg-[#fdf1f0] p-4" role="group" aria-label={text("إلغاء إضافة", "Void an entry")}>
          <p className="text-sm font-bold"><bdi dir="auto">{voiding.name}</bdi></p>
          <p className="text-xs text-muted-foreground">{text("يُلغى الصنف ويُعكس القيد الافتتاحي. لا يُسمح بذلك بعد البيع أو الحجز أو الاستخدام كقطعة غيار أو أي حركة لاحقة.", "The item is removed and its opening entry reversed. Not allowed after a sale, reservation, parts use or any later movement.")}</p>
          <Label htmlFor="exs-void-reason" className={fieldLabel}>{text("سبب الإلغاء *", "Reason *")}</Label>
          <Textarea id="exs-void-reason" rows={2} maxLength={500} value={reason} disabled={voidMutation.isPending} onChange={event => { setReason(event.target.value); setError(null); }} />
          {error && <p className="workspace-v7-inline-error" role="alert">{error}</p>}
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="h-11 flex-1" disabled={voidMutation.isPending} onClick={() => setVoiding(null)}>{text("رجوع", "Back")}</Button>
            <Button type="button" variant="destructive" className="h-11 flex-1" disabled={voidMutation.isPending || reason.trim().length < 3} onClick={() => { if (!isAdmin || voidMutation.isPending || reason.trim().length < 3 || list.isError || list.isFetching) return; voidMutation.mutate({ entryId: voiding.id, reason: reason.trim() }); }}>
              {voidMutation.isPending ? text("جارِ الإلغاء…", "Voiding…") : text("تأكيد الإلغاء", "Confirm void")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
