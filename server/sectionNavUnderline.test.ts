import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import { expect, it } from "vitest";

// Static CSS contract only: actual cascade, focus visibility and pixels require
// the separate browser QA. No application, backend or network is initialized.
it("keeps section destinations as scoped text links with an active logical underline and usable targets", () => {
  const css = postcss.parse(readFileSync(resolve(process.cwd(), "client/src/styles/pearl-system.css"), "utf8"));
  const matches = (selector: string) => {
    const found: postcss.Rule[] = [];
    css.walkRules(rule => { if (rule.selector === selector) found.push(rule); });
    return found;
  };
  const values = (rule: postcss.Rule) => Object.fromEntries(rule.nodes
    .filter((node): node is postcss.Declaration => node.type === "decl")
    .map(node => [node.prop, node.value]));
  const layer: postcss.AtRule[] = [];
  css.walkAtRules("layer", node => { if (node.params === "xm-section-destinations") layer.push(node); });
  expect(layer).toHaveLength(1);
  expect(layer[0].parent?.type).toBe("atrule");
  expect((layer[0].parent as postcss.AtRule).params).toBe("screen");
  layer[0].walkRules(rule => expect(rule.selector).toMatch(/^\.store-workspace \.pearl-subnav > a/));

  const paint = matches(".store-workspace .pearl-subnav > a");
  expect(paint).toHaveLength(1);
  expect(paint[0].parent).toBe(layer[0]);
  expect(values(paint[0])).toMatchObject({ background: "transparent", border: "0", "border-radius": "0", "box-shadow": "none" });
  for (const prop of ["background", "border", "border-radius", "box-shadow"]) {
    expect(paint[0].nodes.find(node => node.type === "decl" && node.prop === prop)).toMatchObject({ important: true });
  }
  expect(values(matches(".pearl-subnav")[0])).toMatchObject({ display: "flex", "flex-wrap": "nowrap", "overflow-x": "auto" });
  expect(values(matches(".pearl-subnav a")[0])).toMatchObject({ "min-height": "44px", "min-inline-size": "44px", "white-space": "nowrap" });

  const active = matches('.pearl-subnav > a[aria-current="page"]::after');
  const underline = active.find(rule => (rule.parent as postcss.AtRule).params === "screen");
  expect(underline).toBeDefined();
  expect(values(underline!)).toMatchObject({ content: '""', position: "absolute", "inset-inline": "8px", "inset-block-end": "0", "block-size": "3px", "pointer-events": "none" });
  expect(values(underline!)["background-color"]).toContain("var(--v3-system-focus");
  expect(active.some(rule => (rule.parent as postcss.AtRule).params === "(forced-colors: active)" && values(rule)["background-color"] === "CanvasText")).toBe(true);
  const focus = matches("html body .store-workspace .pearl-subnav > a:focus-visible");
  expect(focus).toHaveLength(1);
  expect(values(focus[0])["outline-offset"]).toBe("-3px");
  expect(values(focus[0]).outline).toBeUndefined();
});
