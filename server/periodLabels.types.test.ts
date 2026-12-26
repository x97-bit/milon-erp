import { describe, expect, it } from "vitest";
import ts from "typescript";

describe("period labels: scoped source and test type contracts", () => {
  it("typechecks only the owned presentation modules and regression fixtures without emitting files", () => {
    const base = process.cwd();
    const paths = [
      "client/src/components/statements/StatementBody.tsx",
      "client/src/components/statements/Report.tsx",
      "client/src/components/statements/reportModel.ts",
      "client/src/components/statements/reportExports.ts",
      "client/src/components/statements/UnifiedReportView.tsx",
      "client/src/components/statements/unifiedReportModel.ts",
      "client/src/components/statements/unifiedReportWords.ts",
      "client/src/components/statements/unifiedReportExports.ts",
      "client/src/components/statements/words.ts",
      "server/periodLabels.test.ts",
      "server/periodLabels.unified.test.ts",
    ].map(path => `${base}/${path}`);
    const config = ts.readConfigFile(`${base}/tsconfig.json`, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, base);
    const program = ts.createProgram(paths, { ...parsed.options, incremental: false, noEmit: true });
    const diagnostics = paths.flatMap(path => {
      const file = program.getSourceFile(path)!;
      return [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)];
    }).map(diagnostic => `${diagnostic.file!.fileName}:${diagnostic.file!.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`);
    expect(diagnostics).toEqual([]);
  }, 60000);
});
