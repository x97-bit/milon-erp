import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const css = read("client/src/styles/pearl-05-purchases.css");
const page = read("client/src/pages/SupplierPurchases.tsx");

const scope =
  'body.milon-unified-screen.milon-counter-active [data-slot="dialog-content"].pearl05.pearl05-modal:is(.workspace-v7-purchase-dialog, .workspace-v7-supplier-dialog)';
const inner =
  "body.milon-unified-screen.milon-counter-active .pearl05.pearl05-modal:is(.workspace-v7-purchase-dialog, .workspace-v7-supplier-dialog) > .workspace-v7-dialog-form";

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const end = css.indexOf("}", start);
  return css.slice(start, end);
}

describe("purchase/supplier dialog fit", () => {
  it("bounds the dialog as a grid so only the fieldset body scrolls", () => {
    const dialog = block(scope);
    expect(dialog).toContain("display: grid;");
    expect(dialog).toContain("grid-template-rows: auto minmax(0, 1fr);");
    expect(dialog).toContain("overflow: clip;");
    expect(dialog).toContain("padding: 0;");
    expect(dialog).toContain("max-height: calc(100vh - 32px);");
    expect(dialog).toMatch(/max-height: calc\(100dvh - 32px - env\(safe-area-inset-top/);

    const form = block(inner);
    expect(form).toContain("display: grid;");
    expect(form).toContain("grid-template-rows: minmax(0, 1fr);");
    expect(form).toContain("grid-auto-rows: auto;");
    expect(form).toContain("min-height: 0;");

    const body = block(`${inner} > .workspace-v7-dialog-body`);
    expect(body).toContain("overflow-y: auto;");
    expect(body).toContain("min-height: 0;");
    expect(body).toContain("overscroll-behavior: contain;");

    const footer = block(`${inner} > .workspace-v7-dialog-footer`);
    expect(footer).toContain("position: static;");
  });

  it("keeps the markup contract the CSS relies on", () => {
    for (const cls of ["workspace-v7-purchase-dialog", "workspace-v7-supplier-dialog"]) {
      expect(page).toContain(cls);
    }
    expect(page.match(/className="workspace-v7-dialog-form"/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(page).toMatch(/<fieldset[^>]*className="workspace-v7-dialog-body milon-v8-dialog-body/);
    expect(page).toContain("pearl05-form-footer workspace-v7-dialog-footer milon-v8-dialog-footer");
  });

  it("does not change shared dialog rules globally", () => {
    const fix = css.slice(css.indexOf("/* Purchase/supplier dialogs"), css.indexOf(".pearl05.pearl05-statement .pearl05-statement-summary"));
    const selectors = fix.match(/^[^\s/*][^{]*\{/gm) ?? [];
    expect(selectors.length).toBe(4);
    for (const s of selectors) {
      expect(s).toContain(".workspace-v7-purchase-dialog, .workspace-v7-supplier-dialog");
    }
  });
});
