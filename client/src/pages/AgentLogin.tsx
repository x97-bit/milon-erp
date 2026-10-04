/**
 * Agent Login Page
 * Clean, professional login for agents/resellers
 * Uses ThemeContext for smooth dark/light transitions (same as main Login page)
 */
import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { Lock, User, Eye, EyeOff, Sun, Moon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { motion } from "framer-motion";
import { useTheme } from "@/contexts/ThemeContext";
import { BRAND_LOGO_URL } from "@shared/brand";

export default function AgentLogin() {
  const [, setLocation] = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [focusedField, setFocusedField] = useState<string | null>(null);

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
        toast.success(`مرحباً ${data.agent.name}`);
        setLocation("/agent/dashboard");
      }
    },
    onError: (error) => {
      toast.error(error.message || "فشل تسجيل الدخول");
      setIsLoading(false);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password.trim()) {
      toast.error("يرجى إدخال اسم المستخدم وكلمة المرور");
      return;
    }
    setIsLoading(true);
    loginMutation.mutate({ username: username.trim(), password });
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
      <div className="w-full max-w-[400px] relative z-10 px-2 sm:px-4">
        {/* Logo Section */}
        <div className="text-center mb-6 sm:mb-8">
          <img
            src={BRAND_LOGO_URL}
            alt="Milon - نظام إدارة شركات الموبايل"
            className="mx-auto object-contain animate-logo-pulse w-[140px] sm:w-[180px] drop-shadow-[0_0_30px_hsl(var(--primary)/0.4)]"
          />
        </div>

        {/* Login Card */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="clean-card p-5 sm:p-8"
        >
          {/* Title */}
          <div className="text-center mb-5 sm:mb-7">
            <h2 className="text-lg sm:text-xl font-semibold text-foreground">
              بوابة الوكلاء
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              تسجيل دخول المسوقين والوكلاء
            </p>
            <div className="mt-3 flex items-center justify-center gap-2">
              <div className="w-8 h-[1px] bg-gradient-to-r from-transparent to-primary/40" />
              <div className="w-1.5 h-1.5 rounded-full bg-primary/50" />
              <div className="w-8 h-[1px] bg-gradient-to-l from-transparent to-primary/40" />
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-5">
            {/* Username Field */}
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-2">
                اسم المستخدم
              </label>
              <div className="relative">
                <User
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
                  strokeWidth={1.5}
                />
                <Input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  onFocus={() => setFocusedField("username")}
                  onBlur={() => setFocusedField(null)}
                  placeholder="أدخل اسم المستخدم"
                  className={`h-12 sm:h-11 pr-10 pl-3 bg-background border text-base sm:text-sm text-foreground placeholder:text-muted-foreground/60 rounded-lg transition-all duration-200 ${
                    focusedField === "username"
                      ? "border-primary/50 ring-2 ring-primary/15"
                      : "border-border hover:border-primary/30"
                  }`}
                  required
                  dir="rtl"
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
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
                  strokeWidth={1.5}
                />
                <Input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onFocus={() => setFocusedField("password")}
                  onBlur={() => setFocusedField(null)}
                  placeholder="أدخل كلمة المرور"
                  className={`h-12 sm:h-11 pr-10 pl-10 bg-background border text-base sm:text-sm text-foreground placeholder:text-muted-foreground/60 rounded-lg transition-all duration-200 ${
                    focusedField === "password"
                      ? "border-primary/50 ring-2 ring-primary/15"
                      : "border-border hover:border-primary/30"
                  }`}
                  required
                  dir="rtl"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary transition-colors"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Submit Button */}
            <Button
              type="submit"
              disabled={isLoading}
              className="w-full h-12 sm:h-11 bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white font-semibold rounded-lg shadow-lg shadow-emerald-500/25 transition-all"
            >
              {isLoading ? (
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>جاري الدخول...</span>
                </div>
              ) : (
                "تسجيل الدخول"
              )}
            </Button>
          </form>

          {/* Footer */}
          <div className="mt-6 text-center">
            <a
              href="/login"
              className="text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              العودة لتسجيل دخول المتجر
            </a>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
