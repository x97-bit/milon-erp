import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import { containsCode } from "./fixtures/sourceSyntaxContains";
import { launcherPresentationCapacity, planLauncherPresentationGrid } from "../client/src/lib/launcherPresentationGrid";

// Source contracts complement (not replace) the parent's actual browser resize QA.
// Parse declarations/at-rules so indentation, line breaks and declaration order
// do not freeze formatting. No backend, DB, permission or business-call fixtures.
const read = (file: string) => readFileSync(resolve(import.meta.dirname, "../client/src", file), "utf8");
const pearl = postcss.parse(read("styles/pearl-system.css"));
const unified = postcss.parse(read("styles/milon-unified-screen.css"));
const launcher = postcss.parse(read("styles/pearl-01-workspace.css"));
const scope = "body.milon-unified-screen.milon-counter-active";
const dialogs = `${scope} :is([data-slot="dialog-content"], [data-slot="alert-dialog-content"]):not(.milon-pos-dialog, .milon-pos-dialog *)`;
const compact = (text: string) => text.replace(/\s+/g, "").replace(/\b0px\b/g, "0");
function declarations(rule: postcss.Rule) {
  return Object.fromEntries(rule.nodes.filter((node): node is postcss.Declaration => node.type === "decl").map(node => [node.prop, node.value]));
}
function ancestors(node: postcss.Node): postcss.AtRule[] {
  const result: postcss.AtRule[] = [];
  for (let parent = node.parent; parent; parent = parent.parent) if (parent.type === "atrule") result.push(parent);
  return result;
}
function rules(root: postcss.Container, selector: string) {
  const result: postcss.Rule[] = [];
  root.walkRules(rule => { if (compact(rule.selector) === compact(selector)) result.push(rule); });
  return result;
}
function baseRule(root: postcss.Root, selector: string) {
  const rule = rules(root, selector).find(rule => ancestors(rule).every(parent => parent.name === "media" && parent.params === "screen"));
  expect(rule, selector).toBeDefined();
  return rule!;
}
function ruleIn(root: postcss.Container, selector: string) {
  const found = rules(root, selector);
  expect(found, selector).toHaveLength(1);
  return found[0];
}
function atRule(root: postcss.Root, name: string, params: string) {
  const found: postcss.AtRule[] = [];
  root.walkAtRules(name, rule => { if (compact(rule.params) === compact(params)) found.push(rule); });
  expect(found, `${name} ${params}`).toHaveLength(1);
  return found[0];
}
function hasScreenScope(rule: postcss.Rule) {
  return ancestors(rule).some(parent => parent.name === "media" && parent.params === "screen");
}

