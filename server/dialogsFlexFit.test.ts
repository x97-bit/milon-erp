import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const css = read("client/src/styles/milon-unified-screen.css");
const dialog = read("client/src/components/ui/dialog.tsx");
const alertDialog = read("client/src/components/ui/alert-dialog.tsx");

const frame =
  'body.milon-unified-screen.milon-counter-active :is([data-slot="dialog-content"], [data-slot="alert-dialog-content"]):not(.milon-pos-dialog, .milon-pos-dialog *) {';

function chromeBlock(): string {
  const anchor = css.indexOf("Flexible dialog chrome on every screen.");
  expect(anchor, "chrome comment anchor").toBeGreaterThanOrEqual(0);
  const start = css.indexOf(frame, anchor);
  expect(start, "shared dialog chrome block").toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let i = start + frame.length - 1; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(start, i + 1);
    }
  }
  throw new Error("unterminated dialog chrome block");
}

describe("all dialogs stay flexible on every screen", () => {
  const block = chromeBlock();

  it("is scoped to the unified workspace and excludes the POS dialog", () => {
    expect(block.startsWith(frame)).toBe(true);
    expect(block).toContain(":not(.milon-pos-dialog, .milon-pos-dialog *)");
  });

  it("pins the header, footer and close control instead of letting them scroll away", () => {
    expect(block).toMatch(/& > :is\(\[data-slot="dialog-header"\], \[data-slot="alert-dialog-header"\]\):not\(\.sr-only, \.milon-v8-dialog-body\),[\s\S]*?position: sticky; inset-block-start: 0; z-index: 10;/);
    expect(block).toMatch(/& :is\(\[data-slot="dialog-footer"\], \[data-slot="alert-dialog-footer"\]\):not\(\.milon-v8-dialog-body \*, \.sr-only\) \{\s*position: sticky; inset-block-end: 0; z-index: 10;/);
    expect(block).toMatch(/> \[data-slot="dialog-close"\] \{\s*position: sticky;/);
    expect(block).not.toMatch(/position:\s*fixed/);
  });

  it("keeps shells that own their header and close placement untouched", () => {
    for (const shell of [".workspace-v7-dialog", ".pearl-cash-count-dialog", ".pearl-branch-dialog"]) {
      expect(block).toContain(shell);
    }
    expect(block).toMatch(/&:not\(\.workspace-v7-dialog, \.pearl-cash-count-dialog, \.pearl-branch-dialog\) > \[data-slot="dialog-close"\]/);
  });

  it("lets fieldset bodies scroll inside a grid row (Chromium fieldset-in-flex)", () => {
    expect(block).toContain("& > form:has(> fieldset.milon-v8-dialog-body:first-child) { display: grid; grid-template-rows: minmax(0, 1fr); grid-auto-rows: auto; min-height: 0; }");
    expect(block).toMatch(/fieldset\.milon-v8-dialog-body\) \{ display: grid; grid-template-rows: auto minmax\(0, 1fr\); grid-auto-rows: auto; \}/);
    expect(block).not.toContain("contain: layout paint");
    expect(block).toContain("& .milon-v8-dialog-body { position: relative; }");
  });

  it("never changes dialog size, position or transform", () => {
    const declarations = block.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(declarations).not.toMatch(/(^|[\s;{])(width|max-width|min-width|inline-size|max-inline-size|height|max-height|block-size|max-block-size|transform|translate|left|right|top|bottom)\s*:/);
    expect(declarations).not.toMatch(/(^|[\s;{])inset\s*:(?!\s*auto)/);
  });

  it("keeps the Radix primitives centred as before", () => {
    for (const source of [dialog, alertDialog]) {
      expect(source).toContain("top-[50%]");
      expect(source).toContain("left-[50%]");
      expect(source).toContain("translate-x-[-50%]");
      expect(source).toContain("translate-y-[-50%]");
    }
  });
});
