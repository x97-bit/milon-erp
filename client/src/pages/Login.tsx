import { Spinner } from "@/components/ui/spinner";
import { startLoginSatinFold } from "@/components/branding/loginSatinFold";
import "@/styles/login-satin-fold.css";
import { RosetteArc } from "@/components/public/RosetteArc";
import "@/styles/login-rosette.css";
import "@/styles/login-access-help.css";
import "@/styles/login-palette.css";
import { shouldSkipBackgroundPrefetch } from "@/lib/lazyRoute";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Eye, EyeOff, Lock, User } from "lucide-react";
import { toast } from "sonner";
import { PublicLocaleProvider, usePublicLocale } from "@/components/public/PublicLocale";
import { PublicFooter, PublicHeader, PublicShell } from "@/components/public/PublicShell";
import { isStoreAccessDisabled, StoreAccessDisabled } from "@/components/StoreAccessDisabled";
import { useTheme } from "@/contexts/ThemeContext";
import { trpc } from "@/lib/trpc";
import { resetSessionQueriesForIdentityHandoff } from "@/lib/sessionQueryCache";
import { publishSessionChange } from "@/lib/sessionEvents";
import { takeStoreReturn } from "@/lib/sessionReturn";
import { SESSION_ENDED_EXPIRED, SESSION_ENDED_REASON_KEY, SESSION_EXPIRED_NOTICE } from "@shared/sessionExpiry";
import { OFFICIAL_MILON_WHATSAPP_NUMBER } from "@/lib/officialMilonContact";

/** Reads the reason the app sent the user back to this page (cleared after mount). */
function readSessionEndedNotice(): string | null {
  try {
    return sessionStorage.getItem(SESSION_ENDED_REASON_KEY) === SESSION_ENDED_EXPIRED ? SESSION_EXPIRED_NOTICE : null;
  } catch {
    return null;
  }
}

/** Store pages that may be requested as the landing page after login via ?next=. */
const LOGIN_NEXT_ALLOWLIST = new Set(["/attendance"]);

function warmStoreWorkspace() {
  return Promise.allSettled([
    import("@/components/AppLayout"),
    import("./StoreAppLauncher"),
  ]);
}

function LoginRosette() {
  const { locale, text } = usePublicLocale();
  const [failed, setFailed] = useState(false);
  const showFallback = () => setFailed(true);

  if (failed) {
    return (
      <div className="xm-login-fallback">
        <img
          src="/milon-brand/media/37b4f45ee3458c9632093cda.webp"
          alt={text("تشكيلة أجهزة بألوان متعددة ضمن مخزون Milon", "A range of mobile devices managed in Milon inventory")}
          loading="lazy"
          fetchPriority="low"
          decoding="async"
        />
      </div>
    );
  }

  return (
    <div className="xm-bloom xm-login-rose" dir="ltr">
      <RosetteArc />
      <img
        className="xm-lineup"
        src="/milon-brand/media/1cabb242643af4f1d7238b2d.webp"
        alt={text("تشكيلة أجهزة بألوان متعددة ضمن مخزون Milon", "A range of mobile devices managed in Milon inventory")}
        width={533}
        height={313}
        loading="lazy"
        fetchPriority="low"
        onError={showFallback}
        decoding="async"
      />
      <img
        className="xm-fold"
        src="/milon-brand/media/0eb970a16d6054da71008079.webp"
        alt={locale === "ckb"
          ? "مۆبایلێکی قاتکراوەیی بە ڕەنگی سورێکی تۆخ و شاشەی کراوە"
          : text("هاتف خمري قابل للطي بشاشة مفتوحة", "Burgundy foldable phone with its screen open")}
        width={711}
        height={615}
        loading="lazy"
        fetchPriority="low"
        onError={showFallback}
        decoding="async"
      />
    </div>
  );
}