describe("Workspace v11 bounded window-fit extension", () => {
  it("removes desktop shell caps while using the actual available inline width", () => {
    expect(declarations(baseRule(pearl, ".pearl-scope .counter-workspace-column"))).toMatchObject({ width: "100%", "min-width": "0", "max-inline-size": "100%" });
    expect(declarations(baseRule(pearl, ".pearl-scope .counter-workspace-main"))).toMatchObject({ "max-width": "none", "min-width": "0", "max-inline-size": "100%" });
    for (const selector of [".pearl-topbar-row", ".pearl-subnav"]) {
      const values = declarations(baseRule(pearl, selector));
      expect(values).toMatchObject({ width: "100%", "max-inline-size": "100%" });
      expect(values["max-width"]).toBeUndefined();
    }
    expect(pearl.toString()).not.toMatch(/\b1640px\b/);
    expect(declarations(baseRule(pearl, ".pearl-scope .counter-launcher-main")).padding).toBe("0");
  });

  it("wraps the topbar at intrinsic capacity without shrinking controls or adding hidden content", () => {
    expect(declarations(baseRule(pearl, ".pearl-topbar-row"))).toMatchObject({ display: "flex", "flex-wrap": "wrap" });
    for (const selector of [".pearl-brand", ".pearl-apps-trigger, .pearl-locale-trigger", ".pearl-header-back", ".pearl-topbar .counter-notification-button"]) {
      expect(declarations(baseRule(pearl, selector)).flex, selector).toBe("none");
    }
    // Logout now lives only in the drawer at every width. All remaining
    // topbar controls stay available even when their text labels collapse.
    const hidden: string[] = [];
    pearl.walkRules(rule => {
      if (hasScreenScope(rule) && /pearl-(?:topbar|brand|apps|locale|header-back)|counter-logout-footer/.test(rule.selector) && declarations(rule).display === "none") {
        hidden.push(compact(rule.selector));
      }
    });
    expect(hidden.sort()).toEqual([
      compact(".pearl-brand > span, .pearl-apps-trigger > span"),
    ].sort());
  });

  it("lets only shared content wrappers shrink and confines horizontal table scrolling", () => {
    const wrappers: postcss.Rule[] = [];
    unified.walkRules(rule => {
      if (rule.selector.includes(".counter-heading-copy") && rule.selector.includes(".counter-panel-body")) wrappers.push(rule);
    });
    expect(wrappers).toHaveLength(1);
    const wrapper = wrappers[0];
    expect(declarations(wrapper)).toMatchObject({ "min-width": "0", "max-inline-size": "100%" });
    expect(wrapper.selector).toContain(":not(.milon-pos, .milon-pos *, .milon-pos-dialog, .milon-pos-dialog *, [data-slot=\"calendar\"], [data-slot=\"calendar\"] *)");
    expect(declarations(baseRule(unified, `${scope} .milon-v8-page`))).toMatchObject({ "min-inline-size": "0", "max-inline-size": "100%" });
    const scroll = baseRule(unified, `${scope} :is(.counter-table-wrap, [data-counter-table-scroll], [data-slot="table-container"]):not(.milon-pos *, .milon-pos-dialog *, [data-slot="calendar"] *)`);
    expect(declarations(scroll)).toMatchObject({ "min-width": "0", "max-inline-size": "100%", "overflow-x": "auto", "overscroll-behavior-inline": "contain" });
    for (const rule of [wrapper, baseRule(pearl, ".pearl-topbar-row"), baseRule(pearl, ".pearl-scope .counter-workspace-main")]) {
      expect(declarations(rule).overflow).toBeUndefined();
      expect(declarations(rule)["overflow-x"]).toBeUndefined();
      expect(declarations(rule).transform).toBeUndefined();
      expect(declarations(rule).zoom).toBeUndefined();
      expect(hasScreenScope(rule)).toBe(true);
    }
  });

  it("guards dialogs at every window width without changing centered placement or whole-content scrolling", () => {
    const values = declarations(baseRule(unified, dialogs));
    expect(compact(values["max-inline-size"])).toBe("min(var(--milon-dialog-local-cap),var(--milon-dialog-safe-cap))");
    expect(values).toMatchObject({ "min-width": "0", "overflow-y": "auto", "overscroll-behavior": "contain" });
    expect(values["max-height"]).toContain("100dvh");
    expect(compact(values["max-height"])).toContain("2*max(24px,env(safe-area-inset-top,0),env(safe-area-inset-bottom,0))");
    for (const prop of ["width", "inline-size", "max-width", "margin", "margin-inline", "left", "top", "inset", "transform"]) expect(values[prop], prop).toBeUndefined();
    for (const root of [pearl, unified]) root.walkRules(rule => {
      if (/dialog-content/.test(rule.selector) && Object.keys(declarations(rule)).some(prop => /^(?:max-width|max-inline-size|max-height)$/.test(prop))) {
        expect(rule.selector).toContain(":not(.milon-pos-dialog, .milon-pos-dialog *)");
        expect(declarations(rule)["max-width"]).toBeUndefined();
      }
    });
    for (const file of ["components/ui/dialog.tsx", "components/ui/alert-dialog.tsx"]) {
      const source = read(file);
      expect(source).toContain("top-[50%] left-[50%]");
      expect(source).toContain("translate-x-[-50%] translate-y-[-50%]");
    }
  });

  it("unions the viewport limit with exact existing compact, large and local dialog caps", () => {
    const frame = rules(unified, dialogs).find(rule => rule.nodes.some(node => node.type === "rule"));
    expect(frame).toBeDefined();
    const values: Record<string, string> = {};
    frame!.walkRules(rule => { values[compact(rule.selector)] = declarations(rule)["--milon-dialog-local-cap"]; });
    for (const [token, cap] of Object.entries({ "max-w-sm": "24rem", "max-w-md": "28rem", "max-w-lg": "32rem", "max-w-xl": "36rem", "max-w-2xl": "42rem", "max-w-4xl": "56rem", "max-w-6xl": "72rem", "max-w-[500px]": "500px", "max-w-[900px]": "900px", "max-w-[1200px]": "1200px" })) {
      expect(values[compact(`&[class~="${token}"]`)], token).toBe(cap);
    }
    for (const [token, cap] of Object.entries({ "sm:max-w-md": "28rem", "sm:max-w-lg": "32rem", "sm:max-w-xl": "36rem", "sm:max-w-2xl": "42rem", "sm:max-w-3xl": "48rem", "sm:max-w-4xl": "56rem", "sm:max-w-5xl": "64rem", "sm:max-w-6xl": "72rem" })) {
      const rule = ruleIn(frame!, `&[class~="${token}"]`);
      expect(declarations(rule)["--milon-dialog-local-cap"], token).toBe(cap);
      expect(ancestors(rule).some(parent => parent.name === "media" && compact(parent.params) === "(min-width:640px)")).toBe(true);
    }
    expect(values["&.pearl-sales-invoice-dialog"]).toBe("1260px");
    expect(values["&.pearl-cash-dialog"]).toBe("42rem");
    expect(values["&.pearl-cash-result-dialog"]).toBe("36rem");
    expect(values["&.milon-internal-completion"]).toBe("560px");
    const workspace = rules(frame!, '&[data-dialog-size="workspace"]');
    expect(workspace.map(rule => declarations(rule)["--milon-dialog-local-cap"])).toEqual(["min(1800px, calc(100vw - 2rem))", "100vw"]);
    // Existing tablet cap is retained rather than silently expanding to the window.
    expect(rules(unified, dialogs).some(rule => declarations(rule)["--milon-dialog-safe-cap"]?.startsWith("min(85vw,") && ancestors(rule).some(parent => parent.params.includes("1024px")))).toBe(true);
  });

  it("reserves both centered dialog edges even when physical safe-area insets differ", () => {
    const safe = declarations(baseRule(unified, dialogs))["--milon-dialog-safe-cap"];
    expect(compact(safe)).toBe("calc(100vw-2*max(12px,env(safe-area-inset-left,0),env(safe-area-inset-right,0)))");
    // Algebraic acceptance of the declared centered-edge formula, not simulated
    // browser layout: both edges must clear the larger inset, including landscape.
    for (const [width, left, right] of [[320, 0, 0], [390, 0, 0], [820, 44, 0], [1024, 0, 60], [1920, 0, 0]]) {
      const cap = width - 2 * Math.max(12, left, right);
      const centeredEdge = (width - cap) / 2;
      expect(centeredEdge).toBeGreaterThanOrEqual(Math.max(12, left));
      expect(centeredEdge).toBeGreaterThanOrEqual(Math.max(12, right));
    }
  });

  it("keeps readable shared chrome and physical safe-area padding", () => {
    for (const selector of [".pearl-apps-trigger, .pearl-locale-trigger", ".pearl-subnav a", ".pearl-back-button"]) {
      expect(declarations(baseRule(pearl, selector))).toMatchObject({ "font-size": "16px", "min-height": "44px" });
    }
    for (const selector of [`${scope} .pearl-topbar-row`, `${scope} .pearl-subnav`, `${scope} .counter-workspace-main:not(.counter-launcher-main)`]) {
      const values = declarations(baseRule(unified, selector));
      expect(values["padding-left"]).toContain("env(safe-area-inset-left");
      expect(values["padding-right"]).toContain("env(safe-area-inset-right");
    }
    const print = atRule(pearl, "media", "print");
    expect(declarations(ruleIn(print, ".pearl-topbar, .pearl-subnav, .pearl-skip-link")).display).toBe("none");
    expect(unified.nodes.filter(node => node.type !== "comment").every(node => node.type === "atrule" && node.name === "media" && node.params === "screen")).toBe(true);
  });

  it("uses the actual launcher root as an inline-size container and fills wider windows", () => {
    const values = declarations(baseRule(launcher, ".counter-launcher-page.launcher-page"));
    const namedInlineContainer = compact(values.container || "") === "milon-launcher/inline-size" || (values["container-name"] === "milon-launcher" && values["container-type"] === "inline-size");
    expect(namedInlineContainer).toBe(true);
    const container = declarations(baseRule(launcher, ".counter-launcher-page .launcher-container"));
    expect(container).toMatchObject({ "inline-size": "100%", "min-inline-size": "0" });
    expect(container["padding-inline"]).toContain("clamp(");
    expect(container["padding-inline"]).toContain("env(safe-area-inset-left");
    expect(container["padding-inline"]).toContain("env(safe-area-inset-right");
    expect(container["inline-size"]).not.toContain("1200px");
    expect(declarations(baseRule(launcher, ".counter-launcher-page .launcher-counter-header"))["flex-wrap"]).toBe("wrap");
  });

  it("uses named launcher child breakpoints with equivalent viewport fallbacks only for unsupported browsers", () => {
    const phone = atRule(launcher, "container", "milon-launcher (max-width: 580px)");
    const narrow = atRule(launcher, "container", "milon-launcher (max-width: 380px)");
    expect(declarations(ruleIn(phone, ".counter-launcher-page .launcher-discovery"))["grid-template-columns"]).toBe("minmax(0, 1fr)");
    expect(declarations(ruleIn(phone, ".counter-launcher-page .launcher-tile-label"))["font-size"]).toBe("18px");
    expect(declarations(ruleIn(narrow, ".counter-launcher-page .launcher-actions"))["margin-inline-start"]).toBe("auto");
    const fallback = atRule(launcher, "supports", "not (container-type: inline-size)");
    for (const [containerQuery, width] of [[phone, 580], [narrow, 380]] as const) {
      const media: postcss.AtRule[] = [];
      fallback.walkAtRules("media", rule => { if (compact(rule.params) === `(max-width:${width}px)`) media.push(rule); });
      expect(media).toHaveLength(1);
      containerQuery.walkRules(rule => {
        expect(declarations(ruleIn(media[0], rule.selector))).toEqual(declarations(rule));
      });
    }
    launcher.walkAtRules("media", rule => {
      if (/max-width/.test(rule.params)) expect(ancestors(rule).some(parent => parent === fallback)).toBe(true);
    });
  });

  it("uses first-paint CSS tracks instead of measuring the grouped grid or scaling the viewport, preserving the public planner", () => {
    const source = read("pages/StoreAppLauncher.tsx");
    expect(containsCode(read("lib/launcherPresentationGrid.ts"), "launcherGridCapacity(width, 100)")).toBe(true);
    expect(source).not.toMatch(/ResizeObserver|planLauncherPresentationGrid|data-grid-columns|data-row-columns|--launcher-columns/);
    expect(source).toContain('data-workspace-launcher-layout="grouped"');
    expect(source).toContain('import "@/styles/workspace-launcher-layout.css"');
    const grouped = postcss.parse(read("styles/workspace-launcher-layout.css"));
    const groupedScope = 'html body.milon-unified-screen.milon-counter-active .counter-launcher-page.launcher-page[data-counter-page="store-launcher"] .launcher-container[data-milon-page][data-workspace-launcher-layout="grouped"]';
    const grid = declarations(baseRule(grouped, `${groupedScope} .launcher-grid`));
    expect(compact(grid['grid-template-columns'])).toBe('repeat(var(--workspace-launcher-columns),minmax(0,1fr))');
    expect(grid).toMatchObject({ display: 'grid', 'grid-auto-flow': 'row', 'inline-size': '100%', 'min-inline-size': '0' });
    expect(declarations(baseRule(grouped, groupedScope))['--workspace-launcher-columns']).toBe('4');
    for (const [query, count] of [['screen and (min-width: 1200px)', '7'], ['screen and (max-width: 650px)', '3']]) {
      expect(declarations(ruleIn(atRule(grouped, 'media', query), groupedScope))['--workspace-launcher-columns']).toBe(count);
    }
    expect(declarations(baseRule(grouped, `${groupedScope} .launcher-grid > .launcher-tile`))).toEqual({ 'grid-column': 'auto' });
    for (const [width, columns, rows] of [[358, 3, [3, 2]], [1007, 6, [5]], [1008, 7, [5]]] as const) {
      expect(launcherPresentationCapacity(width)).toBe(columns);
      const plan = planLauncherPresentationGrid(5, width);
      expect(plan.rowCounts).toEqual(rows);
      expect(plan.rowColumns).toEqual(rows.flatMap(count => Array(count).fill(count)));
    }
    expect(source).not.toMatch(/requestAnimationFrame|setInterval|window\.inner(?:Width|Height)|visualViewport|transform\s*:\s*["'`]scale/);
    expect(declarations(baseRule(launcher, ".counter-launcher-page .launcher-grid"))).toMatchObject({ display: "grid", "grid-template-columns": "repeat(calc(var(--launcher-columns, 1) * 2), minmax(0, 1fr))", gap: "16px", "row-gap": "8px", "min-inline-size": "0" });
    expect(containsCode(read("lib/launcherGrid.ts"), "export const LAUNCHER_MAX_COLUMNS = 6;")).toBe(true);
  });
});
