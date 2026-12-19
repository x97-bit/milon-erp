/* @vitest-environment node */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import ts from "typescript";
import { baselineReachable, gitShowOrNull } from "./testSupport/gitBaseline";
import { containsCode } from "./fixtures/sourceSyntaxContains";
import { describe, expect, it } from "vitest";
import { planLauncherGrid } from "../client/src/lib/launcherGrid";
import { planLauncherPresentationGrid } from "../client/src/lib/launcherPresentationGrid";

// Current-target declaration/cascade protections, not browser or jsdom pixels.
// V14 supersedes only explicitly approved V13 presentation properties below.
// The grouped dashboard now overrides placement in its own opt-in stylesheet;
// Pearl's retained rules, icons, typography and legacy public planners stay protected.
const BASELINE = "c0733252cf58c763dbf51a3f4c0ebf97842afc7c";
const repository = resolve(import.meta.dirname, "..");
const cssPath = "client/src/styles/pearl-01-workspace.css";
const envPattern = /^(DATABASE|DB|MYSQL|MARIADB|TEST_DATABASE|INTEGRATION_DATABASE)/i;
const sanitizedEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !envPattern.test(key)));
const git = (...args: string[]) => execFileSync("git", args, { cwd: repository, env: sanitizedEnv, encoding: "utf8" });
const css = postcss.parse(readFileSync(resolve(repository, cssPath), "utf8"));
// This delivery ZIP has no .git metadata. Do not spawn git in an archive;
// preserve the visible historical dependency, never fabricate a baseline.
const hasRepositoryMetadata = existsSync(resolve(repository, ".git"));
if (!hasRepositoryMetadata && process.env.REQUIRE_GIT_BASELINES === "1") {
  throw new Error(`REQUIRE_GIT_BASELINES=1 but commit ${BASELINE} is unavailable in this history-free archive`);
}
const baselineAvailable = hasRepositoryMetadata && baselineReachable(repository, BASELINE);
const baselineCssText = baselineAvailable ? gitShowOrNull(repository, BASELINE, cssPath) : null;
const baselineLauncherQuiet = baselineAvailable ? gitShowOrNull(repository, BASELINE, "client/src/styles/launcher-quiet.css") : null;
const originalCss = postcss.parse(baselineCssText ?? "");
// Baseline comparisons need the historical commit; they are skipped (visibly) when it is not reachable.
const withBaseline = it.skipIf(baselineCssText === null || baselineLauncherQuiet === null);
const quiet = readFileSync(resolve(repository, "client/src/styles/launcher-quiet.css"), "utf8");
const source = readFileSync(resolve(repository, "client/src/pages/StoreAppLauncher.tsx"), "utf8");
const layoutSource = readFileSync(resolve(repository, "client/src/components/AppLayout.tsx"), "utf8");
const themeSource = readFileSync(resolve(repository, "client/src/components/launcher/LauncherHeaderThemeToggle.tsx"), "utf8");
const groupedCss = postcss.parse(readFileSync(resolve(repository, "client/src/styles/workspace-launcher-layout.css"), "utf8"));
const groupedContainer = 'html body.milon-unified-screen.milon-counter-active .counter-launcher-page.launcher-page[data-counter-page="store-launcher"] .launcher-container[data-milon-page][data-workspace-launcher-layout="grouped"]';
const compact = (value: string) => value.replace(/\s+/g, "");
const selectors = {
  container: ".counter-launcher-page .launcher-container", grid: ".counter-launcher-page .launcher-grid",
  tile: ".counter-launcher-page .launcher-tile", image: ".counter-launcher-page .launcher-3d-image",
  wrap: ".counter-launcher-page .launcher-icon-wrap", label: ".counter-launcher-page .launcher-tile-label",
};
const declarations = (rule: postcss.Rule) => rule.nodes.filter((node): node is postcss.Declaration => node.type === "decl");
const values = (rule: postcss.Rule) => Object.fromEntries(declarations(rule).map(node => [node.prop, node.value]));
function scopes(rule: postcss.Rule) {
  const scopes: string[] = [];
  for (let parent: postcss.AnyNode | undefined = rule.parent; parent; parent = parent.parent) if (parent.type === "atrule") scopes.unshift(`@${parent.name} ${compact(parent.params)}`);
  return scopes;
}
const isBase = (rule: postcss.Rule) => scopes(rule).every(scope => scope === "@media screen");
function ruleWithin(root: postcss.Container, selector: string, baseOnly = false) {
  const found: postcss.Rule[] = [];
  root.walkRules(rule => { if (compact(rule.selector) === compact(selector) && (!baseOnly || isBase(rule))) found.push(rule); });
  expect(found, selector).toHaveLength(1); return found[0];
}
const baseRule = (selector: string, root: postcss.Container = css) => ruleWithin(root, selector, true);
function atRuleWithin(root: postcss.Container, name: string, params: string) {
  const found: postcss.AtRule[] = [];
  root.walkAtRules(name, rule => { if (compact(rule.params) === compact(params)) found.push(rule); });
  expect(found, `@${name} ${params}`).toHaveLength(1); return found[0];
}
function declaration(rule: postcss.Rule, property: string) {
  const found = declarations(rule).filter(node => node.prop === property);
  expect(found, `${rule.selector}: ${property}`).toHaveLength(1); return found[0];
}
function assertCompactPolicy(root: postcss.Container) {
  expect(values(baseRule(selectors.container, root))).toMatchObject({ "box-sizing": "border-box", "min-inline-size": "0", "inline-size": "100%", "max-inline-size": "1184px", "margin-inline": "auto" });
  const grid = baseRule(selectors.grid, root);
  expect(values(grid)).toMatchObject({ display: "grid", "inline-size": "100%", "max-inline-size": "1120px", "margin-inline": "auto", gap: "16px", "row-gap": "8px", "min-inline-size": "0", "grid-auto-flow": "row" });
  expect(compact(declaration(grid, "grid-template-columns").value)).toBe("repeat(calc(var(--launcher-columns,1)*2),minmax(0,1fr))");
  const tile = baseRule(selectors.tile, root);
  expect(values(tile)["grid-column-start"]).toBeUndefined();
  expect(declaration(tile, "grid-column-end").value).toBe("span 2");
  expect(Boolean(declaration(tile, "grid-column-end").important)).toBe(false);
}

