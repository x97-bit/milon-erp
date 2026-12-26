import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import postcss from "postcss";
import { MILON_APP_HUES } from "@/lib/milonAppHues";
import { MILON_APP_ICONS_3D } from "@/lib/milonAppIcons3d";
import { LAUNCHER_GRID_GAP, LAUNCHER_MAX_COLUMNS, LAUNCHER_MIN_CARD_WIDTH, launcherGridCapacity, planLauncherGrid } from "@/lib/launcherGrid";
import { workspaceLauncherGroups } from "@/config/workspaceLauncherGroups";
import { containsCode } from "./fixtures/sourceSyntaxContains";

const read = (file: string) => readFileSync(resolve(process.cwd(), "client/src", file), "utf8");
const css = postcss.parse(read("styles/pearl-01-workspace.css"));
const launcher = read("pages/StoreAppLauncher.tsx");

function channels(hex: string) { return [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16)); }
function luminance(rgb: number[]) {
  return rgb.map(channel => channel / 255).map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);
}

function declarations(root: postcss.Root | postcss.AtRule, selector: string) {
  const result: Record<string, string> = {};
  root.walkRules(rule => {
    if (rule.selector === selector) rule.walkDecls(declaration => { result[declaration.prop] = declaration.value; });
  });
  return result;
}

