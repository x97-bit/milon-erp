import React from "react";
import { Package, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  parseRepairAmount,
  type SimpleRepairForm,
  type SimplePartOption,
} from "@/lib/simpleMaintenanceForm";

export function SimpleMaintenanceStockPicker({
  form,
  canParts,
  options,
  loading,
  refreshing,
  error,
  search,
  onSearch,
  onRetry,
  onChange,
}: {
  form: SimpleRepairForm;
  canParts: boolean;
  options: SimplePartOption[];
  loading: boolean;
  refreshing: boolean;
  error: boolean;
  search: string;
  onSearch: (value: string) => void;
  onRetry: () => void;
  onChange: (patch: Partial<SimpleRepairForm>) => void;
}) {
  const { text } = useWorkspaceLanguage();
  const stockMode = form.partSource === "inventory";
  const selected = options.find(part => part.id === form.inventoryId);
  const quantity = parseRepairAmount(form.quantity);
  const available = selected ? Number(selected.availableQuantity) : null;
  const busy = loading || refreshing;
  const remaining =
    available !== null && quantity !== null ? available - quantity : null;
  const invalidQuantity = quantity === null || quantity < 1 || quantity > 1000;
  const exceedsAvailability = remaining !== null && remaining < 0;
  return (
    <section
      className="pearl-stock-picker milon-v8-panel mb-4 space-y-3"
      aria-label={text("مصدر قطعة الغيار", "Spare part source")}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold text-muted-foreground">
          {text("مصدر القطعة", "Part source")}
        </span>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label={text("اختيار مصدر القطعة", "Select part source")}
        >
          <Button
            type="button"
            variant={!stockMode ? "default" : "outline"}
            className={`min-h-11 px-4 ${!stockMode ? "counter-action-primary" : "counter-action-secondary"}`}
            aria-pressed={!stockMode}
            disabled={stockMode && !canParts}
            onClick={() =>
              onChange({ partSource: "manual", inventoryId: "", quantity: "1" })
            }
          >
            {text("من خارج المخزون / بدون قطعة", "Outside inventory / no part")}
          </Button>
          {canParts || stockMode ? (
            <Button
              type="button"
              variant={stockMode ? "default" : "outline"}
              className={`min-h-11 px-4 ${stockMode ? "counter-action-primary" : "counter-action-secondary"}`}
              aria-pressed={stockMode}
              disabled={!canParts}
              onClick={() =>
                onChange({ partSource: "inventory", actualPartCost: "" })
              }
            >
              <Package className="pearl-icon-gap h-4 w-4" />
              {text("قطعة غيار من المخزون", "Inventory spare part")}
            </Button>
          ) : null}
        </div>
      </div>
      {!canParts ? (
        <p className="text-sm text-muted-foreground">
          {text(
            "استخدام قطعة من المخزون يحتاج صلاحية «صرف واسترجاع قطع الصيانة».",
            "Using an inventory part requires the maintenance parts issue and return permission."
          )}
        </p>
      ) : null}
      {stockMode ? (
        <div className="pearl-stock-picker-detail space-y-3 p-4">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_120px]">
            <div className="min-w-0 space-y-3">
              <div>
                <Label
                  htmlFor="simple-repair-part-search"
                  className="mb-2 block"
                >
                  {text("البحث في قطع الغيار فقط", "Search spare parts only")}
                </Label>
                <div className="relative">
                  <Search
                    className="pearl-search-icon pointer-events-none absolute h-4 w-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    id="simple-repair-part-search"
                    value={search}
                    onChange={event => onSearch(event.target.value)}
                    disabled={!canParts}
                    maxLength={100}
                    placeholder={text(
                      "ابحث باسم القطعة أو الموديل",
                      "Search part name or model"
                    )}
                    className="pearl-maintenance-field pearl-search-input h-12 border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)] text-base"
                  />
                </div>
              </div>
              <div>
                <Label
                  htmlFor="simple-repair-stock-part"
                  className="mb-2 block"
                >
                  {text("قطعة الغيار", "Spare part")}
                </Label>
                <Select
                  value={form.inventoryId || "choose"}
                  onValueChange={id => {
                    const part = options.find(option => option.id === id);
                    if (part)
                      onChange({
                        inventoryId: part.id,
                        partDescription: part.name,
                      });
                  }}
                  disabled={!canParts || busy || error}
                >
                  <SelectTrigger
                    id="simple-repair-stock-part"
                    aria-describedby="simple-repair-stock-policy"
                    className="pearl-maintenance-field h-12 border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)] text-base"
                  >
                    <SelectValue
                      placeholder={text(
                        "اختر قطعة الغيار",
                        "Choose spare part"
                      )}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="choose" disabled>
                      {text("اختر قطعة الغيار", "Choose spare part")}
                    </SelectItem>
                    {options.map(part => (
                      <SelectItem key={part.id} value={part.id}>
                        {part.name}
                        {part.model ? ` — ${part.model}` : ""} —{" "}
                        {text("المتاح", "Available")}{" "}
                        {Number(part.availableQuantity)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="sm:self-end">
              <Label htmlFor="simple-repair-quantity" className="mb-2 block">
                {text("الكمية المستخدمة", "Quantity used")}
              </Label>
              <Input
                id="simple-repair-quantity"
                value={form.quantity}
                onChange={event => onChange({ quantity: event.target.value })}
                disabled={!canParts}
                inputMode="numeric"
                dir="ltr"
                maxLength={4}
                aria-invalid={invalidQuantity || exceedsAvailability}
                aria-describedby={
                  invalidQuantity
                    ? "simple-repair-quantity-error"
                    : exceedsAvailability
                      ? "simple-repair-stock-shortage"
                      : "simple-repair-stock-policy"
                }
                className="pearl-maintenance-field h-12 border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)] text-base"
              />
              {invalidQuantity ? (
                <p
                  id="simple-repair-quantity-error"
                  role="status"
                  className="mt-2 text-sm leading-6 text-destructive"
                >
                  {text(
                    "الكمية يجب أن تكون عدداً صحيحاً بين 1 و1000.",
                    "Quantity must be a whole number from 1 to 1000."
                  )}
                </p>
              ) : null}
            </div>
          </div>
          {busy ? (
            <p role="status" className="text-sm text-muted-foreground">
              {text(
                "جاري التحقق من القطع والكمية المتاحة…",
                "Checking parts and availability\u2026"
              )}
            </p>
          ) : null}
          {error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 text-sm text-destructive"
            >
              <p>
                {text(
                  "تعذر تحميل قطع المخزون؛ لم تُعتمد بيانات قديمة.",
                  "Could not load inventory parts; stale data has not been accepted."
                )}
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={onRetry}
                className="counter-action-secondary min-h-11"
              >
                <RefreshCw
                  className="pearl-icon-gap h-4 w-4"
                  aria-hidden="true"
                />{" "}
                {text("إعادة المحاولة", "Retry")}
              </Button>
            </div>
          ) : !busy && canParts && !options.length ? (
            <p role="status" className="text-sm text-muted-foreground">
              {search.trim()
                ? text(
                    "لا توجد قطع متاحة مطابقة للبحث. جرّب اسماً أو موديلًا آخر.",
                    "No available parts match the search. Try another name or model."
                  )
                : text(
                    "لا توجد قطع غيار متاحة في مخزون المتجر حالياً.",
                    "No spare parts are currently available in store inventory."
                  )}
            </p>
          ) : null}
          {!busy && !error && selected ? (
            <div
              className="flex flex-wrap gap-x-6 gap-y-1 text-sm"
              aria-live="polite"
            >
              <p>
                {text("المتاح الآن", "Available now")}:{" "}
                <strong className="tabular-nums">{available}</strong>
              </p>
              {remaining !== null && remaining >= 0 ? (
                <p>
                  {text("المتبقي بعد استخدامها", "Remaining after use")}:{" "}
                  <strong className="tabular-nums">{remaining}</strong>
                </p>
              ) : null}
              {remaining !== null && remaining < 0 ? (
                <p
                  id="simple-repair-stock-shortage"
                  role="alert"
                  className="text-destructive"
                >
                  {text(
                    "الكمية المطلوبة أكبر من المتاح.",
                    "Requested quantity exceeds availability."
                  )}
                </p>
              ) : null}
            </div>
          ) : null}
          {!busy && !error && canParts && form.inventoryId && !selected ? (
            <p role="alert" className="text-sm text-destructive">
              {text(
                "القطعة المختارة لم تعد متاحة. اختر قطعة أخرى أو غيّر مصدرها.",
                "The selected part is no longer available. Choose another part or change its source."
              )}
            </p>
          ) : null}
          <p
            id="simple-repair-stock-policy"
            className="text-sm leading-7 text-muted-foreground"
          >
            {text(
              "تعرض القائمة قطع الغيار فقط، دون الإكسسوارات أو باقي الأصناف. الاختيار الآن لا يسحب ولا يحجز القطعة. تُخصم الكمية مرة واحدة عند «جاهز للتسليم» بعد التحقق من المتاح، وتُسجّل الحركة باسم الموظف ورقم الطلب. الكلفة الفعلية تُقرأ من المخزون؛ سعر الزبون يبقى مستقلاً.",
              "This list contains spare parts only, not accessories or other products. Selecting a part does not issue or reserve it. Quantity is deducted once at Ready for delivery after availability is checked; the movement records the employee and request number. Actual cost comes from inventory; the customer price remains independent."
            )}
          </p>
        </div>
      ) : null}
    </section>
  );
}
