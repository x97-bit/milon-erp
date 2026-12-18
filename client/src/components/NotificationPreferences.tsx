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
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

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
      "ملخص نهاية اليوم بعدد المبيعات والإيرادات",
      "End-of-day summary of sales count and revenue",
    ],
    icon: BarChart3,
  },
];

export function NotificationPreferences({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void } = {}) {
  const { text, isRtl } = useWorkspaceLanguage();
  const [prefs, setPrefs] = useState<Record<string, boolean>>({});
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
    // Original individual boolean fields matching the backend schema.
    updatePrefsMutation.mutate(prefs as any);
  };
  if (isLoading)
    return (
      <div
        role="status"
        className="milon-v8-state flex items-center justify-center gap-2 py-8"
      >
        <Loader2
          className="w-5 h-5 animate-spin motion-reduce:animate-none"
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
                    {text(pref.description[0], pref.description[1])}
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
              <Loader2
                className="w-4 h-4 me-2 animate-spin motion-reduce:animate-none"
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
