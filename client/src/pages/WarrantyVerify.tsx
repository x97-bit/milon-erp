/**
 * Public Warranty Verification Page
 * Accessible without login - customers scan QR code to verify warranty
 */
import { Spinner } from "@/components/ui/spinner";
import "@/styles/public-secondary.css";
import { useEffect, useRef, useState } from "react";
import {
  ShieldCheck,
  ShieldX,
  Search,
  Calendar,
  Clock,
  CheckCircle2,
  XCircle,
  Store,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MilonBrand } from "@/components/branding/MilonBrand";
import { PublicLocaleProvider, usePublicLocale } from "@/components/public/PublicLocale";
import { LanguageChoice } from "@/components/LanguageChoice";
import {
  CounterPage,
  CounterPageHeader,
  CounterToolbar,
} from "@/components/counter/CounterPage";

interface VerifyResult {
  success: boolean;
  verified: boolean;
  error?: string;
  warranty?: {
    warrantyNumber: string;
    status: string;
    warrantyType: string;
    startDate: string;
    endDate: string;
    durationDays: number;
    daysRemaining: number;
    isActive: boolean;
  };
  store?: {
    name: string;
  } | null;
}

const WARRANTY_TYPES: Record<string, readonly [string, string]> = {
  comprehensive: ["شاملة", "Comprehensive"],
  screen: ["شاشة فقط", "Screen only"],
  battery: ["بطارية فقط", "Battery only"],
  software: ["سوفتوير", "Software"],
  custom: ["مخصصة", "Custom"],
};

