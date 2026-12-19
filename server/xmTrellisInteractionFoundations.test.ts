import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import postcss, { type Rule, type Declaration } from "postcss";
import { JSDOM } from "jsdom";

const source = (path: string) =>
  readFileSync(resolve(process.cwd(), path), "utf8");
const css = source("client/src/styles/xm-trellis-interactions.css");
const ast = postcss.parse(css);
const declarations: Declaration[] = [];
ast.walkDecls(declaration => {
  declarations.push(declaration);
});
const rules: Rule[] = [];
ast.walkRules(rule => {
  rules.push(rule);
});

function ancestors(node: Declaration | Rule) {
  const parents = [];
  for (let parent = node.parent; parent; parent = parent.parent)
    parents.push(parent);
  return parents;
}
function selector(rule: Rule): string {
  const parentRule = ancestors(rule).find(parent => parent.type === "rule") as
    Rule | undefined;
  return parentRule
    ? rule.selector.replaceAll("&", selector(parentRule))
    : rule.selector;
}
function matching(element: Element, property: string) {
  return declarations
    .filter(
      declaration =>
        declaration.prop === property && declaration.parent?.type === "rule"
    )
    .filter(declaration => {
      const rule = declaration.parent as Rule;
      if (
        ancestors(rule).some(
          parent =>
            parent.type === "atrule" && parent.name.endsWith("keyframes")
        )
      )
        return false;
      // JSDOM has no keyboard modality; substitute an explicit fixture marker,
      // retaining the actual complete selector including exclusions and nesting.
      return element.matches(
        selector(rule).replaceAll(":focus-visible", "[data-test-focus]")
      );
    });
}
function fixture(markup: string) {
  return new JSDOM(`<html><body>${markup}</body></html>`).window.document;
}

const popupSlots = [
  "dialog-content",
  "dialog-overlay",
  "alert-dialog-content",
  "alert-dialog-overlay",
  "popover-content",
  "hover-card-content",
  "select-content",
  "dropdown-menu-content",
  "dropdown-menu-sub-content",
  "context-menu-content",
  "context-menu-sub-content",
  "menubar-content",
  "menubar-sub-content",
];

