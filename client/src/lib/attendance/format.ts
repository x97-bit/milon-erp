// Client helpers for the smart attendance screens (error text adapted from Dawam client/src/lib/format.ts).
import { TRPCClientError } from "@trpc/client";

export function attendanceErrMsg(e: unknown, fallback = "حدث خطأ غير متوقع. أعد المحاولة") {
  if (e instanceof TRPCClientError) {
    const msg = String(e.message || "");
    const code = (e.data as { code?: string } | undefined)?.code;
    if (code === "TOO_MANY_REQUESTS") return msg || "محاولات كثيرة خلال وقت قصير. انتظر قليلاً ثم أعد المحاولة";
    if (code === "UNAUTHORIZED") return "انتهت الجلسة. سجّل الدخول من جديد";
    if (msg.startsWith("[") || msg.startsWith("{")) return "تحقق من البيانات المدخلة";
    if (/fetch|network/i.test(msg)) return "تعذّر الاتصال بالخادم. تحقق من الإنترنت وأعد المحاولة";
    return msg || fallback;
  }
  if (e instanceof Error) {
    if (e.name === "NotAllowedError") return "تم إلغاء التحقق أو انتهت مهلته. أعد المحاولة";
    if (e.name === "InvalidStateError") return "هذا الجهاز مسجّل مسبقاً لهذا الموظف";
    if (e.name === "SecurityError") return "المتصفح منع العملية. افتح الموقع مباشرة من Safari أو Chrome (وليس داخل نافذة مضمّنة)";
    if (e.name === "AbortError") return "تم إلغاء العملية";
    return e.message || fallback;
  }
  return fallback;
}

const timeFmt = new Intl.DateTimeFormat("ar-IQ-u-nu-latn", { timeZone: "Asia/Baghdad", hour: "2-digit", minute: "2-digit", hour12: true });
const dateFmt = new Intl.DateTimeFormat("ar-IQ-u-nu-latn", { timeZone: "Asia/Baghdad", weekday: "long", day: "numeric", month: "long" });
const shortDateFmt = new Intl.DateTimeFormat("ar-IQ-u-nu-latn", { timeZone: "Asia/Baghdad", day: "2-digit", month: "2-digit", year: "numeric" });

/** Epoch ms -> Baghdad clock time such as "08:05 ص". */
export function attendanceTime(ms: number | null | undefined) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  return timeFmt.format(new Date(ms));
}

/** YYYY-MM-DD -> long Arabic date (weekday, day, month). */
export function attendanceDayLabel(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return dateFmt.format(new Date(Date.UTC(y, m - 1, d, 9)));
}

export function attendanceShortDate(ms: number | null | undefined) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  return shortDateFmt.format(new Date(ms));
}

/** "HH:MM" (24h) -> "08:00 ص". */
export function attendanceClock(hhmm: string | null | undefined) {
  if (!hhmm) return "—";
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const suffix = h < 12 ? "ص" : "م";
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${String(hh).padStart(2, "0")}:${String(m).padStart(2, "0")} ${suffix}`;
}

/** Minutes -> "3 س 05 د" / "45 د". */
export function attendanceDuration(min: number | null | undefined) {
  if (!min || min <= 0) return "0 د";
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? `${h} س ${String(m).padStart(2, "0")} د` : `${m} د`;
}

export function attendanceDistance(m: number | null | undefined) {
  if (m === null || m === undefined || !Number.isFinite(m)) return "—";
  return m >= 1000 ? `${(m / 1000).toFixed(1)} كم` : `${Math.round(m)} م`;
}

/** Waze link (owner preference) for a coordinate. */
export function wazeLink(lat: number, lng: number) {
  return `https://waze.com/ul?ll=${lat.toFixed(6)}%2C${lng.toFixed(6)}&navigate=yes`;
}
