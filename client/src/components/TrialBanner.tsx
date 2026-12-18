import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import { CalendarClock, Hourglass, MessageCircle } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { arabicDayUnit, arabicHourUnit, formatArabicDays, formatArabicHours, formatTrialDate, type TrialUrgency } from "@shared/trial";
import { ContactCopyFallback, getOfficialMilonContact } from "@/lib/officialMilonContact";

/** Backward-compatible Arabic link; the rendered view uses its explicit locale. */
export const TRIAL_SUBSCRIBE_URL = getOfficialMilonContact("trial-active", "ar").href;

const HEADLINE: Record<TrialUrgency, string> = {
  calm: "أنت في الفترة التجريبية المجانية",
  soon: "الفترة التجريبية تقترب من نهايتها",
  final: "اليوم الأخير من الفترة التجريبية",
};
const HEADLINE_EN: Record<TrialUrgency, string> = {
  calm: "You are on your free trial",
  soon: "Your free trial is ending soon",
  final: "The final day of your free trial",
};
export interface TrialBannerViewProps {
  daysRemaining: number;
  hoursRemaining: number;
  totalDays: number;
  dayNumber: number;
  endDate: Date;
  urgency: TrialUrgency;
  locale?: "ar" | "en";
}

/** Presentation-only locale; dates, duration and subscription destination remain unchanged. */
export function TrialBannerView({ daysRemaining, hoursRemaining, totalDays, dayNumber, endDate, urgency, locale = "ar" }: TrialBannerViewProps) {
  const uiCopy = useDisplayCopy();
  const kurdish = useDisplayLocale() === "ckb";
  const isFinal = urgency === "final";
  const english = locale === "en";
  const unit = kurdish ? (isFinal ? "کاتژمێر" : "ڕۆژ") : isFinal ? (hoursRemaining === 1 ? "hour" : "hours") : (daysRemaining === 1 ? "day" : "days");
  const remainingLabel = english || kurdish ? `${isFinal ? hoursRemaining : daysRemaining} ${unit}` : isFinal ? formatArabicHours(hoursRemaining) : formatArabicDays(daysRemaining);
  const usedPercent = Math.round((dayNumber / totalDays) * 100);
  const Icon = isFinal ? Hourglass : CalendarClock;
  const stepLabel = kurdish ? `ڕۆژی ${dayNumber} لە ${totalDays}` : english ? `Day ${dayNumber} of ${totalDays}` : `اليوم ${dayNumber} من ${totalDays}`;
  const contact = getOfficialMilonContact("trial-active", kurdish ? "ckb" : locale);
  return (
    <section className="launcher-trial" data-urgency={urgency} role="status" lang={kurdish ? "ckb" : locale} dir={english ? "ltr" : "rtl"}
      aria-label={kurdish ? `تاقیکردنەوەی بەخۆڕایی: ${remainingLabel} لە ${totalDays} ڕۆژ ماوە` : english ? `Free trial: ${remainingLabel} remaining out of ${totalDays} days` : uiCopy`الفترة التجريبية: متبقٍ ${remainingLabel} من ${formatArabicDays(totalDays)}`}>
      <div className="launcher-trial-count" aria-hidden="true">
        <Icon className="launcher-trial-icon" size={18} strokeWidth={2} />
        <strong>{isFinal ? hoursRemaining : daysRemaining}</strong>
        <span>{english || kurdish ? unit : isFinal ? arabicHourUnit(hoursRemaining) : arabicDayUnit(daysRemaining)}</span>
      </div>
      <div className="launcher-trial-body">
        <p className="launcher-trial-title">{english ? HEADLINE_EN[urgency] : uiCopy(HEADLINE[urgency])}</p>
        <p className="launcher-trial-text">
          {english ? "Remaining " : uiCopy("متبقٍ ")}<b>{remainingLabel}</b> · {english ? "ends on " : uiCopy("تنتهي في ")}<bdi dir="ltr">{formatTrialDate(endDate)}</bdi>
        </p>
        <div className="launcher-trial-progress">
          <div className="launcher-trial-track" role="progressbar" aria-label={english ? "Trial days used" : uiCopy("أيام التجربة المستخدمة")}
            aria-valuemin={1} aria-valuemax={totalDays} aria-valuenow={dayNumber} aria-valuetext={stepLabel}>
            <span className="launcher-trial-fill" style={{ width: `${usedPercent}%` }} />
          </div>
          <span className="launcher-trial-step">{stepLabel}</span>
        </div>
        <ContactCopyFallback key={locale} locale={locale} message={contact.message} className="mt-2" />
      </div>
      <a className="launcher-trial-cta" href={contact.href} target="_blank" rel="noopener noreferrer"
        aria-label={english ? "Subscribe now — opens WhatsApp in a new window" : uiCopy("اشترك الآن — يفتح WhatsApp في نافذة جديدة")}>
        <MessageCircle size={16} strokeWidth={2.2} aria-hidden="true" /><span>{english ? "Subscribe now" : uiCopy("اشترك الآن")}</span>
      </a>
    </section>
  );
}

/** Hidden while loading/on error/paid, and for employees; locale never affects the query. */
export function TrialBanner({ enabled, locale = "ar" }: { enabled: boolean; locale?: "ar" | "en" }) {
  const { data } = trpc.users.trialStatus.useQuery(undefined, { enabled, staleTime: 5 * 60 * 1000, refetchInterval: 30 * 60 * 1000, retry: false });
  if (!enabled || !data) return null;
  return <TrialBannerView daysRemaining={data.daysRemaining} hoursRemaining={data.hoursRemaining} totalDays={data.totalDays}
    dayNumber={data.dayNumber} endDate={new Date(data.endDate)} urgency={data.urgency} locale={locale} />;
}