function WarrantyVerifyContent() {
  const { language, locale, isRtl, setLanguage, text } = usePublicLocale();
  const [warrantyNumber, setWarrantyNumber] = useState("");
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [checkedNumber, setCheckedNumber] = useState("");
  const [connectionError, setConnectionError] = useState(false);
  // Synchronous guard covers repeated Enter presses before React renders pending.
  const requestPending = useRef(false);
  const qr = useRef<{ number: string; key?: string } | null>(null);

  // Preserve the wn QR deep link, but start its read outside render.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const wn = params.get("wn");
    if (wn) {
      qr.current = { number: wn.trim(), key: params.get("k") || undefined };
      setWarrantyNumber(wn);
      void verifyWarranty(wn);
    }
  }, []);

  async function verifyWarranty(number?: string) {
    const wn = (number || warrantyNumber).trim();
    const verifyKey = qr.current?.number === wn ? qr.current.key : undefined;
    if (!wn || requestPending.current) return;
    requestPending.current = true;
    setLoading(true);
    setSearched(true);
    setCheckedNumber(wn);
    setConnectionError(false);
    setResult(null);
    try {
      const res = await fetch(`/api/public/warranty/verify/${encodeURIComponent(wn)}${verifyKey ? `?k=${encodeURIComponent(verifyKey)}` : ""}`);
      if (!res.ok) throw new Error("Warranty verification unavailable");
      const data: VerifyResult = await res.json();
      setResult(data);
    } catch {
      // Transport failure is not a server verdict about the warranty.
      setConnectionError(true);
    } finally {
      requestPending.current = false;
      setLoading(false);
    }
  }

  const previousResult = searched && !loading && warrantyNumber.trim() !== checkedNumber.trim();
  const warrantyType = result?.warranty ? WARRANTY_TYPES[result.warranty.warrantyType] : undefined;
  const serverError = result?.error === "تعذر التحقق من رقم الضمان"
    ? text("تعذر التحقق من رقم الضمان", "Unable to verify this warranty number")
    : result?.error;
  const inactiveLabel = result?.warranty?.status === "voided"
    ? text("الضمان ملغى", "Warranty voided")
    : result?.warranty?.status === "claimed"
      ? (locale === "ckb" ? "گەرەنتی بەکارهاتووە" : text("الضمان مستخدم", "Warranty claimed"))
      : result?.warranty?.status === "expired"
        ? text("الضمان منتهٍ", "Warranty expired")
        : (locale === "ckb" ? "گەرەنتی چالاک نییە" : text("الضمان غير ساري", "Warranty inactive"));

  return (
    <div data-milon-page="WarrantyVerify" lang={locale} dir={isRtl ? "rtl" : "ltr"} className="milon-v8-page min-h-dvh bg-[var(--milon-ground)] text-[var(--milon-ink)]">
      <CounterPage page="warranty-verify" className="min-h-dvh">
        <main className="mx-auto flex w-full min-w-0 max-w-2xl flex-col gap-6 px-4 py-4 sm:px-6 sm:py-6" style={{ paddingTop: "max(1rem, env(safe-area-inset-top))", paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}>
          <div className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-[var(--milon-line)] bg-[var(--milon-header)] px-3 sm:px-4">
            <MilonBrand compact />
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm font-bold text-[var(--milon-muted)]">{text("خدمة الضمان", "Warranty service")}</span>
              <LanguageChoice locale={locale} onChange={setLanguage} className="counter-action-secondary min-h-11 rounded-md border border-input bg-background px-3 text-sm font-medium" label={text("لغة الموقع", "Site language")} />
            </div>
          </div>

          <CounterPageHeader
            className="milon-v8-title"
            eyebrow={text("خدمة ما بعد البيع", "After-sales service")}
            title={text("تحقق من الضمان", "Verify your warranty")}
            subtitle={text("أدخل رقم الضمان المطبوع على البطاقة للتحقق من صلاحيته.", "Enter the warranty number printed on your card to check its validity.")}
            icon={ShieldCheck}
          />

          <section className="counter-panel milon-v8-panel min-w-0" aria-label={text("البحث عن الضمان", "Warranty search")}>
            <CounterToolbar label={text("البحث عن الضمان", "Warranty search")} className="milon-v8-toolbar border-0 border-b border-[var(--milon-line)] bg-[var(--milon-header)] p-4 sm:p-5">
              <label htmlFor="warranty-verify-number" className="min-w-0 flex-1 text-base font-bold text-[var(--milon-ink)]">
                {text("رقم الضمان", "Warranty number")}
              </label>
              <div className="flex w-full min-w-0 flex-col gap-3 sm:flex-row sm:items-center">
                <Input
                  id="warranty-verify-number"
                  value={warrantyNumber}
                  onChange={(e) => setWarrantyNumber(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void verifyWarranty();
                    }
                  }}
                  readOnly={loading}
                  placeholder="WR-2026-XXXX"
                  aria-describedby="warranty-verify-help"
                  className="h-12 min-w-0 flex-1 border-[var(--milon-line)] bg-[var(--milon-surface)] px-4 text-center font-mono text-base font-bold tracking-wider text-[var(--milon-ink)] focus-visible:border-[var(--milon-focus)] focus-visible:ring-[var(--milon-focus)]/20"
                  dir="ltr"
                />
                <Button
                  onClick={() => void verifyWarranty()}
                  disabled={loading || !warrantyNumber.trim()}
                  aria-label={loading ? text("جارٍ التحقق من الضمان", "Verifying the warranty") : text("تحقق من الضمان", "Verify the warranty")}
                  className="counter-action-primary h-12 shrink-0 px-5"
                >
                  {loading ? (
                    <Spinner className="size-5" aria-hidden="true" />
                  ) : (
                    <Search className="size-5" aria-hidden="true" />
                  )}
                  <span>{loading ? text("جارٍ التحقق…", "Verifying…") : text("تحقق", "Verify")}</span>
                </Button>
              </div>
            </CounterToolbar>
            <p id="warranty-verify-help" className="p-4 text-base leading-7 text-[var(--milon-muted)] sm:p-5">
              {text("أدخل الرقم كما يظهر على بطاقة الضمان، أو استخدم رابط رمز QR المرفق بها.", "Enter the number as shown on your warranty card, or use the QR code link on the card.")}
            </p>
          </section>

          <div id="warranty-verify-result" role="status" aria-live="polite" aria-atomic="true" aria-busy={loading}>
            {searched && (
              <section className="counter-panel milon-v8-panel min-w-0" aria-label={text("نتيجة التحقق من الضمان", "Warranty verification result")}>
                <div className="border-b border-[var(--milon-line)] p-4 sm:px-6">
                  <p className="text-base font-bold text-[var(--milon-ink)]">
                    {text("نتيجة الرقم:", "Result for number:")} <bdi dir="ltr" className="milon-v8-number font-mono [overflow-wrap:anywhere]">{checkedNumber}</bdi>
                  </p>
                  {previousResult && (
                    <p className="milon-v8-status--warning mt-2 text-base leading-7">
                      {text("هذه نتيجة الرقم السابق، وليست للرقم المعدّل. اضغط تحقق لفحص الرقم الحالي.", "This result belongs to the previous number, not your edited number. Select Verify to check the current number.")}
                    </p>
                  )}
                </div>
                {loading ? (
                  <div className="milon-v8-state p-6 text-center sm:p-8">
                    <Spinner className="mx-auto mb-3 size-10" aria-hidden="true" />
                    <p className="text-base font-bold text-[var(--milon-ink)]">{text("جارٍ التحقق…", "Verifying…")}</p>
                  </div>
                ) : connectionError ? (
                  <div className="milon-v8-state p-6 text-center sm:p-8">
                    <ShieldX className="mx-auto mb-3 size-11 text-[var(--milon-warning)]" aria-hidden="true" />
                    <h2 className="milon-v8-section-title mb-2 text-xl font-extrabold text-[var(--milon-ink)]">{text("تعذر التحقق الآن", "Unable to verify right now")}</h2>
                    <p className="text-base leading-7 text-[var(--milon-muted)]">
                      {text("تعذر الاتصال بخدمة التحقق. لم يتم تأكيد حالة الضمان. احتفظ بالرقم وحاول مجددًا باستخدام زر تحقق.", "The verification service could not be reached. The warranty status has not been confirmed. Keep the number and try again using Verify.")}
                    </p>
                  </div>
                ) : result?.verified && result.warranty ? (
                  <>
                    <div className="border-b border-[var(--milon-line)] bg-[var(--milon-surface)] px-5 py-6 text-center sm:px-6">
                      {result.warranty.isActive ? (
                        <>
                          <CheckCircle2 className="mx-auto mb-2 size-11 text-[var(--milon-success)]" aria-hidden="true" />
                          <h2 className="milon-v8-section-title text-xl font-extrabold text-[var(--milon-success)]">{text("الضمان ساري", "Warranty active")}</h2>
                          <p className="mt-1 text-base font-bold text-[var(--milon-success)]">
                            {text("متبقي", "Remaining:")} <bdi dir="ltr" className="milon-v8-number">{result.warranty.daysRemaining}</bdi> {text("يوم", result.warranty.daysRemaining === 1 ? "day" : "days")}
                          </p>
                        </>
                      ) : (
                        <>
                          <XCircle className="mx-auto mb-2 size-11 text-[var(--milon-danger)]" aria-hidden="true" />
                          <h2 className="milon-v8-section-title text-xl font-extrabold text-[var(--milon-danger)]">
                            {inactiveLabel}
                          </h2>
                        </>
                      )}
                    </div>

                    <dl className="divide-y divide-[var(--milon-line)]">
                      <div className="grid min-w-0 gap-1 px-5 py-4 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-center sm:gap-4 sm:px-6">
                        <dt className="flex items-center gap-2 text-base font-bold text-[var(--milon-muted)]">
                          <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
                          {text("رقم الضمان", "Warranty number")}
                        </dt>
                        <dd className="milon-v8-number min-w-0 font-mono text-base font-extrabold text-[var(--milon-ink)] [overflow-wrap:anywhere]" dir="ltr">
                          {result.warranty.warrantyNumber}
                        </dd>
                      </div>

                      <div className="grid grid-cols-1 divide-y divide-[var(--milon-line)] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                        <div className="grid min-w-0 gap-1 px-5 py-4 sm:px-6">
                          <dt className="flex items-center gap-2 text-base font-bold text-[var(--milon-muted)]">
                            <Calendar className="size-4 shrink-0" aria-hidden="true" />
                            {text("تاريخ البدء", "Start date")}
                          </dt>
                          <dd className="milon-v8-number min-w-0 text-base font-bold text-[var(--milon-ink)] [overflow-wrap:anywhere]" dir="ltr">
                            {result.warranty.startDate}
                          </dd>
                        </div>
                        <div className="grid min-w-0 gap-1 px-5 py-4 sm:px-6">
                          <dt className="flex items-center gap-2 text-base font-bold text-[var(--milon-muted)]">
                            <Clock className="size-4 shrink-0" aria-hidden="true" />
                            {text("تاريخ الانتهاء", "End date")}
                          </dt>
                          <dd className="milon-v8-number min-w-0 text-base font-bold text-[var(--milon-ink)] [overflow-wrap:anywhere]" dir="ltr">
                            {result.warranty.endDate}
                          </dd>
                        </div>
                      </div>

                      <div className="grid min-w-0 gap-1 px-5 py-4 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-center sm:gap-4 sm:px-6">
                        <dt className="flex items-center gap-2 text-base font-bold text-[var(--milon-muted)]">
                          <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
                          {text("نوع الضمان", "Warranty type")}
                        </dt>
                        <dd className="min-w-0 text-base font-bold text-[var(--milon-ink)] [overflow-wrap:anywhere]" dir="auto">
                          {warrantyType ? text(warrantyType[0], warrantyType[1]) : result.warranty.warrantyType}
                        </dd>
                      </div>

                      {result.store && (
                        <div className="grid min-w-0 gap-1 px-5 py-4 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-center sm:gap-4 sm:px-6">
                          <dt className="flex items-center gap-2 text-base font-bold text-[var(--milon-muted)]">
                            <Store className="size-4 shrink-0" aria-hidden="true" />
                            {text("معلومات المحل", "Store information")}
                          </dt>
                          <dd className="min-w-0 text-base font-bold text-[var(--milon-ink)] [overflow-wrap:anywhere]"><bdi dir="auto">{result.store.name}</bdi></dd>
                        </div>
                      )}
                    </dl>
                  </>
                ) : (
                  <div className="milon-v8-state p-6 text-center sm:p-8">
                    <ShieldX className="mx-auto mb-3 size-11 text-[var(--milon-danger)]" aria-hidden="true" />
                    <h2 className="milon-v8-section-title mb-2 text-xl font-extrabold text-[var(--milon-ink)]">{text("لم يتم تأكيد الضمان", "Warranty not confirmed")}</h2>
                    <p className="text-base leading-7 text-[var(--milon-muted)]" dir="auto">
                      {serverError || text("تأكد من رقم الضمان وحاول مرة أخرى", "Check the warranty number and try again")}
                    </p>
                  </div>
                )}
              </section>
            )}
          </div>
        </main>
      </CounterPage>
    </div>
  );
}

export default function WarrantyVerify() {
  return <PublicLocaleProvider><WarrantyVerifyContent /></PublicLocaleProvider>;
}
