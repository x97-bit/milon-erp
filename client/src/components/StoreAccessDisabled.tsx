import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import { useId } from "react";
import { Lock } from "lucide-react";
import { getOfficialMilonContact, type ContactLocale } from "@/lib/officialMilonContact";

/** Match only the existing authoritative denial, never message text alone. */
export function isStoreAccessDisabled(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const denial = error as { data?: unknown; message?: unknown };
  if (typeof denial.data !== "object" || denial.data === null) return false;
  return (denial.data as { code?: unknown }).code === "FORBIDDEN"
    && denial.message === "STORE_DISABLED";
}

/** No role, subscription state, or permission is inferred from this denial. */
export function StoreAccessDisabled({ locale, embedded = false, onRetry }: {
  locale: ContactLocale;
  embedded?: boolean;
  onRetry?: () => void;
}) {
  const titleId = useId();
  const uiCopy = useDisplayCopy();
  const displayLocale = useDisplayLocale();
  const text = (ar: string, en: string) => locale === "ar" ? uiCopy(ar) : en;
  const contact = getOfficialMilonContact("store-disabled", displayLocale ?? locale);
  const Heading = embedded ? "h2" : "h1";
  const content = (
    <section role="alert" aria-labelledby={titleId} data-testid="store-access-disabled" data-embedded={embedded}
      lang={displayLocale ?? locale} dir={locale === "ar" ? "rtl" : "ltr"}
      className="milon-v8-state milon-v8-status--warning w-full min-w-0 max-w-2xl space-y-3 rounded-xl border p-4 text-start text-base leading-relaxed [overflow-wrap:anywhere]">
      <div className="flex items-center gap-2">
        <Lock className="h-5 w-5 shrink-0" aria-hidden="true" />
        <Heading id={titleId} className="text-lg font-semibold">
          {text("الوصول إلى المتجر معطّل", "Store access is disabled")}
        </Heading>
      </div>
      <p>{text("تم تعطيل الوصول إلى هذا المتجر إداريًا.", "Access to this store has been disabled administratively.")}</p>
      <p>{text(
        "إذا كنت مالك المتجر، تواصل مع إدارة Milon للاستفسار عبر رقم واتساب الرسمي أدناه. إذا كنت موظفًا، أبلغ مدير المتجر بتعطيل الوصول.",
        "If you own the store, contact Milon administration with an inquiry using the official WhatsApp number below. If you are an employee, inform your store manager that access is disabled.",
      )}</p>
      <p className="select-text font-semibold"><bdi dir="ltr">{contact.number}</bdi></p>
      <div className="space-y-1">
        <p>{text("نص استفسار للمالك (يمكن تحديده ونسخه):", "Inquiry for the owner (select and copy):")}</p>
        <p className="select-text">{contact.message}</p>
      </div>
      {onRetry ? (
        <button type="button" onClick={onRetry}
          className="min-h-11 rounded-xl border border-[var(--milon-line)] px-4 py-3 font-semibold hover:bg-[var(--milon-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]">
          {text("إعادة التحقق من الوصول", "Check access again")}
        </button>
      ) : null}
    </section>
  );
  return embedded ? content : (
    <main className="flex min-h-screen items-center justify-center bg-[var(--milon-surface)] p-4 text-[var(--milon-ink)] sm:p-6">
      {content}
    </main>
  );
}
