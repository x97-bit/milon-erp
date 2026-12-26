import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

const pagePath = path.resolve(import.meta.dirname, "../client/src/pages/Reports.tsx");
const analysisSource = readFileSync(path.resolve(import.meta.dirname, "../client/src/components/reports/FinancialAnalysis.tsx"), "utf8");
const source = readFileSync(pagePath, "utf8");
const page = ts.createSourceFile(pagePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declaration = page.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "runReportExport");
if (!declaration) throw new Error("Missing UI export lifecycle helper");
// Execute the actual page-owned helper without importing unrelated UI, server or API modules.
const helperJs = ts.transpileModule(declaration.getText(page).replace(/^export /, ""), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;
const runExport = new Function(`${helperJs}; return runReportExport;`)() as (options: {
  lock: { current: boolean };
  task: () => void | Promise<void>;
  onPending: (pending: boolean) => void;
  onSuccess: () => void;
  onError: () => void;
}) => Promise<void>;

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe("Workspace v8 Reports export presentation (successor of the retired /stats page)", () => {
  it("awaits the actual task, prevents repeated export and preserves the same payload", async () => {
    const waiting = deferred();
    const payload = { key: "sales", storeName: "SYNTHETIC", range: { startDate: "2026-11-01", endDate: "2026-11-20" }, summary: { totalDinar: 1234, totalUSD: 10 } };
    const original = structuredClone(payload);
    const builder = vi.fn((_data: typeof payload) => waiting.promise);
    const onPending = vi.fn();
    const onSuccess = vi.fn();
    const onError = vi.fn();
    const lock = { current: false };
    const task = () => builder(payload);
    const pending = runExport({ lock, task, onPending, onSuccess, onError });
    expect(lock.current).toBe(true);
    expect(onPending.mock.calls).toEqual([[true]]);
    expect(onSuccess).not.toHaveBeenCalled();
    await runExport({ lock, task, onPending, onSuccess, onError });
    expect(builder).toHaveBeenCalledTimes(1);
    expect(builder.mock.calls[0][0]).toBe(payload);
    expect(payload).toEqual(original);
    waiting.resolve();
    await pending;
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(onPending.mock.calls).toEqual([[true], [false]]);
    expect(lock.current).toBe(false);
  });

  it("does not announce success after rejection, releases pending and permits a deliberate retry", async () => {
    const waiting = deferred();
    const task = vi.fn(() => waiting.promise);
    const onPending = vi.fn();
    const onSuccess = vi.fn();
    const onError = vi.fn();
    const lock = { current: false };
    const pending = runExport({ lock, task, onPending, onSuccess, onError });
    waiting.reject(new Error("Synthetic export rejection"));
    await pending;
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onPending.mock.calls).toEqual([[true], [false]]);
    expect(lock.current).toBe(false);
    expect(task).toHaveBeenCalledTimes(1);
    await runExport({ lock, task: () => undefined, onPending, onSuccess, onError });
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("retains explicit scope, native page metadata, labelled period controls and direction-safe tables", () => {
    expect((page as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics).toHaveLength(0);
    expect(source).toContain('data-milon-page="Reports"');
    expect(source).toContain('id="reports-start-date"');
    expect(source).toContain('id="reports-end-date"');
    expect(source).toContain('role="group" aria-label={text("الفترة", "Period")}');
    expect(source).toContain("aria-pressed={period === value}");
    // Each export button is busy only for its own format; both lock while any export runs.
    expect(source).toContain('disabled={!document || !canQuery || permissionsError || activeQuery?.isError || exporting !== null} aria-busy={exporting === "pdf"}');
    expect(source).toContain('disabled={!document || !canQuery || permissionsError || activeQuery?.isError || exporting !== null} aria-busy={exporting === "xlsx"}');
    expect(source).toContain('<TableHead key={index} scope="col"');
    expect(source).not.toMatch(/<table[^>]*className="counter-num/);
    // The financial analyses moved to Accounting keep their labelled month control and scrollable region.
    expect(analysisSource).toContain('htmlFor="profit-maintenance-month"');
    expect(analysisSource).toContain('role="region" aria-label={label} tabIndex={0}');
    expect(analysisSource.match(/<table data-slot="table"/g)).toHaveLength(1);
    expect(source).not.toMatch(/\bDEMO\b|milon-demo/);
    expect(analysisSource).not.toMatch(/\bDEMO\b|milon-demo/);
  });
});
