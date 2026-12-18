import { useDisplayLocale } from "@/lib/displayCopy";
/** Presentation only. The caller supplies server-confirmed status and a fresh verification read. */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ShieldOff, Clock, Ban, LogOut, AlertTriangle, MessageCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSessionLogout } from "@/hooks/useSessionLogout";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { ContactCopyFallback, getOfficialMilonContact, type MilonContactState } from "@/lib/officialMilonContact";

// Keep OFF standalone Batch1 previews free of the capability hook and its providers.
// Optional env supports the existing offline esbuild preview, which has no Vite env.
const OWNER_RENEWAL_CLIENT_OPT_IN = import.meta.env?.VITE_MILON_RENEWAL_REQUESTS === "1";
const OwnerRenewalFeature = lazy(() => import("@/components/renewals/OwnerRenewalFeature"));

export interface SubscriptionBlockedProps {
  status: "suspended" | "expired" | "cancelled";
  audience: "owner" | "employee";
  expiryOrigin: "trial" | "paid" | "unknown";
  onVerify: () => Promise<"inactive" | "active" | "error">;
  /** Only the permitted, safe reason supplied by the server. */
  reason?: string | null;
  endDate?: Date | string | null;
  storeName?: string | null;
  /** Server-confirmed scope only. Omit while the caller is rechecking identity. */
  actorId?: string;
  storeId?: string;
}