describe("TRELLIS universal import and screen boundaries", () => {
  it("is imported exactly once after the current identity/brand at the eager bootstrap", () => {
    const main = source("client/src/main.tsx");
    expect(
      main.match(/import "\.\/styles\/xm-trellis-interactions\.css";/g)
    ).toHaveLength(1);
    expect(
      main.indexOf('import "./styles/xm-trellis-interactions.css";')
    ).toBeGreaterThan(main.indexOf('import "./styles/xm-platform-brand.css";'));
    expect(
      main.indexOf('import "./styles/xm-trellis-interactions.css";')
    ).toBeLessThan(main.indexOf("const queryClient"));
  });

  it("parses as CSS and keeps all declarations and keyframes inside screen media", () => {
    expect(declarations.length).toBeGreaterThan(20);
    for (const declaration of declarations) {
      expect(
        ancestors(declaration).some(
          parent =>
            parent.type === "atrule" &&
            parent.name === "media" &&
            parent.params === "screen"
        ),
        declaration.toString()
      ).toBe(true);
    }
    expect(css).not.toMatch(/@import|url\(|@font-face|@media\s+print/);
  });

  it("never changes paint, typography, dimensions, placement, numeric or financial semantics", () => {
    const allowed = new Set([
      "outline",
      "outline-color",
      "outline-offset",
      "transition-property",
      "transition-duration",
      "transition-timing-function",
      "animation",
      "opacity",
      "flex-wrap",
      "gap",
    ]);
    for (const declaration of declarations) {
      expect(
        declaration.prop.startsWith("--xm-trellis-") ||
          ["--tw-ring-shadow", "--tw-ring-offset-shadow"].includes(
            declaration.prop
          ) ||
          allowed.has(declaration.prop),
        declaration.toString()
      ).toBe(true);
      expect(declaration.value).not.toMatch(/\ball\b|\binfinite\b/);
    }
    expect(
      declarations.filter(declaration => declaration.important).length
    ).toBeLessThan(14);
  });
});

describe("TRELLIS focus and state feedback", () => {
  it("uses an important named layer to beat existing unlayered important focus styles", () => {
    const focus = declarations.find(
      declaration => declaration.prop === "outline"
    )!;
    expect(focus.value.replace(/\s+/g, "")).toMatch(
      /^2pxsolidvar\(--xm-trellis-ring,var\(--v3-system-focus,var\(--milon-focus,/
    );
    expect(focus.important).toBe(true);
    expect(
      ancestors(focus).some(
        parent =>
          parent.type === "atrule" &&
          parent.name === "layer" &&
          parent.params === "xm-trellis-interactions"
      )
    ).toBe(true);
    expect(
      declarations.find(declaration => declaration.prop === "outline-offset")
        ?.value
    ).toBe("2px");
    expect(css).toContain("--xm-trellis-ring: Highlight");
    expect(css).toContain("--xm-trellis-invalid-ring: Highlight");
    expect(
      rules.some(rule =>
        rule.selector
          .replace(/\s+/g, " ")
          .includes('html body [aria-invalid="true"]:focus-visible')
      )
    ).toBe(true);
    expect(css).not.toMatch(/box-shadow\s*:/); // focus variables, not elevation resets
  });

  it.each([
    "milon-public",
    "milon-workspace-active",
    "milon-admin-sizing",
    "direct-route",
  ])("covers %s and a body portal without a workspace ancestor", className => {
    const document = fixture(
      `<main class="${className}"><button data-test-focus></button></main><div data-slot="popover-content"><button data-test-focus></button></div>`
    );
    for (const element of document.querySelectorAll("button")) {
      expect(matching(element, "outline")).toHaveLength(1);
      expect(matching(element, "outline-offset")[0].value).toBe("2px");
    }
  });

  it("does not erase shadows or positional properties during state feedback", () => {
    const document = fixture(
      '<button data-slot="button"></button><input data-slot="input"><button class="public-button"></button>'
    );
    for (const element of document.querySelectorAll("button, input")) {
      const feedback = matching(element, "transition-property")[0];
      expect(feedback.value).toBe(
        "color, background-color, border-color, box-shadow, opacity"
      );
      expect(feedback.important).toBe(true);
    }
    expect(css).toContain("transition-duration: var(--xm-trellis-exit)");
  });
});

describe("TRELLIS explicit Radix presence, not lifecycle cancellation", () => {
  it.each(popupSlots)(
    "gives %s explicit 120/80 opacity-only states without changing placement",
    slot => {
      const document = fixture(
        `<div data-slot="${slot}" data-state="open"></div>`
      );
      const element = document.querySelector("[data-slot]")!;
      expect(
        matching(element, "animation").map(declaration => declaration.value)
      ).toEqual(["xm-trellis-appear var(--xm-trellis-enter) ease-out both"]);
      element.setAttribute("data-state", "closed");
      expect(
        matching(element, "animation").map(declaration => declaration.value)
      ).toEqual(["xm-trellis-dismiss var(--xm-trellis-exit) ease-in both"]);
      element.setAttribute("data-state", "checked");
      expect(matching(element, "animation")).toHaveLength(0);
    }
  );

  it("only animates opacity and retains finite events under reduced motion", () => {
    ast.walkAtRules("keyframes", keyframes => {
      keyframes.walkDecls(declaration =>
        expect(declaration.prop).toBe("opacity")
      );
    });
    expect(css).toContain("--xm-trellis-enter: 120ms");
    expect(css).toContain("--xm-trellis-exit: 80ms");
    expect(css).toMatch(/--xm-trellis-enter: 0?\.01ms/);
    expect(css).toMatch(/--xm-trellis-exit: 0?\.01ms/);
    expect(
      declarations
        .filter(declaration => declaration.prop === "animation")
        .every(declaration => !/none|infinite/.test(declaration.value))
    ).toBe(true);
  });

  it("has a real source slot for every popup selector rather than invented coverage", () => {
    for (const slot of popupSlots) {
      const component = slot.replace(/-(?:sub-)?(?:content|overlay)$/, "");
      expect(source(`client/src/components/ui/${component}.tsx`)).toContain(
        `data-slot="${slot}"`
      );
    }
  });

  it("does not select sheets, drawers, Sonner swipes/loaders or Framer notification lifecycle", () => {
    const document = fixture(`
      <div data-slot="sheet-content" data-state="open"></div><div data-slot="sheet-overlay" data-state="closed"></div>
      <div data-slot="drawer-content" data-state="open"></div><div data-slot="drawer-overlay" data-state="closed"></div>
      <div data-slot="dialog-content" data-vaul-drawer data-state="open"></div>
      <div data-sonner-toast data-mounted="true" data-swiping="true" data-state="open"><span class="sonner-loading-bar"></span></div>
      <div id="milon-notification-panel" data-state="open"><span class="xm-notice-spinner animate-spin"></span></div>
      <div role="status" class="animate-spin"></div>`);
    for (const element of document.querySelectorAll("body *")) {
      expect(matching(element, "animation")).toHaveLength(0);
      expect(matching(element, "transition-duration")).toHaveLength(0);
    }
    expect(source("client/src/components/NotificationBell.tsx")).toContain(
      "transition={{ duration: reducedMotion ? 0 : 0.13 }}"
    );
    expect(source("client/src/components/ui/sonner.tsx")).toContain(
      'from "sonner"'
    );
  });
});

describe("TRELLIS pilot and dense-layout protections", () => {
  it("does not match any approved pilot ring, control, spacing or lifecycle hook", () => {
    const document = fixture(`
      <button data-slot="button" data-statement-opener data-test-focus></button>
      <div class="xm-statement-overlay" data-slot="dialog-overlay" data-state="open"></div>
      <div class="pearl-09-financial-dialog" data-slot="dialog-content" data-state="open" data-test-focus>
        <h2 data-statement-heading data-test-focus></h2><button data-slot="button" data-test-focus></button>
        <input data-slot="input" aria-invalid="true" data-test-focus>
        <div data-statement-actions><div data-slot="dialog-footer"></div></div>
      </div>`);
    for (const element of document.querySelectorAll("body *")) {
      for (const property of [
        "outline",
        "outline-color",
        "outline-offset",
        "animation",
        "gap",
        "transition-property",
      ]) {
        expect(
          matching(element, property),
          `${element.outerHTML}: ${property}`
        ).toHaveLength(0);
      }
    }
    const pilot = source("client/src/styles/pearl-09-statements.css");
    expect(pilot).toContain(
      "animation: xm-statement-appear 120ms ease-out both !important"
    );
    expect(pilot).toContain(
      "animation: xm-statement-dismiss 80ms ease-in both !important"
    );
    expect(pilot).toContain("--xm-statement-ring: Highlight");
  });

  it("limits spacing/wrapping to narrow semantic groups and preserves POS, calendar and grids", () => {
    for (const declaration of declarations.filter(declaration =>
      ["gap", "flex-wrap"].includes(declaration.prop)
    )) {
      expect(
        ancestors(declaration).some(
          parent =>
            parent.type === "atrule" &&
            parent.name === "media" &&
            parent.params === "(max-width: 640px)"
        )
      ).toBe(true);
    }
    const document = fixture(`
      <div class="counter-toolbar milon-v8-toolbar"></div><div data-slot="form-item"></div><div data-slot="dialog-footer"></div>
      <div class="milon-pos"><div class="counter-toolbar milon-v8-toolbar"></div><div data-slot="form-item"></div></div>
      <div class="milon-pos-dialog"><div data-slot="dialog-footer"></div></div>
      <div data-slot="calendar"><div class="counter-toolbar milon-v8-toolbar"></div></div>
      <div class="counter-toolbar milon-v8-toolbar grid"></div>
      <div class="counter-toolbar milon-v8-toolbar" role="tablist"></div>
      <div data-table-actions></div><div class="flex"></div>`);
    for (const element of Array.from(document.body.children).slice(0, 3))
      expect(matching(element, "gap")).toHaveLength(1);
    for (const element of Array.from(document.querySelectorAll("body *")).slice(
      3
    ))
      expect(matching(element, "gap")).toHaveLength(0);
  });
});