// Allow only exact selector/property/scope deltas approved for V14. All remaining
// values, order, selectors, scopes, !important flags, motion, colors and font
// families equal c073. New search/fallback rules are removed ONLY when emptied
// by the exact allowlist, so extra declarations or selectors still fail.
const baseChanges: Record<string, readonly string[]> = {
  [compact(selectors.image)]: ["animation", "animation-delay"],
  [compact(`${selectors.tile}:active .launcher-icon-wrap`)]: ["transform"],
  [compact(selectors.grid)]: ["grid-template-columns", "row-gap"],
  [compact(selectors.tile)]: ["grid-column-start", "grid-column-end", "min-block-size", "padding"],
  [compact(selectors.label)]: ["font-size"],
  [compact(".counter-launcher-page .launcher-search-box")]: ["min-height"],
  [compact(".counter-launcher-page .launcher-search-box input")]: ["block-size", "font-size"],
  [compact(".counter-launcher-page .launcher-category-select")]: ["min-height", "font-size"],
};
function allowedChanges(rule: postcss.Rule): readonly string[] {
  // Only the approved float frame and pointer-hover wrapper transform may differ.
  const scopeKey = scopes(rule).join("|");
  if (scopeKey === "@media screen|@keyframes milon-launcher-icon-float" && compact(rule.selector) === "50%") return ["transform"];
  if (scopeKey === "@media screen|@media (hover:hover)and(pointer:fine)" && compact(rule.selector) === compact(`${selectors.tile}:hover .launcher-icon-wrap`)) return ["transform"];
  if (isBase(rule)) return baseChanges[compact(rule.selector)] || [];
  const scope = scopes(rule).join("|");
  const phone = scope === "@media screen|@container milon-launcher(max-width:580px)" || scope === "@media screen|@supports not(container-type:inline-size)|@media (max-width:580px)";
  if (!phone) return [];
  if (compact(rule.selector) === compact(selectors.tile)) return ["min-block-size"];
  if (compact(rule.selector) === compact(selectors.label)) return ["font-size"];
  return [];
}
function protectedStylesheet(root: postcss.Root) {
  const clone = root.clone();
  clone.walkRules(rule => {
    const allowed = allowedChanges(rule);
    for (const node of [...declarations(rule)]) if (allowed.includes(node.prop)) node.remove();
    if (allowed.length && rule.nodes.every(node => node.type === "comment")) rule.remove();
  });
  function signature(node: postcss.AnyNode): unknown {
    if (node.type === "comment") return undefined;
    if (node.type === "decl") return ["decl", node.prop, compact(node.value), Boolean(node.important)];
    if (node.type === "rule") return ["rule", compact(node.selector), node.nodes.map(signature).filter(value => value !== undefined)];
    if (node.type === "atrule") return ["atrule", node.name, compact(node.params), node.nodes?.map(signature).filter(value => value !== undefined)];
    return [node.type, node.nodes.map(signature).filter(value => value !== undefined)];
  }
  return signature(clone);
}
const sequentialRows = (count: number, columns: number) => Array.from({ length: Math.ceil(count / columns) }, (_, index) => Math.min(columns, count - index * columns));

