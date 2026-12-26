import { execFileSync } from "node:child_process";
import { containsCode } from "./fixtures/sourceSyntaxContains";
import { nodes, parse, ts } from "./fixtures/css/sourceBehavior";
/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import postcss, { type Container, type Declaration } from "postcss";
import { afterEach, describe, expect, it } from "vitest";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const source = (path: string) =>
  readFileSync(resolve(process.cwd(), path), "utf8");
const css = source("client/src/styles/torino-controls.css");

// jsdom does not implement native CSS layers, media layout or pseudo painting.
// Expand native nesting with PostCSS and test selector matching on DOM fixtures.
// The paint resolver below models only the priority needed by this contract:
// layered !important beats unlayered !important, then later matching declarations.
// It is not a browser-computed-style or screenshot assertion.
function selectors(value: string): string[] {
  const result: string[] = [];
  let depth = 0,
    quote = "",
    start = 0;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (quote) {
      if (char === quote && value[i - 1] !== "\\") quote = "";
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "(" || char === "[") depth++;
    if (char === ")" || char === "]") depth--;
    if (char === "," && depth === 0) {
      result.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  result.push(value.slice(start).trim());
  return result;
}
type PaintRule = {
  selector: string;
  layer: string;
  media: string[];
  declarations: Declaration[];
};
function rules(text: string): PaintRule[] {
  const result: PaintRule[] = [];
  function visit(
    container: Container,
    parents: string[] = [],
    layer = "",
    media: string[] = [],
  ) {
    for (const node of container.nodes ?? []) {
      if (node.type === "atrule") {
        visit(
          node,
          parents,
          node.name === "layer" ? node.params : layer,
          node.name === "media" ? [...media, node.params] : media,
        );
      } else if (node.type === "rule") {
        const children = selectors(node.selector);
        const resolved = parents.length
          ? parents.flatMap((parent) =>
              children.map((child) =>
                child.includes("&")
                  ? child.replaceAll("&", parent)
                  : `${parent} ${child}`,
              ),
            )
          : children;
        const declarations = node.nodes.filter(
          (child): child is Declaration => child.type === "decl",
        );
        for (const selector of resolved)
          result.push({ selector, layer, media, declarations });
        visit(node, resolved, layer, media);
      }
    }
  }
  visit(postcss.parse(text));
  return result;
}
const torinoRules = rules(css);
const identity = source("client/src/styles/milon-identity.css");
const oldActiveVocabulary = identity.slice(
  identity.indexOf("  /* 05 — one active vocabulary"),
  identity.indexOf("  /* 06 — primary action"),
);
const oldRules = rules(`@media screen { ${oldActiveVocabulary} }`);
const legacy = rules(
  [
    "client/src/styles/pearl-08-debts.css",
    "client/src/styles/reports-hub.css",
    "client/src/styles/pearl-09-statements.css",
  ]
    .map(source)
    .join("\n"),
);
const rootClass =
  "milon-unified-screen milon-counter-active milon-workspace-active";
function fixture(markup: string, dark = false, dir = "rtl") {
  document.documentElement.className = dark ? "dark" : "";
  document.documentElement.dir = dir;
  document.body.className = rootClass;
  document.body.innerHTML = markup;
  return document.body;
}
function matching(element: Element, pseudo = "", candidates = torinoRules) {
  return candidates.filter((rule) => {
    if (
      rule.media.some((media) =>
        /prefers-reduced-motion|forced-colors|max-width|print/.test(media),
      )
    )
      return false;
    const suffix = rule.selector.match(/::(?:before|after)$/)?.[0] ?? "";
    if (suffix !== pseudo) return false;
    return element.matches(
      suffix ? rule.selector.slice(0, -suffix.length) : rule.selector,
    );
  });
}
function paint(
  element: Element,
  property: string,
  pseudo = "",
  candidates = [...oldRules, ...torinoRules, ...legacy],
) {
  let value: string | undefined;
  let rank = -1;
  for (const rule of matching(element, pseudo, candidates)) {
    for (const declaration of rule.declarations) {
      if (declaration.prop !== property) continue;
      const priority = declaration.important
        ? rule.layer
          ? 3
          : 2
        : rule.layer
          ? 0
          : 1;
      if (priority >= rank) {
        rank = priority;
        value = declaration.value;
      }
    }
  }
  return value;
}
function controlRules(element: Element) {
  return matching(element).filter((rule) =>
    rule.declarations.some((decl) => decl.prop === "min-block-size"),
  );
}
afterEach(() => {
  document.body.innerHTML = "";
  document.body.className = "";
  document.documentElement.className = "";
});

const families = [
  [
    '<div class="pearl-08-tabs"><button aria-pressed="true">All</button></div>',
    "button",
  ],
  [
    '<div data-slot="tabs-list"><button data-slot="tabs-trigger" data-state="active">Returns</button></div>',
    "button",
  ],
  [
    '<div class="pearl-inventory-type-tabs"><button aria-pressed="true">Phones</button></div>',
    "button",
  ],
  [
    '<div class="pearl-sales-register-switch"><button class="pearl-sales-register-tab" aria-pressed="true">Archive</button></div>',
    "button",
  ],
  [
    '<div class="pearl-09-section-nav"><button aria-pressed="true">Overview</button></div>',
    "button",
  ],
  [
    '<div class="reports-hub-tabs"><button class="reports-hub-tab" aria-pressed="true">Stock</button></div>',
    "button",
  ],
  [
    '<div class="reports-hub-periods"><button class="reports-hub-period" aria-pressed="true">Today</button></div>',
    "button",
  ],
  [
    '<div class="reports-hub-types"><button class="reports-hub-period" aria-pressed="true">Phones</button></div>',
    "button",
  ],
  [
    '<nav class="hr-workspace-navigation"><a href="/hr?tab=people" class="hr-workspace-navigation-link" aria-current="page">People</a></nav>',
    "a",
  ],
  [
    '<div class="xm-torino-control-group"><button aria-pressed="true">Accessories</button></div>',
    "button",
  ],
] as const;

describe("Torino shared in-app control contract", () => {
  it("has real source consumers across operational families, not a preview-only surface", () => {
    const original = execFileSync("git", ["show", "559a5349efe9136f6c028d8be1feea69fe5b33b9:client/src/pages/Maintenance.tsx"], { encoding: "utf8" });
    expect(original).toContain("xm-torino-control-group");
    const page = source("client/src/pages/Maintenance.tsx");
    expect(containsCode(page, 'import { V6GMaintenanceAdvanced } from "./v6GMaintenanceAdvanced"')).toBe(true);
    expect(nodes(parse(page), ts.isJsxSelfClosingElement).filter(node => node.tagName.getText() === "V6GMaintenanceAdvanced")).toHaveLength(1);
    expect(containsCode(page, '<V6GMaintenanceAdvanced {...{ text, loading, advanced, toggleAdvanced }} closeAdvanced={() => setAdvanced(null)} />')).toBe(true);
    const consumers: Record<string, string[]> = {
      "client/src/pages/Debts.tsx": ["pearl-08-tabs", "aria-pressed={active}"],
      "client/src/pages/Installments.tsx": [
        "pearl-08-tabs",
        "aria-pressed={statusFilter === s.value}",
      ],
      "client/src/pages/Inventory.tsx": [
        "pearl-inventory-type-tabs",
        "aria-pressed={typeFilter === key}",
      ],
      "client/src/pages/Home.tsx": [
        "pearl-sales-register-switch",
        "pearl-sales-register-tab",
      ],
      "client/src/pages/Accounting.tsx": [
        "pearl-09-section-nav",
        "aria-pressed={activeTab === tab.id}",
      ],
      "client/src/pages/Reports.tsx": [
        "reports-hub-tabs",
        "reports-hub-periods",
        "reports-hub-types",
      ],
      "client/src/pages/HRManagement.tsx": [
        "hr-workspace-navigation",
        "hr-workspace-navigation-link",
      ],
      "client/src/pages/AccountStatements.tsx": ["<TabsList", "<TabsTrigger"],
      "client/src/pages/Returns.tsx": ["<TabsList", "<TabsTrigger"],
      "client/src/pages/Warranties.tsx": ["<TabsList", "<TabsTrigger"],
      "client/src/pages/Maintenance.tsx": [
        "<TabsList",
      ],
      "client/src/pages/v6GMaintenanceAdvanced.tsx": ["xm-torino-control-group"],
      "client/src/pages/Accessories.tsx": [
        "xm-torino-control-group",
        "aria-pressed={selectedCategory",
      ],
      "client/src/pages/Journal.tsx": [
        "xm-torino-control-group",
        "aria-pressed={period === option.id}",
      ],
      "client/src/pages/Loyalty.tsx": [
        "xm-torino-control-group",
        "aria-pressed={activeTab === tab.id}",
      ],
      "client/src/pages/ExternalMaintenanceTab.tsx": [
        "xm-torino-control-group",
        "aria-pressed={statusFilter === value}",
      ],
      "client/src/components/maintenance/MaintenanceEnterprisePanel.tsx": [
        "<TabsList",
        "<TabsTrigger",
      ],
    };
    for (const [path, tokens] of Object.entries(consumers)) {
      const text = source(path);
      for (const token of tokens)
        expect(text, `${path}: ${token}`).toContain(token);
    }
    expect(source("client/src/components/ui/tabs.tsx")).toContain(
      'data-slot="tabs-list"',
    );
    expect(source("client/src/components/ui/tabs.tsx")).toContain(
      'data-slot="tabs-trigger"',
    );
  });

  it.each(families)(
    "matches a verified public component family: %s",
    (markup, selector) => {
      const button = fixture(markup).querySelector(selector)!;
      expect(controlRules(button)).toHaveLength(1);
      expect(paint(button, "background")).toBe(
        "var(--xm-torino-control-active)",
      );
      expect(paint(button, "color")).toBe("var(--xm-torino-control-on-active)");
      expect(paint(button, "box-shadow")).toBe("none");
      expect(paint(button, "border-color")).toBe(
        "var(--xm-torino-control-active-line)",
      );
      expect(paint(button, "content", "::before")).toBe('""');
      expect(paint(button, "inline-size", "::before")).toBe("3px");
      expect(paint(button, "inset-inline-start", "::before")).toBe("0");
      expect(paint(button, "transform", "::before")).toBe(
        "translateX(var(--xm-torino-edge-x, 0px))",
      );
      expect(paint(button, "content", "::after")).toBe("none");
    },
  );

  it.each(["rtl", "ltr"])(
    "retains stationary logical-edge feedback in %s without a motion installer",
    (dir) => {
      const button = fixture(
        '<div class="pearl-08-tabs"><button aria-pressed="false">All</button></div>',
        true,
        dir,
      ).querySelector("button")!;
      expect(paint(button, "content", "::before")).toBe("none");
      button.setAttribute("aria-pressed", "true");
      expect(paint(button, "content", "::before")).toBe('""');
      expect(paint(button, "transition-property")).toBe("opacity");
      expect(paint(button, "transition-delay")).toBe("0ms");
      expect(paint(button, "min-block-size")).toBe("44px");
      expect(paint(button.parentElement!, "flex-wrap")).toBe("wrap");
      expect(paint(button.parentElement!, "height")).toBe("auto");
    },
  );

  it("overrides the actual legacy red underline and lazy route paint through a bounded important layer", () => {
    const button = fixture(families[0][0]).querySelector("button")!;
    expect(paint(button, "box-shadow", "", oldRules)).toContain("inset 0 -2px");
    expect(paint(button, "box-shadow")).toBe("none");
    expect(paint(button, "background")).toBe("var(--xm-torino-control-active)");
    expect(css).toContain("@layer xm-torino-controls");
    const adversarial = rules(
      'button[aria-pressed="true"]::after { content:"" !important; background:red !important; box-shadow:inset 0 -2px red !important; }',
    );
    expect(
      paint(button, "content", "::after", [...torinoRules, ...adversarial]),
    ).toBe("none");
    expect(
      paint(button, "background", "::after", [...torinoRules, ...adversarial]),
    ).toBe("none");
  });

  it("keeps graphite and ivory scoped to controls without changing existing theme/font authorities", () => {
    fixture("", true);
    expect(paint(document.body, "--xm-torino-control-surface")).toBe("#292a2d");
    expect(paint(document.body, "--xm-torino-control-active")).toBe("#f1ece2");
    expect(paint(document.body, "--xm-torino-control-on-active")).toBe(
      "#292a2d",
    );
    document.documentElement.className = "";
    expect(paint(document.body, "--xm-torino-control-active")).toBe("#303134");
    expect(paint(document.body, "--xm-torino-control-on-active")).toBe(
      "#f4f0e8",
    );
    expect(css).toMatch(
      /var\(\s*--v3-system-font,\s*var\(\s*--milon-type-sans,\s*"Milon Cairo"/,
    );
    expect(identity).toContain(
      'url("/milon-brand/media/fe356932d23e9a9a74f667a0.woff2")',
    );
    expect(css).not.toMatch(
      /@font-face|@import|url\(|color-scheme:|--(?:milon|v3-system|counter)-(?:danger|success|warning|font|ground|action)\s*:/,
    );
  });

  it.each([
    ".milon-pos",
    ".milon-pos-dialog",
    ".pearl-cash-dialog",
    ".pearl-cash-count",
    ".pearl-09-financial-dialog",
    ".xm-statement-overlay",
    ".milon-public",
    ".public-shell",
    ".milon-login",
    '[data-slot="calendar"]',
    '[data-torino-controls="preserve"]',
    "[data-print-document]",
    ".print-document",
    ".receipt-print",
  ])(
    "excludes protected descendants even when they reuse a shared family: %s",
    (ancestor) => {
      const root = fixture(families[0][0]);
      const wrapper = document.createElement("section");
      if (ancestor.startsWith(".")) wrapper.className = ancestor.slice(1);
      else {
        const [_, key, value] = ancestor.match(
          /^\[([^=\]]+)(?:="([^"]+)")?\]$/,
        )!;
        wrapper.setAttribute(key, value ?? "");
      }
      wrapper.append(root.firstElementChild!);
      root.append(wrapper);
      expect(controlRules(root.querySelector("button")!)).toHaveLength(0);
    },
  );

  it("excludes arbitrary buttons, danger actions, diagnostic steps, semantic badges and public body scopes", () => {
    const root = fixture(
      '<button aria-pressed="true">Not a filter</button><div class="pearl-08-tabs"><button data-variant="destructive" aria-pressed="true">Delete</button><button class="text-red-600" aria-pressed="true">Void</button><button class="iconfont" aria-pressed="true">Icon</button><span class="counter-status">Overdue</span></div><div data-slot="tabs-list"><button data-slot="tabs-trigger" data-step="decision" data-state="active">Workflow step</button></div><div data-slot="tabs-list" data-orientation="vertical"><button data-slot="tabs-trigger" data-state="active">Vertical tab</button></div>',
    );
    for (const button of root.querySelectorAll("button"))
      expect(controlRules(button)).toHaveLength(0);
    expect(matching(root.querySelector(".counter-status")!)).toHaveLength(0);
    document.body.className = "milon-unified-screen milon-counter-active";
    document.body.innerHTML = families[0][0];
    expect(controlRules(document.body.querySelector("button")!)).toHaveLength(
      0,
    );
    const declarations = torinoRules
      .flatMap((rule) => rule.declarations)
      .map((decl) => decl.toString())
      .join("\n");
    expect(declarations).not.toMatch(
      /outline\s*:\s*none|transition(?:-property)?\s*:\s*(?:all|transform|height|width)|animation\s*:|pointer-events\s*:\s*none\s*!important/,
    );
  });

  it("meets normal-text contrast in both themes and a visible selected-edge contrast", () => {
    function luminance(hex: string) {
      const channels = hex
        .slice(1)
        .match(/../g)!
        .map((value) => parseInt(value, 16) / 255)
        .map((value) =>
          value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
        );
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    }
    function contrast(a: string, b: string) {
      const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (values[0] + 0.05) / (values[1] + 0.05);
    }
    for (const dark of [false, true]) {
      fixture("", dark);
      const token = (name: string) =>
        paint(document.body, `--xm-torino-control-${name}`)!;
      expect(contrast(token("ink"), token("surface"))).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrast(token("ink"), token("hover"))).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(
        contrast(token("on-active"), token("active")),
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrast(token("edge"), token("active"))).toBeGreaterThanOrEqual(
        3,
      );
    }
  });

  it("is entirely screen-only and supplies reduced-motion and forced-colors fallbacks", () => {
    const parsed = postcss.parse(css);
    expect(parsed.nodes.filter((node) => node.type !== "comment")).toHaveLength(
      1,
    );
    expect(
      parsed.nodes
        .find((node) => node.type === "atrule" && node.name === "media")
        ?.toString(),
    ).toContain("@media screen");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("transition-duration: 0ms !important");
    expect(css).toContain("@media (forced-colors: active)");
    expect(css).toContain("background: Highlight !important");
    expect(css).not.toMatch(
      /@media\s+print|@keyframes|setTimeout|requestAnimationFrame/,
    );
  });

  it("preserves real Radix focus, keyboard and immediate native selection without timers or motion code", async () => {
    fixture("");
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const actFlag = globalThis as typeof globalThis & {
      IS_REACT_ACT_ENVIRONMENT: boolean;
    };
    const previous = actFlag.IS_REACT_ACT_ENVIRONMENT;
    actFlag.IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () =>
        root.render(
          createElement(
            Tabs,
            { defaultValue: "first", dir: "ltr" },
            createElement(
              TabsList,
              { "aria-label": "Actual shared tabs" },
              createElement(TabsTrigger, { value: "first" }, "First"),
              createElement(TabsTrigger, { value: "second" }, "Second"),
            ),
            createElement(TabsContent, { value: "first" }, "First result"),
            createElement(TabsContent, { value: "second" }, "Second result"),
          ),
        ),
      );
      const triggers = container.querySelectorAll<HTMLButtonElement>(
        '[data-slot="tabs-trigger"]',
      );
      expect(triggers[0].getAttribute("data-state")).toBe("active");
      await act(async () => {
        triggers[1].focus();
      });
      expect(document.activeElement).toBe(triggers[1]);
      expect(triggers[1].getAttribute("data-state")).toBe("active");
      expect(
        container.querySelector(
          '[data-slot="tabs-content"][data-state="active"]',
        )?.textContent,
      ).toBe("Second result");
      await act(async () => {
        triggers[0].dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
      expect(triggers[0].getAttribute("data-state")).toBe("active");
      expect(
        container.querySelector(
          '[data-slot="tabs-content"][data-state="active"]',
        )?.textContent,
      ).toBe("First result");
    } finally {
      await act(async () => root.unmount());
      actFlag.IS_REACT_ACT_ENVIRONMENT = previous;
    }
  });
});
