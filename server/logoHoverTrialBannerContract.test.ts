/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import postcss from "postcss";
import { MilonBrand } from "@/components/branding/MilonBrand";
import { publicHarness } from "./fixtures/brand/publicHarness";

const read = (path: string) => readFileSync(resolve(import.meta.dirname, "..", path), "utf8");

// Whitespace tokens alone may differ. Preserve all values, identifiers, strings,
// comments and operators in a protected expression comparison.
function tokens(source: string) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.JSX, source);
  const result: string[] = [];
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    if (kind !== ts.SyntaxKind.WhitespaceTrivia && kind !== ts.SyntaxKind.NewLineTrivia) result.push(scanner.getTokenText());
  }
  return result;
}
function tree(source: string) { return ts.createSourceFile("contract.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); }
function collect<T extends ts.Node>(source: ts.Node, predicate: (node: ts.Node) => node is T) {
  const found: T[] = [];
  function visit(node: ts.Node) { if (predicate(node)) found.push(node); ts.forEachChild(node, visit); }
  visit(source); return found;
}
function attr(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string) {
  return node.attributes.properties.find((property): property is ts.JsxAttribute => ts.isJsxAttribute(property) && property.name.getText() === name)?.initializer;
}
function value(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string) {
  const initializer = attr(node, name);
  return initializer && ts.isJsxExpression(initializer) ? initializer.expression?.getText() : initializer?.getText();
}

describe("approved horizontal signature and legacy motion boundaries", () => {
  const ui = publicHarness();
  const brand = read("client/src/components/branding/MilonBrand.tsx");
  const css = read("client/src/index.css");
  const launcher = read("client/src/pages/StoreAppLauncher.tsx");

  it("keeps the shared header/footer lockup interactive without restoring a redundant launcher logo", () => {
    expect(brand).toContain("milon-brand inline-flex");
    expect(brand).toContain('milon-brand--inverted');
    // v3.1 contains the red X inside the full signature. Adding the retired
    // separately animated octopus/mark would duplicate that identity.
    expect(brand).toContain('className="xm-platform-signature-slot"');
    expect(brand.match(/<BrandLogo\b/g)).toHaveLength(1);
    expect(brand).toContain('variant="full"');
    expect(brand).not.toContain('milon-brand-mark');
    expect(brand).toContain('role="img"');
    expect(brand).toContain('aria-label="X-Milon"');
    expect(launcher).not.toContain("BrandLogo");
    expect(launcher).not.toContain('className="launcher-brand milon-brand"');
  });

  it.each([false, true])("keeps the real signature in a keyboard-focusable link without an extra animated mark (inverted=%s)", async inverted => {
    await ui.render(createElement("a", { href: "/", "aria-label": "X-Milon home" }, createElement(MilonBrand, { inverted })));
    const link = ui.container.querySelector("a")!;
    const lockup = link.querySelector('[role="img"][aria-label="X-Milon"]')!;
    expect(lockup).not.toBeNull();
    expect(lockup.querySelectorAll("img")).toHaveLength(1);
    expect(lockup.querySelector('img[data-xm-brand-variant="full"]')).not.toBeNull();
    expect(lockup.querySelector(".milon-brand-mark")).toBeNull();
    expect(link.getAttribute("href")).toBe("/");
    link.focus();
    expect(document.activeElement).toBe(link);
    expect(lockup.classList.contains("milon-brand--inverted")).toBe(inverted);
  });

  it("keeps the current signature stationary and disables its duplicate pseudo artwork", () => {
    const identity = postcss.parse(read("client/src/styles/milon-identity.css"));
    const stationary = identity.nodes.flatMap(node => node.type === "atrule" && node.name === "media" && node.params === "screen" ? node.nodes ?? [] : [])
      .filter((node): node is postcss.Rule => node.type === "rule" && node.selector === "html body .milon-brand");
    expect(stationary.length).toBeGreaterThan(0);
    const transforms = stationary.flatMap(rule => rule.nodes.filter(node => node.type === "decl" && node.prop === "transform"));
    expect(transforms.map(node => node.type === "decl" && [node.value, node.important])).toEqual([["none", true]]);
    const platform = postcss.parse(read("client/src/styles/xm-platform-brand.css"));
    const duplicate: postcss.Rule[] = [];
    platform.walkRules(rule => { if (rule.selector.endsWith(".xm-platform-signature-slot::before")) duplicate.push(rule); });
    expect(duplicate).toHaveLength(1);
    expect(duplicate[0].nodes.filter(node => node.type === "decl").map(node => node.type === "decl" && [node.prop, node.value, node.important]))
      .toEqual([["content", "none", true], ["display", "none", true]]);
    platform.walkDecls(declaration => {
      expect(declaration.prop).not.toMatch(/^(?:animation(?:-.*)?|transition(?:-.*)?|transform)$/);
    });
  });

  it("animates only transform and filter, never adding a box or circle behind the logo", () => {
    const rule = css.slice(css.indexOf(".milon-brand-mark {"), css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(rule).toContain("transition: transform");
    expect(rule).toContain("@media (prefers-reduced-motion: no-preference) and (hover: hover)");
    expect(rule).toMatch(/\.milon-brand:hover \.milon-brand-mark/);
    expect(rule).toMatch(/:focus-visible > \.milon-brand \.milon-brand-mark/);
    expect(rule).not.toMatch(/background|border-radius|width:|height:|margin|padding/);
  });

  it("only moves the logo when the user has not asked for reduced motion", () => {
    const rule = css.slice(css.indexOf(".milon-brand-mark {"), css.indexOf("@media (prefers-reduced-motion: reduce)"));
    const base = rule.slice(0, rule.indexOf("@media"));
    expect(base).not.toContain("transform:");
    for (const block of rule.split("@media").slice(1)) {
      expect(block.startsWith(" (prefers-reduced-motion: no-preference)")).toBe(true);
    }
  });
});

describe("trial banner placement and protected source", () => {
  const launcher = read("client/src/pages/StoreAppLauncher.tsx");
  const layout = read("client/src/components/AppLayout.tsx");
  const trial = read("client/src/components/TrialBanner.tsx");
  const styles = read("client/src/styles/launcher-quiet.css");
  const composition = read("client/src/styles/pearl-01-workspace.css");

  it("sits after the quiet workspace header and before discovery, filters and grid for store owners only", () => {
    const source = tree(launcher);
    const elements = collect(source, ts.isJsxElement);
    const workspace = elements.find(element => value(element.openingElement, 'className') === '"launcher-container"')!;
    expect(workspace).toBeDefined();
    const children = workspace.children.filter(ts.isJsxElement);
    expect(children.map(child => value(child.openingElement, 'className'))).toEqual([
      '"launcher-counter-header"', '"launcher-trial-slot"', '"launcher-discovery"', '"launcher-main"',
    ]);
    expect(children[0].openingElement.tagName.getText()).toBe('header');
    expect(children[3].openingElement.tagName.getText()).toBe('div');
    const banners = collect(source, ts.isJsxSelfClosingElement).filter(node => node.tagName.getText() === 'TrialBanner');
    expect(banners).toHaveLength(1);
    expect(value(banners[0], 'enabled')).toBe('isAdmin'); expect(value(banners[0], 'locale')).toBe('language');
    expect(launcher).toContain('const { locale, language, isRtl, text } = useWorkspaceLanguage()');
    expect(banners[0].parent).toBe(children[1]);
    // Approved grouped-grid navigation uses one category select inside discovery,
    // not the retired duplicated filter toolbar. Trial stays above both controls.
    const categories = collect(children[2], ts.isJsxOpeningElement).filter(node => node.tagName.getText() === 'select');
    expect(categories).toHaveLength(1);
    expect(value(categories[0], 'id')).toBe('"launcher-category"');
    expect(value(categories[0], 'className')).toBe('"launcher-category-select"');
    const grids = collect(children[3], ts.isJsxSelfClosingElement).filter(node => node.tagName.getText() === 'LauncherGrid');
    expect(grids).toHaveLength(1);
    const grid = grids[0];
    expect(grid).toBeDefined(); expect(categories[0].pos).toBeLessThan(grid.pos);
    expect(value(grid, 'items')).toBe('section.items');
    expect(value(grid, 'locale')).toBe('locale');
    const groups = collect(children[3], ts.isCallExpression).filter(node => node.expression.getText() === 'sections.map');
    expect(groups).toHaveLength(1);
    expect(collect(groups[0], ts.isJsxSelfClosingElement).filter(node => node.tagName.getText() === 'LauncherGrid')).toEqual(grids);
    const visibleItems = collect(source, ts.isVariableDeclaration).find(node => node.name.getText() === 'visibleItems')!;
    expect(visibleItems).toBeDefined();
    expect(tokens(visibleItems.initializer!.getText())).toEqual(tokens('sections.flatMap(section => section.items)'));
    expect(collect(source, ts.isJsxOpeningElement).filter(node => value(node, 'className') === '"launcher-filter-toolbar"')).toHaveLength(0);
    expect(collect(source, ts.isJsxOpeningElement).filter(node => node.tagName.getText() === 'main')).toHaveLength(0);
    const shellMain = collect(tree(layout), ts.isJsxOpeningElement).filter(node => node.tagName.getText() === 'main');
    expect(shellMain).toHaveLength(1); expect(value(shellMain[0], 'id')).toBe('"milon-workspace-content"');
  });

  it("uses the same private trial query, unchanged numeric/date inputs and subscription destination independently of locale", () => {
    const source = tree(trial);
    const queries = collect(source, ts.isCallExpression).filter(node => node.expression.getText() === 'trpc.users.trialStatus.useQuery');
    expect(queries).toHaveLength(1);
    expect(tokens(queries[0].getText())).toEqual(tokens('trpc.users.trialStatus.useQuery(undefined, { enabled, staleTime: 5 * 60 * 1000, refetchInterval: 30 * 60 * 1000, retry: false })'));
    expect(collect(tree(launcher), ts.isCallExpression).filter(node => node.expression.getText().startsWith('trpc.'))).toHaveLength(0);
    const gate = collect(source, ts.isIfStatement).find(node => node.expression.getText() === '!enabled || !data');
    expect(gate).toBeDefined(); expect(tokens(gate!.thenStatement.getText())).toEqual(tokens('return null;'));
    const view = collect(source, ts.isJsxSelfClosingElement).find(node => node.tagName.getText() === 'TrialBannerView')!;
    expect(view).toBeDefined();
    for (const field of ['daysRemaining', 'hoursRemaining', 'totalDays', 'dayNumber', 'urgency']) expect(value(view, field)).toBe(`data.${field}`);
    expect(tokens(value(view, 'endDate')!)).toEqual(tokens('new Date(data.endDate)')); expect(value(view, 'locale')).toBe('locale');
    const subscribe = collect(source, ts.isVariableDeclaration).find(node => node.name.getText() === 'TRIAL_SUBSCRIBE_URL')!;
    expect(subscribe).toBeDefined();
    expect(tokens(subscribe.initializer!.getText())).toEqual(tokens('getOfficialMilonContact("trial-active", "ar").href'));
    expect(trial).toContain('const kurdish = useDisplayLocale() === "ckb"');
    expect(trial).toContain('getOfficialMilonContact("trial-active", kurdish ? "ckb" : locale)');
    const helper = read("client/src/lib/officialMilonContact.tsx");
    const signup = read("client/src/pages/Register.tsx");
    const blocked = read("client/src/pages/SubscriptionBlocked.tsx");
    expect(helper.match(/9647818853753/g)).toHaveLength(1);
    expect(helper).toContain('encodeURIComponent(message)');
    for (const consumer of [trial, signup, blocked]) {
      expect(consumer).toContain('getOfficialMilonContact');
      expect(consumer).not.toContain('9647818853753');
      expect(consumer).toContain('ContactCopyFallback');
    }
    expect(signup).toContain('const displayLocale = useDisplayLocale()');
    expect(signup).toContain('getOfficialMilonContact("signup", displayLocale ?? language)');
    expect(blocked).not.toContain('sessionStorage');
    const cta = collect(source, ts.isJsxOpeningElement).find(node => value(node, 'className') === '"launcher-trial-cta"')!;
    expect(cta).toBeDefined(); expect(value(cta, 'href')).toBe('contact.href');
    expect(value(cta, 'target')).toBe('"_blank"'); expect(value(cta, 'rel')).toBe('"noopener noreferrer"');
    expect(tokens(value(cta, 'aria-label')!)).toEqual(tokens('english ? "Subscribe now — opens WhatsApp in a new window" : uiCopy("اشترك الآن — يفتح WhatsApp في نافذة جديدة")'));
    expect(trial).toContain('formatTrialDate(endDate)');
    expect(trial).toContain('aria-valuemin={1} aria-valuemax={totalDays} aria-valuenow={dayNumber}');
  });

  it("has token-scoped, phone and reduced-motion styles", () => {
    expect(styles).toContain("@media screen {");
    expect(styles).toContain(".launcher-trial {");
    expect(styles).toContain('.launcher-trial[data-urgency="final"]');
    const phone = styles.slice(styles.indexOf("@media (max-width: 580px)"));
    expect(phone).toContain(".launcher-trial {");
    const reduced = styles.slice(styles.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toContain(".counter-launcher-page :is(.launcher-tile, .launcher-search-box, .launcher-category-select) { transition: none; }");
    const compositionReduced = composition.slice(composition.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(compositionReduced).toContain(".counter-launcher-page .launcher-3d-image { animation: none !important; }");
    expect(compositionReduced).toContain(".counter-launcher-page .launcher-icon-wrap { transition: none; transform: none !important; }");
    // v10 permits approved icon-only motion. Native links themselves remain
    // stationary and the trial/search layer never acquires animation ownership.
    expect(styles).not.toMatch(/\btransform\s*:|\banimation(?:-name)?\s*:/);
    const css = postcss.parse(composition);
    css.walkRules(rule => {
      rule.walkDecls(declaration => {
        if (!/^(?:transform|animation(?:-name)?)$/.test(declaration.prop)) return;
        if (rule.selector.includes(".launcher-tile") && !rule.selector.includes(".launcher-icon-wrap") && !rule.selector.includes(".launcher-3d-image")) {
          expect(declaration.prop).toBe("transform"); expect(declaration.value).toBe("none");
        } else if (rule.parent?.type !== "atrule" || rule.parent.name !== "keyframes") {
          expect(rule.selector).toMatch(/\.launcher-icon-wrap|\.launcher-3d-image/);
        }
      });
    });
    expect(launcher).toContain('import "@/styles/pearl-01-workspace.css"');
  });
});
