import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "wouter";
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Building2,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  HelpCircle,
  LockKeyhole,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  Store,
  User,
} from "lucide-react";
import { BrandLogo } from "@/components/branding/BrandLogo";
import {
  PublicFooter,
  PublicHeader,
  PublicShell,
} from "@/components/public/PublicShell";
import {
  PublicLocaleProvider,
  usePublicLocale,
} from "@/components/public/PublicLocale";
import "@/styles/public-secondary.css";
import "@/styles/registration-legal-dialog.css";
import { trpc } from "@/lib/trpc";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { TermsDocument } from "./Terms";
import { PrivacyDocument } from "./Privacy";
import { resetSessionQueriesForIdentityHandoff } from "@/lib/sessionQueryCache";
import { publishSessionChange } from "@/lib/sessionEvents";
import { ContactCopyFallback, getOfficialMilonContact } from "@/lib/officialMilonContact";

const STEPS = [
  {
    number: 1,
    title: "معلوماتك",
    titleEn: "Your details",
    short: "المالك",
    shortEn: "Owner",
  },
  {
    number: 2,
    title: "معلومات المتجر",
    titleEn: "Store details",
    short: "المتجر",
    shortEn: "Store",
  },
  {
    number: 3,
    title: "بيانات الدخول",
    titleEn: "Sign-in details",
    short: "الحساب",
    shortEn: "Account",
  },
] as const;

type Step = 1 | 2 | 3;
type FieldName =
  | "fullName"
  | "phone"
  | "storeName"
  | "city"
  | "email"
  | "password"
  | "confirmPassword";
type FormData = Record<FieldName, string>;
type FieldErrors = Partial<Record<FieldName, string>>;

const INITIAL_FORM: FormData = {
  fullName: "",
  phone: "",
  storeName: "",
  city: "",
  email: "",
  password: "",
  confirmPassword: "",
};

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

const registerScreenTokens = {
  "--secondary-line": "var(--milon-line)",
  "--secondary-radius": "12px",
} as CSSProperties;

function normalizePhone(value: string) {
  return value
    .trim()
    .replace(/[٠-٩]/g, digit => String(ARABIC_DIGITS.indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String(PERSIAN_DIGITS.indexOf(digit)))
    .replace(/[\s()\-]/g, "");
}

function hasLetterAndNumber(value: string) {
  return /[A-Za-z\u0600-\u06FF]/.test(value) && /\d/.test(value);
}

function warmStoreWorkspace() {
  return Promise.allSettled([
    import("@/components/AppLayout"),
    import("./StoreAppLauncher"),
  ]);
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p
      className="milon-v8-status--danger mt-2 text-base font-bold leading-6 text-[var(--milon-danger)]"
      role="alert"
    >
      {message}
    </p>
  );
}

