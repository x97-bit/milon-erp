import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { AtRule, Declaration, Rule } from "postcss";
import { describe, expect, it } from "vitest";

// Applied tree: run normally. Proposal overlay: point both roots explicitly.
const sourceRoot = process.env.MILON_SOURCE_ROOT || process.cwd();
const patchRoot = process.env.MILON_PATCH_ROOT || sourceRoot;
const postcss = createRequire(path.join(sourceRoot, "package.json"))("postcss") as typeof import("postcss");
const read = (name: string) => readFileSync(path.join(sourceRoot, name), "utf8");
const css = readFileSync(path.join(patchRoot, "client/src/styles/dark-fix-money.css"), "utf8");
const marker = "/* Deep statement audit:";
const addition = css.slice(css.indexOf(marker));
const tree = postcss.parse(addition);
const statement = read("client/src/components/FinancialStatementDialog.tsx");
const root = 'html.dark body.milon-unified-screen.milon-counter-active.milon-workspace-active';
const tokens = [
  "border-[#18283E]/10", "border-[#18283E]/15", "border-[#18283E]/25",
  "border-[#18283E]/40", "border-[#18283E]/45", "border-[#DCE1E7]",
];

describe("Deep debt/installment statement dark border contract", () => {
  it("maps only source-present literal descendant borders to the existing line role", () => {
    expect(css).toContain(marker);
    const rules: Rule[] = [];
    tree.walkRules(rule => { rules.push(rule); });
    expect(rules).toHaveLength(1);
    expect(rules[0].selector).toContain(root);
    expect(rules[0].selector).toContain('.pearl-09-financial-dialog[data-slot="dialog-content"] :is(');
    expect(rules[0].selector).toContain(':not([data-slot="button"])');
    for (const token of tokens) {
      expect(statement).toContain(token);
      expect(rules[0].selector).toContain(`[class~="${token}"]`);
    }
    const attrs = [...rules[0].selector.matchAll(/\[class~="([^"]+)"\]/g)].map(match => match[1]);
    expect(attrs).toEqual(tokens);
    expect(rules[0].parent?.type).toBe("atrule");
    expect((rules[0].parent as AtRule).name).toBe("media");
    expect((rules[0].parent as AtRule).params).toBe("screen");
    const declarations: Declaration[] = [];
    tree.walkDecls(declaration => { declarations.push(declaration); });
    expect(declarations.map(d => [d.prop, d.value, Boolean(d.important)])).toEqual([
      ["border-color", "var(--milon-line)", false],
    ]);
  });

  it("does not invent a page ancestor or force geometry, text, backgrounds, focus or interaction", () => {
    const clean = addition.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(clean).not.toMatch(/\.store-workspace|data-milon-page|\*\s*\{|!important|@import|url\(|@media\s+print/);
    expect(clean).not.toMatch(/(?:^|[;{])\s*(?:color|background(?:-color)?|display|position|width|height|padding|margin|opacity|outline(?:-color)?|visibility|pointer-events|transform)\s*:/m);
    expect(read("client/src/components/ui/dialog.tsx")).toContain('<DialogPortal data-slot="dialog-portal">');
    expect(read("client/src/components/ui/dialog.tsx")).not.toMatch(/<DialogPortal[^>]+container=/);
    expect(statement).toContain('className="pearl-09 pearl-09-financial-dialog');
  });

  it("keeps both actual debt paths and both installment paths on the same statement component", () => {
    const debts = read("client/src/pages/Debts.tsx");
    const installments = read("client/src/pages/Installments.tsx");
    expect(debts).toContain('data-testid={`debt-statement-${debt.id}`}');
    expect(debts).toContain('onClick={event => openStatement(debt.id, event.currentTarget)}');
    expect(debts).toMatch(/const openHistory = \(debt: any, opener: HTMLButtonElement\) => \{\s*openStatement\(debt\.id, opener\);/);
    expect(debts).toContain('onClick={event => openHistory(debt, event.currentTarget)}');
    expect(installments).toContain('data-testid={`installment-statement-${item.id}`}');
    expect(installments).toContain('onClick={event => openStatement(item.id, event.currentTarget)}');
    expect(installments).toMatch(/const id = detailsData\.installment\.id;\s*detailsHandedOff\.current = true;\s*setShowDetailsDialog\(false\);\s*openStatement\(id, detailsOpener\.current\?\.id === id \? detailsOpener\.current\.button : null\);/);
    for (const [page, kind] of [[debts, "debt"], [installments, "installment"]]) {
      const invocation = page.match(/<FinancialStatementDialog\b[\s\S]*?\/>/g);
      expect(invocation).toHaveLength(1);
      expect(invocation![0]).toContain(`kind="${kind}"`);
      expect(invocation![0]).toContain('recordId={statement.id}');
      expect(invocation![0]).toContain('open={statement.open}');
      expect(invocation![0]).toContain('onAfterClose={() => finishStatementClose(statement.key)}');
    }
  });

  it("preserves the older money repairs and exact light/print/currency owners", () => {
    expect(css).toContain('[class~="text-[#25634A]"]');
    expect(css).toContain('[class~="text-[#815800]"]');
    expect(css).toContain('color: var(--milon-success)');
    expect(css).toContain('color: var(--milon-warning)');
    expect(css).toContain('background-color: var(--destructive) !important');
    expect(read("client/src/styles/dark-contrast.css")).toContain('@import "./dark-fix-money.css";');
    const exports = read("client/src/utils/financialStatementExports.ts");
    expect(exports).toContain('.amount{color:#111!important}');
    expect(exports).toContain('backgroundColor: "#fffdf8"');
    expect(exports).toContain('const iframe = document.createElement("iframe")');
    expect(exports).toContain('printWindow.document.write(html)');
    expect(exports).not.toContain("dark-fix-money");
    expect(statement).toContain("formatStatementCurrency(row.balance, statement.currency)");
    expect(statement).toContain('dir="ltr"');
    const identity = read("client/src/styles/milon-identity.css");
    expect(identity).toContain('--milon-line: var(--v3-system-line) !important');
    expect(identity).toContain('outline: 2px solid var(--v3-system-focus) !important');
  });
});
