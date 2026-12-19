import * as React from "react";
import { Plus, ShoppingCart, X, BookOpen, Check, LogOut, Printer, RefreshCw, ReceiptText, Search, Package, Wallet, Trash2, Headphones, Wrench, Smartphone, AlertTriangle, Delete, Eye, type LucideIcon } from "lucide-react";

/** Local Lucide artwork only. Names retain the existing POS action contract. */
export const POS_ICONS = {
  add: Plus, cart: ShoppingCart, close: X, debts: BookOpen, done: Check,
  exit: LogOut, print: Printer, refresh: RefreshCw, salesLog: ReceiptText,
  search: Search, stock: Package, till: Wallet, trash: Trash2,
  typeAccessory: Headphones, typePart: Wrench, typePhone: Smartphone,
  warning: AlertTriangle, backspace: Delete, review: Eye,
} satisfies Record<string, LucideIcon>;
export type PosIconName = keyof typeof POS_ICONS;
/** Decorative icon: adjacent text or aria-label names the action. */
export function PosIcon({ name, size = 22, className }: { name: PosIconName; size?: number; className?: string }) {
  const Icon = POS_ICONS[name];
  return <Icon size={size} strokeWidth={1.75} aria-hidden="true" focusable="false" className={className} />;
}
