import React, { lazy, Suspense, type ReactNode } from "react";
import { CounterPanel } from "@/components/counter/CounterPage";
import type { MaintenanceAdvanced } from "./v6GMaintenanceCommands";

const MaintenanceAnalyticsPanel = lazy(() =>
  import("@/components/maintenance/MaintenanceAnalyticsPanel").then(module => ({ default: module.MaintenanceAnalyticsPanel }))
);
const MaintenanceEnterprisePanel = lazy(() =>
  import("@/components/maintenance/MaintenanceEnterprisePanel").then(module => ({ default: module.MaintenanceEnterprisePanel }))
);

/** Optional report/enterprise presentation, never the owner of a repair transaction. */
export function V6GMaintenanceAdvanced({ text, loading, advanced, toggleAdvanced, closeAdvanced }: {
  text: (ar: string, en: string) => string;
  loading: ReactNode;
  advanced: MaintenanceAdvanced;
  toggleAdvanced: (value: Exclude<MaintenanceAdvanced, null>) => unknown;
  closeAdvanced: () => boolean;
}) {
  return (
    <CounterPanel
      title={text("التقارير والخدمات المتقدمة", "Reports & advanced services")}
      className="pearl-maintenance-advanced milon-v8-panel"
    >
      <details className="group" onToggle={event => {
        // A refused close must preserve both the visible tool and its mounted draft.
        if (!event.currentTarget.open && !closeAdvanced()) event.currentTarget.open = true;
      }}>
        <summary className="min-h-11 cursor-pointer py-2 font-semibold text-[var(--milon-ink)]">
          {text("فتح أدوات التقارير والمؤسسات الاختيارية", "Open optional reporting & enterprise tools")}
        </summary>
        <p className="mt-3 text-muted-foreground">
          {text("تشمل هذه الأدوات التقارير والطابور الحالي والمواعيد والعقود؛ وهي اختيارية للاستلام والتسليم اليومي.", "These tools include reports, the current queue, appointments and contracts; they are optional for daily reception and delivery.")}
        </p>
        <div className="xm-torino-control-group mt-3 flex flex-wrap gap-2">
          {([
            ["analytics", "تقرير الصيانة", "Maintenance report"],
            ["enterprise", "خدمة المؤسسات والعقود", "Enterprise services & contracts"],
          ] as const).map(([value, label, english]) => (
            <button type="button" key={value} aria-pressed={advanced === value}
              className={`min-h-11 px-4 font-semibold ${advanced === value ? "counter-action-primary" : "counter-action-secondary"}`}
              onClick={() => toggleAdvanced(value)}>
              {text(label, english)}
            </button>
          ))}
        </div>
        <Suspense fallback={loading}>
          {advanced === "analytics" ? <div className="mt-4"><MaintenanceAnalyticsPanel /></div>
            : advanced === "enterprise" ? <div className="mt-4"><MaintenanceEnterprisePanel /></div> : null}
        </Suspense>
      </details>
    </CounterPanel>
  );
}
