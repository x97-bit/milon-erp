import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { containsCode, syntaxTokens } from "./fixtures/sourceSyntaxContains";
import { accountingOverviewModel } from "@/components/accounting/accountingOverviewModel";

const read = (file: string) => readFileSync(file, "utf8");
// Immutable pre-extraction pages. HEAD moves each time a batch is checkpointed.
const baseline = (file: string) =>
  execFileSync("git", ["show", "0357220fc28c67b6201940d2250174d238d544e8:" + file], { encoding: "utf8" });
const accountingPath = "client/src/pages/Accounting.tsx";
const cashPath = "client/src/pages/CashRegister.tsx";
const a = "client/src/components/accounting/";
const c = "client/src/components/cash/";
function variable(source: string, name: string) {
  const file = ts.createSourceFile(
    "contract.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const found: string[] = [];
  function visit(node: ts.Node) {
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText(file) === name &&
      node.initializer
    )
      found.push(node.initializer.getText(file));
    ts.forEachChild(node, visit);
  }
  visit(file);
  expect(found, name).toHaveLength(1);
  return syntaxTokens(found[0]);
}
function jsxDialogs(source: string) {
  const file = ts.createSourceFile(
    "contract.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const found: string[] = [];
  function visit(node: ts.Node) {
    if (
      ts.isJsxElement(node) &&
      node.openingElement.tagName.getText(file) === "Dialog"
    )
      found.push(syntaxTokens(node.getText(file)));
    ts.forEachChild(node, visit);
  }
  visit(file);
  return found;
}

describe("XM-14-03 extracted container preservation", () => {
  it("retains every accounting loading guard and recovery selector byte-equivalent in syntax", () => {
    const original = baseline(accountingPath),
      moved = read(a + "useAccountingData.ts");
    for (const name of [
      "overview",
      "expensesList",
      "periodReport",
      "receivables",
      "accountingPeriods",
      "consolidatedExport",
      "activeQueryError",
      "activeQueryLoading",
      "retryActiveQuery",
    ])
      expect(variable(moved, name), name).toBe(variable(original, name));
    const page = read(accountingPath);
    const workflow = read("client/src/pages/v6GAccountingWorkflow.ts");
    // Keep the original 0357220 loader invariants above, then independently
    // prove the second extraction against its immutable pre-split page.
    const preSplit = execFileSync("git", ["show", "559a5349efe9136f6c028d8be1feea69fe5b33b9:" + accountingPath], { encoding: "utf8" });
    expect(containsCode(page, 'import { useV6GAccountingWorkflow } from "./v6GAccountingWorkflow"')).toBe(true);
    expect(containsCode(workflow, 'import { useAccountingData } from "@/components/accounting/useAccountingData"')).toBe(true);
    expect(containsCode(workflow, 'import { useV4containerAccountingScope } from "@/hooks/v4containerAccountingScope"')).toBe(true);
    const parse = (source: string) => ts.createSourceFile("owner.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const calls = (source: string, name: string) => {
      const found: ts.CallExpression[] = [];
      function visit(node: ts.Node) { if (ts.isCallExpression(node) && node.expression.getText() === name) found.push(node); ts.forEachChild(node, visit); }
      visit(parse(source)); return found;
    };
    const entry = calls(page, "useV6GAccountingWorkflow");
    expect(entry).toHaveLength(1);
    expect(entry[0].arguments.map(arg => syntaxTokens(arg.getText()))).toEqual([syntaxTokens("initialExportPeriod"), syntaxTokens("text")]);
    for (const name of ["useV4containerAccountingScope", "useAccountingData"]) {
      const originalCall = calls(preSplit, name), movedCall = calls(workflow, name);
      expect(originalCall, name).toHaveLength(1); expect(movedCall, name).toHaveLength(1);
      expect(movedCall[0].arguments.map(arg => syntaxTokens(arg.getText())), name).toEqual(originalCall[0].arguments.map(arg => syntaxTokens(arg.getText())));
    }
    expect(variable(workflow, "data")).toBe(syntaxTokens("useAccountingData({ activeTab, overviewPeriod, today, customStartDate, customEndDate, sectionInvalid, exportDateRange })"));
    expect(containsCode(workflow, '...scope, ...data, ...actions')).toBe(true);
    const names = ["overview", "expensesList", "periodReport", "receivables", "accountingPeriods", "activeQueryError", "activeQueryLoading", "retryActiveQuery"];
    const binding = entry[0].parent;
    expect(ts.isVariableDeclaration(binding) && ts.isObjectBindingPattern(binding.name)).toBe(true);
    if (!ts.isVariableDeclaration(binding) || !ts.isObjectBindingPattern(binding.name)) throw new Error("Accounting must consume its connected owner directly");
    for (const name of names) expect(binding.name.elements.filter(element => element.name.getText() === name && !element.propertyName && !element.initializer), name).toHaveLength(1);
    expect(calls(page, "useAccountingData")).toHaveLength(0);
    expect(page).toContain("retryActiveQuery");
  });
  it("retains accounting mutations, refresh targets, export lock and cancellation guards", () => {
    const original = baseline(accountingPath),
      moved = read(a + "useAccountingActions.ts");
    for (const name of [
      "createExpense",
      "updateExpense",
      "deleteExpense",
      "closeAccountingPeriod",
      "reopenAccountingPeriod",
      "exportBusy",
      "exportKey",
      "liveExportKey",
      "handleConsolidatedExport",
    ])
      expect(variable(moved, name), name).toBe(variable(original, name));
  });
  it("retains expense submission validation, synchronous duplicate lock, draft reset and rejection handling", () => {
    expect(variable(read(a + "useExpenseDraft.ts"), "handleSubmit")).toBe(
      variable(baseline(accountingPath), "handleSubmit")
    );
    const dialog = read(a + "ExpenseDialog.tsx");
    for (const marker of [
      "onEscapeKeyDown",
      "onPointerDownOutside",
      "submitLock.current",
      "onSubmit={handleSubmit}",
      "showCloseButton={!pending}",
    ])
      expect(dialog).toContain(marker);
    expect(read(accountingPath)).toContain("export { ExpenseDialog }");
  });
  it("retains independent cash mutation/reset handlers and submission conditions", () => {
    const original = baseline(cashPath),
      moved = read(c + "useCashRegisterWorkflow.ts");
    for (const name of [
      "openMutation",
      "closeMutation",
      "depositMutation",
      "withdrawMutation",
      "submitOpen",
      "submitClose",
      "resetOpen",
      "resetClose",
      "txnValid",
      "withdrawValid",
    ])
      expect(variable(moved, name), name).toBe(variable(original, name));
  });
  it("retains all five cash dialogs including their keyboard, dismissal and payload JSX", () => {
    const original = jsxDialogs(baseline(cashPath));
    expect(original).toHaveLength(5);
    for (const [index, name] of [
      "CashOpenDialog",
      "CashCloseDialog",
      "CashCloseResultDialog",
      "CashDepositDialog",
      "CashWithdrawDialog",
    ].entries()) {
      expect(jsxDialogs(read(c + name + ".tsx")), name).toEqual([
        original[index],
      ]);
      expect(read(cashPath)).toContain("<" + name + " ");
    }
  });
  it("keeps oversized routes decomposed and presentation free of data submission hooks", () => {
    expect(read(accountingPath).split("\n").length).toBeLessThan(500);
    expect(read(cashPath).split("\n").length).toBeLessThan(950);
    for (const name of [
      "ExpenseDialog",
      "ExpensesTab",
      "AccountingPeriodsTab",
      "AccountingExportToolbar",
    ])
      expect(read(a + name + ".tsx")).not.toMatch(/trpc\.|\.useMutation\(/);
    for (const name of [
      "CashOpenDialog",
      "CashCloseDialog",
      "CashCloseResultDialog",
      "CashDepositDialog",
      "CashWithdrawDialog",
    ])
      expect(read(c + name + ".tsx")).not.toMatch(
        /\.useQuery\(|\.useMutation\(/
      );
  });
});

const empty = () => ({
  counts: { phoneSales: 0, accessories: 0, externalMaintenance: 0 },
  costs: { purchases: 0, accessories: 0, expenses: 0 },
  profit: { net: 0 as number | null },
  revenue: { total: 0, phonesUSD: 0 },
});
describe("accounting pure projection does not replace canonical profit", () => {
  it("preserves legacy cost and invoice counts", () => {
    expect(
      accountingOverviewModel({
        ...empty(),
        counts: { phoneSales: 2, accessories: 3 },
        costs: { purchases: 100, accessories: 20, externalMaintenance: 30 },
      })
    ).toMatchObject({
      productCount: 5,
      totalCOGS: 150,
      hasAccountingActivity: true,
    });
  });
  it("uses canonical item counts/cost instead of legacy duplicate merchandise totals", () => {
    expect(
      accountingOverviewModel({
        ...empty(),
        counts: { phoneSales: 99, accessories: 99 },
        costs: { purchases: 900, accessories: 900, externalMaintenance: 20 },
        itemBreakdown: {
          totals: { invoiceCount: 2, legacyCount: 1, netCost: 100 },
        },
      })
    ).toMatchObject({ productCount: 3, totalCOGS: 120 });
  });
  it("includes payroll and warranty costs without recalculating server profit", () => {
    expect(
      accountingOverviewModel({
        ...empty(),
        costs: {
          expenses: 10,
          payroll: 20,
          warrantyRefunds: 3,
          warrantyReplacements: 7,
        },
        profit: { net: -987 },
      })
    ).toMatchObject({
      operatingExpenses: 40,
      payrollCost: 20,
      warrantyCost: 10,
      netProfit: -987,
    });
  });
  it("never turns incomplete profit into zero and keeps missing-cost activity visible", () => {
    expect(
      accountingOverviewModel({
        ...empty(),
        profit: { net: null },
        diagnostics: { maintenanceMissingCosts: 1 },
      })
    ).toMatchObject({ netProfit: null, hasAccountingActivity: true });
  });
  it("distinguishes genuinely empty activity from USD-only payroll", () => {
    expect(accountingOverviewModel(empty()).hasAccountingActivity).toBe(false);
    expect(
      accountingOverviewModel({ ...empty(), costs: { payrollUSD: 1 } })
        .hasAccountingActivity
    ).toBe(true);
  });
});
