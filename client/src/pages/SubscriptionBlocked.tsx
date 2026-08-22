/**
 * Subscription Blocked Page
 * Shown when a store's subscription is suspended, expired, or cancelled
 * The user cannot access any store features until the subscription is restored
 */

import { motion } from "framer-motion";
import { ShieldOff, Clock, Ban, Phone, LogOut, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLocation } from "wouter";

interface SubscriptionBlockedProps {
  status: "suspended" | "expired" | "cancelled";
  reason?: string | null;
  endDate?: Date | string | null;
  storeName?: string | null;
}

export default function SubscriptionBlocked({ status, reason, endDate, storeName }: SubscriptionBlockedProps) {
  const [, setLocation] = useLocation();

  const statusConfig = {
    suspended: {
      icon: ShieldOff,
      title: "تم تجميد الاشتراك",
      subtitle: "تم تجميد اشتراك متجرك مؤقتاً",
      description: "لا يمكنك الوصول إلى النظام حالياً. يرجى التواصل مع مدير النظام لإعادة تفعيل اشتراكك.",
      color: "text-amber-500",
      bgColor: "bg-amber-500/10",
      borderColor: "border-amber-500/20",
      gradientFrom: "from-amber-500",
      gradientTo: "to-orange-500",
    },
    expired: {
      icon: Clock,
      title: "انتهى الاشتراك",
      subtitle: "انتهت صلاحية اشتراك متجرك",
      description: "لقد انتهت مدة اشتراكك. يرجى تجديد الاشتراك للاستمرار في استخدام النظام.",
      color: "text-red-500",
      bgColor: "bg-red-500/10",
      borderColor: "border-red-500/20",
      gradientFrom: "from-red-500",
      gradientTo: "to-rose-500",
    },
    cancelled: {
      icon: Ban,
      title: "تم إلغاء الاشتراك",
      subtitle: "تم إلغاء اشتراك متجرك",
      description: "تم إلغاء اشتراكك في النظام. يرجى التواصل مع مدير النظام لمزيد من المعلومات.",
      color: "text-red-600",
      bgColor: "bg-red-600/10",
      borderColor: "border-red-600/20",
      gradientFrom: "from-red-600",
      gradientTo: "to-red-800",
    },
  };

  const config = statusConfig[status];
  const Icon = config.icon;

  const handleLogout = () => {
    // Clear all auth state
    sessionStorage.removeItem("isAuthenticated");
    sessionStorage.removeItem("authUser");
    sessionStorage.removeItem("authRole");
    sessionStorage.removeItem("authDisplayName");
    sessionStorage.removeItem("authStoreName");
    sessionStorage.removeItem("authOpenId");
    sessionStorage.removeItem("authLogoUrl");
    sessionStorage.removeItem("authTime");
    sessionStorage.removeItem("authToken");
    sessionStorage.removeItem("currentStoreId");
    sessionStorage.removeItem("currentStoreName");
    fetch("/api/logout", { method: "POST", credentials: "include" }).catch(() => {});
    setLocation("/login");
  };

  const formatDate = (date: Date | string | null | undefined) => {
    if (!date) return null;
    const d = new Date(date);
    return d.toLocaleDateString("ar-IQ", {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4" dir="rtl">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.12, ease: [0.25, 0.1, 0.25, 1] }}
        className="w-full max-w-lg"
      >
        {/* Main Card */}
        <div className={`bg-card border ${config.borderColor} rounded-3xl p-8 shadow-xl relative overflow-hidden`}>
          {/* Background decoration */}
          <div className={`absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r ${config.gradientFrom} ${config.gradientTo}`} />
          
          {/* Icon */}
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ delay: 0.2, type: "spring", stiffness: 200 }}
            className={`w-20 h-20 mx-auto mb-6 rounded-2xl ${config.bgColor} flex items-center justify-center`}
          >
            <Icon className={`w-10 h-10 ${config.color}`} />
          </motion.div>

          {/* Title */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3 }}
            className="text-center mb-6"
          >
            <h1 className={`text-2xl font-bold ${config.color} mb-2`}>{config.title}</h1>
            <p className="text-muted-foreground text-sm">{config.subtitle}</p>
          </motion.div>

          {/* Store Name */}
          {storeName && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.4 }}
              className="text-center mb-4"
            >
              <span className="text-foreground font-semibold text-lg">{storeName}</span>
            </motion.div>
          )}

          {/* Description */}
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.5 }}
            className="text-center text-muted-foreground text-sm leading-relaxed mb-6"
          >
            {config.description}
          </motion.p>

          {/* Details Card */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.6 }}
            className="bg-muted/50 rounded-xl p-4 mb-6 space-y-3"
          >
            {/* Status */}
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground text-sm">الحالة</span>
              <span className={`px-3 py-1 rounded-full text-xs font-medium ${config.bgColor} ${config.color}`}>
                {status === "suspended" ? "مجمّد" : status === "expired" ? "منتهي" : "ملغي"}
              </span>
            </div>

            {/* End Date */}
            {endDate && (
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground text-sm">تاريخ الانتهاء</span>
                <span className="text-foreground text-sm font-medium">{formatDate(endDate)}</span>
              </div>
            )}

            {/* Reason */}
            {reason && (
              <div className="pt-2 border-t border-border">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
                  <div>
                    <span className="text-muted-foreground text-xs block mb-1">السبب</span>
                    <span className="text-foreground text-sm">{reason}</span>
                  </div>
                </div>
              </div>
            )}
          </motion.div>

          {/* Contact Info */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.7 }}
            className="bg-primary/5 border border-primary/10 rounded-xl p-4 mb-6"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                <Phone className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-sm font-medium text-foreground">تواصل مع مدير النظام</p>
                <p className="text-xs text-muted-foreground">للاستفسار عن حالة اشتراكك أو تجديده</p>
              </div>
            </div>
          </motion.div>

          {/* Logout Button */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.8 }}
          >
            <Button
              onClick={handleLogout}
              variant="outline"
              className="w-full h-12 rounded-xl text-sm font-medium"
            >
              <LogOut className="w-4 h-4 ml-2" />
              تسجيل الخروج
            </Button>
          </motion.div>
        </div>
      </motion.div>
    </div>
  );
}
