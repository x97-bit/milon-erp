import { readWorkspaceLocale } from "@/contexts/WorkspaceLocale";
import { sorani } from "@/lib/sorani";
import { cn } from "@/lib/utils";
import { isChunkLoadError, reloadOnceForStaleChunks } from "@/lib/chunkReload";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  reference: string;
}

class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, reference: "" };
  }

  static getDerivedStateFromError(error: Error): State {
    const reference = globalThis.crypto?.randomUUID?.().slice(0, 8) || Date.now().toString(36);
    return { hasError: true, error, reference };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // A page from a previous release cannot load its old chunks; reload once.
    if (isChunkLoadError(error) && reloadOnceForStaleChunks()) return;
    // Keep diagnostic detail in developer tooling only; never render it to production users.
    console.error(`[UI Error ${this.state.reference}]`, error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    const locale = readWorkspaceLocale();
    const copy = (ar: string, en: string) => locale === "ckb" ? sorani(ar) : locale === "en" ? en : ar;

    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6" lang={locale} dir={locale === "en" ? "ltr" : "rtl"}>
        <div className="flex w-full max-w-lg flex-col items-center rounded-3xl border border-border bg-card p-8 text-center shadow-sm">
          <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
            <AlertTriangle size={30} aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-black text-foreground">{copy("تعذر عرض هذه الصفحة", "This page could not be displayed")}</h1>
          <p className="mt-3 text-sm font-medium leading-7 text-muted-foreground">
            {copy("لم تتأثر بياناتك. أعد تحميل الصفحة، وإذا تكرر الخطأ زوّد مسؤول النظام بالمرجع", "Your data was not affected. Reload the page. If this happens again, give your administrator this reference:")}
            <span className="mx-1 font-mono font-bold text-foreground" dir="ltr">{this.state.reference}</span>.
          </p>

          {import.meta.env.DEV && this.state.error && (
            <details className="mt-5 w-full rounded-xl bg-muted p-3 text-start">
              <summary className="cursor-pointer text-xs font-bold text-muted-foreground">{copy("تفاصيل التطوير", "Developer details")}</summary>
              <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap text-xs text-muted-foreground" dir="ltr">
                {this.state.error.stack || this.state.error.message}
              </pre>
            </details>
          )}

          <button
            type="button"
            onClick={() => window.location.reload()}
            className={cn(
              "mt-7 flex min-h-11 items-center gap-2 rounded-xl px-5 py-2 font-bold",
              "bg-primary text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20",
            )}
          >
            <RotateCcw size={17} aria-hidden="true" />
            {copy("إعادة تحميل الصفحة", "Reload page")}
          </button>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
