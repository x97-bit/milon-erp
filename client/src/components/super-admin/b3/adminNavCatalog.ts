import {
  LayoutDashboard,
  Store,
  Shield,
  BarChart3,
  Activity,
  UserPlus,
  LifeBuoy,
  ClipboardCheck,
  DatabaseBackup,
} from "lucide-react";

export const adminNavItems = [
  { path: "/super-admin", label: "نظرة عامة", labelEn: "Overview", icon: LayoutDashboard, description: "لوحة التحكم الرئيسية", descriptionEn: "Main dashboard" },
  { path: "/super-admin/management", label: "إدارة المتاجر", labelEn: "Store management", icon: Store, description: "المتاجر والاشتراكات", descriptionEn: "Stores and subscriptions" },
  { path: "/super-admin/audit-log", label: "سجل الأمان", labelEn: "Security log", icon: Shield, description: "تتبع العمليات", descriptionEn: "Operation history" },
  { path: "/super-admin/usage", label: "إحصائيات الاستخدام", labelEn: "Usage statistics", icon: BarChart3, description: "تحليل البيانات", descriptionEn: "Data analysis" },
  { path: "/super-admin/monitoring", label: "مراقبة النظام", labelEn: "System monitoring", icon: Activity, description: "حالة الخوادم", descriptionEn: "Server status" },
  { path: "/super-admin/backups", label: "النسخ والاستعادة", labelEn: "Backup and recovery", icon: DatabaseBackup, description: "الاحتفاظ وسلامة النسخ", descriptionEn: "Retention and backup integrity" },
  { path: "/super-admin/agents", label: "إدارة الوكلاء", labelEn: "Agent management", icon: UserPlus, description: "الوكلاء والعمولات", descriptionEn: "Agents and commissions" },
  { path: "/super-admin/subscription-plans", label: "خطط الاشتراك", labelEn: "Subscription plans", icon: ClipboardCheck, description: "الأسعار والاعتمادات", descriptionEn: "Prices and approvals" },
  { path: "/super-admin/support", label: "تذاكر الدعم", labelEn: "Support tickets", icon: LifeBuoy, description: "إدارة طلبات الدعم", descriptionEn: "Support request management" },
  { path: "/platform-access", label: "من لديه وصول؟", labelEn: "Who has access?", icon: Shield, description: "تفويض محدود مستقل", descriptionEn: "Independent scoped delegation" },
] as const;
