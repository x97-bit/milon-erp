import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { allNavItems, workspaceUtilityItems, type NavItem } from "@/config/storeNavigation";
import { workspaceLauncherGroups } from "@/config/workspaceLauncherGroups";
import { pearlNavigationGroupDefinitions, pearlNavigationGroups } from "@/lib/pearlNavigation";
import { loadSorani, sorani } from "@/lib/sorani";
import { containsCode } from "./fixtures/sourceSyntaxContains";

// Independent route contract, not an expectation generated from the implementation.
const expected = [
  { id: "daily", ar: "العمل اليومي", en: "Daily work", ckb: "کاری ڕۆژانە", hrefs: ["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery"] },
  { id: "finance", ar: "المالية والتحصيل", en: "Finance & collection", ckb: "دارایی و کۆکردنەوە", hrefs: ["/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal"] },
  { id: "service", ar: "الخدمة والفريق", en: "Service & people", ckb: "خزمەتگوزاری و تیم", hrefs: ["/maintenance", "/warranties", "/attendance", "/hr", "/loyalty"] },
  { id: "system", ar: "التحليل والإدارة", en: "Insights & system", ckb: "شیکردنەوە و بەڕێوەبردن", hrefs: ["/reports", "/settings", "/trash", "/support"] },
];
const read = (file: string) => readFileSync(resolve(import.meta.dirname, "../client/src", file), "utf8");
const launcher = read("pages/StoreAppLauncher.tsx");
function launcherSections(items: readonly NavItem[]) {
  return workspaceLauncherGroups.map(group => ({
    id: group.id,
    items: group.hrefs.map(href => items.find(item => item.href === href)).filter((item): item is NavItem => Boolean(item)),
  })).filter(group => group.items.length > 0);
}
function authorized(isAdmin: boolean, grants: readonly string[], loading = false) {
  if (loading) return [];
  return [...allNavItems, ...workspaceUtilityItems].filter(item =>
    item.href !== "/dashboard" && (!item.adminOnly || isAdmin) &&
    (!item.employeeOnly || !isAdmin) && (!item.permission || grants.includes(item.permission)));
}