function RegistrationInput({
  id,
  label,
  icon: Icon,
  error,
  hint,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & {
  id: string;
  label: string;
  icon: typeof User;
  error?: string;
  hint?: string;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-2 block text-base font-extrabold text-[var(--milon-ink)]"
      >
        {label}
      </label>
      <div className="relative">
        <Icon
          className="pointer-events-none absolute end-4 top-1/2 h-[19px] w-[19px] -translate-y-1/2 text-[var(--milon-muted)]"
          aria-hidden="true"
        />
        <input
          id={id}
          aria-invalid={Boolean(error)}
          aria-describedby={
            error ? `${id}-error` : hint ? `${id}-hint` : undefined
          }
          className={`h-12 w-full rounded-[10px] border bg-[var(--milon-surface)] px-12 text-base font-semibold text-[var(--milon-ink)] outline-none transition-[border-color,background-color] placeholder:text-[var(--milon-muted)] focus:ring-2 ${
            error
              ? "!border-[var(--milon-danger)] focus:ring-[var(--milon-danger)]"
              : "border-[var(--milon-line)] hover:border-[var(--milon-focus)] focus:border-[var(--milon-focus)] focus:ring-[var(--milon-focus)]"
          }`}
          {...props}
        />
      </div>
      {hint && !error ? (
        <p
          id={`${id}-hint`}
          className="milon-v8-muted mt-2 text-base font-medium leading-6 text-[var(--milon-muted)]"
        >
          {hint}
        </p>
      ) : null}
      <span id={`${id}-error`}>
        <FieldError message={error} />
      </span>
    </div>
  );
}

export default function Register() {
  return (
    <PublicLocaleProvider>
      <RegistrationPage />
    </PublicLocaleProvider>
  );
}

function RegistrationPage() {
  const displayLocale = useDisplayLocale();
  const uiCopy = useDisplayCopy();
  const { language, text } = usePublicLocale();
  const contact = getOfficialMilonContact("signup", displayLocale ?? language);
  const ForwardArrow = language === "ar" ? ArrowLeft : ArrowRight;
  const BackArrow = language === "ar" ? ArrowRight : ArrowLeft;
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const search = useSearch();
  const legal = new URLSearchParams(search).get("legal");
  const readingLegal = legal === "terms" || legal === "privacy";
  const legalOpener = useRef<"terms" | "privacy" | null>(null);
  const registrationUrl = () => {
    const params = new URLSearchParams(window.location.search);
    params.delete("legal");
    return `/register${params.size ? `?${params}` : ""}`;
  };
  const openLegal = (event: React.MouseEvent, document: "terms" | "privacy") => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    legalOpener.current = document;
    const params = new URLSearchParams(window.location.search);
    params.set("legal", document);
    setLocation(`/register?${params}`, { state: { registrationLegal: document } });
  };
  useEffect(() => {
    if (readingLegal) { legalOpener.current = legal as "terms" | "privacy"; return; }
    if (!legalOpener.current) return;
    const id = legalOpener.current;
    legalOpener.current = null;
    const frame = requestAnimationFrame(() => document.getElementById(`registration-${id}-link`)?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [readingLegal, legal]);
  const closeLegal = () => {
    if (window.history.state?.registrationLegal) window.history.back();
    else setLocation(registrationUrl(), { replace: true });
  };
  const [step, setStep] = useState<Step>(1);
  const [formData, setFormData] = useState<FormData>(INITIAL_FORM);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [globalError, setGlobalError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [preparingWorkspace, setPreparingWorkspace] = useState(false);

  const referralCode = useMemo(() => {
    if (typeof window === "undefined") return undefined;
    return new URLSearchParams(window.location.search).get("ref") || undefined;
  }, []);

  const registerMutation = trpc.trial.register.useMutation({
    onSuccess: data => {
      resetSessionQueriesForIdentityHandoff(queryClient);
      sessionStorage.setItem("isAuthenticated", "true");
      sessionStorage.setItem("authUser", data.user.username);
      sessionStorage.setItem("authRole", data.user.role);
      sessionStorage.setItem("authDisplayName", data.user.displayName);
      sessionStorage.setItem("authStoreName", data.user.storeName);
      sessionStorage.setItem("authOpenId", data.user.openId);
      sessionStorage.setItem("authLogoUrl", data.user.logoUrl || "");
      sessionStorage.setItem("authTime", new Date().toISOString());
      sessionStorage.setItem("currentStoreId", data.user.storeId);
      sessionStorage.setItem("currentStoreName", data.user.storeName);
      localStorage.setItem("rememberMe", "false");
      publishSessionChange();
      setPreparingWorkspace(true);
      void warmStoreWorkspace().finally(() => setLocation("/dashboard"));
    },
    onError: error => {
      const message =
        error.message ||
        text(
          "تعذر إنشاء الحساب. تحقق من اتصالك وحاول مرة أخرى",
          "Unable to create the account. Check your connection and try again"
        );
      setGlobalError(message);
      if (message.includes("البريد الإلكتروني")) {
        setStep(3);
        setErrors(current => ({ ...current, email: message }));
        requestAnimationFrame(() =>
          document.getElementById("registration-email")?.focus()
        );
      }
    },
  });

  const isBusy = registerMutation.isPending || preparingWorkspace;
  const passwordChecks = {
    length: formData.password.length >= 8,
    mixed: hasLetterAndNumber(formData.password),
    match:
      Boolean(formData.confirmPassword) &&
      formData.password === formData.confirmPassword,
  };

  const updateField = (field: FieldName, value: string) => {
    setFormData(current => ({ ...current, [field]: value }));
    setErrors(current => ({ ...current, [field]: undefined }));
    setGlobalError("");
  };

  const focusFirstError = (fieldErrors: FieldErrors) => {
    const field = Object.keys(fieldErrors)[0] as FieldName | undefined;
    if (!field) return;
    requestAnimationFrame(() =>
      document.getElementById(`registration-${field}`)?.focus()
    );
  };

  const validateStep = (targetStep: Step): FieldErrors => {
    const nextErrors: FieldErrors = {};

    if (targetStep === 1) {
      if (formData.fullName.trim().length < 2)
        nextErrors.fullName = text("اكتب اسمك الكامل", "Enter your full name");
      const phone = normalizePhone(formData.phone);
      if (!/^\+?\d{10,15}$/.test(phone))
        nextErrors.phone = text(
          "أدخل رقم هاتف صحيحاً، مثال: 07701234567",
          "Enter a valid phone number, e.g. 07701234567"
        );
    }

    if (targetStep === 2) {
      if (formData.storeName.trim().length < 2)
        nextErrors.storeName = text("اكتب اسم المتجر", "Enter the store name");
      if (formData.city.trim().length > 100)
        nextErrors.city = text(
          "اسم المدينة طويل جداً",
          "The city name is too long"
        );
    }

    if (targetStep === 3) {
      const email = formData.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        nextErrors.email = text(
          "أدخل بريداً إلكترونياً صحيحاً",
          "Enter a valid email address"
        );
      if (formData.password.length < 8)
        nextErrors.password = text(
          "استخدم 8 أحرف على الأقل",
          "Use at least 8 characters"
        );
      else if (!hasLetterAndNumber(formData.password))
        nextErrors.password = text(
          "أضف حرفاً ورقماً على الأقل",
          "Include at least one letter and one number"
        );
      if (formData.confirmPassword !== formData.password)
        nextErrors.confirmPassword = text(
          "كلمتا المرور غير متطابقتين",
          "The passwords do not match"
        );
    }

    return nextErrors;
  };

  const goNext = () => {
    const stepErrors = validateStep(step);
    if (Object.keys(stepErrors).length > 0) {
      setErrors(stepErrors);
      focusFirstError(stepErrors);
      return;
    }
    setErrors({});
    setGlobalError("");
    setStep(current => Math.min(3, current + 1) as Step);
  };

  const goBack = () => {
    if (isBusy) return;
    setErrors({});
    setGlobalError("");
    setStep(current => Math.max(1, current - 1) as Step);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (step < 3) {
      goNext();
      return;
    }
    const allErrors = {
      ...validateStep(1),
      ...validateStep(2),
      ...validateStep(3),
    };
    if (Object.keys(allErrors).length > 0) {
      setErrors(allErrors);
      const firstField = Object.keys(allErrors)[0] as FieldName;
      setStep(
        firstField === "fullName" || firstField === "phone"
          ? 1
          : firstField === "storeName" || firstField === "city"
            ? 2
            : 3
      );
      focusFirstError(allErrors);
      return;
    }

    setGlobalError("");
    registerMutation.mutate({
      fullName: formData.fullName.trim(),
      storeName: formData.storeName.trim(),
      phone: formData.phone,
      city: formData.city.trim() || undefined,
      email: formData.email.trim().toLowerCase(),
      password: formData.password,
      confirmPassword: formData.confirmPassword,
      ref: referralCode,
    });
  };

  if (isBusy) {
    return (
      <PublicShell page="register" className="register-public">
        <PublicHeader mode="auth" />
        <main
          className="register-main milon-v8-page"
          data-milon-page="Register"
          style={registerScreenTokens}
          dir={language === "ar" ? "rtl" : "ltr"}
          lang={displayLocale ?? language}
          role="status"
          aria-live="polite"
        >
          <section className="register-status milon-v8-state">
            <BrandLogo
              variant="full"
              tone="light"
              alt="X-Milon"
              className="mx-auto h-auto w-[142px] sm:w-[160px]"
            />
            <div className="register-status-icon" aria-hidden="true">
              {preparingWorkspace ? (
                <Check className="h-7 w-7" strokeWidth={2.3} />
              ) : (
                <span className="h-6 w-6 animate-spin rounded-full border-[3px] border-[var(--milon-line)] border-t-[var(--milon-action)] motion-reduce:animate-none" />
              )}
            </div>
            <h1 className="milon-v8-title">
              {preparingWorkspace
                ? text("تم إنشاء حسابك", "Your account has been created")
                : text(
                    "جاري إنشاء حسابك ومتجرك",
                    "Creating your account and store"
                  )}
            </h1>
            <p>
              {preparingWorkspace
                ? text(
                    "نجهّز مساحة العمل الآن...",
                    "Preparing your workspace..."
                  )
                : text(
                    "نحفظ إعداداتك بأمان. لا تغلق الصفحة",
                    "Saving your settings securely. Please keep this page open"
                  )}
            </p>
          </section>
        </main>
        <PublicFooter compact />
      </PublicShell>
    );
  }

  return (
    <PublicShell page="register" className="register-public">
      <PublicHeader mode="auth" />
      <main
        className="register-main milon-v8-page"
        data-milon-page="Register"
        style={registerScreenTokens}
        dir={language === "ar" ? "rtl" : "ltr"}
        lang={displayLocale ?? language}
      >
        <div className="register-frame">
          <div className="register-layout !grid-cols-1 min-[901px]:!grid-cols-[minmax(0,1.28fr)_minmax(0,0.72fr)]">
            <section
              className="register-form-surface milon-v8-panel"
              aria-labelledby="registration-title"
            >
              <div className="register-form-top flex-wrap">
                <div>
                  <p>{text("تجربة مجانية لمدة 3 أيام (72 ساعة)", "Free 3-day trial (72 hours)")}</p>
                  <h1 id="registration-title" className="milon-v8-title">
                    {text("أنشئ حساب Milon", "Create your Milon account")}
                  </h1>
                  <p
                    className="mt-2"
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                  >
                    {text(uiCopy`الخطوة ${step} من 3`, `Step ${step} of 3`)} —{" "}
                    {text(STEPS[step - 1].title, STEPS[step - 1].titleEn)}
                  </p>
                </div>
                <Link
                  href="/login"
                  className="register-login-link !min-h-11 rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)]"
                >
                  {text("تسجيل الدخول", "Sign in")}
                  <ForwardArrow aria-hidden="true" />
                </Link>
              </div>
              <ol
                className="register-stepper"
                aria-label={text(
                  "خطوات إنشاء الحساب",
                  "Account creation steps"
                )}
              >
                {STEPS.map(item => {
                  const complete = item.number < step;
                  const active = item.number === step;
                  return (
                    <li
                      key={item.number}
                      aria-current={active ? "step" : undefined}
                      aria-label={`${text(item.title, item.titleEn)}${complete ? text(" — مكتملة", " — completed") : ""}`}
                    >
                      <div
                        className={`register-stepper-line ${item.number <= step ? "is-active" : ""}`}
                        aria-hidden="true"
                      />
                      <div
                        className={`register-stepper-label ${active ? "is-active" : ""} ${complete ? "is-complete" : ""}`}
                      >
                        <span>
                          {complete ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            item.number
                          )}
                        </span>
                        {text(item.short, item.shortEn)}
                      </div>
                    </li>
                  );
                })}
              </ol>
              <form onSubmit={handleSubmit} className="mt-6" noValidate>
                <div key={step}>
                  {step === 1 ? (
                    <div className="grid gap-5 sm:grid-cols-2">
                      <RegistrationInput
                        id="registration-fullName"
                        name="fullName"
                        label={text("الاسم الكامل", "Full name")}
                        icon={User}
                        value={formData.fullName}
                        onChange={event =>
                          updateField("fullName", event.target.value)
                        }
                        autoComplete="name"
                        placeholder={text(
                          "مثال: مصطفى أحمد",
                          "e.g. Mustafa Ahmed"
                        )}
                        error={errors.fullName}
                        autoFocus
                      />
                      <RegistrationInput
                        id="registration-phone"
                        name="phone"
                        label={text("رقم الهاتف", "Phone number")}
                        icon={Phone}
                        type="tel"
                        inputMode="tel"
                        dir="ltr"
                        value={formData.phone}
                        onChange={event =>
                          updateField("phone", event.target.value)
                        }
                        autoComplete="tel"
                        placeholder="0770 123 4567"
                        hint={text(
                          "يمكنك كتابة الأرقام العربية أو الإنجليزية",
                          "You can use Arabic or English digits"
                        )}
                        error={errors.phone}
                      />
                    </div>
                  ) : null}

                  {step === 2 ? (
                    <div className="grid gap-5 sm:grid-cols-2">
                      <RegistrationInput
                        id="registration-storeName"
                        name="storeName"
                        label={text("اسم المتجر", "Store name")}
                        icon={Store}
                        value={formData.storeName}
                        onChange={event =>
                          updateField("storeName", event.target.value)
                        }
                        autoComplete="organization"
                        placeholder={text(
                          "مثال: متجر المستقبل",
                          "e.g. Future Store"
                        )}
                        error={errors.storeName}
                        autoFocus
                      />
                      <RegistrationInput
                        id="registration-city"
                        name="city"
                        label={text("المدينة (اختياري)", "City (optional)")}
                        icon={MapPin}
                        value={formData.city}
                        onChange={event =>
                          updateField("city", event.target.value)
                        }
                        autoComplete="address-level2"
                        placeholder={text("مثال: بغداد", "e.g. Baghdad")}
                        error={errors.city}
                      />
                    </div>
                  ) : null}

                  {step === 3 ? (
                    <div className="space-y-5">
                      <RegistrationInput
                        id="registration-email"
                        name="email"
                        label={text("البريد الإلكتروني", "Email address")}
                        icon={Mail}
                        type="email"
                        inputMode="email"
                        dir="ltr"
                        maxLength={100}
                        value={formData.email}
                        onChange={event =>
                          updateField("email", event.target.value)
                        }
                        autoComplete="email"
                        placeholder="name@example.com"
                        hint={text(
                          "ستستخدم هذا البريد لتسجيل الدخول",
                          "You will use this email address to sign in"
                        )}
                        error={errors.email}
                        autoFocus
                      />
                      <div className="grid gap-5 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="registration-password"
                            className="mb-2 block text-base font-extrabold text-[var(--milon-ink)]"
                          >
                            {text("كلمة المرور", "Password")}
                          </label>
                          <div className="relative">
                            <LockKeyhole
                              className="pointer-events-none absolute end-4 top-1/2 h-[19px] w-[19px] -translate-y-1/2 text-[var(--milon-muted)]"
                              aria-hidden="true"
                            />
                            <input
                              id="registration-password"
                              name="password"
                              type={showPassword ? "text" : "password"}
                              dir="ltr"
                              value={formData.password}
                              onChange={event =>
                                updateField("password", event.target.value)
                              }
                              autoComplete="new-password"
                              placeholder={text(
                                "8 أحرف على الأقل",
                                "At least 8 characters"
                              )}
                              aria-invalid={Boolean(errors.password)}
                              aria-describedby={
                                errors.password
                                  ? "registration-password-error registration-password-help"
                                  : "registration-password-help"
                              }
                              className={`h-12 w-full rounded-[10px] border bg-[var(--milon-surface)] px-14 text-base font-semibold text-[var(--milon-ink)] outline-none transition-[border-color,background-color] placeholder:text-[var(--milon-muted)] focus:ring-2 ${errors.password ? "!border-[var(--milon-danger)] focus:ring-[var(--milon-danger)]" : "border-[var(--milon-line)] hover:border-[var(--milon-focus)] focus:border-[var(--milon-focus)] focus:ring-[var(--milon-focus)]"}`}
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword(value => !value)}
                              className="absolute start-0.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[10px] text-[var(--milon-muted)] transition-colors hover:bg-[var(--milon-hover)] hover:text-[var(--milon-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)]"
                              aria-label={
                                showPassword
                                  ? text("إخفاء كلمة المرور", "Hide password")
                                  : text("إظهار كلمة المرور", "Show password")
                              }
                              aria-pressed={showPassword}
                              aria-controls="registration-password registration-confirmPassword"
                            >
                              {showPassword ? (
                                <EyeOff
                                  className="h-4 w-4"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Eye className="h-4 w-4" aria-hidden="true" />
                              )}
                            </button>
                          </div>
                          <span id="registration-password-error">
                            <FieldError message={errors.password} />
                          </span>
                        </div>
                        <RegistrationInput
                          id="registration-confirmPassword"
                          name="confirmPassword"
                          label={text("تأكيد كلمة المرور", "Confirm password")}
                          icon={LockKeyhole}
                          type={showPassword ? "text" : "password"}
                          dir="ltr"
                          value={formData.confirmPassword}
                          onChange={event =>
                            updateField("confirmPassword", event.target.value)
                          }
                          autoComplete="new-password"
                          placeholder={text(
                            "أعد كتابة كلمة المرور",
                            "Enter your password again"
                          )}
                          error={errors.confirmPassword}
                        />
                      </div>
                      <div
                        id="registration-password-help"
                        className="grid gap-2 rounded-[10px] border border-[var(--milon-line)] bg-[var(--milon-surface)] p-3 sm:grid-cols-3"
                      >
                        {[
                          {
                            label: text(
                              "8 أحرف على الأقل",
                              "At least 8 characters"
                            ),
                            valid: passwordChecks.length,
                          },
                          {
                            label: text("حرف ورقم", "Letter and number"),
                            valid: passwordChecks.mixed,
                          },
                          {
                            label: text("متطابقتان", "Passwords match"),
                            valid: passwordChecks.match,
                          },
                        ].map(check => (
                          <div
                            key={check.label}
                            className={`flex items-center gap-2 text-sm font-extrabold ${check.valid ? "milon-v8-status--success text-[var(--milon-success)]" : "milon-v8-muted text-[var(--milon-muted)]"}`}
                          >
                            {check.valid ? (
                              <CheckCircle2
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                            ) : (
                              <span className="h-4 w-4 border border-current opacity-40" />
                            )}
                            {check.label}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>

                {globalError ? (
                  <div
                    className="milon-v8-status--danger mt-5 break-words rounded-[10px] border border-[var(--milon-danger)] bg-[var(--milon-surface)] p-4 text-base font-bold leading-6 text-[var(--milon-danger)]"
                    role="alert"
                    aria-live="assertive"
                    dir="auto"
                  >
                    {globalError}
                  </div>
                ) : null}

                <div className="mt-6 flex flex-wrap items-center gap-3">
                  {step > 1 ? (
                    <button
                      type="button"
                      onClick={goBack}
                      disabled={isBusy}
                      className="counter-action-secondary inline-flex min-h-12 items-center justify-center gap-2 px-5 text-base font-extrabold outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)] focus-visible:ring-offset-2 disabled:opacity-50"
                    >
                      <BackArrow className="h-4 w-4" aria-hidden="true" />
                      {text("السابق", "Back")}
                    </button>
                  ) : null}
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="counter-action-primary inline-flex min-h-12 min-w-0 flex-1 items-center justify-center gap-2 px-4 py-3 text-base font-extrabold outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)] focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-65"
                  >
                    {isBusy ? (
                      <>
                        <span
                          className="h-4 w-4 animate-spin rounded-full border-2 border-white/35 border-t-white motion-reduce:animate-none"
                          aria-hidden="true"
                        />
                        {text(
                          "جاري إنشاء حسابك...",
                          "Creating your account..."
                        )}
                      </>
                    ) : step < 3 ? (
                      <>
                        {text("متابعة", "Continue")}
                        <ForwardArrow
                          className="h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                      </>
                    ) : (
                      <>
                        {text(
                          "إنشاء الحساب وفتح المتجر",
                          "Create account and open store"
                        )}
                        <Check
                          className="h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                      </>
                    )}
                  </button>
                </div>

                {step === 3 ? (
                  <>
                    {language === "en" ? (
                      <p className="milon-v8-muted mt-4 text-center text-sm leading-6">
                        {text(
                          "نص الموافقة والشروط والخصوصية متاح بالعربية.",
                          "The consent text, terms and privacy policy are available in Arabic."
                        )}
                      </p>
                    ) : null}
                    <p
                      lang="ar"
                      dir="rtl"
                      className="mt-4 text-center text-base font-medium leading-7 text-[var(--milon-muted)]"
                    >{uiCopy("بإنشاء الحساب أنت توافق على")}{" "}
                      <Link
                        href="/terms"
                        id="registration-terms-link"
                        onClick={event => openLegal(event, "terms")}
                        className="font-extrabold text-[var(--milon-action)] underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)]"
                      >{uiCopy("الشروط")}</Link>{" "}{uiCopy("و")}<Link
                        href="/privacy"
                        id="registration-privacy-link"
                        onClick={event => openLegal(event, "privacy")}
                        className="font-extrabold text-[var(--milon-action)] underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)]"
                      >{uiCopy("سياسة الخصوصية")}</Link>
                      .
                    </p>
                  </>
                ) : null}
              </form>
            </section>
            <aside
              className="register-aside"
              aria-labelledby="registration-benefits-title"
            >
              <p className="secondary-kicker">
                <BadgeCheck className="h-4 w-4" aria-hidden="true" />
                {text("بداية أسرع لمتجرك", "A faster start for your store")}
              </p>
              <h2 id="registration-benefits-title">
                {text(
                  "حسابك ومتجرك جاهزان خلال دقائق",
                  "Your account and store are ready in minutes"
                )}
              </h2>
              <p>
                {text(
                  "لا تحتاج بطاقة دفع ولا انتظار موافقة. بعد الخطوة الثالثة تدخل مباشرة إلى لوحة Milon.",
                  "No payment card or approval wait is needed. After the third step, you enter the Milon dashboard directly."
                )}
              </p>
              <div className="register-benefits">
                {[
                  {
                    icon: BadgeCheck,
                    title: text(
                      "3 أيام مجانية (72 ساعة)",
                      "3 free days (72 hours)"
                    ),
                    description: text(
                      "جميع الأدوات الأساسية متاحة",
                      "All essential tools are available"
                    ),
                  },
                  {
                    icon: ShieldCheck,
                    title: text("حساب آمن", "Secure account"),
                    description: text(
                      "كلمة المرور تُحفظ مشفّرة",
                      "Your password is stored encrypted"
                    ),
                  },
                  {
                    icon: Store,
                    title: text("متجر مستقل", "Independent store"),
                    description: text(
                      "بياناتك معزولة عن كل المتاجر",
                      "Your data is isolated from other stores"
                    ),
                  },
                ].map(({ icon: Icon, title, description }) => (
                  <div key={title} className="register-benefit">
                    <Icon aria-hidden="true" />
                    <span>
                      <strong>{title}</strong>
                      <span>{description}</span>
                    </span>
                  </div>
                ))}
              </div>
              <a
                href={contact.href}
                target="_blank"
                rel="noopener noreferrer"
                className="register-help min-h-11 rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)]"
                aria-label={text("تحتاج مساعدة؟ تواصل معنا — يفتح واتساب في نافذة جديدة", "Need help? Contact us — opens WhatsApp in a new window")}
              >
                <HelpCircle aria-hidden="true" />
                {text("تحتاج مساعدة؟ تواصل معنا", "Need help? Contact us")}
              </a>
              <ContactCopyFallback key={language} locale={language} message={contact.message} className="mt-3" />
            </aside>
          </div>
        </div>
      </main>
      <PublicFooter compact />
      <Dialog open={readingLegal} onOpenChange={open => {
        if (!open) {
          closeLegal();
        }
      }}>
        <DialogContent
          id="registration-legal-dialog"
          className="registration-legal-dialog"
          overlayClassName="registration-legal-overlay"
          showCloseButton={false}
          dir={language === "ar" ? "rtl" : "ltr"}
          lang={displayLocale ?? language}
        >
          <header className="registration-legal-header">
            <DialogTitle>{legal === "terms" ? text("شروط الخدمة", "Terms of service") : text("سياسة الخصوصية", "Privacy policy")}</DialogTitle>
          </header>
          <div className="registration-legal-scroll" tabIndex={0} role="region" aria-label={text("قراءة الوثيقة", "Read the document")}>
            <DialogDescription>{text("اقرأ الوثيقة ثم أغلقها للعودة إلى نفس خطوة التسجيل. تبقى بياناتك في هذه الصفحة فقط.", "Read the document, then close it to return to the same registration step. Your entries stay on this page only.")}</DialogDescription>
            {legal === "terms" ? <TermsDocument /> : <PrivacyDocument />}
          </div>
          <footer className="registration-legal-footer">
            <button type="button" className="public-button min-h-11 registration-legal-back" onClick={closeLegal}>{text("العودة للتسجيل", "Back to registration")}</button>
          </footer>
        </DialogContent>
      </Dialog>
    </PublicShell>
  );
}