describe("Workspace v10 freestanding 3D icons, grouped workspace presentation", () => {
  it("keeps token-based labels above 4.5:1 on approved WHITE and DarkSlate grounds without changing the hue catalog", () => {
    expect(declarations(css, ".counter-launcher-page .launcher-tile")).toMatchObject({ background: "transparent", color: "var(--launcher-ink)", border: "0", "box-shadow": "none", transform: "none" });
    expect(declarations(css, ".counter-launcher-page .launcher-tile")["flex-direction"]).toBe("column");
    // Counter's physical height otherwise wins over aspect-ratio and overlaps the label.
    expect(declarations(css, ".counter-launcher-page .launcher-icon-wrap")).toMatchObject({ "block-size": "auto", "aspect-ratio": "1" });
    expect(declarations(css, ".counter-launcher-page .launcher-tile-label").color).toBe("var(--launcher-ink)");
    expect(css.toString()).not.toContain("--launcher-tile-surface");
    const screen = postcss.parse(read("styles/milon-unified-screen.css"));
    for (const [selector, ground, ink] of [
      ["body.milon-unified-screen.milon-counter-active", "#FFFFFF", "#27313D"],
      ["html.dark body.milon-unified-screen.milon-counter-active", "#1D222A", "#EEF1F6"],
    ]) {
      const tokens = declarations(screen, selector);
      expect(tokens["--milon-ground"]).toBe(ground); expect(tokens["--milon-ink"]).toBe(ink);
      const values = [luminance(channels(tokens["--milon-ground"])), luminance(channels(tokens["--milon-ink"]))].sort((a, b) => b - a);
      expect((values[0] + 0.05) / (values[1] + 0.05), selector).toBeGreaterThanOrEqual(4.5);
    }
    expect(screen.toString()).toContain("--launcher-ink: var(--milon-ink)");
    expect(read("styles/launcher-quiet.css")).toContain("--launcher-ink: var(--counter-text)");
    expect(Object.keys(MILON_APP_HUES)).toHaveLength(22);
    expect(new Set(Object.values(MILON_APP_HUES)).size).toBe(22);
    expect(Object.isFrozen(MILON_APP_HUES)).toBe(true);
    expect(launcher).toContain('"--launcher-app-hue": getMilonAppHue(item.href)');
  });

  it("covers the exact 22 route identities with unique content-hashed local WebP assets", () => {
    expect(Object.keys(MILON_APP_ICONS_3D).sort()).toEqual(Object.keys(MILON_APP_HUES).sort());
    expect(new Set(Object.values(MILON_APP_ICONS_3D)).size).toBe(22);
    expect(Object.isFrozen(MILON_APP_ICONS_3D)).toBe(true);
    expect(read("lib/milonAppIcons3d.ts")).toMatch(/MILON_APP_ICONS_3D\s*:\s*Readonly<Record<string,\s*string>>/);
    for (const [href, url] of Object.entries(MILON_APP_ICONS_3D)) {
      const match = url.match(/^\/brand\/app-icons-3d\/([a-z-]+)\.([a-f0-9]{12})\.webp$/);
      expect(match, href).not.toBeNull(); expect(match![1], href).toBe(href.slice(1));
      const bytes = readFileSync(resolve(process.cwd(), "client/public", url.slice(1)));
      expect(bytes.subarray(0, 4).toString(), href).toBe("RIFF"); expect(bytes.subarray(8, 12).toString(), href).toBe("WEBP");
      expect(createHash("sha256").update(bytes).digest("hex").slice(0, 12), href).toBe(match![2]);
    }
  });

  it("uses native decorative image loading and vector fallback, with no tile arrow or image-side effects", () => {
    const icon = read("components/launcher/LauncherAppIcon.tsx");
    expect(containsCode(launcher, "<Link href={item.href} aria-label={label}")).toBe(true);
    expect(launcher).toContain("<LauncherAppIcon href={item.href} icon={item.icon} eager={index < 6} />");
    const tile = launcher.slice(launcher.indexOf("function AppTile("), launcher.indexOf("function LauncherGrid("));
    expect(tile).not.toMatch(/<Arrow\b|launcher-tile-arrow|<button\b|role="(?:button|link)"/);
    expect(tile).toContain('className="launcher-tile-label"');
    expect(icon).toMatch(/<img\b[\s\S]*?alt=""[\s\S]*?aria-hidden="true"/);
    expect(icon).toContain('decoding="async"'); expect(icon).toContain("width={160}"); expect(icon).toContain("height={160}");
    expect(icon).toContain('loading={eager ? "eager" : "lazy"}'); expect(icon).toContain("imageUrl && !imageFailed");
    expect(icon).toContain("onError={() => setImageFailed(true)}"); expect(icon).toContain("<CounterIcon"); expect(icon).toContain('kind="application"');
    expect(icon).toContain('className="launcher-icon-fallback"'); expect(icon).toContain("style={{ color: getMilonAppHue(href) }}");
    expect(icon).not.toMatch(/\bfetch\s*\(|localStorage|sessionStorage|requestAnimationFrame|setInterval|setTimeout|framer-motion/);
    expect(launcher).not.toMatch(/requestAnimationFrame|setInterval|setTimeout|from "framer-motion"/);
  });

  it("keeps tiles transparent and stationary while automatic CSS-only image motion pauses on hover and reduced motion disables transforms", () => {
    expect(declarations(css, ".counter-launcher-page .launcher-tile:hover")).toMatchObject({ background: "transparent", "box-shadow": "none", transform: "none" });
    expect(declarations(css, ".counter-launcher-page .launcher-tile:hover .launcher-3d-image")["animation-play-state"]).toBe("paused");
    const screen = css.nodes.find(node => node.type === "atrule" && node.name === "media" && node.params === "screen") as postcss.AtRule;
    const reduce = screen.nodes?.find(node => node.type === "atrule" && node.name === "media" && node.params === "(prefers-reduced-motion: reduce)") as postcss.AtRule;
    expect(reduce).toBeDefined();
    const normal = screen.nodes?.find(node => node.type === "rule" && node.selector === ".counter-launcher-page .launcher-3d-image") as postcss.Rule;
    expect(normal.nodes.find(node => node.type === "decl" && node.prop === "animation")).toMatchObject({ value: "milon-launcher-icon-float var(--launcher-float-duration, 4s) ease-in-out infinite" });
    for (const [root, imageSelector, wrapSelector] of [
      [css, '.counter-launcher-page .launcher-container[data-launcher-motion="off"] .launcher-3d-image', '.counter-launcher-page .launcher-container[data-launcher-motion="off"] .launcher-icon-wrap'],
      [reduce, ".counter-launcher-page .launcher-3d-image", ".counter-launcher-page .launcher-icon-wrap"],
    ] as const) {
      expect(declarations(root, imageSelector).animation).toBe("none");
      expect(declarations(root, wrapSelector)).toMatchObject({ transition: "none", transform: "none" });
      root.walkRules(rule => {
        if (rule.selector === imageSelector || rule.selector === wrapSelector) rule.walkDecls(declaration => {
          if (declaration.prop === "animation" || declaration.prop === "transform") expect(declaration.important).toBe(true);
        });
      });
    }
    expect(css.nodes.filter(node => node.type !== "comment").every(node => node.type === "atrule" && node.name === "media" && node.params === "screen")).toBe(true);
    expect(css.toString()).not.toMatch(/linear-gradient|radial-gradient|\.dark\s/);
    expect(css.toString()).toContain("prefers-reduced-motion: reduce");
    expect(css.toString()).toContain("transform: none !important");
    expect(read("styles/launcher-quiet.css")).toMatch(/launcher-category-select[^}]*:focus-visible/);
  });

  it("uses one permission-derived native category control for four shared, individually labelled application groups", () => {
    expect((launcher.match(/<select\b/g) || [])).toHaveLength(1);
    expect((launcher.match(/className="launcher-grid"/g) || [])).toHaveLength(1);
    expect(workspaceLauncherGroups).toEqual([
      { id: "daily", title: "العمل اليومي", titleEn: "Daily work", hrefs: ["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery"] },
      { id: "finance", title: "المالية والتحصيل", titleEn: "Finance & collection", hrefs: ["/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal"] },
      { id: "service", title: "الخدمة والفريق", titleEn: "Service & people", hrefs: ["/maintenance", "/warranties", "/attendance", "/hr", "/loyalty"] },
      { id: "system", title: "التحليل والإدارة", titleEn: "Insights & system", hrefs: ["/reports", "/settings", "/trash", "/support"] },
    ]);
    expect(launcher).toContain('from "@/config/workspaceLauncherGroups"');
    expect(containsCode(launcher, 'section.hrefs.map(href => accessibleItems.find(item => item.href === href)).filter((item): item is NavItem => Boolean(item))')).toBe(true);
    expect(containsCode(launcher, '.filter(section => section.items.length > 0)')).toBe(true);
    expect(launcher).toContain('data-launcher-group={section.id}');
    expect(launcher).toContain('aria-labelledby={`launcher-group-${section.id}`}');
    expect(launcher).toContain('id={`launcher-group-${section.id}`}');
    expect(launcher).toContain('className="workspace-launcher-group-label"');
    expect(launcher).toContain('labelledBy={`launcher-group-${section.id}`}');
    expect(launcher).toContain('aria-labelledby={labelledBy}');
    expect(launcher).toContain('id="launcher-apps-label"');
    expect(launcher).toContain('htmlFor="launcher-category"');
    expect(containsCode(launcher, 'availableSections.map(section => (<option key={section.id} value={section.id}>{text(section.title, section.titleEn)}</option>))')).toBe(true);
    expect(containsCode(launcher, 'disabled={isLoading || availableSections.length === 0}')).toBe(true);
    expect(launcher).toContain('className="launcher-result-count sr-only" aria-live="polite"');
    expect(containsCode(launcher, 'isLoading || category === "all" || availableSections.some')).toBe(true);
    expect(containsCode(launcher, 'setCategory(effectiveCategory); setActiveSuggestionHref(null)')).toBe(true);
  });

  it("uses three phone, four tablet and seven desktop tracks with a constrained logical toolbar while retaining shared planner defaults", () => {
    expect(launcher).toContain('import "@/styles/workspace-launcher-layout.css"');
    expect(launcher).toContain('data-workspace-launcher-layout="grouped"');
    const layout = postcss.parse(read("styles/workspace-launcher-layout.css"));
    const media = (params: string) => layout.nodes.find(node => node.type === "atrule" && node.name === "media" && node.params === params) as postcss.AtRule;
    const base = media("screen");
    const desktop = media("screen and (min-width: 1200px)");
    const phone = media("screen and (max-width: 650px)");
    const scope = 'html body.milon-unified-screen.milon-counter-active .counter-launcher-page.launcher-page[data-counter-page="store-launcher"] .launcher-container[data-milon-page][data-workspace-launcher-layout="grouped"]';
    const scoped = (root: postcss.AtRule, suffix = "") => {
      const rule = root.nodes?.find(node => node.type === "rule" && node.selector.replace(/\s+/g, " ").trim() === scope + suffix) as postcss.Rule;
      expect(rule, suffix || "container").toBeDefined();
      return declarations(root, rule.selector);
    };
    expect(scoped(base)).toMatchObject({ "--workspace-launcher-columns": "4", "max-inline-size": "1200px", "inline-size": "100%", "margin-inline": "auto" });
    expect(scoped(desktop)["--workspace-launcher-columns"]).toBe("7");
    expect(scoped(phone)["--workspace-launcher-columns"]).toBe("3");
    expect(scoped(base, " .launcher-grid")["grid-template-columns"].replace(/\s+/g, " ")).toBe("repeat( var(--workspace-launcher-columns), minmax(0, 1fr) )");
    expect(scoped(base, " .launcher-grid")).toMatchObject({ "grid-auto-flow": "row", "justify-content": "normal", "inline-size": "100%" });
    expect(scoped(base, " .launcher-discovery")["grid-template-columns"]).toBe("minmax(0, 1fr) minmax(190px, 232px)");
    expect(scoped(phone, " .launcher-discovery")["grid-template-columns"]).toBe("minmax(0, 1fr)");
    expect(scoped(phone, " .launcher-search-area")["grid-column"]).toBe("1 / -1");
    // Evaluate the actual declared breakpoint tracks at the requested viewport widths.
    for (const [width, expected] of [[1920, "7"], [1440, "7"], [1024, "4"], [768, "4"], [390, "3"]] as const) {
      const active = width >= 1200 ? desktop : width <= 650 ? phone : base;
      expect(scoped(active)["--workspace-launcher-columns"], `${width}px`).toBe(expected);
    }
    layout.walkDecls(decl => expect(decl.prop).not.toMatch(/^(?:left|right|(?:margin|padding|border)-(?:left|right))$/));
    // Shared planner users keep their existing defaults; it no longer owns this page's tracks.
    expect(launcherGridCapacity(358, 100)).toBe(3);
    expect(planLauncherGrid(21, 358, 100).rowCounts).toEqual(Array(7).fill(3));
    expect(planLauncherGrid(5, 358, 100)).toEqual({ columns: 3, rowCounts: [3, 2], rowColumns: [3, 3, 3, 2, 2] });
    expect(LAUNCHER_MIN_CARD_WIDTH).toBe(176); expect(LAUNCHER_GRID_GAP).toBe(16); expect(LAUNCHER_MAX_COLUMNS).toBe(6);
    expect(planLauncherGrid(5, 768)).toEqual({ columns: 3, rowCounts: [3, 2], rowColumns: [3, 3, 3, 2, 2] });
    expect(planLauncherGrid(6, 1000)).toEqual({ columns: 3, rowCounts: [3, 3], rowColumns: [3, 3, 3, 3, 3, 3] });
    expect(launcherGridCapacity(358)).toBe(1);
    for (const minWidth of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) expect(launcherGridCapacity(1000, minWidth)).toBe(launcherGridCapacity(1000));
    for (const width of [320, 358, 700, 1000, 1440]) {
      for (let count = 0; count <= 22; count++) {
        const plan = planLauncherGrid(count, width, 100);
        expect(plan.rowColumns).toHaveLength(count);
        expect(plan.rowCounts.reduce((sum, row) => sum + row, 0)).toBe(count);
        expect(plan.rowCounts.every(row => row <= launcherGridCapacity(width, 100))).toBe(true);
        expect(plan.rowColumns).toEqual(plan.rowCounts.flatMap(row => Array(row).fill(row)));
      }
    }
  });

  it("places the existing theme control in the scoped shell header with only search and category in the toolbar", () => {
    const shell = read("components/AppLayout.tsx");
    const theme = read("components/launcher/LauncherHeaderThemeToggle.tsx");
    expect(containsCode(shell, '<header inert={location === "/new-sale"} className="pearl-topbar pure-topbar print:hidden">')).toBe(true);
    expect(containsCode(shell, '{headerBrand}{headerApps}{location !== "/new-sale" && shortcuts}<div className="pure-topbar-utilities">')).toBe(true);
    expect(containsCode(shell, '{headerLocale}<button type="button" className="pure-theme-toggle launcher-theme-toggle" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-pressed={theme === "dark"}')).toBe(true);
    expect(containsCode(shell, '</button>{headerBell}</div>')).toBe(true);
    expect(shell.match(/className="pure-theme-toggle launcher-theme-toggle"/g)).toHaveLength(1);
    expect(shell).toContain('label={text("لغة مساحة العمل", "Workspace language")}');
    expect(shell).toContain('text("تفعيل الوضع النهاري", "Enable light mode")');
    expect(shell).toContain('text("تفعيل الوضع الليلي", "Enable dark mode")');
    expect(shell).toContain('import "@/styles/workspace-launcher-header.css"');
    expect(theme).toContain('className="launcher-utility-button launcher-theme-toggle"');
    expect(theme).toContain('onClick={toggleTheme}');
    expect(theme).toContain('aria-pressed={theme === "dark"}');
    expect(theme).toContain('text("تفعيل الوضع النهاري", "Enable light mode")');
    expect(theme).toContain('text("تفعيل الوضع الليلي", "Enable dark mode")');
    const toolbar = launcher.slice(launcher.indexOf('className="launcher-discovery"'), launcher.indexOf('className="launcher-main"'));
    expect(toolbar.indexOf('id="app-launcher-search"')).toBeGreaterThan(-1);
    expect(toolbar.indexOf('id="launcher-category"')).toBeGreaterThan(toolbar.indexOf('id="app-launcher-search"'));
    expect(toolbar).not.toContain("launcher-motion-toggle");
    expect(launcher.match(/className="launcher-(?:utility-button|motion-toggle)[^"]*"/g) || []).toEqual([]);
    expect(launcher).not.toMatch(/motionPaused|setMotionPaused|(?:localStorage|sessionStorage)\.(?:setItem|removeItem|clear)/);
  });

  it("removes the retired duplicate navigation CSS without changing the screen-only token authority or print contract", () => {
    const shell = read("styles/pearl-system.css");
    const screen = read("styles/milon-unified-screen.css");
    expect(shell + screen).not.toMatch(/pearl-context|pearl-breadcrumb|milon-v8-mobile-back/);
    expect(shell).toContain(".pearl-header-back { flex: none; min-inline-size: 44px;");
    expect(shell).toContain(".pearl-topbar, .pearl-subnav, .pearl-skip-link { display: none !important; }");
    const parsed = postcss.parse(screen);
    expect(parsed.nodes.filter(node => node.type !== "comment").every(node => node.type === "atrule" && node.name === "media" && node.params === "screen")).toBe(true);
    expect(screen).toContain("--milon-ground: #FFFFFF");
    expect(screen).toContain("--milon-ground: #1D222A");
  });
});
