// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Package, Pencil } from "lucide-react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { CounterIcon } from "../client/src/components/counter/CounterIcon";
import { CounterPageHeader } from "../client/src/components/counter/CounterPage";

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("Counter icon refinement", () => {
  it("has one optical stroke and explicit sizes for each actual role", () => {
    for (const [kind, size] of [
      ["heading", 26],
      ["navigation", 21],
      ["action", 18],
      ["metric", 20],
      ["application", 28],
    ] as const) {
      act(() => root.render(h(CounterIcon, { icon: Package, kind })));
      const icon = container.querySelector("svg")!;
      expect(icon.getAttribute("width")).toBe(String(size));
      expect(icon.getAttribute("height")).toBe(String(size));
      expect(icon.getAttribute("stroke-width")).toBe("1.8");
      expect(icon.getAttribute("aria-hidden")).toBe("true");
      expect(icon.getAttribute("focusable")).toBe("false");
      expect(icon.getAttribute("data-counter-icon")).toBe(kind);
    }
  });
  it("preserves an explicit accessible label and arbitrary caller SVG properties", () => {
    act(() =>
      root.render(
        h(CounterIcon, {
          icon: Pencil,
          "aria-hidden": false,
          "aria-label": "تعديل",
          role: "img",
          className: "custom-icon",
          strokeWidth: 2,
          onClick: vi.fn(),
        })
      )
    );
    const icon = container.querySelector("svg")!;
    expect(icon.getAttribute("aria-hidden")).toBe("false");
    expect(icon.getAttribute("aria-label")).toBe("تعديل");
    expect(icon.getAttribute("stroke-width")).toBe("2");
    expect(icon.classList.contains("custom-icon")).toBe(true);
  });
  it("keeps the real title, subtitle and header action while making the icon decorative", () => {
    const click = vi.fn();
    act(() =>
      root.render(
        h(CounterPageHeader, {
          title: "المخزون",
          subtitle: "الكميات الفعلية",
          icon: Package,
          actions: h("button", { onClick: click }, "إضافة"),
        })
      )
    );
    expect(container.querySelector("h1")?.textContent).toBe("المخزون");
    expect(container.textContent).toContain("الكميات الفعلية");
    expect(
      container
        .querySelector(".counter-heading-icon-frame")
        ?.getAttribute("aria-hidden")
    ).toBe("true");
    act(() => container.querySelector("button")!.click());
    expect(click).toHaveBeenCalledTimes(1);
  });
});

describe("table refinement is visual-only and scoped", () => {
  const css = fs.readFileSync(
    path.join(import.meta.dirname, "../client/src/styles/counter-system.css"),
    "utf8"
  );
  it("does not change calendar, POS or print geometry", () => {
    expect(css).toContain(
      'table:not(.milon-pos *, .milon-pos-dialog *, [data-slot="calendar"] *)'
    );
    expect(css).toContain("@media screen");
    expect(css).toContain("td:not([colspan])");
    expect(css).not.toContain("max-height: 68vh");
  });
  it("does not stripe over selection or voided financial rows", () => {
    expect(css).toContain('[data-row-status="voided"]');
    expect(css).toContain('[data-state="selected"]');
    expect(css).toContain("[data-counter-table-scroll]:focus-visible");
    expect(css).toContain("font-variant-numeric: tabular-nums");
    expect(css).toContain(".counter-data-table [data-counter-actions-column]");
    expect(css).toContain("inset-inline-end: 0");
  });
});
