import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";

const root = resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(resolve(root, file), "utf8");
const modules = ["client/src/hooks/v5containerInventoryForm.ts", "client/src/hooks/v5containerSalesModel.ts", "client/src/hooks/v5containerPurchaseModel.ts", "client/src/hooks/v5containerPurchaseSubmission.ts", "server/dbInitialization.ts"];
function ast(file: string) { return ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, file.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS); }
function imports(file: string) {
  return ast(file).statements.filter(ts.isImportDeclaration).filter(node => !node.importClause?.isTypeOnly).map(node => (node.moduleSpecifier as ts.StringLiteral).text);
}

describe("XM-14-03/04 module ownership and dependency contracts", () => {
  it("pure command/display modules import no runtime dependency and submission imports no transport, query hook or UI", () => {
    expect(imports("client/src/hooks/v5containerSalesModel.ts")).toEqual([]);
    expect(imports("client/src/hooks/v5containerPurchaseModel.ts")).toEqual([]);
    expect(imports("client/src/hooks/v5containerInventoryForm.ts")).toEqual(["react", "@shared/businessDate"]);
    expect(imports("client/src/hooks/v5containerPurchaseSubmission.ts")).toEqual(["@/lib/orderedPurchaseSave", "@shared/purchasePayment", "sonner", "@/lib/displayCopy"]);
    expect(imports("server/dbInitialization.ts")).toEqual([]);
    expect(imports("server/financePostingExecutor.ts")).toEqual([]);
  });
  it("active pages and sales transport use the extracted behaviors rather than maintaining duplicate implementations", () => {
    const inventory = read("client/src/pages/Inventory.tsx"), purchase = read("client/src/pages/SupplierPurchases.tsx"), sales = read("client/src/hooks/useSalesStore.ts");
    expect(inventory).toContain("useV5containerInventoryForm()"); expect(inventory).toContain("useV4containerInventorySubmission({ canManageInventory");
    expect(inventory).not.toContain("while (newImeiList.length"); expect(inventory).toContain("if (!canManageInventory) return;");
    expect(purchase).toContain("useV5containerPurchaseSubmission({ bankEnabled, stockGrantRef"); expect(purchase).toContain("buildPaymentPayload, validatePurchasePayment });");
    expect(purchase).toContain("filterPurchases(purchases,"); expect(purchase).toContain("purchaseStats(purchases)");
    expect(purchase).not.toContain("savePurchasesInOrder(validItems"); expect(purchase).not.toContain("totalUSD += priceOriginal * qty");
    expect(sales).toContain("projectSalesEntries(salesData,"); expect(sales).toContain("buildSalesCreatePayload(withSalesRequestIdentity(data))");
    expect(sales).toContain("export { saleCustomerDisplayName, buildSalesCreatePayload }");
    expect(read("server/db.ts")).toContain("configureUtcConnectionCheckout(pool.pool)");
  });
  it("new modules and active owners have valid TypeScript syntax without emitted files", () => {
    for (const file of [...modules, "client/src/pages/Inventory.tsx", "client/src/pages/SupplierPurchases.tsx", "client/src/hooks/useSalesStore.ts", "server/db.ts"]) {
      const result = ts.transpileModule(read(file), { fileName: file, reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } });
      expect(result.diagnostics?.filter(item => item.category === ts.DiagnosticCategory.Error).map(item => ts.flattenDiagnosticMessageText(item.messageText, "\n")), file).toEqual([]);
    }
  });
  it("new ownership modules satisfy their actual TypeScript contracts", () => {
    const configPath = resolve(root, "tsconfig.json");
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
    const paths = new Set(modules.map(file => resolve(root, file)));
    const program = ts.createProgram({ rootNames: [...paths], options: { ...parsed.options, noEmit: true, incremental: false } });
    const diagnostics = ts.getPreEmitDiagnostics(program).filter(item => item.category === ts.DiagnosticCategory.Error && item.file && paths.has(item.file.fileName));
    expect(diagnostics.map(item => `${item.file!.fileName}:${item.file!.getLineAndCharacterOfPosition(item.start ?? 0).line + 1} TS${item.code} ${ts.flattenDiagnosticMessageText(item.messageText, "\n")}`)).toEqual([]);
  }, 120_000);
});
