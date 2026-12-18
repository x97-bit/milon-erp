import type { LucideIcon } from "lucide-react";
import { AlertCircle, Inbox, Loader2, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

/** Public styling hooks retained for the separate internal maintenance queue. */
export const maintenanceHeaderBadgeClass =
  "pearl-maintenance-pill inline-flex items-center gap-2 tabular-nums";
export const maintenanceHeaderActionClass =
  "counter-action-primary inline-flex min-h-12 items-center justify-center gap-2 rounded-lg px-5 font-semibold";

export function MaintenanceQueueHeader({
  eyebrow,
  title,
  description,
  action,
  badges,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: ReactNode;
  badges?: ReactNode;
}) {
  return (
    <section className="pearl-maintenance-queue-header" data-maintenance-header>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="pearl-maintenance-eyebrow">{eyebrow}</p>
          <h2 className="mt-1 text-2xl font-semibold text-foreground">
            {title}
          </h2>
          <p className="mt-2 max-w-2xl leading-7 text-muted-foreground">
            {description}
          </p>
          {badges ? (
            <div className="mt-3 flex flex-wrap gap-2">{badges}</div>
          ) : null}
        </div>
        {action ? <div className="flex shrink-0">{action}</div> : null}
      </div>
    </section>
  );
}

// Keep caller API names; legacy decorative tones now map to semantic Pearl roles.
const toneClasses = {
  slate: "pearl-maintenance-tone-neutral",
  amber: "pearl-maintenance-tone-warning",
  emerald: "pearl-maintenance-tone-success",
  sky: "pearl-maintenance-tone-neutral",
  violet: "pearl-maintenance-tone-neutral",
  rose: "pearl-maintenance-tone-danger",
} as const;

export function MaintenanceKpiCard({
  icon: Icon,
  label,
  value,
  helper,
  tone = "slate",
}: {
  icon: LucideIcon;
  label: string;
  value: number | string;
  helper?: string;
  tone?: keyof typeof toneClasses;
}) {
  return (
    <div className="pearl-maintenance-metric min-w-0">
      <div className="flex items-start gap-3">
        <div className={`pearl-maintenance-metric-icon ${toneClasses[tone]}`}>
          <Icon className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="font-semibold text-muted-foreground">{label}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
            {value}
          </p>
          {helper ? (
            <p className="mt-1 leading-6 text-muted-foreground">{helper}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function MaintenanceListState({
  state,
  title,
  description,
  onRetry,
  action,
}: {
  state: "loading" | "error" | "empty";
  title?: string;
  description?: string;
  onRetry?: () => void;
  action?: ReactNode;
}) {
  const { text } = useWorkspaceLanguage();
  const Icon =
    state === "loading" ? Loader2 : state === "error" ? AlertCircle : Inbox;
  return (
    <div
      className="pearl-maintenance-list-state"
      data-state={state}
      role={state === "error" ? "alert" : "status"}
    >
      <div className="pearl-maintenance-state-icon">
        <Icon
          className={`h-6 w-6 ${state === "loading" ? "animate-spin" : ""}`}
          aria-hidden="true"
        />
      </div>
      <h3 className="mt-4 text-lg font-semibold text-foreground">
        {title ||
          (state === "loading"
            ? text("جاري تحميل طابور الصيانة", "Loading maintenance queue")
            : state === "error"
              ? text("تعذر تحميل الصيانة", "Could not load maintenance")
              : text("لا توجد طلبات هنا", "No requests here"))}
      </h3>
      <p className="mt-2 max-w-md leading-7 text-muted-foreground">
        {description ||
          (state === "loading"
            ? text(
                "يتم جلب أحدث الحالات والتكليفات من الخادم.",
                "Fetching current statuses and assignments from the server."
              )
            : state === "error"
              ? text(
                  "تحقق من الاتصال ثم أعد المحاولة. لم نعرض أرقاماً مؤقتة أو صفوفاً ناقصة.",
                  "Check your connection and retry. No temporary amounts or incomplete rows are displayed."
                )
              : text(
                  "ستظهر الطلبات هنا عند تسجيلها أو عند تغيير الفلاتر.",
                  "Requests appear here when received or when filters change."
                ))}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {state === "error" && onRetry ? (
          <Button variant="outline" onClick={onRetry}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {text("إعادة المحاولة", "Retry")}
          </Button>
        ) : null}
        {action}
      </div>
    </div>
  );
}
