import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import * as posting from "./financePostingService";

const root = resolve(import.meta.dirname, "..");
const files = [
  "server/v6GFinanceOwnership.ts", "server/v6GDatabaseOwner.ts",
  "server/financePostingService.ts", "server/db.ts",
  "client/src/pages/Accounting.tsx", "client/src/pages/Maintenance.tsx",
  "client/src/pages/v6GAccountingCommands.ts", "client/src/pages/v6GAccountingWorkflow.ts",
  "client/src/pages/v6GMaintenanceCommands.ts", "client/src/pages/v6GMaintenanceWorkflow.ts",
  "client/src/pages/v6GMaintenanceAdvanced.tsx",
];
const read = (file: string) => readFileSync(resolve(root, file), "utf8");
const ast = (file: string) => ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, file.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

describe("V6 G active architecture contracts", () => {
  it("new owners and live entry points have valid syntax without emitted files", () => {
    for (const file of files) {
      const result = ts.transpileModule(read(file), { fileName: file, reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } });
      expect(result.diagnostics?.filter(item => item.category === ts.DiagnosticCategory.Error).map(item => ts.flattenDiagnosticMessageText(item.messageText, "\n")), file).toEqual([]);
    }
  });
  it("new owners and live consumers satisfy actual semantic TypeScript contracts", () => {
    const config = ts.readConfigFile(resolve(root, "tsconfig.json"), ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
    const paths = new Set(files.map(file => resolve(root, file)));
    const program = ts.createProgram({ rootNames: [...paths], options: { ...parsed.options, noEmit: true, incremental: false } });
    const diagnostics = ts.getPreEmitDiagnostics(program).filter(item => item.category === ts.DiagnosticCategory.Error && item.file && paths.has(item.file.fileName));
    expect(diagnostics.map(item => `${item.file!.fileName}:${item.file!.getLineAndCharacterOfPosition(item.start ?? 0).line + 1} TS${item.code} ${ts.flattenDiagnosticMessageText(item.messageText, "\n")}`)).toEqual([]);
  }, 120_000);
  it("actual Accounting and Maintenance entry points use the new owners and retain financial/source guards", () => {
    const accounting = read("client/src/pages/Accounting.tsx"), maintenance = read("client/src/pages/Maintenance.tsx");
    expect(accounting).toContain("useV6GAccountingWorkflow(initialExportPeriod, text)");
    expect(accounting).not.toContain("= useAccountingActions(");
    expect(accounting).toContain("open={canManageExpenses && showAddExpense}");
    expect(accounting).toContain("{canManageExpenses && editingExpense && (");
    expect(accounting).toContain("export { ExpenseDialog }");
    expect(accounting).toContain("reverse={reverseExpense}");
    expect(accounting).toContain("<AccountingExportToolbar");
    expect(maintenance).toContain("useV6GMaintenanceWorkflow()");
    expect(maintenance).toContain("<MaintenanceLocalLeaveProvider>");
    expect(maintenance).toContain("<V6GMaintenanceAdvanced");
    expect(maintenance).toContain('value={repairId !== null ? "external" : workspace}');
    expect(maintenance).toContain("<ExternalMaintenanceTab repairId={repairId} fromClaim={fromClaim} claimId={claimId}");
    expect(read("server/db.ts")).toContain("configureUtcConnectionCheckout(pool.pool)");
    expect(read("server/db.ts")).toContain("createDatabaseOwner({");
  });
  it("financial domain and resource lifetime owners import no database or transport and introduce no circular source edge", () => {
    const prohibited = new Set(["./db", "./trpc", "./cashRegisterRouter", "./infrastructure/redis"]);
    for (const file of ["server/v6GFinanceOwnership.ts", "server/v6GDatabaseOwner.ts", "server/financePostingService.ts"]) {
      const imports = ast(file).statements.filter(ts.isImportDeclaration).filter(node => !node.importClause?.isTypeOnly).map(node => (node.moduleSpecifier as ts.StringLiteral).text);
      expect(imports.filter(name => prohibited.has(name)), file).toEqual([]);
    }
    expect(ast("server/v6GDatabaseOwner.ts").statements.filter(ts.isImportDeclaration)).toEqual([]);
    for (const file of ["client/src/pages/v6GAccountingWorkflow.ts", "client/src/pages/v6GMaintenanceWorkflow.ts", "client/src/pages/v6GMaintenanceAdvanced.tsx"]) {
      const imports = ast(file).statements.filter(ts.isImportDeclaration).map(node => (node.moduleSpecifier as ts.StringLiteral).text);
      expect(imports.filter(name => ["./Accounting", "./Maintenance"].includes(name)), file).toEqual([]);
    }
  });
  it("every active financial consumer still resolves service exports and none routes posting through cash transport", () => {
    const failures: string[] = [], consumers = new Set<string>();
    const executorExports = new Set(ast("server/financePostingExecutor.ts").statements.filter(ts.isTypeAliasDeclaration).map(node => node.name.text));
    const serviceExports = new Set([...Object.keys(posting), "FinancePostingDependencies", ...executorExports]);
    function scan(directory: string) {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const file = resolve(directory, entry.name);
        if (entry.isDirectory()) { scan(file); continue; }
        if (!entry.name.endsWith(".ts") || /\.(?:test|integration|lab|d)\.ts$/.test(entry.name)) continue;
        const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
        for (const node of source.statements) {
          if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) || !node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) continue;
          const target = node.moduleSpecifier.text.split("/").at(-1);
          const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
          const names = bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) ? bindings.elements.map(binding => (binding.propertyName ?? binding.name).text) : [];
          if (target === "financePostingService" || target === "financePostingExecutor") {
            consumers.add(file);
            const available = target === "financePostingService" ? serviceExports : executorExports;
            for (const name of names) if (!available.has(name)) failures.push(`${entry.name}: missing ${name}`);
          }
          if (target === "cashRegisterRouter" && names.some(name => serviceExports.has(name))) failures.push(`${entry.name}: transport posting import`);
        }
      }
    }
    scan(resolve(root, "server"));
    expect(consumers.size).toBeGreaterThan(20);
    expect(failures).toEqual([]);
  });
});
