import { useDisplayLocale } from "@/lib/displayCopy";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

/** Chunk-only workspace fallback. Static paint, no timers, data reads or chrome. */
export function RouteLoader() {
  const displayLocale = useDisplayLocale();
  const { language, isRtl, text } = useWorkspaceLanguage();
  const label = text("جاري فتح الصفحة", "Opening page");
  return (
    <div data-launcher-route-pending data-workspace-route-skeleton role="status" aria-live="polite" aria-busy="true" aria-label={label}
      lang={displayLocale ?? language} dir={isRtl ? "rtl" : "ltr"} className="min-h-[55vh] space-y-5 p-4 text-foreground md:p-6">
      <span className="text-sm text-muted-foreground">{label}…</span>
      <div aria-hidden="true" className="space-y-5">
        <div className="h-7 w-48 max-w-full rounded-md bg-muted" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[0, 1, 2].map(key => <div key={key} className="h-24 rounded-xl border border-border bg-muted/50" />)}
        </div>
        <div className="space-y-3 rounded-xl border border-border p-4">
          {[0, 1, 2, 3].map(key => <div key={key} className="h-10 rounded-md bg-muted/60" />)}
        </div>
      </div>
    </div>
  );
}
