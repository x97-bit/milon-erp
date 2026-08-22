/*
 * User Profile Page
 * DAN ERP dark teal theme
 */

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { Link, useLocation } from "wouter";
import {
  ArrowLeft,
  User,
  Mail,
  Shield,
  Calendar,
  Clock,
  LogOut,
  Key,
  Save,
  Eye,
  EyeOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";

export default function Profile() {
  const [, setLocation] = useLocation();
  const [username, setUsername] = useState("");
  const [loginTime, setLoginTime] = useState("");
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);

  useEffect(() => {
    const authUser = sessionStorage.getItem("authUser");
    const authTime = sessionStorage.getItem("authTime");
    
    if (authUser) {
      setUsername(authUser);
    }
    
    if (authTime) {
      setLoginTime(new Date(authTime).toLocaleString("ar-IQ"));
    } else {
      // Set current time if not stored
      const now = new Date().toISOString();
      sessionStorage.setItem("authTime", now);
      setLoginTime(new Date(now).toLocaleString("ar-IQ"));
    }
  }, []);

  const handleLogout = () => {
    sessionStorage.removeItem("isAuthenticated");
    sessionStorage.removeItem("authUser");
    sessionStorage.removeItem("authTime");
    toast.success("تم تسجيل الخروج بنجاح");
    setLocation("/login");
  };

  const handleChangePassword = (e: React.FormEvent) => {
    e.preventDefault();
    
    if (currentPassword !== "admin") {
      toast.error("كلمة المرور الحالية غير صحيحة");
      return;
    }
    
    if (newPassword.length < 4) {
      toast.error("كلمة المرور الجديدة يجب أن تكون 4 أحرف على الأقل");
      return;
    }
    
    if (newPassword !== confirmPassword) {
      toast.error("كلمة المرور الجديدة غير متطابقة");
      return;
    }
    
    // In a real app, this would update the password in the database
    toast.success("تم تغيير كلمة المرور بنجاح");
    setShowChangePassword(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
  };

  return (
    <>
      {/* Header */}
      <header
        className="sticky top-0 z-40 bg-card/80 backdrop-blur-xl border-b border-border/30"
      >
        <div className="container mx-auto px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <Link href="/dashboard">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-10 w-10 rounded-xl text-muted-foreground hover:text-foreground hover:bg-background"
                >
                  <ArrowLeft className="w-5 h-5" strokeWidth={1.75} />
                </Button>
              </Link>
              <div>
                <h1 className="text-[22px] font-semibold text-foreground tracking-tight">
                  الملف الشخصي
                </h1>
                <p className="text-[13px] text-muted-foreground">
                  إدارة معلومات حسابك
                </p>
              </div>
            </div>
            <Button
              onClick={handleLogout}
              variant="ghost"
              className="text-destructive hover:text-destructive hover:bg-destructive/10 rounded-xl px-4 h-10"
            >
              <LogOut className="w-4 h-4 mr-2" strokeWidth={1.75} />
              تسجيل الخروج
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="container mx-auto px-6 py-8 max-w-2xl">
        {/* Profile Card */}
        <div className="bg-card rounded-lg shadow-sm border border-border overflow-hidden">
          {/* Profile Header */}
          <div className="bg-gradient-to-br from-primary to-primary/70 p-8 text-center">
            <div
              className="w-24 h-24 bg-card/20 backdrop-blur-sm rounded-full flex items-center justify-center mx-auto mb-4 border-4 border-primary-foreground/30"
            >
              <User className="w-12 h-12 text-white" strokeWidth={1.5} />
            </div>
            <h2 className="text-[24px] font-semibold text-foreground mb-1">
              {username || "المستخدم"}
            </h2>
            <p className="text-primary-foreground/80 text-[14px]">
              مدير النظام
            </p>
          </div>

          {/* Profile Info */}
          <div className="p-6 space-y-4">
            {/* Username */}
            <div className="flex items-center gap-4 p-4 bg-background rounded-xl">
              <div className="w-10 h-10 bg-primary/10 rounded-xl flex items-center justify-center">
                <User className="w-5 h-5 text-primary" strokeWidth={1.75} />
              </div>
              <div className="flex-1">
                <p className="text-[12px] text-muted-foreground mb-0.5">اسم المستخدم</p>
                <p className="text-[15px] font-medium text-foreground">{username}</p>
              </div>
            </div>

            {/* Role */}
            <div className="flex items-center gap-4 p-4 bg-background rounded-xl">
              <div className="w-10 h-10 bg-primary/10 rounded-xl flex items-center justify-center">
                <Shield className="w-5 h-5 text-primary" strokeWidth={1.75} />
              </div>
              <div className="flex-1">
                <p className="text-[12px] text-muted-foreground mb-0.5">الصلاحية</p>
                <p className="text-[15px] font-medium text-foreground">مدير النظام (Admin)</p>
              </div>
            </div>

            {/* Login Time */}
            <div className="flex items-center gap-4 p-4 bg-background rounded-xl">
              <div className="w-10 h-10 bg-amber-500/10 rounded-xl flex items-center justify-center">
                <Clock className="w-5 h-5 text-amber-500" strokeWidth={1.75} />
              </div>
              <div className="flex-1">
                <p className="text-[12px] text-muted-foreground mb-0.5">وقت تسجيل الدخول</p>
                <p className="text-[15px] font-medium text-foreground">{loginTime || "غير متوفر"}</p>
              </div>
            </div>

            {/* Account Created */}
            <div className="flex items-center gap-4 p-4 bg-background rounded-xl">
              <div className="w-10 h-10 bg-primary/50/10 rounded-xl flex items-center justify-center">
                <Calendar className="w-5 h-5 text-purple-500" strokeWidth={1.75} />
              </div>
              <div className="flex-1">
                <p className="text-[12px] text-muted-foreground mb-0.5">تاريخ إنشاء الحساب</p>
                <p className="text-[15px] font-medium text-foreground">يناير 2025</p>
              </div>
            </div>
          </div>

          {/* Change Password Section */}
          <div className="border-t border-border p-6">
            {!showChangePassword ? (
              <Button
                onClick={() => setShowChangePassword(true)}
                variant="outline"
                className="w-full h-12 rounded-xl border-border text-foreground hover:bg-background"
              >
                <Key className="w-4 h-4 mr-2" strokeWidth={1.75} />
                تغيير كلمة المرور
              </Button>
            ) : (
              <form
                onSubmit={handleChangePassword}
                className="space-y-4"
              >
                <h3 className="text-[15px] font-semibold text-foreground mb-4">
                  تغيير كلمة المرور
                </h3>
                
                {/* Current Password */}
                <div className="space-y-2">
                  <Label className="text-[13px] font-medium text-muted-foreground">
                    كلمة المرور الحالية
                  </Label>
                  <div className="relative">
                    <Input
                      type={showCurrentPassword ? "text" : "password"}
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="h-12 bg-background border-0 rounded-xl text-[15px] pr-11"
                      required
                      dir="ltr"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                    >
                      {showCurrentPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                    </button>
                  </div>
                </div>

                {/* New Password */}
                <div className="space-y-2">
                  <Label className="text-[13px] font-medium text-muted-foreground">
                    كلمة المرور الجديدة
                  </Label>
                  <div className="relative">
                    <Input
                      type={showNewPassword ? "text" : "password"}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="h-12 bg-background border-0 rounded-xl text-[15px] pr-11"
                      required
                      dir="ltr"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword(!showNewPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                    >
                      {showNewPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                    </button>
                  </div>
                </div>

                {/* Confirm Password */}
                <div className="space-y-2">
                  <Label className="text-[13px] font-medium text-muted-foreground">
                    تأكيد كلمة المرور الجديدة
                  </Label>
                  <Input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="h-12 bg-background border-0 rounded-xl text-[15px]"
                    required
                    dir="ltr"
                  />
                </div>

                <div className="flex gap-3 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setShowChangePassword(false);
                      setCurrentPassword("");
                      setNewPassword("");
                      setConfirmPassword("");
                    }}
                    className="flex-1 h-11 rounded-xl"
                  >
                    إلغاء
                  </Button>
                  <Button
                    type="submit"
                    className="flex-1 h-11 bg-primary hover:bg-primary/90 text-primary-foreground rounded-xl"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    حفظ
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Quick Stats */}
        <div className="mt-6 grid grid-cols-2 gap-4">
          <div className="bg-card rounded-lg p-5 border border-border card-interactive">
            <p className="text-[12px] text-muted-foreground mb-1">الحالة</p>
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 bg-primary rounded-full animate-pulse"></span>
              <span className="text-[15px] font-medium text-foreground">متصل</span>
            </div>
          </div>
          <div className="bg-card rounded-lg p-5 border border-border card-interactive">
            <p className="text-[12px] text-muted-foreground mb-1">الجلسة</p>
            <p className="text-[15px] font-medium text-foreground">نشطة</p>
          </div>
        </div>
      </main>
    </>
  );
}
