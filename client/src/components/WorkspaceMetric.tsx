import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { CounterIcon } from "@/components/counter/CounterIcon";

/**
 * Quiet operational KPI tile.
 *
 * One visual language for every summary figure in the store workspace:
 * white surface, hairline border, small tinted icon, label above value.
 * Tone only tints the icon chip and, for `alert`, the value — amounts are
 * never painted orange/green so financial figures stay formal.
 */
export type WorkspaceMetricTone = "navy" | "green" | "orange" | "alert" | "neutral";

const iconTone: Record<WorkspaceMetricTone, string> = {
  navy: "bg-[#eef1f5] text-[#112b4f]",
  green: "bg-[#e9f2f0] text-[#2f6b62]",
  orange: "bg-[#f8ede4] text-[#8e451c]",
  alert: "bg-red-50 text-red-700",
  neutral: "bg-[#f0eee9] text-[#516274]",
};

export function WorkspaceMetric({
  icon: Icon,
  label,
  value,
  helper,
  tone = "navy",
  valueDir,
  className = "",
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  helper?: ReactNode;
  tone?: WorkspaceMetricTone;
  /** Use "ltr" for currency strings mixing Latin digits and symbols. */
  valueDir?: "ltr" | "rtl";
  className?: string;
}) {
  return (
    <div
      className={`workspace-metric counter-metric milon-v8-panel min-w-0 rounded-[3px] border border-border bg-card px-4 py-3.5 text-card-foreground ${className}`}
      data-metric-tone={tone}
    >
      <div className="flex items-center gap-2.5">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[3px] ${iconTone[tone]}`}>
          <CounterIcon icon={Icon} kind="metric" />
        </span>
        <p className="min-w-0 text-[0.8125rem] font-semibold leading-5 text-muted-foreground">{label}</p>
      </div>
      <p
        className={`milon-v8-number mt-2.5 text-[1.375rem] font-extrabold leading-tight tabular-nums [overflow-wrap:anywhere] ${tone === "alert" ? "text-red-700 milon-v8-status--danger" : "text-foreground"}`}
        data-metric-value
      >
        {/* Figures wrap instead of being cut off; LTR currency strings are
            isolated so they stay aligned with the RTL label. */}
        {valueDir ? <bdi dir={valueDir}>{value}</bdi> : value}
      </p>
      {helper ? <p className="milon-v8-muted mt-1 text-xs leading-5 text-muted-foreground">{helper}</p> : null}
    </div>
  );
}