export default function SubscriptionBlocked({ status, audience, expiryOrigin, onVerify, reason, endDate, storeName, actorId, storeId }: SubscriptionBlockedProps) {
  const displayLocale = useDisplayLocale();
  const { logout, isPending } = useSessionLogout();
  const { language, isRtl, text } = useWorkspaceLanguage();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const logoutLock = useRef(false);
  const verifyLock = useRef(false);
  const verifyAttempt = useRef(0);
  const mounted = useRef(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [verification, setVerification] = useState<"idle" | "checking" | "inactive" | "active" | "error">("idle");
  const logoutPending = isPending || isLoggingOut;
  const owner = audience === "owner";

  useEffect(() => {
    mounted.current = true;
    titleRef.current?.focus({ preventScroll: true });
    return () => { mounted.current = false; };
  }, []);

  const date = endDate ? new Date(endDate) : null;
  const formattedDate = date && Number.isFinite(date.getTime())
    ? date.toLocaleDateString(displayLocale === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB", {
      timeZone: "Asia/Baghdad", year: "numeric", month: "long", day: "numeric",
    }) : null;
  const statusConfig = {
    suspended: {
      icon: ShieldOff,
      title: text("تم تجميد الاشتراك", "Subscription suspended"),
      label: text("مجمّد", "Suspended"),
      statusClass: "milon-v8-status--warning",
      color: "text-[var(--milon-warning)]",
    },
    expired: {
      icon: Clock,
      title: expiryOrigin === "trial" && owner ? text("انتهت التجربة المجانية", "Free trial expired")
        : expiryOrigin === "unknown" && owner ? text("انتهت مدة الوصول", "Store access expired")
        : text("انتهى الاشتراك", "Subscription expired"),
      label: text("منتهي", "Expired"),
      statusClass: "milon-v8-status--danger",
      color: "text-[var(--milon-danger)]",
    },
    cancelled: {
      icon: Ban,
      title: text("تم إلغاء الاشتراك", "Subscription cancelled"),
      label: text("ملغي", "Cancelled"),
      statusClass: "milon-v8-status--danger",
      color: "text-[var(--milon-danger)]",
    },
  };
  const config = statusConfig[status];
  const Icon = config.icon;
  const description = status === "expired"
    ? !owner ? text("اشتراك المتجر منتهي. التجديد من مسؤولية صاحب المتجر.", "The store subscription has expired. Renewal is the store owner's responsibility.")
      : expiryOrigin === "trial" ? text("انتهت تجربتك المجانية. فعّل اشتراك متجرك حتى ترجع للشغل بنفس الحساب.", "Your free trial has ended. Activate your store subscription to get back to work with the same account.")
      : expiryOrigin === "paid" ? (formattedDate
        ? <>{text("انتهى اشتراك متجرك بتاريخ ", "Your store subscription expired on ")}<bdi>{formattedDate}</bdi>{text(". تقدر تطلب تجديده من هنا.", ". You can request renewal here.")}</>
        : text("انتهى اشتراك متجرك. تقدر تطلب تجديده من هنا.", "Your store subscription has expired. You can request renewal here."))
      : text("انتهت مدة الوصول إلى متجرك. تواصل مع ميلون لمعرفة خيارات التفعيل", "Access to your store has expired. Contact Milon to discuss activation options.")
    : status === "suspended"
      ? owner ? text("تم تجميد اشتراك متجرك. تواصل مع إدارة ميلون لمعرفة السبب والخطوات المسموحة.", "Your store subscription is suspended. Contact Milon administration about the reason and permitted next steps.")
        : text("اشتراك المتجر مجمّد. تواصل مع مدير المتجر لمتابعة الحالة.", "The store subscription is suspended. Contact your store manager to follow up.")
      : owner ? text("تم إلغاء اشتراك متجرك. تواصل مع إدارة ميلون لمعرفة السبب والخطوات المسموحة.", "Your store subscription is cancelled. Contact Milon administration about the reason and permitted next steps.")
        : text("اشتراك المتجر ملغي. تواصل مع مدير المتجر لمتابعة الحالة.", "The store subscription is cancelled. Contact your store manager to follow up.");
  const primaryLabel = status !== "expired" ? text("تواصل مع إدارة ميلون", "Contact Milon administration")
    : expiryOrigin === "trial" ? text("اطلب التفعيل عبر واتساب", "Request activation via WhatsApp")
    : expiryOrigin === "paid" ? text("اطلب التجديد عبر واتساب", "Request renewal via WhatsApp")
    : text("تواصل مع ميلون", "Contact Milon");
  const contactState: MilonContactState = status !== "expired" ? status
    : expiryOrigin === "trial" ? "trial-expired" : expiryOrigin === "paid" ? "paid-expired" : "expired-unknown";
  const contact = getOfficialMilonContact(contactState, displayLocale ?? language);
  const managerMessage = status === "expired"
    ? text("اشتراك المتجر منتهي. التجديد من مسؤولية صاحب المتجر. يرجى متابعة الحالة مع ميلون.", "The store subscription has expired. Renewal is the store owner's responsibility. Please follow up with Milon.")
    : status === "suspended"
      ? text("اشتراك المتجر مجمّد. يرجى متابعة الحالة مع إدارة ميلون.", "The store subscription is suspended. Please follow up with Milon administration.")
      : text("اشتراك المتجر ملغي. يرجى متابعة الحالة مع إدارة ميلون.", "The store subscription is cancelled. Please follow up with Milon administration.");

  const handleVerify = async () => {
    if (verifyLock.current || logoutLock.current || isPending || verification === "active") return;
    verifyLock.current = true;
    const attempt = ++verifyAttempt.current;
    setVerification("checking");
    try {
      const result = await onVerify();
      if (mounted.current && attempt === verifyAttempt.current) setVerification(result === "active" || result === "inactive" ? result : "error");
    } catch {
      if (mounted.current && attempt === verifyAttempt.current) setVerification("error");
    } finally {
      verifyLock.current = false;
    }
  };
  const handleLogout = async () => {
    if (logoutLock.current || isPending) return;
    logoutLock.current = true;
    verifyAttempt.current += 1;
    setIsLoggingOut(true);
    try {
      await logout();
    } finally {
      logoutLock.current = false;
      if (mounted.current) {
        setIsLoggingOut(false);
        setVerification(current => current === "checking" ? "idle" : current);
      }
    }
  };
  const verificationText = verification === "checking" ? text("جارٍ التحقق من التفعيل…", "Checking activation…")
    : verification === "inactive" ? text("لم يتم التفعيل بعد. يمكنك التحقق مرة أخرى.", "Not activated yet. You can check again.")
    : verification === "error" ? text("تعذر التحقق. تحقق من الاتصال وحاول مرة أخرى.", "Couldn't verify. Check your connection and retry.")
    : verification === "active" ? text("تم التفعيل. جارٍ العودة إلى مساحة العمل…", "Activated. Returning to your workspace…") : "";

  const eligibleRenewal = OWNER_RENEWAL_CLIENT_OPT_IN && owner && status === "expired" && !!actorId && !!storeId;
  const ownerContact = (capable: boolean) => <>
    <a data-testid="owner-whatsapp" data-secondary={capable ? "true" : "false"} href={contact.href} target="_blank" rel="noopener noreferrer"
      className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-center text-base font-semibold [overflow-wrap:anywhere] hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)] ${capable ? "border border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)]" : "counter-action-primary bg-[var(--milon-action)] text-[var(--milon-action-ink)]"}`}
      aria-label={`${capable ? text("تواصل عبر واتساب", "Contact via WhatsApp") : primaryLabel} — ${text("يفتح واتساب في نافذة جديدة", "opens WhatsApp in a new window")}`}>
      <MessageCircle className="h-5 w-5 shrink-0" aria-hidden="true" /><span>{capable ? text("تواصل عبر واتساب", "Contact via WhatsApp") : primaryLabel}</span>
    </a>
    <p className="text-base leading-relaxed text-[var(--milon-muted)]">{text("فتح واتساب لا يرسل رسالة من التطبيق، ولا يؤكد طلباً أو دفعاً أو تفعيل اشتراك.", "Opening WhatsApp does not send a message from this app or confirm a request, payment or subscription activation.")}</p>
    <ContactCopyFallback key={`${contactState}-${language}`} locale={language} message={contact.message} />
  </>;

  return (
    <div data-testid="subscription-blocked" data-milon-page="SubscriptionBlocked" className="milon-v8-page flex w-full min-w-0 justify-center bg-[var(--milon-ground)] px-4 py-6 sm:py-8" dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language}>
      <section style={{ maxInlineSize: "36rem", marginInline: "auto" }} className="milon-v8-panel milon-v8-state w-full min-w-0 max-w-lg rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-5 text-[var(--milon-ink)] sm:p-6" aria-labelledby="subscription-blocked-title" aria-describedby="subscription-blocked-description">
        <div className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl border border-[var(--milon-line)] ${config.color}`} aria-hidden="true"><Icon className="h-7 w-7" /></div>
        <div className="mb-6 text-center">
          <h1 ref={titleRef} id="subscription-blocked-title" tabIndex={-1} className="milon-v8-title mx-auto mb-2 w-fit max-w-full rounded-lg text-2xl font-bold text-[var(--milon-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--milon-focus)] sm:text-3xl">{config.title}</h1>
          {storeName && <p className="mt-3 min-w-0 text-lg font-semibold [overflow-wrap:anywhere]"><bdi dir="auto">{storeName}</bdi></p>}
        </div>
        <p id="subscription-blocked-description" className="mb-6 text-center text-base leading-relaxed text-[var(--milon-muted)] [overflow-wrap:anywhere]">{description}</p>
        <dl className="mb-6 space-y-4 rounded-xl border border-[var(--milon-line)] p-4 text-base">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <dt className="text-[var(--milon-muted)]">{text("الحالة", "Status")}</dt>
            <dd className={`${config.statusClass} ${config.color} rounded-lg px-3 py-1 font-medium`}>{config.label}</dd>
          </div>
          {formattedDate && <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <dt className="text-[var(--milon-muted)]">{text("تاريخ الانتهاء", "Expiry date")}</dt>
            <dd className="min-w-0 font-medium [overflow-wrap:anywhere]"><bdi>{formattedDate}</bdi></dd>
          </div>}
          {reason && <div className="min-w-0 border-t border-[var(--milon-line)] pt-4">
            <dt className="mb-1 text-[var(--milon-muted)]">{text("السبب", "Reason")}</dt>
            <dd className="flex min-w-0 items-start gap-2 leading-relaxed"><AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-[var(--milon-warning)]" aria-hidden="true" /><span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><bdi dir="auto">{reason}</bdi></span></dd>
          </div>}
        </dl>
        <div className="mb-6 space-y-3">
          {owner ? eligibleRenewal ? <Suspense fallback={ownerContact(false)}>
            <OwnerRenewalFeature key={JSON.stringify([actorId, storeId])} actorId={actorId!} storeId={storeId!} expiryOrigin={expiryOrigin} endDate={endDate} disabled={logoutPending || verification === "checking" || verification === "active"}>
              {ownerContact}
            </OwnerRenewalFeature>
          </Suspense> : ownerContact(false) : <ContactCopyFallback key={`${status}-${language}`} locale={language} message={managerMessage} includeNumber={false} />}
        </div>
        <div className="mb-4 space-y-3">
          <Button type="button" data-testid="subscription-verify" data-action="verify" variant="outline" onClick={() => void handleVerify()} aria-disabled={verification === "checking" || verification === "active" || logoutPending} aria-busy={verification === "checking"}
            className="h-auto min-h-12 w-full gap-2 whitespace-normal rounded-xl py-3 text-base font-medium">
            <RefreshCw className="h-5 w-5 shrink-0" aria-hidden="true" />
            {verification === "error" ? text("إعادة التحقق من التفعيل", "Retry activation check") : text("تحقق من التفعيل", "Verify activation")}
          </Button>
          <p role="status" aria-live="polite" aria-atomic="true" className={`text-base leading-relaxed ${verification === "active" ? "text-[var(--milon-success)]" : "text-[var(--milon-muted)]"}`}>{verificationText}</p>
        </div>
        <Button type="button" data-testid="subscription-logout" data-action="logout" onClick={() => void handleLogout()} variant="outline" disabled={logoutPending} aria-busy={logoutPending} className="h-auto min-h-12 w-full gap-2 whitespace-normal rounded-xl py-3 text-base font-medium">
          <LogOut className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span role="status" aria-live="polite" aria-atomic="true">{logoutPending ? text("جارٍ تسجيل الخروج…", "Signing out…") : text("تسجيل الخروج", "Sign out")}</span>
        </Button>
      </section>
    </div>
  );
}
