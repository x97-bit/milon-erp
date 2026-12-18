import { useDisplayLocale } from "@/lib/displayCopy";
import { useEffect } from "react";
import { useParams, useLocation } from "wouter";
import { LoaderCircle } from "lucide-react";
import { BrandLogo } from "@/components/branding/BrandLogo";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
} from "@/components/counter/CounterPage";
import { PublicLocaleProvider, usePublicLocale } from "@/components/public/PublicLocale";

/**
 * Referral redirect page
 * URL: /ref/:code
 * Redirects directly to the guided registration flow with the ref query param.
 */
function ReferralContent() {
  const displayLocale = useDisplayLocale();
  const params = useParams<{ code: string }>();
  const [, setLocation] = useLocation();
  const { language, text } = usePublicLocale();

  useEffect(() => {
    setLocation(`/register?ref=${encodeURIComponent(params.code)}`, { replace: true });
  }, [params.code, setLocation]);

  return (
    <CounterPage
      page="referral"
      className="milon-v8-page flex min-h-[100dvh] items-center justify-center bg-[var(--milon-ground)] px-4 py-6"
    >
      <main
        data-milon-page="Referral"
        className="w-full max-w-xl"
        lang={displayLocale ?? language}
        dir={language === "ar" ? "rtl" : "ltr"}
        style={{
          paddingBlockStart: "env(safe-area-inset-top, 0px)",
          paddingBlockEnd: "env(safe-area-inset-bottom, 0px)",
        }}
      >
        <CounterPageHeader
          eyebrow={
            <span className="inline-flex items-center gap-2 text-[var(--milon-ink)]">
              <BrandLogo variant="mark" alt="" width={40} height={40} className="h-10 w-10 dark:hidden" />
              <BrandLogo variant="mark" tone="dark" alt="" width={40} height={40} className="hidden h-10 w-10 dark:block" />
              <span data-xm-brand="platform" dir="ltr">X-Milon</span>
            </span>
          }
          title={text("دعوة المتجر", "Store invitation")}
        />

        <CounterPanel className="milon-v8-panel mt-4">
          <div className="milon-v8-state flex items-start gap-4" role="status" aria-live="polite" aria-atomic="true">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-action)]">
              <LoaderCircle className="h-6 w-6 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="m-0 text-lg font-extrabold leading-7 text-[var(--milon-ink)]">
                {text("جاري التحويل...", "Redirecting...")}
              </p>
              <p className="milon-v8-muted mt-1 text-base leading-7 text-[var(--milon-muted)]">
                {text(
                  "يتم تجهيز نموذج التسجيل المرتبط بدعوتك. لا تحتاج إلى أي إجراء الآن.",
                  "Your invitation-linked registration form is being prepared. No action is needed now.",
                )}
              </p>
            </div>
          </div>
        </CounterPanel>
      </main>
    </CounterPage>
  );
}

export default function Referral() {
  return <PublicLocaleProvider><ReferralContent /></PublicLocaleProvider>;
}
