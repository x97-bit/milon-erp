import { Spinner } from "@/components/ui/spinner";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

type OperationalQueryStateProps = {
  kind: "loading" | "error";
  title: string;
  description?: string;
  onRetry?: () => void;
  compact?: boolean;
};

/** Keep fetch failures distinct from an authoritative empty business result. */
export function OperationalQueryState({
  kind,
  title,
  description,
  onRetry,
  compact = false,
}: OperationalQueryStateProps) {
  const { text } = useWorkspaceLanguage();
  const isError = kind === "error";
  const Icon = isError ? AlertCircle : Spinner;

  return (
    <div
      className={`rounded-2xl border bg-card text-foreground ${isError ? "border-amber-300" : "border-border"} ${compact ? "px-4 py-6" : "px-5 py-10 sm:px-8"}`}
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      aria-busy={!isError}
      data-operational-query-state={kind}
    >
      <div className="mx-auto flex max-w-xl flex-col items-center gap-2 text-center">
        <span className={`flex h-11 w-11 items-center justify-center rounded-xl ${isError ? "bg-amber-50 text-amber-800" : "bg-muted text-foreground"}`}>
          <Icon className={isError ? "h-5 w-5" : "h-9 w-9"} aria-hidden="true" />
        </span>
        <h2 className="text-base font-bold sm:text-lg">{title}</h2>
        {description && <p className="text-sm leading-6 text-muted-foreground">{description}</p>}
        {isError && onRetry && (
          <Button type="button" variant="outline" onClick={onRetry} className="mt-2 min-h-11 min-w-36 gap-2 border-border bg-card text-foreground">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {text("إعادة المحاولة", "Retry")}
          </Button>
        )}
      </div>
    </div>
  );
}
