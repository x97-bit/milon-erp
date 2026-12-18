import type { NavItem } from "@/config/storeNavigation";
import { sorani } from "@/lib/sorani";

// Search is entirely local; callers must pass only permission-filtered destinations.
export function normalizeAppSearch(value: string): string {
  return value
    .toLocaleLowerCase()
    .normalize("NFKC")
    .replace(/[\u064b-\u065f\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[ىی]/g, "ي")
    .replace(/ک/g, "ك")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
}

// Local search vocabulary only. Never use an alias as a destination.
const synonyms:Record<string,string[]> = {
  '/new-sale':['كاشير','الكاشير','نقطة البيع','فاتورة جديدة','POS','checkout'],
  '/sales':['الفواتير','فواتير البيع','invoices'],
  '/inventory':['مخزن','المخزن','بضاعة','الأصناف','stock','warehouse'],
  '/maintenance':['الصيانه','تصليح','إصلاح','repair','service'],
  '/accounting':['محاسبة','المحاسبة','مصاريف','اغلاق','إقفال'],
  '/cash-register':['الصندوق','الخزنة','cashbox'],
  '/debts':['الذمم','تحصيل','تسديد','دفتر الديون','ledger'],
  '/installments':['تقسيط','التقسيط'], '/account-statements':['كشف حساب','كشف الحساب'],
  '/hr':['الموارد البشرية','الرواتب','موظفين','payroll'], '/trash':['سلة المهملات','المحذوفات'],
};
export function rankAppMatch(item: Pick<NavItem, "label" | "labelEn"> & {href?:string}, normalizedQuery: string): number {
  if (!normalizedQuery) return 0;
  // Resolve at call time so aliases update after the lazy catalog loads.
  // Arabic and English remain searchable in every display locale.
  const names = [item.label, item.labelEn ?? "", sorani(item.label), ...(synonyms[item.href || ""] || [])].map(normalizeAppSearch).filter(Boolean);
  if (names.some((name) => name === normalizedQuery)) return 0;
  if (names.some((name) => name.startsWith(normalizedQuery))) return 1;
  if (names.some((name) => name.split(" ").some((word) => word.startsWith(normalizedQuery)))) return 2;
  if (names.some((name) => name.includes(normalizedQuery))) return 3;
  return Number.POSITIVE_INFINITY;
}

export function suggestApps(items: NavItem[], query: string, limit = 5): NavItem[] {
  const normalizedQuery = normalizeAppSearch(query);
  if (!normalizedQuery) return [];
  return items
    .map((item, index) => ({ item, index, score: rankAppMatch(item, normalizedQuery) }))
    .filter(({ score }) => Number.isFinite(score))
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, limit)
    .map(({ item }) => item);
}
