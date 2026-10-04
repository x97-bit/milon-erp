/*
 * Login Page - DAN ERP Theme
 * Clean, elegant dark teal design consistent with the app
 */

import { useState, useEffect, useMemo } from "react";
import { useLocation } from "wouter";
import { Lock, User, Eye, EyeOff, Sun, Moon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { motion } from "framer-motion";
import { playLoginSuccessSound } from "@/lib/scanSounds";
import { useTheme } from "@/contexts/ThemeContext";
import { BRAND_LOGO_URL } from "@shared/brand";

// Motivational quotes displayed after login
const WELCOME_QUOTES = [
  "النجاح يبدأ بخطوة واحدة",
  "العمل المنظم يصنع الفارق",
  "كل يوم فرصة جديدة للتميز",
  "الإدارة الذكية مفتاح النجاح",
  "التنظيم أساس كل إنجاز",
];

// Define page order for finding first available page
const pageOrder = [
  { path: "/dashboard", permission: "salesView" },
  { path: "/purchases", permission: "purchasesView" },
  { path: "/suppliers", permission: "suppliersView" },
  { path: "/inventory", permission: "inventoryView" },
  { path: "/maintenance", permission: "maintenanceView" },
  { path: "/stats", permission: "reportsView" },
  { path: "/settings", permission: "settingsAccess" },
  { path: "/trash", permission: "trashAccess" },
];

// Official Milon logo (shared brand asset)
const LOGO_URL_DARK = BRAND_LOGO_URL;


export default function Login() {
  const { theme, setTemporaryTheme, restoreTheme } = useTheme();
  const isDark = theme === 'dark';

  // Set initial theme on login page based on saved preference
  useEffect(() => {
    const savedLoginTheme = localStorage.getItem('login-page-theme');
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
    localStorage.setItem('login-page-theme', newTheme);
    setTemporaryTheme(newTheme);
  };
  const [, setLocation] = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [loginSuccess, setLoginSuccess] = useState(false);
  const [shakeError, setShakeError] = useState(false);
  const [loggedInName, setLoggedInName] = useState("");
  const [rememberMe, setRememberMe] = useState(() => {
    return localStorage.getItem("rememberMe") === "true";
  });

  // Random quote for post-login
  const randomQuote = useMemo(
    () => WELCOME_QUOTES[Math.floor(Math.random() * WELCOME_QUOTES.length)],
    []
  );

  const utils = trpc.useUtils();

  const navigateAfterLogin = async (data: any) => {
    if (data.user.role === "admin") {
      setLocation("/super-admin");
    } else if (data.user.role === "store_admin") {
      setLocation("/dashboard");
    } else {
      try {
        const perms = await utils.permissions.get.fetch();
        let targetPage = "/profile";
        for (const page of pageOrder) {
          const permKey = page.permission as keyof typeof perms;
          if (permKey.includes("Access")) {
            if (perms[permKey] === true) {
              targetPage = page.path;
              break;
            }
          } else {
            if (perms[permKey] !== false) {
              targetPage = page.path;
              break;
            }
          }
        }
        setLocation(targetPage);
      } catch (error) {
        setLocation("/dashboard");
      }
    }
  };

  const loginMutation = trpc.users.login.useMutation({
    onSuccess: async (data) => {
      if (data.success && data.user) {
        // SECURITY: authToken is no longer stored in web storage.
        // Authentication relies on the HttpOnly session cookie set by the server.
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
        // Also write to sessionStorage for current-session compatibility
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
        // Save remember me preference
        localStorage.setItem("rememberMe", rememberMe ? "true" : "false");

        setLoggedInName(data.user.displayName || data.user.username || "");
        setLoginSuccess(true);
        setIsLoading(false);

        playLoginSuccessSound();

        // Navigate after welcome animation (fast transition)
        setTimeout(() => {
          navigateAfterLogin(data);
        }, 800);
      } else {
        toast.error("اسم المستخدم أو كلمة المرور غير صحيحة");
        setIsLoading(false);
        setShakeError(true);
        setTimeout(() => setShakeError(false), 600);
      }
    },
    onError: () => {
      toast.error("حدث خطأ أثناء تسجيل الدخول");
      setIsLoading(false);
      setShakeError(true);
      setTimeout(() => setShakeError(false), 600);
    },
  });

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    loginMutation.mutate({ username, password, rememberMe });
  };

  return (
    <div className="min-h-screen h-[100dvh] flex items-center justify-center relative overflow-hidden animate-gradient-bg p-4 sm:p-6">
      {/* Animated background layers */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_hsl(var(--primary)/0.08)_0%,_transparent_50%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_right,_hsl(var(--primary)/0.06)_0%,_transparent_40%)]" />

      {/* Theme Toggle */}
      <motion.button
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ delay: 0.3 }}
        onClick={toggleLoginTheme}
        className="absolute top-6 left-6 z-20 w-10 h-10 rounded-xl flex items-center justify-center transition-all duration-300 bg-card/50 backdrop-blur-sm border border-border hover:bg-card text-muted-foreground hover:text-foreground"
        title={isDark ? "الوضع الفاتح" : "الوضع الداكن"}
      >
        {isDark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
      </motion.button>

      {/* Main Content */}
      {!loginSuccess ? (
        <div className="w-full max-w-[400px] relative z-10 px-2 sm:px-4">
          {/* Logo Section */}
          <div className="text-center mb-6 sm:mb-8">
            <img
              src={LOGO_URL_DARK}
              alt="Milon - نظام إدارة شركات الموبايل"
              className="mx-auto object-contain animate-logo-pulse w-[220px] sm:w-[280px] md:w-[320px] drop-shadow-[0_0_30px_hsl(var(--primary)/0.4)]"
            />
          </div>

          {/* Login Card */}
          <motion.div
            className={`clean-card p-5 sm:p-8 ${
              shakeError ? "border-destructive/60" : ""
            }`}
            animate={
              shakeError
                ? { x: [0, -8, 8, -8, 8, -4, 4, 0] }
                : { x: 0 }
            }
            transition={
              shakeError
                ? { x: { duration: 0.5, ease: "easeInOut" } }
                : { duration: 0 }
            }
          >
            {/* Title */}
            <div className="text-center mb-5 sm:mb-7">
              <h2 className="text-base sm:text-lg font-semibold text-foreground">
                تسجيل الدخول
              </h2>
              <div className="mt-2 flex items-center justify-center gap-2">
                <div className="w-8 h-[1px] bg-gradient-to-r from-transparent to-primary/40" />
                <div className="w-1.5 h-1.5 rounded-full bg-primary/50" />
                <div className="w-8 h-[1px] bg-gradient-to-l from-transparent to-primary/40" />
              </div>
            </div>

            <form onSubmit={handleLogin} className="space-y-4 sm:space-y-5">
              {/* Username Field */}
              <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-2">
                    اسم المستخدم
                  </label>
                  <div className="relative">
                    <User
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
                      strokeWidth={1.5}
                    />
                    <Input
                      id="username"
                      name="username"
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      onFocus={() => setFocusedField("username")}
                      onBlur={() => setFocusedField(null)}
                      placeholder="أدخل اسم المستخدم"
                      className={`h-12 sm:h-11 pl-10 pr-3 bg-background border text-base sm:text-sm text-foreground placeholder:text-muted-foreground/60 rounded-lg transition-all duration-200 ${
                        focusedField === "username"
                          ? "border-primary/50 ring-2 ring-primary/15"
                          : "border-border hover:border-primary/30"
                      }`}
                      required
                      dir="ltr"
                      autoComplete="username"
                    />
                  </div>
              </div>

              {/* Password Field */}
              <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-2">
                    كلمة المرور
                  </label>
                  <div className="relative">
                    <Lock
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
                      strokeWidth={1.5}
                    />
                    <Input
                      id="password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onFocus={() => setFocusedField("password")}
                      onBlur={() => setFocusedField(null)}
                      placeholder="أدخل كلمة المرور"
                      className={`h-12 sm:h-11 pl-10 pr-10 bg-background border text-base sm:text-sm text-foreground placeholder:text-muted-foreground/60 rounded-lg transition-all duration-200 ${
                        focusedField === "password"
                          ? "border-primary/50 ring-2 ring-primary/15"
                          : "border-border hover:border-primary/30"
                      }`}
                      required
                      dir="ltr"
                      autoComplete="current-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary transition-colors"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" strokeWidth={1.5} />
                      ) : (
                        <Eye className="w-4 h-4" strokeWidth={1.5} />
                      )}
                    </button>
                  </div>
              </div>

              {/* Remember Me */}
              <div className="flex items-center gap-2">
                  <Checkbox
                    id="remember-me"
                    checked={rememberMe}
                    onCheckedChange={(checked) => setRememberMe(checked === true)}
                  />
                  <label
                    htmlFor="remember-me"
                    className="text-xs text-muted-foreground cursor-pointer select-none"
                  >
                    تذكرني
                  </label>
              </div>

              {/* Submit Button */}
              <div className="pt-1 sm:pt-2">
                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full h-12 sm:h-11 flex items-center justify-center btn-primary rounded-lg text-sm font-medium disabled:opacity-50 cursor-pointer active:scale-[0.97] transition-transform"
                >
                  {isLoading ? (
                    <div className="w-5 h-5 border-2 border-primary-foreground/30 border-t-primary-foreground rounded-full animate-spin" />
                  ) : (
                    <span>تسجيل الدخول</span>
                  )}
                </button>
              </div>
            </form>
          </motion.div>

          {/* Footer */}
          <div className="text-center mt-4 sm:mt-6">
            <p className="text-[11px] text-muted-foreground/60">
              © 2026 Milon ERP
            </p>
          </div>
        </div>
      ) : (
        /* Success Transition - keep animations here as they are intentional UX */
        <div className="fixed inset-0 flex flex-col items-center justify-center z-50 bg-background animate-fade-in">
          {/* Subtle radial glow */}
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,_hsl(var(--primary)/0.08)_0%,_transparent_50%)]" />

          {/* Logo */}
          <div className="relative z-10 mb-6 animate-fade-in-up">
            <img
              src={LOGO_URL_DARK}
              alt="Milon ERP"
              className="w-28 h-28 object-contain drop-shadow-[0_0_30px_hsl(var(--primary)/0.3)]"
            />
          </div>

          {/* Welcome text */}
          <div className="relative z-10 text-center animate-fade-in-up" style={{ animationDelay: '200ms' }}>
            <p className="text-muted-foreground text-xs tracking-wider mb-3">
              مرحباً بك
            </p>

            {/* User's name */}
            <h1 className="text-3xl sm:text-4xl font-bold text-primary">
              {loggedInName}
            </h1>

            {/* Decorative separator */}
            <div className="flex items-center justify-center gap-2 mt-6">
              <div className="w-10 h-[1px] bg-gradient-to-r from-transparent to-primary/30" />
              <div className="w-1.5 h-1.5 rounded-full bg-primary/40" />
              <div className="w-10 h-[1px] bg-gradient-to-l from-transparent to-primary/30" />
            </div>

            {/* Quote */}
            <p className="text-[12px] text-muted-foreground/70 mt-4 max-w-[250px] mx-auto">
              « {randomQuote} »
            </p>

            {/* Loading status */}
            <p className="text-[11px] text-muted-foreground/50 mt-3">
              جارٍ تحميل لوحة التحكم...
            </p>
          </div>

          {/* Progress bar */}
          <div className="relative z-10 mt-8 w-48 h-[2px] bg-border rounded-full overflow-hidden">
            <div
              className="h-full bg-primary rounded-full animate-progress-bar"
            />
          </div>
        </div>
      )}
    </div>
  );
}