describe("auditmod8 shared launcher/top-navigation route contract (no services)", () => {
  it("shares four exact group identities, labels and reading/Tab orders", () => {
    expect(workspaceLauncherGroups).toEqual(expected.map(({ id, ar, en, hrefs }) => ({ id, title: ar, titleEn: en, hrefs })));
    expect(pearlNavigationGroupDefinitions).toEqual(expected.map(({ id, ar, en, hrefs }) => ({ id, label: ar, labelEn: en, hrefs })));
    workspaceLauncherGroups.forEach((group, index) => expect(group.hrefs).toBe(pearlNavigationGroupDefinitions[index].hrefs));
    expect(read("config/workspaceLauncherGroups.ts")).not.toMatch(/["']\/(?:new-sale|sales|inventory|purchases|suppliers|delivery|cash-register|debts|installments|accounting|account-statements|journal|maintenance|warranties|attendance|hr|loyalty|reports|settings|trash|support)["']/);
  });

  it("keeps every one of the 21 active applications exactly once without dashboard or utility leakage", () => {
    const hrefs = workspaceLauncherGroups.flatMap(group => group.hrefs);
    expect(hrefs).toHaveLength(21);
    expect(new Set(hrefs).size).toBe(21);
    expect([...hrefs].sort()).toEqual(allNavItems.filter(item => item.href !== "/dashboard").map(item => item.href).sort());
    expect(hrefs).not.toContain("/admin");
    for (const item of workspaceUtilityItems) expect(hrefs).not.toContain(item.href);
  });

  it("preserves original authorized objects, shortcuts, metadata and caller order", () => {
    const input = [...allNavItems].reverse();
    const before = [...input];
    const top = pearlNavigationGroups(input);
    const launcherGroups = launcherSections(input);
    expect(launcherGroups).toEqual(top.map(({ id, items }) => ({ id, items })));
    expect(input).toEqual(before);
    for (const item of top.flatMap(group => group.items)) {
      expect(item).toBe(input.find(candidate => candidate.href === item.href));
      expect(item.shortcut).toBe(allNavItems.find(candidate => candidate.href === item.href)?.shortcut);
    }
  });

  it.each([
    [true, [], ["/support"]],
    [false, [], ["/attendance", "/support"]],
    [true, ["sales"], ["/sales", "/delivery", "/support"]],
    [false, ["sales"], ["/sales", "/delivery", "/attendance", "/support"]],
    [false, ["accounting"], ["/accounting", "/account-statements", "/attendance", "/support"]],
    [true, ["maintenance"], ["/maintenance", "/warranties", "/support"]],
    [false, ["users"], ["/attendance", "/support"]],
  ] as const)("keeps role %s and grants %j permission-bound on both surfaces", (admin, grants, hrefs) => {
    const input = authorized(admin, grants);
    const top = pearlNavigationGroups(input);
    expect(top.flatMap(group => group.items).map(item => item.href)).toEqual(hrefs);
    expect(launcherSections(input)).toEqual(top.map(({ id, items }) => ({ id, items })));
    expect(launcherSections(input).every(group => group.items.length > 0)).toBe(true);
  });

  it.each([true, false])("drops no application for fully granted admin=%s", admin => {
    const grants = allNavItems.flatMap(item => item.permission ? [item.permission] : []);
    const input = authorized(admin, grants);
    const hrefs = launcherSections(input).flatMap(group => group.items).map(item => item.href);
    expect(hrefs).toHaveLength(admin ? 20 : 21);
    expect([...hrefs].sort()).toEqual(input.filter(item => allNavItems.includes(item)).map(item => item.href).sort());
    expect(pearlNavigationGroups(input).flatMap(group => group.items).map(item => item.href)).toEqual(hrefs);
  });

  it("removes empty groups on loading, unknown routes and grant revocation", () => {
    const cash = allNavItems.find(item => item.href === "/cash-register")!;
    expect(pearlNavigationGroups([cash]).map(group => group.id)).toEqual(["finance"]);
    expect(launcherSections([cash]).map(group => group.id)).toEqual(["finance"]);
    expect(pearlNavigationGroups([])).toEqual([]);
    expect(launcherSections(authorized(true, ["cashRegister"], true))).toEqual([]);
    expect(launcherSections(authorized(true, [])).map(group => group.id)).toEqual(["system"]);
    expect(pearlNavigationGroups([{ ...cash, href: "/synthetic-not-an-app" }])).toEqual([]);
  });

  it("keeps all four shared headings translated in Arabic, English and local Sorani", async () => {
    await loadSorani();
    expected.forEach((group, index) => {
      const launcherGroup = workspaceLauncherGroups[index];
      expect(launcherGroup.title).toBe(group.ar);
      expect(launcherGroup.titleEn).toBe(group.en);
      expect(sorani(launcherGroup.title)).toBe(group.ckb);
      expect(sorani(pearlNavigationGroupDefinitions[index].label)).toBe(group.ckb);
    });
    for (const expression of ["text(section.title, section.titleEn)", "text(selectedSection.title, selectedSection.titleEn)", "text(group.title, group.titleEn)"]) {
      expect(containsCode(launcher, expression)).toBe(true);
    }
  });

  it("keeps the existing page access boundary before groups, utilities and keyboard discovery", () => {
    for (const expression of [
      'if (isLoading) return [];',
      'if (item.href === "/dashboard") return false;',
      'if (item.adminOnly && !isAdmin) return false;',
      'if (item.employeeOnly && isAdmin) return false;',
      'if (item.permission && !canView(item.permission)) return false;',
      'items: section.hrefs.map(href => accessibleItems.find(item => item.href === href)).filter((item): item is NavItem => Boolean(item))',
      '.filter(section => section.items.length > 0)',
      'const accessibleUtilities = accessibleItems.filter(item => workspaceUtilityItems.some(utility => utility.href === item.href));',
      'const target = accessibleItems.find(item => item.shortcut === event.key);',
    ]) expect(containsCode(launcher, expression), expression).toBe(true);
    expect(launcher).toContain('Array.from({ length: group.hrefs.length })');
  });

  it("keeps path-based favorites, pin order and unique application rendering after regrouping", () => {
    for (const expression of [
      'const pinnable = availableSections.flatMap(group => group.items);',
      "const favorites = effectiveCategory==='all' && !normalizedQuery ? pins.map(path=>pinnable.find(item=>item.href===path)).filter((item):item is NavItem=>!!item) : [];",
      '...matchedSections.map(group=>({...group,items:group.items.filter(item=>!favorites.includes(item))})).filter(group=>group.items.length)',
    ]) expect(containsCode(launcher, expression), expression).toBe(true);
    const input = authorized(true, ["sales", "settings"]);
    const groups = launcherSections(input);
    const pinPaths = ["/settings", "/sales", "/cash-register"];
    const pinnable = groups.flatMap(group => group.items);
    const favorites = pinPaths.map(path => pinnable.find(item => item.href === path)).filter((item): item is NavItem => Boolean(item));
    const rendered = [...favorites, ...groups.flatMap(group => group.items.filter(item => !favorites.includes(item)))];
    expect(favorites.map(item => item.href)).toEqual(["/settings", "/sales"]);
    expect(rendered.map(item => item.href)).toEqual(["/settings", "/sales", "/delivery", "/support"]);
    expect(new Set(rendered).size).toBe(rendered.length);
  });

  it("retains keyboard, focus, native links, safe leave and hydrated-category fallback contracts", () => {
    for (const expression of [
      'if (!launcherShortcutAllowed(event, searchRef.current)) return;',
      'if (!confirmWorkspaceLeave(workspaceHref(), href)) return;',
      'event.nativeEvent.isComposing',
      'event.key === "ArrowDown"', 'event.key === "ArrowUp"', 'event.key === "Escape"', 'event.key === "Enter"',
      'event.key.toLowerCase() === "k"',
      'availableSections.some(section => section.id === category)',
      'setCategory(effectiveCategory);',
      'searchRef.current?.focus();',
      'aria-keyshortcuts={item.shortcut ? `Control+${item.shortcut} Meta+${item.shortcut}` : undefined}',
      '<Link href={item.href} aria-label={label}',
    ]) expect(containsCode(launcher, expression), expression).toBe(true);
  });
});
