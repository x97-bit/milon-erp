/* @vitest-environment jsdom */
/**
 * RC2 underline lab. No hashes, snapshots, services, builds, or baseline changes.
 * Real React header/shell DOM + parsed authored CSS + standards-based specificity.
 * This is deliberately NOT a browser layout/painting engine: media, layers,
 * horizontal logical properties and the tested shorthands are modeled below;
 * unsupported conditional rules fail closed if they match a tested element.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { act, createElement } from "react";
import postcss, { type Container, type Declaration } from "postcss";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PublicHeader, PublicShell } from "@/components/public/PublicShell";
import { PublicLocaleProvider } from "@/components/public/PublicLocale";
import { loadSorani } from "@/lib/sorani";
import { publicHarness } from "./fixtures/brand/publicHarness";

// Resolve an already-installed jsdom dependency, not a hard-coded pnpm path.
const require = createRequire(import.meta.url);
const domRequire = createRequire(require.resolve("jsdom"));
const Specificity = domRequire("@bramus/specificity").default;
const source = (file: string) => readFileSync(file, "utf8");
const identityFile = "client/src/styles/milon-identity.css";
const identity = source(identityFile);
const marker = "/* BEGIN PUBLIC HEADER MINIMAL UNDERLINE";
const start = identity.indexOf(marker);
if (start < 0 || identity.indexOf(marker, start + 1) >= 0) throw new Error("Expected exactly one approved underline block");
const approved = identity.slice(start);
const main = source("client/src/main.tsx");
const directSheets = [...main.matchAll(/import\s+["'](\.\/[^"']+\.css)["'];/g)].map(m => resolve("client/src", m[1]));
const identityIndex = directSheets.indexOf(resolve(identityFile));
if (identityIndex < 0) throw new Error("Identity stylesheet is no longer imported by main.tsx");
// The route shell imports public-unified lazily. Exercise both insertion orders.
const routeSheets = ["counter-system", "milon-unified-screen", "public-unified"].map(name => resolve(`client/src/styles/${name}.css`));

type Env = { width: number; height: number; reduced: boolean; forced: boolean; medium: "screen" | "print"; dir: "ltr" | "rtl" };
const environment = (overrides: Partial<Env> = {}): Env => ({ width: 1024, height: 900, reduced: false, forced: false, medium: "screen", dir: "ltr", ...overrides });
type Entry = { selector: string; layer: string; conditions: { name: string; params: string }[]; declarations: Declaration[]; file: string; order: number };
type Winner = { value: string; rank: number[]; entry: Entry };
const compare = (a: number[], b: number[]) => { for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0); return 0; };

function split(text: string, separator = ","): string[] {
  const result: string[] = []; let quote = "", depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote && text[i - 1] !== "\\") quote = ""; continue; }
    if (c === "\"" || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (!depth && (separator === " " ? /\s/.test(c) : c === separator)) { if (text.slice(start, i).trim()) result.push(text.slice(start, i).trim()); start = i + 1; }
  }
  if (text.slice(start).trim()) result.push(text.slice(start).trim());
  return result;
}

function mediaMatches(query: string, env: Env): boolean {
  return split(query).some(branch => {
    let remaining = branch.toLowerCase(); let matches = true;
    remaining = remaining.replace(/\(([^:()]+):\s*([^()]+)\)/g, (_all, feature: string, raw: string) => {
      const value = raw.trim(); let pass: boolean;
      if (/^(min|max)-(width|height)$/.test(feature.trim())) {
        const m = feature.trim().match(/^(min|max)-(width|height)$/)!;
        if (!/^\d+(?:\.\d+)?px$/.test(value)) throw new Error(`Unsupported media length: ${query}`);
        const dimension = env[m[2] as "width" | "height"];
        pass = m[1] === "min" ? dimension >= parseFloat(value) : dimension <= parseFloat(value);
      } else if (feature.trim() === "prefers-reduced-motion") pass = value === (env.reduced ? "reduce" : "no-preference");
      else if (feature.trim() === "forced-colors") pass = value === (env.forced ? "active" : "none");
      else if (feature.trim() === "hover") pass = value === "hover";
      else if (feature.trim() === "pointer") pass = value === "fine";
      else throw new Error(`Unsupported matching media condition: ${query}`);
      matches &&= pass; return " ";
    });
    remaining = remaining.replace(/\band\b/g, " ").trim();
    if (remaining && remaining !== "all") {
      if (!["screen", "print"].includes(remaining)) throw new Error(`Unsupported media syntax: ${query}`);
      matches &&= remaining === env.medium;
    }
    return matches;
  });
}

// Expand just the contract's shorthands. Preserve unresolved tokens as tokens;
// no claim of computed var(), font metrics, env(), calc(), or used dimensions.
function expand(prop: string, value: string, dir: Env["dir"]): [string, string][] {
  const sides = ["top", "right", "bottom", "left"];
  const box = (prefix: string, suffix = "") => {
    const v = split(value, " "); const four = [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]];
    return sides.map((side, i) => [`${prefix}${side}${suffix}`, four[i]] as [string, string]);
  };
  if (prop === "background") return [["background-color", value]];
  if (/^(?:min-|max-)?(?:inline|block)-size$/.test(prop)) return [[prop.replace("inline-size", "width").replace("block-size", "height"), value]];
  if (prop === "border" || /^border-(top|right|bottom|left)$/.test(prop)) {
    const v = split(value, " ");
    const width = v.find(x => /^(?:0|[\d.]+(?:px|rem|em)|thin|medium|thick)$/.test(x)) ?? "medium";
    const style = v.find(x => /^(?:none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/.test(x)) ?? "none";
    const color = v.filter(x => x !== width && x !== style).join(" ") || "currentColor";
    return (prop === "border" ? sides : [prop.slice(7)]).flatMap(side => [[`border-${side}-width`, width], [`border-${side}-style`, style], [`border-${side}-color`, color]] as [string, string][]);
  }
  if (/^border-(color|width|style)$/.test(prop)) return box("border-", `-${prop.slice(7)}`);
  if (prop === "padding" || prop === "margin") return box(`${prop}-`);
  if (prop === "inset") return box("");
  if (prop === "gap") { const v = split(value, " "); return [["row-gap", v[0]], ["column-gap", v[1] ?? v[0]]]; }
  const logical = prop.match(/^(inset|padding|margin)-(inline|block)(?:-(start|end))?$/);
  if (logical) {
    const [, family, axis, edge] = logical;
    const pair = axis === "inline" ? (dir === "rtl" ? ["right", "left"] : ["left", "right"]) : ["top", "bottom"];
    const prefix = family === "inset" ? "" : `${family}-`;
    const v = split(value, " ");
    return edge ? [[`${prefix}${pair[edge === "start" ? 0 : 1]}`, value]] : [[`${prefix}${pair[0]}`, v[0]], [`${prefix}${pair[1]}`, v[1] ?? v[0]]];
  }
  if (prop === "outline") {
    const v = split(value, " ");
    return [["outline-width", v[0]], ["outline-style", v[1] ?? "none"], ["outline-color", v.slice(2).join(" ") || "currentColor"]];
  }
  return [[prop, value]];
}

class Cascade {
  entries: Entry[] = [];
  layers: string[] = [];
  private matches = new WeakMap<Element, Map<string, boolean>>();
  private specificity = new Map<string, number[]>();
  private properties = new Map<string, Entry[]>();
  constructor(sheets: { file: string; text: string }[]) {
    const register = (name: string) => { if (name && !this.layers.includes(name)) this.layers.push(name); };
    const visit = (container: Container, file: string, parents: string[] = [], layer = "", conditions: Entry["conditions"] = []) => {
      for (const node of container.nodes ?? []) {
        if (node.type === "atrule") {
          if (/keyframes$|font-face|property/.test(node.name)) continue;
          if (node.name === "layer") {
            for (const name of split(node.params)) register(layer ? `${layer}.${name}` : name);
            if (node.nodes) visit(node, file, parents, layer ? `${layer}.${node.params}` : node.params, conditions);
          } else if (node.nodes) visit(node, file, parents, layer, [...conditions, { name: node.name, params: node.params }]);
        } else if (node.type === "rule") {
          const parent = parents.length === 1 ? parents[0] : `:is(${parents.join(",")})`;
          const selectors = node.selectors.map(s => !parents.length ? s : s.includes("&") ? s.replaceAll("&", parent) : `${parent} ${s}`);
          const declarations = node.nodes.filter((d): d is Declaration => d.type === "decl");
          for (const selector of selectors) if (declarations.length) this.entries.push({ selector, layer, conditions, declarations, file, order: this.entries.length });
          visit(node, file, selectors, layer, conditions);
        }
      }
    };
    for (const sheet of sheets) visit(postcss.parse(sheet.text, { from: sheet.file }), sheet.file);
    for (const dir of ["rtl", "ltr"] as const) for (const entry of this.entries) {
      const properties = new Set(entry.declarations.flatMap(d => expand(d.prop, d.value, dir).map(([p]) => p)));
      for (const property of properties) {
        const key = `${dir}:${property}`;
        if (!this.properties.has(key)) this.properties.set(key, []);
        this.properties.get(key)!.push(entry);
      }
    }
  }
  private selectorMatches(element: Element, selector: string, pseudo: string): boolean {
    const suffix = selector.match(/::[\w-]+$/)?.[0] ?? "";
    if (suffix !== pseudo || /::/.test(suffix ? selector.slice(0, -suffix.length) : selector)) return false;
    const test = (suffix ? selector.slice(0, -suffix.length) : selector).replace(/:(hover|focus-visible|focus|active)\b/g, "[data-rc2-$1]");
    const key = test; let cache = this.matches.get(element);
    if (!cache) { cache = new Map(); this.matches.set(element, cache); }
    if (!cache.has(key)) cache.set(key, element.matches(test));
    return cache.get(key)!;
  }
  resetMatching() { this.matches = new WeakMap(); }
  winner(element: Element, property: string, env: Env, pseudo = ""): Winner | undefined {
    let winner: Winner | undefined;
    const consider = (entry: Entry, decl: Declaration, index: number, inline = false) => {
      const expanded = expand(decl.prop, decl.value, env.dir).find(([prop]) => prop === property);
      if (!expanded) return;
      const important = !!decl.important;
      const layer = entry.layer ? (important ? this.layers.length - this.layers.indexOf(entry.layer) : this.layers.indexOf(entry.layer) + 1) : (important ? 0 : this.layers.length + 1);
      let specificity = this.specificity.get(entry.selector);
      if (!specificity) { const v = Specificity.calculate(entry.selector)[0].value; specificity = [v.a, v.b, v.c]; this.specificity.set(entry.selector, specificity); }
      const rank = [Number(important), Number(inline && important), layer, Number(inline), ...specificity, entry.order, index];
      if (!winner || compare(rank, winner.rank) >= 0) winner = { value: expanded[1], rank, entry };
    };
    for (const entry of this.properties.get(`${env.dir}:${property}`) ?? []) {
      if (!this.selectorMatches(element, entry.selector, pseudo)) continue;
      if (!entry.conditions.every(c => {
        if (c.name === "media") return mediaMatches(c.params, env);
        throw new Error(`Unsupported @${c.name} matches ${entry.selector}`);
      })) continue;
      for (let i = 0; i < entry.declarations.length; i++) consider(entry, entry.declarations[i], i);
    }
    if (!pseudo && element.getAttribute("style")) {
      const rule = postcss.parse(`x{${element.getAttribute("style")}}`).first!;
      if (rule.type !== "rule") throw new Error("Bad inline style fixture");
      const entry: Entry = { selector: "*", layer: "", conditions: [], declarations: [], file: "<inline>", order: this.entries.length };
      rule.nodes.forEach((d, i) => { if (d.type === "decl") consider(entry, d, i, true); });
    }
    return winner;
  }
  value(element: Element, property: string, env: Env, pseudo = ""): string | undefined { return this.winner(element, property, env, pseudo)?.value; }
  inherited(element: Element, property: string, env: Env): string | undefined {
    const value = this.value(element, property, env);
    if (value && !["inherit", "unset"].includes(value)) return value;
    if (property === "direction" && element.hasAttribute("dir")) return element.getAttribute("dir")!;
    return element.parentElement ? this.inherited(element.parentElement, property, env) : undefined;
  }
}

const prepared = new Map<string, Cascade>();
function model(lazy = false, block = approved, prefixOnly = false): Cascade {
  const key = `${lazy}:${prefixOnly}:${block}`;
  const cached = prepared.get(key); if (cached) return cached;
  const sheets = directSheets.map(file => ({ file, text: file === resolve(identityFile) ? identity.slice(0, start) + (prefixOnly ? "" : block) : source(file) }));
  const route = routeSheets.map(file => ({ file, text: source(file) }));
  sheets.splice(lazy ? sheets.length : identityIndex, 0, ...route);
  const result = new Cascade(sheets); prepared.set(key, result); return result;
}
const controlSelector = ".public-desktop-nav > button,.public-desktop-nav > a,.public-language,.public-back,.public-header-login,.public-menu-toggle,.public-mobile-menu > button,.public-mobile-menu > a";
const must = <T extends Element = HTMLElement>(root: ParentNode, selector: string) => { const el = root.querySelector<T>(selector); if (!el) throw new Error(`Missing actual DOM: ${selector}`); return el; };
const state = (cascade: Cascade, element: Element, name: "hover" | "focus-visible" | "active", on = true) => { element.toggleAttribute(`data-rc2-${name}`, on); cascade.resetMatching(); };

// Independent expected contract used by both live CSS and intentionally broken
// copies. Mutation tests must be rejected by these SAME behavioral guards.
function underlineViolations(cascade: Cascade, root: ParentNode, env: Env): string[] {
  const failures: string[] = [];
  const check = (element: Element, prop: string, expected: string, pseudo = "") => {
    const actual = cascade.value(element, prop, env, pseudo);
    if (actual !== expected) failures.push(`${element.className || element.tagName}${pseudo} ${prop}: ${actual} != ${expected}`);
  };
  for (const element of root.querySelectorAll(controlSelector)) {
    check(element, "min-width", "44px"); check(element, "min-height", "44px");
    check(element, "transform", "none");
    check(element, "content", '\"\"', "::after"); check(element, "position", "absolute", "::after");
    check(element, "pointer-events", "none", "::after"); check(element, "bottom", "5px", "::after");
  }
  const primary = root.querySelector(".public-header-login");
  if (primary) {
    for (const [prop, value] of [["height", "2px"], ["left", "10px"], ["right", "10px"], ["opacity", "1"], ["background-color", "#d64d5c"]]) check(primary, prop, value, "::after");
  }
  return failures;
}

// Keep the paint approval independent: a real layered regression must fail
// without preventing mobile, locale, native-navigation and mutation coverage.
function paintApprovalViolations(cascade: Cascade, root: ParentNode, env: Env): string[] {
  const failures: string[] = [];
  for (const element of root.querySelectorAll(controlSelector)) {
    for (const prop of ["background-color", ...["top", "right", "bottom", "left"].map(side => `border-${side}-color`)]) {
      const winner = cascade.winner(element, prop, env);
      if (winner?.value !== "transparent") failures.push(`${element.className} ${prop}: ${winner?.value}; winner layer=${winner?.entry.layer || "unlayered"}; ${winner?.entry.file}: ${winner?.entry.selector}`);
    }
  }
  return failures;
}

function fixture(dir: Env["dir"] = "ltr"): HTMLDivElement {
  document.body.className = "milon-unified-screen milon-counter-active";
  const host = document.createElement("div"); host.dataset.rc2Fixture = "";
  host.innerHTML = `<div class="counter-page milon-public milon-landing"><div class="public-shell" dir="${dir}"><header class="public-header"><div class="public-header-row"><a class="public-brand" href="/">Brand</a><nav class="public-desktop-nav"><button type="button">Features</button><a href="/about">About</a></nav><div class="public-header-actions"><span class="public-language"><select aria-label="Language"><option>English</option></select></span><a class="public-button public-header-login" href="/login"><span class="public-signin-full">تسجيل الدخول</span><span class="public-signin-short">دخول</span></a><button class="public-menu-toggle" aria-expanded="false">Menu</button></div></div><nav class="public-mobile-menu"><button>Features</button><a href="/login">Sign in</a><a class="public-button" href="/register">Try</a></nav></header><main><a class="public-button outside-action" href="/register">Body CTA</a><button class="login-submit">Submit</button><input class="login-input"></main></div></div>`;
  document.body.appendChild(host); return host;
}
function mutate(change: (root: postcss.Root) => void): string { const root = postcss.parse(approved); change(root); return root.toString(); }
function changeDecl(root: postcss.Root, predicate: (selector: string) => boolean, prop: string, value: string | null) {
  let changed = 0;
  root.walkRules(rule => { if (predicate(rule.selector)) rule.walkDecls(prop, d => { changed++; if (value === null) d.remove(); else d.value = value; }); });
  if (!changed) throw new Error(`Mutation did not touch ${prop}`);
}
const primaryAfter = (s: string) => s.endsWith(".public-header-login::after");
const ordinaryAfter = (s: string) => s.endsWith(".public-mobile-menu > a)::after");
const baseControl = (s: string) => s.endsWith(".public-mobile-menu > a)");

beforeEach(() => { for (const cascade of prepared.values()) cascade.resetMatching(); });
afterEach(() => { document.querySelectorAll("[data-rc2-fixture]").forEach(el => el.remove()); document.body.className = ""; });

describe("RC2 underline: parser and cascade calibration", () => {
  it("accounts for :where zero specificity, :is maximum, repeated classes, source order and reversed important layers", () => {
    const host = fixture(); const button = must(host, ".public-desktop-nav button");
    button.className = "x"; button.id = "calibration";
    const css = new Cascade([{ file: "<calibration>", text: `@layer early,late; button {color:normal} #calibration {color:id!important} :where(#calibration).x.x {color:where!important} :is(.x,#calibration) {color:is!important} @layer late {button {color:late!important}} @layer early {button {color:early!important}}` }]);
    expect(css.value(button, "color", environment())).toBe("early");
    const specificity = new Cascade([{ file: "<specificity>", text: ".x.x{color:repeated!important}:where(#calibration).x{color:wrong!important}:is(.x,#calibration){color:is!important}#calibration{color:later!important}" }]);
    expect(specificity.value(button, "color", environment())).toBe("later");
    const noId = new Cascade([{ file: "<where>", text: ".x.x{color:repeated!important}:where(#calibration).x{color:wrong!important}" }]);
    expect(noId.value(button, "color", environment())).toBe("repeated");
  });
  it("evaluates both media limits inclusively, print exclusion, nested preferences and horizontal logical insets", () => {
    expect(mediaMatches("screen and (max-width:359px)", environment({ width: 359 }))).toBe(true);
    expect(mediaMatches("screen and (max-width:359px)", environment({ width: 360 }))).toBe(false);
    expect(mediaMatches("(min-width:768px)", environment({ width: 768 }))).toBe(true);
    expect(mediaMatches("screen", environment({ medium: "print" }))).toBe(false);
    expect(expand("inset-inline", "7px 11px", "rtl")).toEqual([["right", "7px"], ["left", "11px"]]);
    expect(expand("inset-inline", "7px 11px", "ltr")).toEqual([["left", "7px"], ["right", "11px"]]);
    expect(() => mediaMatches("(unknown-preference:yes)", environment())).toThrow("Unsupported");
  });
});

describe("RC2 underline: real header DOM and inherited CSS", () => {
  const ui = publicHarness();
  beforeEach(() => { document.body.className = "milon-unified-screen milon-counter-active"; });
  async function mount(locale: "ar" | "en" | "ckb", page: "landing" | "login" = "landing") {
    if (locale === "ckb") await loadSorani();
    localStorage.setItem("milon-public-language", locale);
    await ui.render(createElement(PublicLocaleProvider, null, createElement(PublicShell, { page, className: `milon-${page}`, children: createElement(PublicHeader, { mode: page === "landing" ? "marketing" : "auth" }) })));
    return must(ui.container, ".public-shell");
  }
  it.each(["ar", "en", "ckb"] as const)("matches approved controls in actual %s markup, inherits direction, and keeps native focus/navigation", async locale => {
    const shell = await mount(locale); const env = environment({ dir: locale === "en" ? "ltr" : "rtl" }); const css = model();
    expect(shell.getAttribute("dir")).toBe(env.dir);
    const signIn = must<HTMLAnchorElement>(shell, "a.public-header-login");
    expect(css.inherited(signIn, "direction", env)).toBe(env.dir);
    expect(signIn.getAttribute("href")).toBe("/login");
    expect(signIn.getAttribute("aria-label")).toBeTruthy();
    expect(underlineViolations(css, shell, env)).toEqual([]);
    const label = signIn.querySelector("span");
    if (label) expect(css.inherited(label, "color", env)).toBe(css.value(signIn, "color", env));
    const select = must<HTMLSelectElement>(shell, ".public-language select");
    expect(select.value).toBe(locale); expect(select.dir).toBe(env.dir);
    await act(async () => select.focus());
    expect(document.activeElement).toBe(select);
    expect(must<HTMLElement>(shell, ".public-language").style.outline).toContain("2px");
    const toggle = must<HTMLButtonElement>(shell, ".public-menu-toggle");
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    css.resetMatching();
    const menu = must(shell, "#landing-mobile-menu");
    expect(menu.querySelectorAll("a,button")).toHaveLength(4);
    expect(css.value(toggle, "opacity", env, "::after")).toBe("1");
    expect(css.value(toggle, "background-color", env, "::after")).toBe("#e36b77");
    for (const item of menu.querySelectorAll("a,button")) {
      expect(css.value(item, "min-height", env)).toBe("44px");
      expect(css.value(item, "pointer-events", env, "::after")).toBe("none");
      expect(css.value(item, "opacity", env, "::after")).toBe("0");
    }
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(document.activeElement).toBe(toggle); expect(shell.querySelector("#landing-mobile-menu")).toBeNull();
    await act(async () => signIn.click()); expect(ui.route.history?.at(-1)).toBe("/login");
  });
  it.each(["rtl", "ltr"] as const)("keeps underline and inherited mobile geometry in %s at compact-label, rail and navigation boundaries", async dir => {
    const shell = await mount(dir === "rtl" ? "ar" : "en");
    const signIn = must(shell, ".public-header-login"), brand = must(shell, ".public-brand"), row = must(shell, ".public-header-row");
    for (const width of [280, 320, 359, 360, 389, 390, 650, 651, 767, 768, 1440]) {
      const env = environment({ width, dir });
      for (const lazy of [false, true]) {
        const css = model(lazy), old = model(lazy, approved, true);
        expect(underlineViolations(css, shell, env), `${dir}/${width}/lazy=${lazy}`).toEqual([]);
        expect(css.value(row, "flex-direction", env)).toBe("row");
        expect(css.value(row, "max-width", env)).toBe("1160px");
        expect(css.value(brand, "width", env)).toBe(width <= 650 ? "105px" : "148px");
        expect(css.value(signIn, "display", env)).toBe("inline-flex");
        expect(css.value(must(shell, ".public-menu-toggle"), "display", env)).toBe(width <= 767 ? "flex" : "none");
        expect(css.value(must(shell, ".public-desktop-nav"), "display", env)).toBe(width <= 767 ? "none" : "flex");
        // The approved block is paint-only: compare inherited geometry, not
        // getBoundingClientRect() zeros or a fabricated text-width estimate.
        for (const element of [signIn, brand, row, must(shell, ".public-header-actions")]) for (const prop of ["padding-left", "padding-right", "padding-top", "padding-bottom", "margin-left", "margin-right", "column-gap", "row-gap", "font-size", "font-weight", "line-height", "flex-wrap", "flex-direction", "order", "border-top-width", "border-top-style"]) {
          expect(css.value(element, prop, env), `${width} ${element.className} ${prop}`).toBe(old.value(element, prop, env));
        }
        if (dir === "rtl") {
          const full = must(signIn, ".public-signin-full"), short = must(signIn, ".public-signin-short");
          expect(css.value(full, "display", env) ?? "inline").toBe(width <= 359 ? "none" : "inline");
          expect(css.value(short, "display", env)).toBe(width <= 359 ? "inline" : "none");
          expect(full.hasAttribute("hidden") || short.hasAttribute("hidden")).toBe(false);
        }
      }
    }
  }, 30_000);
  it.each(["ar", "en"] as const)("inherits auth back-link geometry without marketing underline in %s", async locale => {
    const shell = await mount(locale, "login"); const css = model();
    for (const width of [320, 359, 390, 768, 1440]) {
      const env = environment({ width, dir: locale === "ar" ? "rtl" : "ltr" });
      expect(underlineViolations(css, shell, env)).toEqual([]);
      const back = must<HTMLAnchorElement>(shell, ".public-back");
      expect(back.getAttribute("href")).toBe("/");
      expect(css.value(back, "opacity", env, "::after")).toBe("0");
      expect(css.value(back, "min-width", env)).toBe("44px");
      expect(css.value(must(shell, ".public-header-row"), "flex-direction", env)).toBe("row");
      expect(shell.querySelector(".public-header-login,.public-menu-toggle")).toBeNull();
    }
  });
});

describe("RC2 underline: effective cascade, states, exclusions and negative controls", () => {
  it.each(["rtl", "ltr"] as const)("requires approved transparent controls against the FULL real cascade in %s", dir => {
    const host = fixture(dir);
    const violations = new Set<string>();
    for (const width of [320, 359, 390, 768, 1440]) for (const lazy of [false, true]) {
      for (const failure of paintApprovalViolations(model(lazy), host, environment({ dir, width }))) violations.add(failure);
    }
    expect([...violations], `${dir}: widths 320/359/390/768/1440, eager and lazy route CSS`).toEqual([]);
  });
  it("requires primary CTA paint to beat the actual inherited important palette", () => {
    const host = fixture(); const css = model(), old = model(false, approved, true), env = environment();
    const primary = must(host, ".public-header-login"), nav = must(host, ".public-desktop-nav button");
    expect(old.value(primary, "background-color", env)).not.toBe("transparent");
    expect.soft(css.value(primary, "background-color", env)).toBe("transparent");
    expect(css.value(primary, "border-top-width", env)).toBe(old.value(primary, "border-top-width", env));
    expect.soft(css.value(primary, "border-top-color", env)).toBe("transparent");
    expect.soft(css.value(primary, "color", env)).toBe("#f6f1ee");
    // Layered !important intentionally outranks ANY unlayered specificity.
    expect(css.value(nav, "color", env)).toBe("#ebebee");
    expect(css.winner(nav, "color", env)?.entry.layer).toBe("purePublic");
    expect(css.value(primary, "background-color", env, "::after")).toBe("#d64d5c");
    const body = must(host, ".outside-action");
    expect(css.value(body, "background-color", env)).toBe(old.value(body, "background-color", env));
    expect(css.value(body, "background-color", env)).not.toBe("transparent");
  });
  it.each(["rtl", "ltr"] as const)("exercises hover, focus-visible, current and expanded states with reduced motion/forced colors in %s", dir => {
    const host = fixture(dir), css = model(), env = environment({ dir });
    const nav = must(host, ".public-desktop-nav button"), primary = must(host, ".public-header-login");
    expect(css.value(nav, "opacity", env, "::after")).toBe("0");
    for (const attribute of ["data-rc2-hover", "data-rc2-focus-visible", "aria-current", "aria-expanded"]) {
      nav.setAttribute(attribute, attribute === "aria-current" ? "page" : attribute === "aria-expanded" ? "true" : ""); css.resetMatching();
      expect(css.value(nav, "opacity", env, "::after")).toBe("1");
      expect(css.value(nav, "background-color", env, "::after")).toBe("#e36b77");
      expect(css.value(nav, "background-color", env)).toBe("transparent");
      expect(css.value(nav, "transform", env)).toBe("none");
      nav.removeAttribute(attribute); css.resetMatching();
      expect(css.value(nav, "opacity", env, "::after")).toBe("0");
    }
    state(css, primary, "hover");
    expect(css.value(primary, "background-color", env, "::after")).toBe("#e36b77");
    expect(css.value(primary, "height", env, "::after")).toBe("2px");
    state(css, primary, "hover", false); state(css, nav, "focus-visible");
    expect(css.value(nav, "outline-width", env)).toBe("2px");
    expect(css.value(nav, "transition", env, "::after")).toContain("140ms");
    for (const element of host.querySelectorAll(controlSelector)) for (const pseudo of ["", "::after"]) {
      expect(css.value(element, "transition", { ...env, reduced: true }, pseudo)).toBe("none");
      expect(css.value(element, "animation", { ...env, reduced: true }, pseudo)).toBe("none");
    }
  });
  it.each(["rtl", "ltr"] as const)("requires approved keyboard focus and forced-color focus against real layers in %s", dir => {
    const host = fixture(dir), css = model(), nav = must(host, ".public-desktop-nav button"), env = environment({ dir });
    state(css, nav, "focus-visible");
    expect.soft(css.value(nav, "outline-color", env)).toBe("#f18c95");
    expect.soft(css.value(nav, "outline-offset", env)).toBe("2px");
    expect.soft(css.value(nav, "outline-color", { ...env, forced: true })).toBe("Highlight");
  });
  it("never matches the approved block on body CTA, brand, form, secondary/register route, workspace or print", () => {
    const host = fixture(), block = new Cascade([{ file: "<approved>", text: approved }]), env = environment();
    for (const selector of [".public-brand", ".outside-action", ".login-submit", ".login-input", ".public-language select", ".public-signin-full"]) {
      expect(block.value(must(host, selector), "position", env), selector).toBeUndefined();
      expect(block.value(must(host, selector), "content", env, "::after"), selector).toBeUndefined();
    }
    const primary = must(host, ".public-header-login");
    expect(block.value(primary, "content", { ...env, medium: "print" }, "::after")).toBeUndefined();
    const page = must(host, ".counter-page");
    for (const route of ["milon-register", "milon-about", "milon-blog"]) {
      page.className = `counter-page milon-public ${route}`; block.resetMatching();
      expect(block.value(primary, "content", env, "::after"), route).toBeUndefined();
    }
    page.className = "counter-page milon-public milon-landing";
    document.body.className = "milon-unified-screen milon-workspace-active"; block.resetMatching();
    expect(block.value(primary, "content", env, "::after")).toBeUndefined();
  });
  const regressions: [string, (root: postcss.Root) => void][] = [
    ["lost primary underline", root => changeDecl(root, primaryAfter, "opacity", "0")],
    ["wrong primary satin color", root => changeDecl(root, primaryAfter, "background", "#000")],
    ["zero underline thickness", root => changeDecl(root, primaryAfter, "block-size", "0")],
    ["physical one-sided inset", root => { root.walkRules(r => { if (primaryAfter(r.selector)) r.append({ prop: "left", value: "0px", important: true }); }); }],
    ["interactive pseudo covering native link", root => changeDecl(root, ordinaryAfter, "pointer-events", "auto")],
    ["shrunken touch target", root => changeDecl(root, baseControl, "min-inline-size", "20px")],
    ["removed important primary paint", root => { root.walkRules(r => { if (primaryAfter(r.selector)) r.walkDecls("background", d => { d.important = false; }); }); }],
    ["broken header selector", root => root.walkRules(r => { r.selector = r.selector.replaceAll(".public-header.public-header.public-header.public-header", ".rc2-nonexistent-header"); })],
  ];
  it.each(regressions)("rejects a synthetic CSS regression: %s", (_name, change) => {
    const host = fixture();
    expect(underlineViolations(model(), host, environment())).toEqual([]);
    const broken = model(false, mutate(change));
    for (const dir of ["rtl", "ltr"] as const) expect(underlineViolations(broken, host, environment({ dir }))).not.toEqual([]);
  });
  it("rejects missing state feedback and a reduced-motion pseudo transition regression", () => {
    const host = fixture(), nav = must(host, ".public-desktop-nav button"), env = environment();
    const feedback = new Cascade([{ file: "<feedback-fixture>", text: approved }]);
    const noStateFeedback = new Cascade([{ file: "<missing-state>", text: mutate(root => root.walkRules(rule => { if (rule.selector.endsWith('[aria-expanded="true"])::after')) rule.remove(); })) }]);
    const forced = new Cascade([{ file: "<forced-colors-fixture>", text: approved }]);
    const noForced = new Cascade([{ file: "<missing-forced>", text: mutate(root => root.walkAtRules("media", at => { if (at.params === "(forced-colors: active)") at.remove(); })) }]);
    state(feedback, nav, "focus-visible");
    expect(feedback.value(nav, "opacity", env, "::after")).toBe("1");
    expect(noStateFeedback.value(nav, "opacity", env, "::after")).not.toBe("1");
    expect(forced.value(nav, "outline-color", { ...env, forced: true })).toBe("Highlight");
    expect(noForced.value(nav, "outline-color", { ...env, forced: true })).not.toBe("Highlight");
    const badMotion = model(false, mutate(root => root.walkAtRules("media", at => {
      if (at.params === "(prefers-reduced-motion: reduce)") at.walkDecls("transition", decl => { decl.value = "opacity 1s"; });
    })));
    expect(model().value(nav, "transition", { ...env, reduced: true }, "::after")).toBe("none");
    expect(badMotion.value(nav, "transition", { ...env, reduced: true }, "::after")).not.toBe("none");
  });
  it("detects both an accidentally visible ordinary underline and a mobile-only geometry change", () => {
    const host = fixture(), env = environment({ width: 320 }); const nav = must(host, ".public-desktop-nav button");
    const brokenOpacity = model(false, mutate(root => changeDecl(root, ordinaryAfter, "opacity", "1")));
    expect(model().value(nav, "opacity", env, "::after")).toBe("0");
    expect(brokenOpacity.value(nav, "opacity", env, "::after")).not.toBe("0");
    const brokenGeometry = model(false, `${approved}\n@media screen and (max-width:359px){html body.milon-unified-screen.milon-counter-active .counter-page.milon-public.milon-landing .public-header.public-header.public-header.public-header .public-header-login{padding-inline:99px!important}}`);
    const primary = must(host, ".public-header-login");
    for (const dir of ["rtl", "ltr"] as const) for (const prop of ["padding-left", "padding-right"]) {
      expect(brokenGeometry.value(primary, prop, { ...env, dir })).not.toBe(model().value(primary, prop, { ...env, dir }));
      expect(brokenGeometry.value(primary, prop, { ...env, dir, width: 360 })).toBe(model().value(primary, prop, { ...env, dir, width: 360 }));
    }
  });
  it("negative controls catch widened header scope and leaked screen-only paint into print", () => {
    const host = fixture(), env = environment(); const outside = must(host, ".outside-action");
    const broad = new Cascade([{ file: "<widened>", text: approved.replaceAll(".public-header.public-header.public-header.public-header", ".public-shell") }]);
    // A lookalike action outside the header must remain outside the contract.
    outside.classList.add("public-header-login");
    const good = new Cascade([{ file: "<approved>", text: approved }]);
    expect(good.value(outside, "content", env, "::after")).toBeUndefined();
    expect(broad.value(outside, "content", env, "::after")).toBe('\"\"');
    const printLeak = new Cascade([{ file: "<print-leak>", text: mutate(root => { root.walkAtRules("media", at => { if (at.params === "screen") at.replaceWith(...at.nodes!); }); }) }]);
    expect(good.value(must(host, ".public-header-login"), "content", { ...env, medium: "print" }, "::after")).toBeUndefined();
    expect(printLeak.value(must(host, ".public-header-login"), "content", { ...env, medium: "print" }, "::after")).toBe('\"\"');
  });
});