function LoginContent() {
  const loginMain = useRef<HTMLElement>(null);
  const prepared = useRef(false);
  const prepareDestination = () => {
    if (prepared.current || !navigator.onLine || shouldSkipBackgroundPrefetch()) return;
    prepared.current = true;
    void warmStoreWorkspace();
  };
  useEffect(() => {
    const link = loginMain.current?.closest(".public-shell")?.querySelector<HTMLElement>(".public-header .public-brand");
    if (link) return startLoginSatinFold(link);
  }, []);
  const { language, text } = usePublicLocale();
  const { setTemporaryTheme, restoreTheme } = useTheme();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const utils = trpc.useUtils();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loginSuccess, setLoginSuccess] = useState(false);
  const [shakeError, setShakeError] = useState(false);
  const [loginError, setLoginError] = useState<"credentials" | "request" | "store-disabled" | null>(null);
  const [rememberMe, setRememberMe] = useState(() => localStorage.getItem("rememberMe") === "true");
  const [sessionNotice] = useState(readSessionEndedNotice);

  useEffect(() => {
    // Shown once: a later reload or visit opens the plain sign-in form.
    try {
      sessionStorage.removeItem(SESSION_ENDED_REASON_KEY);
    } catch {
      // Storage blocked: nothing to clear.
    }
  }, []);

  useEffect(() => {
    setTemporaryTheme("light");
    return () => restoreTheme();
  }, [restoreTheme, setTemporaryTheme]);

  const navigateAfterLogin = (data: any) => {
    const previousStorePath = takeStoreReturn();
    if (data.user.role === "admin" || data.user.platformOwner === true) {
      setLocation("/super-admin");
      return;
    }
    // Saved internal intent is not ?next= input and is rechecked by the live
    // subscription/permission boundaries at its destination.
    if (previousStorePath) {
      setLocation(previousStorePath);
      return;
    }
    // Only a fixed allowlist of local pages may be requested with ?next= (no open redirect).
    const next = new URLSearchParams(window.location.search).get("next");
    if (next && LOGIN_NEXT_ALLOWLIST.has(next)) {
      setLocation(next);
      return;
    }
    setLocation("/dashboard");
  };

  const loginMutation = trpc.users.login.useMutation({
    onSuccess: data => {
      if (data.success && data.user) {
        resetSessionQueriesForIdentityHandoff(queryClient);
        if (data.user.role === "user" && data.permissions) {
          utils.permissions.get.setData(undefined, data.permissions);
        }
        const storage = rememberMe ? localStorage : sessionStorage;
        storage.setItem("isAuthenticated", "true");
        storage.setItem("authUser", data.user.username || "");
        storage.setItem("authRole", data.user.role || "user");
        storage.setItem("authDisplayName", data.user.displayName || data.user.username || "");
        storage.setItem("authStoreName", data.user.storeName || "");
        storage.setItem("authOpenId", data.user.openId || "");
        storage.setItem("authLogoUrl", data.user.logoUrl || "");
        storage.setItem("authTime", new Date().toISOString());
        storage.setItem("currentStoreId", data.user.storeId || data.user.openId);
        storage.setItem("currentStoreName", data.user.storeName || "");

        if (rememberMe) {
          sessionStorage.setItem("isAuthenticated", "true");
          sessionStorage.setItem("authUser", data.user.username || "");
          sessionStorage.setItem("authRole", data.user.role || "user");
          sessionStorage.setItem("authDisplayName", data.user.displayName || data.user.username || "");
          sessionStorage.setItem("authStoreName", data.user.storeName || "");
          sessionStorage.setItem("authOpenId", data.user.openId || "");
          sessionStorage.setItem("authLogoUrl", data.user.logoUrl || "");
          sessionStorage.setItem("authTime", new Date().toISOString());
          sessionStorage.setItem("currentStoreId", data.user.storeId || data.user.openId);
          sessionStorage.setItem("currentStoreName", data.user.storeName || "");
        }

        localStorage.setItem("rememberMe", rememberMe ? "true" : "false");
        publishSessionChange();
        setLoginSuccess(true);
        setIsLoading(false);
        void import("@/lib/scanSounds").then(({ playLoginSuccessSound }) => playLoginSuccessSound());
        const destinationReady = data.user.role === "admin" || data.user.platformOwner === true
          ? Promise.allSettled([
              import("@/components/SuperAdminLayout"),
              import("./SuperAdminOverview"),
            ])
          : warmStoreWorkspace();
        void destinationReady.finally(() => navigateAfterLogin(data));
        return;
      }

      setLoginError("credentials");
      toast.error(text("اسم المستخدم أو كلمة المرور غير صحيحة", "The username or password is incorrect"));
      setIsLoading(false);
      setShakeError(true);
      setTimeout(() => setShakeError(false), 600);
    },
    onError: error => {
      if (isStoreAccessDisabled(error)) {
        setLoginError("store-disabled");
        setIsLoading(false);
        return;
      }
      const credentialsDenied = error.data?.code === "UNAUTHORIZED";
      setLoginError(credentialsDenied ? "credentials" : "request");
      toast.error(credentialsDenied
        ? text("اسم المستخدم أو كلمة المرور غير صحيحة", "The username or password is incorrect")
        : text("تعذر تسجيل الدخول. يرجى المحاولة مجددًا.", "Unable to sign in. Please try again."));
      setIsLoading(false);
      setShakeError(true);
      setTimeout(() => setShakeError(false), 600);
    },
  });

  const handleLogin = (event: React.FormEvent) => {
    event.preventDefault();
    if (isLoading || loginSuccess) return;
    setLoginError(null);
    setIsLoading(true);
    void warmStoreWorkspace();
    loginMutation.mutate({ username, password, rememberMe });
  };

  const isBusy = isLoading || loginSuccess;
  const errorMessage = loginError === "credentials"
    ? text("اسم المستخدم أو كلمة المرور غير صحيحة", "The username or password is incorrect")
    : loginError === "request"
      ? text("تعذر تسجيل الدخول. يرجى المحاولة مجددًا.", "Unable to sign in. Please try again.")
      : null;
  const errorDescriptionId = errorMessage || loginError === "store-disabled" ? "login-error" : undefined;

  return (
    <PublicShell page="login" className="milon-login">
        <PublicHeader mode="auth" />
        <main ref={loginMain} data-milon-page="Login" className="login-main milon-v8-page" style={{ paddingLeft: "max(clamp(16px, 2vw, 24px), env(safe-area-inset-left, 0px))", paddingRight: "max(clamp(16px, 2vw, 24px), env(safe-area-inset-right, 0px))" }}>
          <section className={`login-form-section ${shakeError ? "animate-login-shake" : ""}`} aria-labelledby="login-title">
            <div className="login-intro">
              <h1 id="login-title" className="milon-v8-title">{text("تسجيل الدخول", "Welcome back.")}</h1>
              <p className="milon-v8-muted">{text("أدخل بيانات حسابك للوصول إلى مساحة عمل Milon.", "Sign in to your Milon workspace.")}</p>
            </div>

            {sessionNotice ? (
              <div role="status" data-testid="login-session-notice" className="login-session-notice milon-v8-state milon-v8-status--warning">
                <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{text(sessionNotice, "Your session has expired. Sign in again to continue.")}</span>
              </div>
            ) : null}

            <form onSubmit={handleLogin} onFocus={prepareDestination} className="login-form" aria-busy={isBusy} aria-describedby={errorDescriptionId}>
              <div className="login-field">
                <label htmlFor="username">{text("اسم المستخدم أو البريد الإلكتروني", "Username or email")}</label>
                <div className="login-input-wrap">
                  <User aria-hidden="true" className="login-field-icon" strokeWidth={1.8} />
                  <input id="username" name="username" type="text" value={username} onChange={event => setUsername(event.target.value)} placeholder={text("اسم المستخدم أو البريد الإلكتروني", "Username or email")} className="login-input" required dir="ltr" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} readOnly={isBusy} aria-describedby={errorDescriptionId} />
                </div>
              </div>

              <div className="login-field">
                <label htmlFor="password">{text("كلمة المرور", "Password")}</label>
                <div className="login-input-wrap">
                  <Lock aria-hidden="true" className="login-field-icon" strokeWidth={1.8} />
                  <input id="password" name="password" type={showPassword ? "text" : "password"} value={password} onChange={event => setPassword(event.target.value)} placeholder={text("كلمة المرور", "Password")} className="login-input login-password-input" required dir="ltr" autoComplete="current-password" readOnly={isBusy} aria-describedby={errorDescriptionId} />
                  <button type="button" aria-label={showPassword ? text("إخفاء كلمة المرور", "Hide password") : text("إظهار كلمة المرور", "Show password")} aria-controls="password" aria-pressed={showPassword} disabled={isBusy} onClick={() => setShowPassword(!showPassword)} className="login-password-toggle">
                    {showPassword ? <EyeOff className="h-[18px] w-[18px]" aria-hidden="true" /> : <Eye className="h-[18px] w-[18px]" aria-hidden="true" />}
                  </button>
                </div>
              </div>

              <div className="login-remember">
                <input id="remember-me" type="checkbox" checked={rememberMe} disabled={isBusy} onChange={event => setRememberMe(event.target.checked)} />
                <label htmlFor="remember-me">{text("تذكرني على هذا الجهاز", "Remember me on this device")}</label>
              </div>

              {errorMessage ? (
                <div id="login-error" role="alert" aria-atomic="true" className="milon-v8-state milon-v8-status--danger rounded-xl border p-3 text-base leading-relaxed">
                  {errorMessage}
                </div>
              ) : null}
              {loginError === "store-disabled" ? (
                <div id="login-error"><StoreAccessDisabled locale={language} embedded /></div>
              ) : null}

              <button type="submit" disabled={isBusy} className="public-button login-submit" aria-busy={isBusy}>
                {isBusy ? <Spinner size={18} aria-hidden="true" /> : null}
                <span role={isBusy ? "status" : undefined} aria-live="polite">
                  {loginSuccess ? text("جارٍ فتح مساحة العمل...", "Opening your workspace...") : isLoading ? text("جارٍ تسجيل الدخول...", "Signing in...") : text("تسجيل الدخول", "Sign in")}
                </span>
              </button>
            </form>
            <details className="login-access-help">
              <summary className="login-access-help-summary">
                {text("نسيت كلمة المرور؟ اعرف طريقة استعادة الوصول", "Forgot your password? Learn how to regain access")}
              </summary>
              <div className="login-access-help-content">
                <p>{text("لا تنشئ متجراً جديداً لاستعادة الوصول إلى متجرك الحالي.", "Do not create a new store to regain access to your existing store.")}</p>
                <ul>
                  <li>{text("إذا كنت موظفاً، راجع مدير متجرك لمساعدتك في استعادة الوصول.", "If you are an employee, ask your store manager for help regaining access.")}</li>
                  <li>
                    {text("إذا كنت صاحب الاشتراك، فقناة دعم Milon الرسمية هي واتساب:", "If you are the subscription owner, Milon's official support channel is WhatsApp:")} {" "}
                    <bdi dir="ltr">+{OFFICIAL_MILON_WHATSAPP_NUMBER}</bdi>
                  </li>
                </ul>
                <p>{text("تتطلب استعادة الوصول مراجعة الجهة المخوّلة والتحقق من الهوية. لا تشارك كلمة المرور أو رموز التحقق.", "Regaining access requires review by an authorized person and identity verification. Do not share your password or verification codes.")}</p>
                <p className="login-access-help-note">{text("هذه إرشادات عامة لا تؤكد وجود أي حساب. فتحها لا يرسل طلباً ولا يغيّر كلمة المرور، وهي منفصلة عن تجديد الاشتراك.", "This general guidance does not confirm whether any account exists. Opening it does not send a request or change a password, and it is separate from subscription renewal.")}</p>
              </div>
            </details>
            <nav aria-label={text("خيارات تسجيل الدخول", "Sign-in options")}>
              <p className="milon-v8-muted mt-4 text-base leading-7">
                {text("ليس لديك حساب؟", "Don't have an account?")} {" "}
                <Link href="/register" className="inline-flex min-h-11 items-center font-bold text-[var(--milon-action)] underline underline-offset-4">
                  {text("إنشاء حساب", "Create an account")}
                </Link>
              </p>
              <Link href="/agent/login" className="inline-flex min-h-11 items-center text-base font-medium text-[var(--milon-action)] underline underline-offset-4">
                {text("تسجيل دخول الوكيل", "Agent sign in")}
              </Link>
            </nav>
          </section>

          <section className="login-illustration" aria-labelledby="login-illustration-title">
            <div className="login-illustration-copy">
              <p className="public-eyebrow">{text("عملك، بوضوح أكثر", "A clearer working day")}</p>
              <h2 id="login-illustration-title">{text("كل عمليات متجرك،", "Every part of your store.")}<br /><span className="public-accent">{text("في مكان واحد.", "One connected place.")}</span></h2>
              <p>{text("المبيعات والمخزون والصيانة والحسابات تعمل معاً ضمن نظام واضح وآمن.", "Sales, inventory, repairs and accounts work together in one clear system.")}</p>
            </div>
            <LoginRosette />
          </section>
        </main>

        <PublicFooter compact />
    </PublicShell>
  );
}

export default function Login() {
  return <PublicLocaleProvider><LoginContent /></PublicLocaleProvider>;
}
