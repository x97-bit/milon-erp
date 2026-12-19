import {
  BookOpen,
  CreditCard,
  Fingerprint,
  FileText,
  Gift,
  Grid3X3,
  LayoutDashboard,
  LifeBuoy,
  Package,
  PlusCircle,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  TrendingUp,
  Truck,
  UsersRound,
  Wallet,
  UserRound,
  Database,
  ClipboardList,
  Wrench,
} from "lucide-react";

export interface NavItem {
  label: string;
  labelEn?: string;
  href: string;
  icon: React.ElementType;
  iconAsset?: string;
  permission?: string;
  adminOnly?: boolean;
  /** Shown to employee accounts only (owners manage it from another page). */
  employeeOnly?: boolean;
  shortcut?: string;
  section?: string;
  group?: "finance";
}

export const allNavItems: NavItem[] = [
  { label: "الرئيسية", labelEn: "Home", href: "/dashboard", icon: Grid3X3, section: "الرئيسية" },
  { label: "بيع جديد", labelEn: "New sale", href: "/new-sale", icon: PlusCircle, iconAsset: "/manus-storage/new-sale_a0366a9e.webp", permission: "newSale", shortcut: "1", section: "العمليات" },
  { label: "المبيعات", labelEn: "Sales", href: "/sales", icon: LayoutDashboard, iconAsset: "/manus-storage/sales_d1813df8.webp", permission: "sales", shortcut: "2" },
  { label: "المشتريات", labelEn: "Purchases", href: "/purchases", icon: ShoppingBag, iconAsset: "/manus-storage/purchases_1949055e.webp", permission: "purchases" },
  { label: "المخزون", labelEn: "Inventory", href: "/inventory", icon: Package, iconAsset: "/manus-storage/inventory_923664df.webp", permission: "inventory", shortcut: "3" },
  { label: "الموردين", labelEn: "Suppliers", href: "/suppliers", icon: Truck, iconAsset: "/manus-storage/suppliers_896f8d90.webp", permission: "suppliers", shortcut: "4" },
  { label: "الصيانة", labelEn: "Maintenance", href: "/maintenance", icon: Wrench, iconAsset: "/manus-storage/maintenance_412f4a6c.webp", permission: "maintenance", shortcut: "5" },
  { label: "التوصيل", labelEn: "Delivery", href: "/delivery", icon: Truck, iconAsset: "/manus-storage/delivery_07845868.webp", permission: "sales" },
  { label: "الأقساط", labelEn: "Installments", href: "/installments", icon: CreditCard, iconAsset: "/manus-storage/installments_4f0969fc.webp", permission: "installments", shortcut: "6", section: "المالية", group: "finance" },
  { label: "الديون", labelEn: "Debts", href: "/debts", icon: BookOpen, iconAsset: "/manus-storage/debts_d2cbfdba.webp", permission: "debts", shortcut: "7", group: "finance" },
  { label: "القاصة", labelEn: "Cash register", href: "/cash-register", icon: Wallet, iconAsset: "/manus-storage/cash-register_bbe1bf42.webp", permission: "cashRegister", group: "finance" },
  { label: "المصروفات والإقفال", labelEn: "Accounting", href: "/accounting", icon: Receipt, iconAsset: "/manus-storage/accounting_bdff7ea9.webp", permission: "accounting", shortcut: "8", group: "finance" },
  { label: "الحسابات والكشوفات", labelEn: "Accounts & statements", href: "/account-statements", icon: FileText, iconAsset: "/manus-storage/account-statements_55faf118.webp", permission: "accounting", group: "finance" },
  { label: "دفتر اليومية", labelEn: "Journal", href: "/journal", icon: BookOpen, iconAsset: "/manus-storage/journal_baf8923d.webp", permission: "journal", group: "finance" },
  { label: "الضمان", labelEn: "Warranty", href: "/warranties", icon: ShieldCheck, iconAsset: "/manus-storage/warranties_5f6974ad.webp", permission: "maintenance", section: "الإدارة" },
  { label: "بصمة الحضور", labelEn: "Attendance punch", href: "/attendance", icon: Fingerprint, employeeOnly: true },
  { label: "الموظفين", labelEn: "Employees", href: "/hr", icon: UsersRound, iconAsset: "/manus-storage/hr_df53cfa1.webp", permission: "hr" },
  { label: "الولاء", labelEn: "Loyalty", href: "/loyalty", icon: Gift, iconAsset: "/manus-storage/loyalty_7c202553.webp", permission: "loyalty" },
  { label: "التقارير", labelEn: "Reports", href: "/reports", icon: TrendingUp, iconAsset: "/manus-storage/stats_067d0e8b.webp", permission: "reports", shortcut: "9", group: "finance" },
  { label: "الإعدادات", labelEn: "Settings", href: "/settings", icon: Settings, iconAsset: "/manus-storage/settings_029c3bf4.webp", permission: "settings", shortcut: "0" },
  { label: "المحذوفات", labelEn: "Trash", href: "/trash", icon: Trash2, iconAsset: "/manus-storage/trash_b2ede613.webp", permission: "trash" },
  { label: "الدعم", labelEn: "Support", href: "/support", icon: LifeBuoy, iconAsset: "/manus-storage/support_a2f41c4a.webp" },
];

// Utility destinations remain outside the approved application grid/dock order.
// Route guards remain the authority; this only supplies discoverable entry links.
export const workspaceUtilityItems: NavItem[] = [
  { label: "الملف الشخصي", labelEn: "Profile", href: "/profile", icon: UserRound },
  { label: "نقل البيانات", labelEn: "Migrate data", href: "/migrate", icon: Database, adminOnly: true },
  { label: "سجل تدقيق المتجر", labelEn: "Store audit log", href: "/admin/audit-log", icon: ClipboardList, adminOnly: true },
];
