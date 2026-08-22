/**
 * Super Admin Route Guard
 * Only allows access for users with role "admin" (مدير النظام / root)
 * Redirects others to login or home page
 */
import { ReactNode, useEffect, useState } from "react";
import { useLocation } from "wouter";
import { ShieldX } from "lucide-react";

interface SuperAdminRouteProps {
  children: ReactNode;
}

export function SuperAdminRoute({ children }: SuperAdminRouteProps) {
  const [, setLocation] = useLocation();
  const [isChecking, setIsChecking] = useState(true);
  const [hasAccess, setHasAccess] = useState(false);

  useEffect(() => {
    const authState = sessionStorage.getItem("isAuthenticated");
    const authOpenId = sessionStorage.getItem("authOpenId");
    const authRole = sessionStorage.getItem("authRole") || "";

    if (authState !== "true" || !authOpenId) {
      setLocation("/login");
      setIsChecking(false);
      return;
    }

    // Only admin (مدير النظام / Super Admin) can access
    if (authRole === "admin") {
      setHasAccess(true);
    } else {
      setHasAccess(false);
    }
    setIsChecking(false);
  }, [setLocation]);

  if (isChecking) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-10 h-10 border-3 border-primary/30 border-t-primary rounded-full animate-spin" />
          <span className="text-muted-foreground text-sm">جاري التحقق...</span>
        </div>
      </div>
    );
  }

  if (!hasAccess) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center p-8 bg-card rounded-2xl border border-destructive/20 max-w-md">
          <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-destructive/10 flex items-center justify-center">
            <ShieldX className="w-8 h-8 text-destructive" />
          </div>
          <h2 className="text-xl font-bold text-foreground mb-2">غير مصرح بالوصول</h2>
          <p className="text-muted-foreground mb-4">
            هذه الصفحة مخصصة لمدير النظام فقط. يرجى تسجيل الدخول بحساب مدير النظام.
          </p>
          <button
            onClick={() => setLocation("/dashboard")}
            className="px-4 py-2 bg-primary hover:bg-primary/90 text-primary-foreground rounded-lg transition-colors"
          >
            العودة للرئيسية
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
