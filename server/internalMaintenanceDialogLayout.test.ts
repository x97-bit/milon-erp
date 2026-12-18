import { readFileSync } from "node:fs";
import path from "node:path";
import postcss, { type Rule } from "postcss";
import { describe, expect, it } from "vitest";

const css = readFileSync(path.resolve(import.meta.dirname, "../client/src/styles/internal-maintenance-completion.css"), "utf8");
const ast = postcss.parse(css);
const contentSelector = '[data-slot="alert-dialog-content"][role="alertdialog"].milon-internal-completion';
const base = ast.nodes.find(node => node.type === "atrule" && node.name === "media")!;
const rules = (base as any).nodes.filter((node: any) => node.type === "rule") as Rule[];
const content = rules.find(rule => rule.selector === contentSelector)!;
function declarations(rule: Rule) {
  const values: Record<string, string> = {};
  rule.walkDecls(decl => { values[decl.prop] = decl.value; });
  return values;
}
const values = declarations(content);

describe("scoped internal-maintenance confirmation layout", () => {
  it("centres both axes without reliance on registered Tailwind translate variables", () => {
    expect(values).toMatchObject({ position: "fixed", top: "50%", left: "50%", right: "auto", bottom: "auto", margin: "0", translate: "none", transform: "translate(-50%, -50%)", animation: "none" });
    for (const name of ["translate", "transform", "animation"]) {
      const matches: any[] = [];
      content.walkDecls(name, decl => { matches.push(decl); });
      expect(matches[0].important).toBe(true);
    }
    expect(values.transform).not.toContain("--tw-");
  });
  it("caps width and height with a usable vh fallback and dynamic viewport support", () => {
    expect(values).toMatchObject({ width: "calc(100vw - 32px)", "max-width": "560px", "max-height": "calc(100vh - 32px)", "min-height": "0" });
    let dynamic = false;
    ast.walkAtRules("supports", node => {
      if (node.params === "(height: 100dvh)") node.walkRules(rule => {
        expect(rule.selector).toBe(contentSelector);
        expect(declarations(rule)).toMatchObject({ top: "50dvh", "max-height": "calc(100dvh - 32px)" });
        dynamic = true;
      });
    });
    expect(dynamic).toBe(true);
  });
  it("scrolls only the body while header and actions cannot shrink away", () => {
    expect(values).toMatchObject({ display: "flex", "flex-direction": "column", overflow: "hidden" });
    const body = rules.find(rule => rule.selector.endsWith(" > .milon-internal-completion-body"))!;
    expect(declarations(body)).toMatchObject({ flex: "1 1 auto", "min-height": "0", "overflow-y": "auto", "overscroll-behavior": "contain" });
    const fixed = rules.find(rule => rule.selector.includes("alert-dialog-header"))!;
    expect(fixed.selector).toContain('> [data-slot="alert-dialog-footer"]');
    expect(declarations(fixed).flex).toBe("0 0 auto");
    const buttons = rules.find(rule => rule.selector.endsWith(" > button"))!;
    expect(declarations(buttons)).toMatchObject({ "min-height": "44px", "white-space": "normal" });
  });
  it("bounds all rules to this one dialog and leaves print and global palette unchanged", () => {
    expect((base as any).params).toBe("screen");
    ast.walkRules(rule => {
      expect(rule.selector).toContain("milon-internal-completion");
      expect(rule.selector).not.toContain("body.");
      rule.walkDecls(decl => expect(["color", "background", "background-color", "font-family"]).not.toContain(decl.prop));
    });
    expect(css).not.toContain("@media print");
  });
  it("reduces only spacing on narrow or short screens without hiding actions", () => {
    let found = false;
    ast.walkAtRules("media", node => {
      if (node.params === "(max-width: 640px), (max-height: 560px)") {
        node.walkRules(rule => {
          expect(rule.selector).toBe(contentSelector);
          expect(declarations(rule)).toEqual({ padding: "16px", gap: "12px" });
          found = true;
        });
      }
    });
    expect(found).toBe(true);
    expect(css).not.toContain("display: none");
  });
});
