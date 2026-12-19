import { sorani } from "@/lib/sorani";
import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import { useRef, useState } from "react";

export type ContactLocale = "ar" | "en";
export type MilonContactState = "signup" | "trial-active" | "trial-expired" | "paid-expired" | "expired-unknown" | "suspended" | "cancelled" | "store-disabled";

/** Existing official Milon line. No account or customer data belongs in these messages. */
export const OFFICIAL_MILON_WHATSAPP_NUMBER = "9647818853753";

const messages: Record<MilonContactState, Record<ContactLocale, string>> = {
  signup: { ar: "مرحباً ميلون، أحتاج مساعدة في إنشاء حساب متجر.", en: "Hello Milon, I need help creating a store account." },
  "trial-active": { ar: "مرحباً ميلون، أريد معرفة خيارات التفعيل بعد التجربة المجانية.", en: "Hello Milon, I would like to discuss activation options after the free trial." },
  "trial-expired": { ar: "مرحباً ميلون، انتهت التجربة المجانية وأريد معرفة خيارات تفعيل المتجر.", en: "Hello Milon, the free trial has ended. I would like to discuss store activation options." },
  "paid-expired": { ar: "مرحباً ميلون، انتهى اشتراك المتجر وأريد معرفة خيارات التجديد.", en: "Hello Milon, the store subscription has expired. I would like to discuss renewal options." },
  "expired-unknown": { ar: "مرحباً ميلون، انتهت مدة الوصول إلى المتجر وأريد معرفة خيارات التفعيل.", en: "Hello Milon, access to the store has expired. I would like to discuss activation options." },
  suspended: { ar: "مرحباً إدارة ميلون، اشتراك المتجر مجمّد وأحتاج توضيح الحالة والخطوات المسموحة.", en: "Hello Milon administration, the store subscription is suspended. Please explain the status and permitted next steps." },
  cancelled: { ar: "مرحباً إدارة ميلون، اشتراك المتجر ملغي وأحتاج توضيح الحالة والخطوات المسموحة.", en: "Hello Milon administration, the store subscription is cancelled. Please explain the status and permitted next steps." },
  "store-disabled": { ar: "مرحباً إدارة Milon، الوصول إلى المتجر معطّل إداريًا. أرجو توضيح سبب التعطيل والخطوات المسموحة.", en: "Hello Milon administration, store access is disabled administratively. Please explain the reason and permitted next steps." },
};

export function getOfficialMilonContact(state: MilonContactState, locale: ContactLocale | "ckb") {
  const message = locale === "ckb" ? sorani(messages[state].ar) : messages[state][locale];
  return {
    number: `+${OFFICIAL_MILON_WHATSAPP_NUMBER}`,
    message,
    href: `https://wa.me/${OFFICIAL_MILON_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`,
  };
}

/** Copy only: no network, request, receipt or outbound message is created here. */
export function ContactCopyFallback({ locale, message, includeNumber = true, className = "" }: {
  locale: ContactLocale;
  message: string;
  includeNumber?: boolean;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(!includeNumber);
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied" | "error">("idle");
  const copyLock = useRef(false);
  const uiCopy = useDisplayCopy();
  const displayLocale = useDisplayLocale();
  const text = (ar: string, en: string) => locale === "ar" ? uiCopy(ar) : en;
  const copyText = includeNumber ? `+${OFFICIAL_MILON_WHATSAPP_NUMBER}\n${message}` : message;
  const copy = async () => {
    if (copyLock.current) return;
    copyLock.current = true;
    setCopyState("copying");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(copyText);
      setCopyState("copied");
    } catch {
      setCopyState("error");
    } finally {
      copyLock.current = false;
    }
  };
  return (
    <div className={`milon-contact-fallback min-w-0 ${className}`} dir={locale === "ar" ? "rtl" : "ltr"} lang={displayLocale ?? locale}>
      {includeNumber && (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}
          className="milon-contact-toggle min-h-11 w-full rounded-lg px-3 py-2 text-start text-base font-medium text-[var(--milon-ink)] underline underline-offset-4 hover:bg-[var(--milon-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]">
          {text("واتساب ما يفتح؟ انسخ الرقم والرسالة", "WhatsApp won't open? Copy the number and message")}
        </button>
      )}
      {expanded && (
        <div className="space-y-3 rounded-xl border border-[var(--milon-line)] p-3">
          {includeNumber && <p className="select-text text-base font-semibold"><bdi dir="ltr">+{OFFICIAL_MILON_WHATSAPP_NUMBER}</bdi></p>}
          <label className="block text-base leading-relaxed">
            <span className="mb-2 block">{text("نص الرسالة (يمكن تحديده ونسخه يدوياً)", "Message (select and copy manually)")}</span>
            <textarea readOnly value={message} rows={4} dir={locale === "ar" ? "rtl" : "ltr"}
              className="block w-full min-w-0 resize-y select-text rounded-lg border border-[var(--milon-line)] bg-[var(--milon-surface)] p-3 text-base leading-relaxed text-[var(--milon-ink)] [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)]" />
          </label>
          <button type="button" aria-disabled={copyState === "copying"} aria-busy={copyState === "copying"} onClick={() => void copy()}
            className={`${includeNumber ? "counter-action-secondary border border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)]" : "counter-action-primary bg-[var(--milon-action)] text-[var(--milon-action-ink)]"} min-h-11 w-full rounded-xl px-4 py-3 text-base font-semibold hover:brightness-95 aria-disabled:cursor-wait focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]`}>
            {includeNumber ? text("انسخ الرقم والرسالة", "Copy number and message") : text("انسخ رسالة لمدير المتجر", "Copy a message for the store manager")}
          </button>
          <p role="status" aria-live="polite" aria-atomic="true" className="text-base leading-relaxed">
            {copyState === "copying" ? text("جارٍ النسخ…", "Copying…")
              : copyState === "copied" ? text("تم نسخ النص فقط.", "Text copied only.")
              : copyState === "error" ? text("تعذر النسخ. حدد النص الظاهر وانسخه يدوياً.", "Couldn't copy. Select the displayed text and copy it manually.") : ""}
          </p>
        </div>
      )}
    </div>
  );
}