describe("Workspace v13/v14 visual protections under authorized grouped dashboard geometry", () => {
  it("runs without database-related environment variables or application services", () => {
    expect(Object.keys(process.env).filter(key => envPattern.test(key))).toEqual([]);
  });
  it("bounds and centers the border-box container without removing safe-area padding", () => {
    expect(values(baseRule(selectors.container))).toMatchObject({ "box-sizing": "border-box", "inline-size": "100%", "max-inline-size": "1184px", "margin-inline": "auto", "min-inline-size": "0", "padding-inline": "max(clamp(16px, 2vw, 32px), env(safe-area-inset-left), env(safe-area-inset-right))" });
  });
  it("fills only its available width and centers a compact 1120px maximum grid", () => {
    expect(values(baseRule(selectors.grid))).toMatchObject({ "inline-size": "100%", "max-inline-size": "1120px", "margin-inline": "auto", "min-inline-size": "0" });
  });
  it("retains Pearl's legacy equal-track geometry without per-row widening; grouped placement is scoped separately", () => {
    assertCompactPolicy(css);
    css.walkDecls(node => expect(node.value).not.toMatch(/--launcher-row-columns|--launcher-row-width/));
    css.walkRules(rule => {
      expect(rule.selector).not.toMatch(/data-row-columns|:nth-(?:child|of-type)/);
      if (!/\.launcher-(?:grid|tile)(?![\w-])/.test(rule.selector)) return;
      const declared = values(rule);
      for (const property of ["width", "inline-size", "max-inline-size", "min-inline-size", "flex", "flex-basis"]) expect(declared[property] || "").not.toMatch(/calc\(|--launcher-row/);
      expect(declared["flex-wrap"]).toBeUndefined(); expect(declared["flex-basis"]).toBeUndefined();
      if (declared["grid-template-columns"]) expect(compact(declared["grid-template-columns"])).toBe("repeat(calc(var(--launcher-columns,1)*2),minmax(0,1fr))");
    });
  });
  it("uses automatic sequential grouped placement instead of stale measured centered-last-row starts", () => {
    expect(values(baseRule(selectors.tile))["grid-column-start"]).toBeUndefined();
    const file = ts.createSourceFile("StoreAppLauncher.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const styles: ts.VariableDeclaration[] = [];
    const columns: ts.Node[] = [];
    function visit(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && node.name.getText() === "tileStyle") styles.push(node);
      if ((ts.isJsxAttribute(node) || ts.isPropertyAssignment(node)) && /^(?:columnStart|gridColumnStart|gridColumnEnd|gridRow)$/.test(node.name.getText())) columns.push(node);
      ts.forEachChild(node, visit);
    }
    visit(file);
    expect(styles).toHaveLength(1);
    const initializer = styles[0].initializer!;
    expect(ts.isAsExpression(initializer)).toBe(true);
    const object = (initializer as ts.AsExpression).expression as ts.ObjectLiteralExpression;
    expect(ts.isObjectLiteralExpression(object)).toBe(true);
    expect(object.properties.map(property => property.name?.getText()).sort()).toEqual(['"--launcher-app-hue"', '"--launcher-float-delay"', '"--launcher-float-duration"']);
    expect(containsCode(styles[0].getText(), '"--launcher-app-hue": getMilonAppHue(item.href)')).toBe(true);
    expect(columns).toEqual([]);
    expect(values(baseRule(`${groupedContainer} .launcher-grid > .launcher-tile`, groupedCss))).toEqual({ "grid-column": "auto" });
    expect(declaration(baseRule(`${groupedContainer} .launcher-grid > .launcher-tile`, groupedCss), "grid-column").important).toBe(true);
    css.walkRules(rule => {
      if (!/\.launcher-tile(?![\w-])/.test(rule.selector)) return;
      expect(declarations(rule).filter(node => node.prop === "grid-column-start")).toEqual([]);
    });
  });
  it("opts only the grouped dashboard into first-paint 7/4/3 equal columns without changing icon presentation", () => {
    const container = baseRule(groupedContainer, groupedCss);
    expect(values(container)).toMatchObject({ "--workspace-launcher-columns": "4", "inline-size": "100%", "max-inline-size": "1200px", "margin-inline": "auto", "box-sizing": "border-box" });
    const desktop = atRuleWithin(groupedCss, "media", "screen and (min-width: 1200px)");
    const phone = atRuleWithin(groupedCss, "media", "screen and (max-width: 650px)");
    expect(values(ruleWithin(desktop, groupedContainer))).toEqual({ "--workspace-launcher-columns": "7" });
    expect(values(ruleWithin(phone, groupedContainer))).toMatchObject({ "--workspace-launcher-columns": "3" });
    const grid = baseRule(`${groupedContainer} .launcher-grid`, groupedCss);
    expect(compact(declaration(grid, "grid-template-columns").value)).toBe("repeat(var(--workspace-launcher-columns),minmax(0,1fr))");
    expect(values(grid)).toMatchObject({ display: "grid", "grid-auto-flow": "row", "inline-size": "100%", "max-inline-size": "100%", "margin-inline": "0", gap: "12px var(--launcher-v2-gap, 16px)" });
    expect(declaration(grid, "grid-template-columns").important).toBe(true);
    expect(declaration(grid, "grid-auto-flow").important).toBe(true);
    expect(values(ruleWithin(phone, `${groupedContainer} .launcher-grid`))).toEqual({ "row-gap": "8px" });
    // These overrides must not leak to operational routes or restyle existing tiles.
    groupedCss.walkRules(rule => {
      expect(compact(rule.selector).startsWith(compact(groupedContainer)), rule.selector).toBe(true);
      expect(scopes(rule).every(scope => scope.startsWith("@media screen"))).toBe(true);
      expect(rule.selector).not.toMatch(/:nth-|\.launcher-(?:3d-image|icon-wrap|tile-label)\b/);
      for (const node of declarations(rule)) expect(node.prop).not.toMatch(/^(?:left|right|inset-left|inset-right|margin-left|margin-right|padding-left|padding-right|order|direction|writing-mode|unicode-bidi|animation|transition|transform|filter|background|border(?:-.+)?|box-shadow)$/);
    });
    expect(source.indexOf('import "@/styles/pearl-01-workspace.css"')).toBeLessThan(source.indexOf('import "@/styles/workspace-launcher-layout.css"'));
    expect(source).toContain('data-workspace-launcher-layout="grouped"');
    expect(source).not.toMatch(/planLauncherPresentationGrid|ResizeObserver|--launcher-columns/);
  });
  it("places only search and category in two toolbar columns and one column on phones", () => {
    const toolbar = baseRule(`${groupedContainer} .launcher-discovery`, groupedCss);
    expect(values(toolbar)).toMatchObject({ display: "grid", "grid-template-columns": "minmax(0, 1fr) minmax(190px, 232px)", "inline-size": "100%", "min-inline-size": "0", gap: "12px" });
    const phone = atRuleWithin(groupedCss, "media", "screen and (max-width: 650px)");
    expect(values(ruleWithin(phone, `${groupedContainer} .launcher-discovery`))["grid-template-columns"]).toBe("minmax(0, 1fr)");
    expect(values(ruleWithin(phone, `${groupedContainer} .launcher-search-area`))).toEqual({ "grid-column": "1 / -1" });
    const file = ts.createSourceFile("StoreAppLauncher.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const toolbars: ts.JsxElement[] = [];
    const className = (node: ts.JsxOpeningElement) => node.attributes.properties.find((property): property is ts.JsxAttribute => ts.isJsxAttribute(property) && property.name.getText() === "className")?.initializer?.getText();
    function visit(node: ts.Node) {
      if (ts.isJsxElement(node) && className(node.openingElement) === '"launcher-discovery"') toolbars.push(node);
      ts.forEachChild(node, visit);
    }
    visit(file);
    expect(toolbars).toHaveLength(1);
    const children = toolbars[0].children.filter(ts.isJsxElement);
    expect(children.map(child => className(child.openingElement))).toEqual(['"launcher-search-area"', '"launcher-category-field"']);
    expect(children.map(child => child.openingElement.tagName.getText())).toEqual(["div", "div"]);
  });
  it("explicitly auto-flows by non-dense rows without reordering, hiding, manual row placement or RTL reversal", () => {
    expect(declaration(baseRule(selectors.grid), "grid-auto-flow").value).toBe("row");
    css.walkRules(rule => {
      if (!/\.launcher-(?:grid|tile)(?![\w-])/.test(rule.selector)) return;
      const declared = values(rule);
      for (const property of ["order", "grid-column", "grid-row", "grid-row-start", "grid-row-end", "grid-area", "grid-template-areas", "direction", "writing-mode", "unicode-bidi"]) expect(declared[property], `${rule.selector}: ${property}`).toBeUndefined();
      if (declared["grid-column-end"]) expect(declared["grid-column-end"]).toBe("span 2");
      if (declared["grid-auto-flow"]) expect(declared["grid-auto-flow"]).toBe("row");
      expect(declared.display).not.toBe("none"); expect(declared.visibility || "").not.toMatch(/hidden|collapse/);
      expect(declared["content-visibility"]).not.toBe("hidden"); expect(declared.opacity).not.toBe("0"); expect(declared["flex-direction"] || "").not.toMatch(/reverse/);
    });
    expect(source).toContain('dir={isRtl ? "rtl" : "ltr"}'); expect(source).not.toMatch(/\.sort\s*\(|\.reverse\s*\(|gridAutoFlow/);
  });
  it.each([
    { label: "21-app compact desktop", count: 21, width: 1120, columns: 7, legacy: [6, 5, 5, 5], flow: [7, 7, 7] },
    { label: "21-app phone", count: 21, width: 358, columns: 3, legacy: [3, 3, 3, 3, 3, 3, 3], flow: [3, 3, 3, 3, 3, 3, 3] },
    { label: "five-service phone", count: 5, width: 358, columns: 3, legacy: [3, 2], flow: [3, 2] },
  ])("declares sequential shared-track occupancy for $label while preserving the legacy public planner", scenario => {
    assertCompactPolicy(css);
    const plan = planLauncherPresentationGrid(scenario.count, scenario.width);
    expect(plan.columns).toBe(scenario.columns); expect(plan.rowCounts).toEqual(scenario.flow);
    expect(sequentialRows(scenario.count, plan.columns)).toEqual(scenario.flow);
    expect(plan.rowColumns).toEqual(scenario.flow.flatMap(count => Array(count).fill(count)));
    expect(planLauncherGrid(scenario.count, scenario.width, 100).rowCounts).toEqual(scenario.legacy);
  });
  it.each(["container query", "older-browser viewport fallback"])("retains compact phone styling through the %s", mode => {
    const scope = mode === "container query" ? atRuleWithin(css, "container", "milon-launcher (max-width: 580px)") : atRuleWithin(atRuleWithin(css, "supports", "not (container-type: inline-size)"), "media", "(max-width: 580px)");
    expect(values(ruleWithin(scope, selectors.container))).toEqual({ "padding-block": "20px max(24px, env(safe-area-inset-bottom))", "padding-inline": "max(16px, env(safe-area-inset-left), env(safe-area-inset-right))" });
    expect(values(ruleWithin(scope, selectors.tile))).toEqual({ gap: "4px", padding: "8px 2px 12px", "min-block-size": "148px" });
    expect(values(ruleWithin(scope, selectors.wrap))).toEqual({ "inline-size": "min(100%, 124px)" });
    expect(values(ruleWithin(scope, selectors.label))).toEqual({ "font-size": "18px" });
    expect(values(ruleWithin(scope, '.counter-launcher-page .launcher-grid[data-grid-columns="1"] .launcher-tile'))).toEqual({ "min-block-size": "164px" });
    expect(values(ruleWithin(scope, ".counter-launcher-page .launcher-discovery"))).toEqual({ "grid-template-columns": "minmax(0, 1fr)", gap: "12px", "margin-block-end": "20px" });
    scope.walkDecls(node => expect(node.prop).not.toMatch(/^grid-auto-flow$|^grid-column|^order$/));
  });
  it("retains logical narrow-phone action alignment in both 380px fallback paths", () => {
    for (const scope of [atRuleWithin(css, "container", "milon-launcher (max-width: 380px)"), atRuleWithin(atRuleWithin(css, "supports", "not (container-type: inline-size)"), "media", "(max-width: 380px)")]) expect(values(ruleWithin(scope, ".counter-launcher-page .launcher-actions"))).toEqual({ "margin-inline-start": "auto" });
    expect(values(ruleWithin(atRuleWithin(css, "container", "milon-launcher (max-width: 580px)"), selectors.label))).toEqual({ "font-size": "18px" });
  });
  it("retains automatic parameterized 5px icon float, hover pause and reduced motion", () => {
    expect(values(baseRule(selectors.image))).toMatchObject({ animation: "milon-launcher-icon-float var(--launcher-float-duration, 4s) ease-in-out infinite", "animation-delay": "var(--launcher-float-delay, 0ms)", "object-fit": "contain" });
    const frames = atRuleWithin(css, "keyframes", "milon-launcher-icon-float");
    expect(frames.nodes!.filter((node): node is postcss.Rule => node.type === "rule").map(rule => [compact(rule.selector), values(rule)])).toEqual([["0%,100%", { transform: "translateY(0)" }], ["50%", { transform: "translateY(-5px)" }]]);
    expect(values(ruleWithin(css, `${selectors.tile}:hover .launcher-3d-image`))["animation-play-state"]).toBe("paused");
    expect(compact(values(ruleWithin(css, `${selectors.tile}:hover .launcher-icon-wrap`)).transform)).toBe("translateY(-3px)scale(1.08)");
    expect(compact(values(baseRule(`${selectors.tile}:active .launcher-icon-wrap`)).transform)).toBe("translateY(1px)scale(.95)");
    const identity = postcss.parse(readFileSync(resolve(repository, "client/src/styles/milon-identity.css"), "utf8"));
    const identityTile = "html body.milon-unified-screen.milon-counter-active .counter-launcher-page.launcher-page .launcher-tile";
    for (const [state, transform] of [["hover", "translateY(-3px)scale(1.08)"], ["active", "translateY(1px)scale(.95)"]]) {
      const rule = ruleWithin(identity, `${identityTile}:${state} .launcher-icon-wrap`);
      expect(compact(values(rule).transform)).toBe(transform);
      expect(declaration(rule, "transform").important).toBe(true);
    }
    const reduced = atRuleWithin(css, "media", "(prefers-reduced-motion: reduce)");
    for (const [scope, imageSelector, wrapSelector] of [[css, `${selectors.container}[data-launcher-motion="off"] .launcher-3d-image`, `${selectors.container}[data-launcher-motion="off"] .launcher-icon-wrap`], [reduced, selectors.image, selectors.wrap]] as const) {
      const off = declaration(ruleWithin(scope, imageSelector), "animation"); expect(off.value).toBe("none"); expect(off.important).toBe(true);
      expect(values(ruleWithin(scope, wrapSelector))).toMatchObject({ transform: "none", transition: "none" });
    }
  });
  it("preserves theme-variable styling, full bilingual labels and the native theme control moved into the launcher-only header", () => {
    expect(values(baseRule(selectors.tile))).toMatchObject({ background: "transparent", color: "var(--launcher-ink)", "text-align": "center", "min-block-size": "176px", padding: "6px 4px 10px" });
    expect(values(baseRule(selectors.wrap))["inline-size"]).toBe("min(100%, 160px)");
    expect(values(baseRule(selectors.label))).toEqual({ color: "var(--launcher-ink)", "font-size": "19px", "font-weight": "600", "line-height": "1.6", "overflow-wrap": "anywhere", "text-wrap": "pretty" });
    expect(values(baseRule(".counter-launcher-page .launcher-search-box"))).toEqual({ "min-height": "56px" });
    expect(values(baseRule(".counter-launcher-page .launcher-search-box input"))).toEqual({ "block-size": "54px", "font-size": "19px" });
    expect(values(baseRule(".counter-launcher-page .launcher-category-select"))).toEqual({ "min-height": "56px", "font-size": "19px" });
    expect(source.indexOf('import "@/styles/launcher-quiet.css"')).toBeLessThan(source.indexOf('import "@/styles/pearl-01-workspace.css"'));
    expect(source).toContain('const label = text(item.label, item.labelEn || item.label);');
    for (const preserved of ["aria-label={label}", 'className="launcher-tile-label">{label}']) expect(source).toContain(preserved);
    for (const preserved of ["useTheme()", "onClick={toggleTheme}", 'aria-pressed={theme === "dark"}', 'text("تفعيل الوضع النهاري", "Enable light mode")', 'text("تفعيل الوضع الليلي", "Enable dark mode")']) expect(themeSource).toContain(preserved);
    // The shared shell now owns the persistent setter. The legacy exported
    // toggle retains its contract above, but is no longer mounted by the header.
    expect(containsCode(layoutSource, '<div className="pure-topbar-utilities">{headerLocale}<button type="button" className="pure-theme-toggle launcher-theme-toggle" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-pressed={theme === "dark"}')).toBe(true);
    expect(containsCode(layoutSource, '</button>{headerBell}</div>')).toBe(true);
    expect(layoutSource.match(/className="pure-theme-toggle launcher-theme-toggle"/g)).toHaveLength(1);
    expect(containsCode(layoutSource, '<header inert={location === "/new-sale"} className="pearl-topbar pure-topbar print:hidden">')).toBe(true);
    expect(layoutSource).toContain('text("تفعيل الوضع النهاري", "Enable light mode")');
    expect(layoutSource).toContain('text("تفعيل الوضع الليلي", "Enable dark mode")');
    expect(source).not.toMatch(/LauncherHeaderThemeToggle|toggleTheme/);
  });
  withBaseline("changes no declarations outside the explicitly authorized exact selector/property/scope list", () => {
    expect(protectedStylesheet(css)).toEqual(protectedStylesheet(originalCss));
    expect(quiet).toBe(baselineLauncherQuiet);
    css.walkRules(rule => { const properties = declarations(rule).map(node => node.prop); expect(new Set(properties).size, `${rule.selector}: no duplicate overrides`).toBe(properties.length); });
  });
  withBaseline("positively rejects the fixed c073 CSS and accepts the current authorized declaration contract", () => {
    expect(values(baseRule(selectors.container, originalCss))["max-inline-size"]).toBe("1184px");
    expect(values(baseRule(selectors.grid, originalCss))["max-inline-size"]).toBe("1120px");
    expect(values(baseRule(selectors.grid, originalCss))["row-gap"]).toBeUndefined();
    expect(declaration(baseRule(selectors.tile, originalCss), "grid-column-start").important).toBe(true);
    expect(() => assertCompactPolicy(originalCss)).toThrow(); expect(() => assertCompactPolicy(css)).not.toThrow();
  });
  it.skipIf(!baselineAvailable)("proves protected planner/icon/hue paths untouched relative to c073; V14 verifies narrowly changed TSX by AST", () => {
    // Approved icon component delta is pinned by launcherIosArtworkContract.test.ts.
    const paths = ["client/src/lib/launcherGrid.ts", "client/src/lib/milonAppIcons3d.ts", "client/src/lib/milonAppHues.ts"];
    expect(git("ls-tree", "--name-only", BASELINE, "--", ...paths).trim().split("\n").sort()).toEqual([...paths].sort());
    expect(git("diff", "--name-only", BASELINE, "--", ...paths).trim()).toBe("");
    expect(git("diff", "--name-only", "--cached", BASELINE, "--", ...paths).trim()).toBe("");
  });
});
