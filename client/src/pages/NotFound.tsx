/* Presentation-only recovery screen; navigation and route guards stay unchanged. */
import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CircleAlert, Home } from "lucide-react";
import { Link, useLocation } from "wouter";
import { MilonBrand } from "@/components/branding/MilonBrand";
import { CounterPage, CounterPanel } from "@/components/counter/CounterPage";
import { PublicLocaleProvider, usePublicLocale } from "@/components/public/PublicLocale";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

type RecoveryLocale = {
  language: "ar" | "en";
  text: (arabic: string, english: string) => string;
};

function RecoveryContent({ language, text, standalone = false }: RecoveryLocale & { standalone?: boolean }) {
  const [, setLocation] = useLocation();
  const BackArrow = language === "ar" ? ArrowRight : ArrowLeft;

  return (
    <CounterPanel className="milon-v8-panel w-full max-w-2xl [&_.counter-panel-body]:p-0">
      <div className="milon-v8-state flex min-w-0 flex-col px-5 py-6 sm:px-8 sm:py-8">
        <div className="counter-status milon-v8-status--neutral w-fit gap-2">
          <CircleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{text("خطأ 404", "Error 404")}</span>
        </div>
        <h1 id="not-found-title" className="milon-v8-title mt-4 text-2xl font-extrabold leading-normal text-[var(--milon-ink)] sm:text-[28px]">
          {text("الصفحة غير موجودة", "Page not found")}
        </h1>
        <p className="milon-v8-muted mt-3 max-w-xl text-base font-medium leading-8 text-[var(--milon-muted)]">
          {text(
            standalone ? "الرابط الذي فتحته غير صحيح أو أن الصفحة نُقلت. يمكنك العودة إلى الموقع الرئيسي." : "الرابط الذي فتحته غير صحيح أو أن الصفحة نُقلت. يمكنك العودة إلى شاشة التطبيقات والمتابعة من هناك.",
            standalone ? "The link you opened is incorrect or the page has moved. You can return to the public home page." : "The link you opened is incorrect or the page has moved. You can return to the apps screen and continue from there.",
          )}
        </p>
        <div className="mt-6 flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <Link
            href={standalone ? "/" : "/dashboard"}
            className="counter-action-primary inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 py-2 text-base font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]"
          >
            <Home className="h-5 w-5 shrink-0" aria-hidden="true" />
            {standalone ? text("الصفحة الرئيسية", "Home page") : text("شاشة التطبيقات", "Apps screen")}
          </Link>
          <button
            type="button"
            onClick={() => window.history.length > 1 ? window.history.back() : setLocation(standalone ? "/" : "/dashboard", { replace: true })}
            aria-describedby="not-found-back-description"
            className="counter-action-secondary inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 py-2 text-base font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]"
          >
            <BackArrow className="h-5 w-5 shrink-0" aria-hidden="true" />
            {text("الصفحة السابقة", "Previous page")}
          </button>
        </div>
        <p id="not-found-back-description" className="milon-v8-muted mt-3 text-base leading-7 text-[var(--milon-muted)]">
          {text("الرجوع يفتح الصفحة السابقة في سجل المتصفح.", "Back opens the previous page in your browser history.")}
        </p>
      </div>
    </CounterPanel>
  );
}

function EmbeddedRecovery() {
  const locale = useWorkspaceLanguage();
  return (
    <section lang={locale.language} dir={locale.isRtl ? "rtl" : "ltr"} aria-labelledby="not-found-title" className="mx-auto flex w-full min-w-0 justify-center py-6 sm:py-8">
      <RecoveryContent {...locale} />
    </section>
  );
}

function StandaloneRecovery() {
  const locale = usePublicLocale();
  return (
    <div lang={locale.language} dir={locale.language === "ar" ? "rtl" : "ltr"}>
      <CounterPage page="not-found" className="flex min-h-[100dvh] flex-col px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pt-[max(1.5rem,env(safe-area-inset-top))]">
        <header className="mx-auto flex min-h-16 w-full max-w-6xl flex-wrap items-center gap-4 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] px-4 py-2 sm:px-5">
          <Link href="/" aria-label={locale.text("الصفحة الرئيسية", "Home page")}><MilonBrand compact /></Link>
        </header>
        <main className="mx-auto flex w-full min-w-0 max-w-6xl flex-1 items-center justify-center py-6 sm:py-10" aria-labelledby="not-found-title">
          <RecoveryContent {...locale} standalone />
        </main>
        <footer className="milon-v8-muted mx-auto w-full max-w-6xl border-t border-[var(--milon-line)] pt-4 text-center text-sm font-medium text-[var(--milon-muted)]" dir="ltr">
          © Milon ERP
        </footer>
      </CounterPage>
    </div>
  );
}

export default function NotFound() {
  const rootRef = useRef<HTMLDivElement>(null);
  // Start with content only, then inspect the actual ancestor before paint.
  // This avoids copying route-prefix rules or adding a second main to a shell.
  const [embedded, setEmbedded] = useState(true);
  useLayoutEffect(() => {
    setEmbedded(Boolean(rootRef.current?.parentElement?.closest("main")));
  }, []);

  return (
    <div ref={rootRef} data-milon-page="NotFound" className="milon-v8-page w-full min-w-0 bg-[var(--milon-ground)] text-[var(--milon-ink)]">
      {embedded ? <EmbeddedRecovery /> : <PublicLocaleProvider><StandaloneRecovery /></PublicLocaleProvider>}
    </div>
  );
}
