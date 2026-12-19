import type { NavItem } from "@/config/storeNavigation";

export type PearlNavigationGroup = { id: string; label: string; labelEn: string; items: NavItem[] };

/** Shared logical reading/Tab order for the top navigation and workspace launcher.
 * Labels use the existing Arabic keys, including their local Sorani translations.
 * These routes organize destinations only; storeNavigation owns their access rules.
 */
export const pearlNavigationGroupDefinitions = [
  { id: "daily", label: "العمل اليومي", labelEn: "Daily work", hrefs: ["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery"] },
  { id: "finance", label: "المالية والتحصيل", labelEn: "Finance & collection", hrefs: ["/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal"] },
  { id: "service", label: "الخدمة والفريق", labelEn: "Service & people", hrefs: ["/maintenance", "/warranties", "/attendance", "/hr", "/loyalty"] },
  { id: "system", label: "التحليل والإدارة", labelEn: "Insights & system", hrefs: ["/reports", "/settings", "/trash", "/support"] },
] as const;

/** Organizes already-authorized destinations. Never computes or grants access. */
export function pearlNavigationGroups(accessibleItems: readonly NavItem[]): PearlNavigationGroup[] {
  const byHref = new Map(accessibleItems.map(item => [item.href, item]));
  return pearlNavigationGroupDefinitions.map(({ id, label, labelEn, hrefs }) => ({
    id, label, labelEn,
    items: hrefs.map(href => byHref.get(href)).filter((item): item is NavItem => item !== undefined),
  })).filter(group => group.items.length > 0);
}
