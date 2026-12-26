import { Spinner } from "@/components/ui/spinner";
import { useState, useEffect } from "react";
import {
  Bell,
  BellOff,
  CreditCard,
  Package,
  Shield,
  Wrench,
  Banknote,
  Clock,
  MessageSquare,
  BarChart3,
  Save,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

const THRESHOLDS = [
  { key: "lowStockThreshold", fallback: 5, label: ["حد المخزون العام", "General stock minimum", "کەمترین کۆگای گشتی"] },
  { key: "installmentOverdueDays", fallback: 1, label: ["أيام تأخير القسط", "Installment overdue days", "ڕۆژەکانی دواخستنی قیست"] },
  { key: "debtOverdueDays", fallback: 7, label: ["أيام تأخير الدين", "Debt overdue days", "ڕۆژەکانی دواخستنی قەرز"] },
] as const;
type ThresholdKey = typeof THRESHOLDS[number]["key"];
const MAX_THRESHOLD = 2_147_483_647;

const DEFAULT_PREFS = [
  {
    key: "installmentOverdue",
    label: ["أقساط متأخرة", "Overdue installments"],
    description: [
      "تنبيه عند تأخر عميل عن موعد القسط",
      "Alert when a customer's installment is overdue",
    ],
    icon: CreditCard,
  },
  {
    key: "lowStock",
    label: ["مخزون منخفض", "Low stock"],
    description: [
      "تنبيه عند وصول منتج للحد الأدنى أو نفاذه",
      "Alert when a product reaches minimum stock or runs out",
    ],
    icon: Package,
  },
  {
    key: "warrantyExpiring",
    label: ["ضمان ينتهي قريباً", "Warranty expiring soon"],
    description: [
      "تنبيه قبل 7 أيام من انتهاء ضمان عميل",
      "Alert 7 days before a customer's warranty expires",
    ],
    icon: Shield,
  },
  {
    key: "maintenanceReady",
    label: ["صيانة جاهزة", "Repair ready"],
    description: [
      "تنبيه عند اكتمال صيانة جهاز وجاهزيته للتسليم",
      "Alert when a repaired device is ready for delivery",
    ],
    icon: Wrench,
  },
  {
    key: "debtOverdue",
    label: ["ديون متأخرة", "Overdue debts"],
    description: [
      "تنبيه عند تجاوز دين لموعد الاستحقاق",
      "Alert when a debt passes its due date",
    ],
    icon: Banknote,
  },
  {
    key: "subscriptionExpiring",
    label: ["اشتراك ينتهي قريباً", "Subscription expiring soon"],
    description: [
      "تنبيه قبل 3 أيام من انتهاء اشتراك المتجر",
      "Alert 3 days before the store subscription expires",
    ],
    icon: Clock,
  },
  {
    key: "supportReply",
    label: ["رد على تذكرة دعم", "Support ticket reply"],
    description: [
      "تنبيه عند رد الإدارة على تذكرة دعم",
      "Alert when administration replies to a support ticket",
    ],
    icon: MessageSquare,
  },
  {
    key: "dailySummary",
    label: ["ملخص يومي", "Daily summary"],
    description: [
      "لقطة مبيعات اليوم مع وقت القطع بتوقيت بغداد، تتحدث عند كل فحص وليست إقفالاً",
      "Today's sales snapshot with Baghdad cutoff time, refreshed on each check; not a final close",
    ],
    icon: BarChart3,
  },
];

export function NotificationPreferences({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void } = {}) {
  const { text, isRtl, locale } = useWorkspaceLanguage();
  const [prefs, setPrefs] = useState<Record<string, boolean>>({});
  const [thresholds, setThresholds] = useState<Record<ThresholdKey, string>>({ lowStockThreshold: "5", installmentOverdueDays: "1", debtOverdueDays: "7" });
  const [hasChanges, setHasChanges] = useState(false);
  const [saveError, setSaveError] = useState("");
  useEffect(() => {
    onDirtyChange?.(hasChanges);
    return () => onDirtyChange?.(false);
  }, [hasChanges, onDirtyChange]);
  const {
    data: savedPrefs,
    isLoading,
    isError,
    refetch,
  } = trpc.storeNotifications.getPreferences.useQuery();
  const updatePrefsMutation =
    trpc.storeNotifications.updatePreferences.useMutation({
      onSuccess: () => {
        toast.success(
          text("تم حفظ تفضيلات الإشعارات", "Notification preferences saved")
        );
        setSaveError("");
        setHasChanges(false);
      },
      onError: () => {
        const message = text(
          "تعذّر حفظ تفضيلات الإشعارات. بقيت مسودتك دون تغيير.",
          "Could not save notification preferences. Your draft is unchanged."
        );
        setSaveError(message);
        toast.error(message);
      },
    });
  useEffect(() => {
    // Do not interpret a failed reading as all-enabled saved preferences,
    // or let a background reading replace an unsaved draft.
    if (isLoading || isError || hasChanges || updatePrefsMutation.isPending)
      return;
    const prefMap: Record<string, boolean> = {};
    DEFAULT_PREFS.forEach(p => {
      prefMap[p.key] = savedPrefs
        ? (savedPrefs as Record<string, unknown>)[p.key] !== false
        : true;
    });
    setPrefs(prefMap);
    setThresholds(Object.fromEntries(THRESHOLDS.map(field => [field.key, String(savedPrefs?.[field.key] ?? field.fallback)])) as Record<ThresholdKey, string>);
  }, [savedPrefs, isLoading, isError]);
  const togglePref = (key: string) => {
    if (updatePrefsMutation.isPending) return;
    setPrefs(prev => ({ ...prev, [key]: !prev[key] }));
    setHasChanges(true);
  };
  const toggleAll = (enabled: boolean) => {
    if (updatePrefsMutation.isPending) return;
    const newPrefs: Record<string, boolean> = {};
    DEFAULT_PREFS.forEach(p => {
      newPrefs[p.key] = enabled;
    });
    setPrefs(newPrefs);
    setHasChanges(true);
  };
  const handleSave = () => {
    if (updatePrefsMutation.isPending || isError || isLoading) return;
    setSaveError("");
    const values = Object.fromEntries(THRESHOLDS.map(field => [field.key, Number(thresholds[field.key])])) as Record<ThresholdKey, number>;
    if (THRESHOLDS.some(field => thresholds[field.key].trim() === "" || !Number.isSafeInteger(values[field.key]) || values[field.key] < 0 || values[field.key] > MAX_THRESHOLD)) {
      setSaveError(locale === "ckb" ? "ژمارەیەکی تەواوی نەنەرێنی بۆ سنوورەکان بنووسە." : text("أدخل أعداداً صحيحة غير سالبة للعتبات.", "Enter non-negative whole numbers for thresholds."));
      return;
    }
    updatePrefsMutation.mutate({ ...prefs, ...values });
  };
  if (isLoading)
    return (
      <div
        role="status"
        className="milon-v8-state flex items-center justify-center gap-2 py-8"
      >
        <Spinner className="w-5 h-5"
          aria-hidden="true"
        />
        {text(
          "جارٍ تحميل تفضيلات الإشعارات...",
          "Loading notification preferences..."
        )}
      </div>
    );
  if (isError)
    return (
      <div role="alert" className="milon-v8-state milon-v8-status--danger">
        <p>
          {text(
            "تعذّر تحميل تفضيلات الإشعارات. لم تُعرض القيم الافتراضية كإعدادات محفوظة.",
            "Could not load notification preferences. Defaults are not shown as saved preferences."
          )}
        </p>
        <Button
          variant="outline"
          className="mt-3 min-h-12"
          onClick={() => void refetch()}
        >
          {text("إعادة المحاولة", "Retry")}
        </Button>
      </div>
    );
  const enabledCount = Object.values(prefs).filter(Boolean).length;
  return (
    <div
      className="space-y-4"
      dir={isRtl ? "rtl" : "ltr"}
      aria-busy={updatePrefsMutation.isPending}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Bell
            className="w-5 h-5 shrink-0 milon-v8-muted"
            aria-hidden="true"
          />
          <p className="text-base milon-v8-muted">
            <bdi dir="ltr">
              {enabledCount}/{DEFAULT_PREFS.length}
            </bdi>{" "}
            {text("نوع مفعّل", "types enabled")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => toggleAll(true)}
            disabled={updatePrefsMutation.isPending}
            className="min-h-12 rounded-xl"
          >
            <Bell className="w-4 h-4 me-1" aria-hidden="true" />
            {text("تفعيل الكل", "Enable all")}
          </Button>
          <Button
            variant="outline"
            onClick={() => toggleAll(false)}
            disabled={updatePrefsMutation.isPending}
            className="min-h-12 rounded-xl"
          >
            <BellOff className="w-4 h-4 me-1" aria-hidden="true" />
            {text("إيقاف الكل", "Disable all")}
          </Button>
        </div>
      </div>
      <p className="text-base milon-v8-muted">
        {text(
          "تفضيلات الإشعارات لها حفظ مستقل عن بيانات الفاتورة.",
          "Notification preferences are saved separately from invoice details."
        )}
      </p>
      <fieldset className="grid gap-3 rounded-xl border border-[var(--milon-line)] p-3" disabled={updatePrefsMutation.isPending}>
        <legend className="px-1 font-semibold">{locale === "ckb" ? "سنوورەکانی ئاگادارکردنەوە" : text("عتبات التنبيهات", "Alert thresholds")}</legend>
        <p className="text-base milon-v8-muted">
          {locale === "ckb" ? "سنووری تایبەتی کاڵا ئەگەر لە سفر گەورەتر بێت پێشەنگە؛ سفر یان بەتاڵ سنووری گشتی بەکاردەهێنێت. دواخستن بە ڕۆژی بەغدا هەژمار دەکرێت؛ سفر واتە یەکەم ڕۆژی دوای بەرواری دانەوە." : text(
            "حد الصنف الموجب له الأولوية؛ الصفر أو القيمة الفارغة يرث الحد العام. التأخير بأيام بغداد؛ 0 يعني أول يوم بعد الاستحقاق وليس يوم الاستحقاق.",
            "A positive product minimum takes precedence; zero or empty inherits the general minimum. Overdue days use Baghdad dates; 0 means the first day after the due date, never the due date itself."
          )}
        </p>
        {THRESHOLDS.map(field => (
          <label key={field.key} className="grid gap-2 text-base" htmlFor={`notification-${field.key}`}>
            {locale === "ckb" ? field.label[2] : text(field.label[0], field.label[1])}
            <input id={`notification-${field.key}`} type="number" min={0} max={MAX_THRESHOLD} step={1} inputMode="numeric" dir="ltr"
              className="min-h-12 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] px-3"
              value={thresholds[field.key]}
              onChange={event => { setThresholds(previous => ({ ...previous, [field.key]: event.target.value })); setHasChanges(true); }} />
          </label>
        ))}
      </fieldset>
      <div className="grid gap-3">
        {DEFAULT_PREFS.map(pref => {
          const Icon = pref.icon;
          return (
            <div
              key={pref.key}
              className="flex items-start sm:items-center justify-between gap-3 p-3 sm:p-4 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)]"
            >
              <div className="flex items-start gap-3 min-w-0">
                <Icon
                  className="w-5 h-5 mt-1 shrink-0 milon-v8-muted"
                  aria-hidden="true"
                />
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p
                    id={`notification-${pref.key}-label`}
                    className="text-base font-semibold"
                  >
                    {text(pref.label[0], pref.label[1])}
                  </p>
                  <p
                    id={`notification-${pref.key}-description`}
                    className="text-base milon-v8-muted mt-1"
                  >
                    {locale === "ckb" && pref.key === "dailySummary"
                      ? "وێنەی فرۆشتنی ئەمڕۆ بە کاتی بەغدا؛ لە هەر پشکنینێکدا نوێ دەکرێتەوە و داخستنی کۆتایی نییە."
                      : text(pref.description[0], pref.description[1])}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(prefs[pref.key])}
                aria-labelledby={`notification-${pref.key}-label`}
                aria-describedby={`notification-${pref.key}-description`}
                onClick={() => togglePref(pref.key)}
                disabled={updatePrefsMutation.isPending}
                className="flex min-h-12 min-w-12 shrink-0 flex-col items-center justify-center gap-1 rounded-xl px-1 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]"
              >
                <span
                  className={`relative block w-11 h-6 rounded-full ${prefs[pref.key] ? "bg-[var(--milon-action)]" : "bg-[var(--milon-muted)]"}`}
                  aria-hidden="true"
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-[var(--milon-action-ink)] ${prefs[pref.key] ? "end-0.5" : "start-0.5"}`}
                  />
                </span>
                <span className="text-sm milon-v8-muted" aria-hidden="true">
                  {prefs[pref.key] ? text("مفعّل", "On") : text("متوقف", "Off")}
                </span>
              </button>
            </div>
          );
        })}
      </div>
      {saveError && (
        <p role="alert" className="milon-v8-state milon-v8-status--danger">
          {saveError}
        </p>
      )}
      {hasChanges && (
        <div className="space-y-2">
          <p role="status" className="text-base milon-v8-muted">
            {text(
              "تفضيلات الإشعارات: مسودة غير محفوظة.",
              "Notification preferences: unsaved draft."
            )}
          </p>
          <Button
            onClick={handleSave}
            disabled={updatePrefsMutation.isPending}
            className="counter-action-primary w-full min-h-12"
          >
            {updatePrefsMutation.isPending ? (
              <Spinner className="w-4 h-4 me-2"
                aria-hidden="true"
              />
            ) : (
              <Save className="w-4 h-4 me-2" aria-hidden="true" />
            )}
            {updatePrefsMutation.isPending
              ? text("جارٍ حفظ الإشعارات...", "Saving notifications...")
              : text("حفظ تفضيلات الإشعارات", "Save notification preferences")}
          </Button>
        </div>
      )}
    </div>
  );
}
