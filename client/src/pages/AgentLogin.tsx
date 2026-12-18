import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/**
 * Agent Login Page
 * Presentation uses the shared MILON screen tokens; authentication stays unchanged.
 */
import "@/styles/public-secondary.css";
import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { Lock, User, Eye, EyeOff, Sun, Moon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { BrandLogo } from "@/components/branding/BrandLogo";
import { CounterPage, CounterPanel } from "@/components/counter/CounterPage";
import { PublicLocaleProvider, usePublicLocale } from "@/components/public/PublicLocale";
import { useTheme } from "@/contexts/ThemeContext";

function AgentLoginContent() {
  const uiCopy = useDisplayCopy();
  const displayLocale = useDisplayLocale();
  const { language, text } = usePublicLocale();
  const [, setLocation] = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [missingFields, setMissingFields] = useState({ username: false, password: false });

  const { theme, setTemporaryTheme, restoreTheme } = useTheme();
  const isDark = theme === 'dark';

  // Set initial theme on agent login page based on saved preference
  useEffect(() => {
    const savedLoginTheme = localStorage.getItem('agent-login-theme');
    if (savedLoginTheme) {
      setTemporaryTheme(savedLoginTheme as 'dark' | 'light');
    } else {
      setTemporaryTheme('dark');
    }
    return () => {
      restoreTheme();
    };
  }, []);

  const toggleLoginTheme = () => {
    const newTheme = isDark ? 'light' : 'dark';
    localStorage.setItem('agent-login-theme', newTheme);
    setTemporaryTheme(newTheme);
  };

  const loginMutation = trpc.agent.login.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        // SECURITY: Token is stored in an HttpOnly cookie by the server, not in web storage
        localStorage.setItem("agent-logged-in", "true");
        localStorage.setItem("agent-info", JSON.stringify(data.agent));
        toast.success(text(uiCopy`مرحباً ${data.agent.name}`, `Welcome ${data.agent.name}`));
        setLocation("/agent/dashboard");
      }
    },
    onError: (error) => {
      const message = error.message || text("فشل تسجيل الدخول", "Unable to sign in");
      setLoginError(message);
      toast.error(message);
      setIsLoading(false);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    const missing = { username: !username.trim(), password: !password.trim() };
    setMissingFields(missing);
    setLoginError(null);
    if (!username.trim() || !password.trim()) {
      toast.error(text("يرجى إدخال اسم المستخدم وكلمة المرور", "Enter your username and password"));
      return;
    }
    setIsLoading(true);
    loginMutation.mutate({ username: username.trim(), password });
  };

  const errorMessage = missingFields.username || missingFields.password
    ? text("يرجى إدخال اسم المستخدم وكلمة المرور", "Enter your username and password")
    : loginError;
  const errorId = errorMessage ? "agent-login-error" : undefined;

  return (
    <div data-milon-page="AgentLogin" lang={displayLocale ?? language} dir={language === "ar" ? "rtl" : "ltr"}>
      <CounterPage
        page="agent-login"
        className="milon-v8-page relative flex min-h-screen min-h-[100dvh] flex-col bg-[var(--milon-ground)] px-4 pb-[max(24px,env(safe-area-inset-bottom))] pt-[max(16px,env(safe-area-inset-top))] sm:px-6"
      >
        <div className="mx-auto mb-4 flex w-full max-w-[440px] justify-end">
          <button
            type="button"
            onClick={toggleLoginTheme}
            className="counter-action-secondary inline-flex h-11 w-11 items-center justify-center rounded-xl p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]"
            title={isDark ? text("الوضع الفاتح", "Light mode") : text("الوضع الداكن", "Dark mode")}
            aria-label={isDark ? text("تفعيل الوضع الفاتح", "Use light mode") : text("تفعيل الوضع الداكن", "Use dark mode")}
          >
            {isDark ? <Sun className="h-5 w-5" aria-hidden="true" /> : <Moon className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>

        <main className="relative mx-auto my-auto w-full max-w-[440px]" aria-labelledby="agent-login-heading">
          <div className="mb-5 border-b border-[var(--milon-line)] pb-5 text-center sm:mb-6 sm:pb-6">
            <BrandLogo
              tone={isDark ? "dark" : "light"}
              alt={text("X-Milon - نظام إدارة شركات الموبايل", "X-Milon - mobile store management system")}
              className="mx-auto h-auto w-[128px] sm:w-[152px]"
            />
            <p className="milon-v8-muted mt-3 text-base font-bold text-[var(--milon-muted)]">{text("بوابة الشركاء", "Partner portal")}</p>
          </div>

          <CounterPanel className="milon-v8-panel rounded-xl">
            <div className="border-b border-[var(--milon-line)] pb-4">
              <div className="flex items-start gap-3">
                <span
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] text-[var(--milon-ink)]"
                  aria-hidden="true"
                >
                  <Lock className="h-5 w-5" strokeWidth={1.75} />
                </span>
                <div className="min-w-0">
                  <h1 id="agent-login-heading" className="milon-v8-title text-2xl font-extrabold leading-8 text-[var(--milon-ink)] sm:text-[28px]">
                    {text("دخول الوكيل", "Agent sign in")}
                  </h1>
                  <p id="agent-login-description" className="milon-v8-muted mt-1 text-base leading-7 text-[var(--milon-muted)]">
                    {text("سجّل بيانات حسابك للوصول إلى لوحة الوكيل.", "Enter your account details to access the agent dashboard.")}
                  </p>
                </div>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5 pt-5" aria-busy={isLoading} aria-describedby="agent-login-description">
              <div>
                <label htmlFor="agent-login-username" className="mb-2 block text-base font-bold text-[var(--milon-ink)]">
                  {text("اسم المستخدم", "Username")}
                </label>
                <div className="relative">
                  <User
                    className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--milon-muted)]"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <Input
                    id="agent-login-username"
                    name="username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={text("أدخل اسم المستخدم", "Enter your username")}
                    className="h-12 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] ps-11 pe-3 text-base text-[var(--milon-ink)] placeholder:text-[var(--milon-muted)] focus-visible:border-[var(--milon-focus)] focus-visible:ring-[var(--milon-focus)] md:text-base"
                    required
                    readOnly={isLoading}
                    aria-invalid={missingFields.username || undefined}
                    aria-describedby={errorId}
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    dir={language === "ar" ? "rtl" : "ltr"}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="agent-login-password" className="mb-2 block text-base font-bold text-[var(--milon-ink)]">
                  {text("كلمة المرور", "Password")}
                </label>
                <div className="relative">
                  <Lock
                    className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--milon-muted)]"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <Input
                    id="agent-login-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={text("أدخل كلمة المرور", "Enter your password")}
                    className="h-12 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] ps-11 pe-12 text-base text-[var(--milon-ink)] placeholder:text-[var(--milon-muted)] focus-visible:border-[var(--milon-focus)] focus-visible:ring-[var(--milon-focus)] md:text-base"
                    required
                    readOnly={isLoading}
                    aria-invalid={missingFields.password || undefined}
                    aria-describedby={errorId}
                    autoComplete="current-password"
                    dir={language === "ar" ? "rtl" : "ltr"}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute end-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-xl text-[var(--milon-muted)] transition-colors hover:text-[var(--milon-ink)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--milon-focus)] motion-reduce:transition-none"
                    aria-label={showPassword ? text("إخفاء كلمة المرور", "Hide password") : text("إظهار كلمة المرور", "Show password")}
                    aria-pressed={showPassword}
                    aria-controls="agent-login-password"
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
                  </button>
                </div>
              </div>

              {errorMessage ? (
                <p id="agent-login-error" role="alert" className="milon-v8-state milon-v8-status--danger break-words rounded-xl border border-[var(--milon-danger)] p-3 text-base leading-7 text-[var(--milon-danger)]" dir="auto">
                  {errorMessage}
                </p>
              ) : null}

              <Button
                type="submit"
                disabled={isLoading}
                className="counter-action-primary h-12 w-full rounded-xl text-base font-extrabold"
              >
                {isLoading ? (
                  <span className="flex items-center gap-2" role="status" aria-live="polite">
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white motion-reduce:animate-none" aria-hidden="true" />
                    <span>{text("جاري الدخول...", "Signing in...")}</span>
                  </span>
                ) : (
                  text("تسجيل الدخول", "Sign in")
                )}
              </Button>
            </form>

            <div className="mt-5 border-t border-[var(--milon-line)] pt-4">
              <a
                href="/login"
                className="counter-action-secondary inline-flex min-h-11 w-full items-center justify-center rounded-xl px-4 py-2 text-center text-base font-bold"
              >
                {text("العودة لتسجيل دخول المتجر", "Back to store sign in")}
              </a>
            </div>
          </CounterPanel>
        </main>
      </CounterPage>
    </div>
  );
}

export default function AgentLogin() {
  return <PublicLocaleProvider><AgentLoginContent /></PublicLocaleProvider>;
}
