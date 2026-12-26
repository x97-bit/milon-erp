import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import ts from "typescript";
import { createElement, lazy, Suspense } from "react";
import { renderToString } from "react-dom/server";
import { CustomerRecordHost, mayOpenCustomerRecord, useCustomerRecordViews, type CustomerRecordViews, type RecordTarget } from "../client/src/components/sales/pos/CustomerRecordHost";

const root = resolve(import.meta.dirname, "..");
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (["node_modules", "dist", "build", ".git"].includes(entry.name)) return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path) : /\.(tsx?|cjs|mjs)$/.test(path) && !/\.(test|integration)\./.test(path) && !path.endsWith(".d.ts") ? [path] : [];
  });
}
function imports(path: string, dynamic = true): string[] {
  const ast = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  function walk(node: ts.Node) {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly && ts.isStringLiteral(node.moduleSpecifier)) {
      const bindings = node.importClause?.namedBindings;
      const onlyTypes = bindings && ts.isNamedImports(bindings) && !node.importClause?.name && bindings.elements.length > 0 && bindings.elements.every(element => element.isTypeOnly);
      if (!onlyTypes) found.push(node.moduleSpecifier.text);
    }
    if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) found.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0]) && ((dynamic && node.expression.kind === ts.SyntaxKind.ImportKeyword) || ts.isIdentifier(node.expression) && node.expression.text === "require")) found.push(node.arguments[0].text);
    ts.forEachChild(node, walk);
  }
  walk(ast); return found;
}
function destination(file: string, source: string): string | undefined {
  const base = source.startsWith("@/") ? join(root, "client/src", source.slice(2)) : source.startsWith("@shared/") ? join(root, "shared", source.slice(8)) : source.startsWith(".") ? resolve(dirname(file), source) : undefined;
  if (!base) return;
  return [base, ...[".ts", ".tsx", ".cjs", ".mjs", "/index.ts", "/index.tsx"].map(ext => base + ext)].find(path => existsSync(path) && !readdirSafe(path));
}
function readdirSafe(path: string): boolean { try { readdirSync(path); return true; } catch { return false; } }
function graph(paths: string[], dynamic = true): Map<string, string[]> {
  const scope = new Set(paths);
  return new Map(paths.map(path => [path, imports(path, dynamic).map(source => destination(path, source)).filter((value): value is string => !!value && scope.has(value))]));
}
function reachable(graph: Map<string, string[]>, from: string): Set<string> {
  const seen = new Set<string>();
  function visit(node: string) { if (seen.has(node)) return; seen.add(node); for (const child of graph.get(node) ?? []) visit(child); }
  visit(from); return seen;
}
function components(graph: Map<string, string[]>): string[][] {
  let sequence = 0; const index = new Map<string, number>(), low = new Map<string, number>();
  const stack: string[] = [], active = new Set<string>(), result: string[][] = [];
  function visit(node: string) {
    index.set(node, sequence); low.set(node, sequence++); stack.push(node); active.add(node);
    for (const child of graph.get(node) ?? []) {
      if (!index.has(child)) { visit(child); low.set(node, Math.min(low.get(node)!, low.get(child)!)); }
      else if (active.has(child)) low.set(node, Math.min(low.get(node)!, index.get(child)!));
    }
    if (low.get(node) === index.get(node)) {
      const group: string[] = []; let member: string;
      do { member = stack.pop()!; active.delete(member); group.push(member); } while (member !== node);
      if (group.length > 1 || graph.get(node)?.includes(node)) result.push(group);
    }
  }
  for (const node of graph.keys()) if (!index.has(node)) visit(node);
  return result;
}

describe("XM-14-02 retired module boundary", () => {
  it("no executable source outside the historical tree imports or re-exports it", () => {
    const source = ["server", "client/src", "shared", "electron"].filter(dir => existsSync(join(root, dir))).flatMap(dir => files(join(root, dir)));
    const retired = join(root, "server/modules/");
    const edges = source.filter(path => !path.startsWith(retired)).flatMap(path => imports(path).map(source => ({ path, source, to: destination(path, source) }))).filter(edge => edge.to?.startsWith(retired) || edge.source.startsWith("@modules"));
    expect(edges).toEqual([]);
    const app = readFileSync(join(root, "server/routers.ts"), "utf8");
    expect(app).toMatch(/import\s*\{\s*salesRouter\s*\}\s*from\s*["']\.\/salesRouter["']/);
    expect(app).toMatch(/sales:\s*salesRouter/);
  });
  it("every historical entry rejects before evaluating legacy dependencies", async () => {
    const historical = files(join(root, "server/modules")).filter(path => !path.endsWith("retiredBoundary.ts"));
    expect(historical).toHaveLength(18);
    for (const path of historical) expect(imports(path)[0], path).toBe("../retiredBoundary");
    await expect(import("./modules/retiredBoundary")).rejects.toThrow("XM_RETIRED_MODULE");
  });
});

const access = { loading: false, error: false, canView: () => true, debtsManage: true, installmentsManage: true };
describe("XM-14-05 customer embedded host", () => {
  it("CustomerRecord and its host have no transitive import of pages", () => {
    const paths = files(join(root, "client/src")); const g = graph(paths);
    for (const path of ["CustomerRecord.tsx", "CustomerRecordHost.tsx"]) {
      const start = join(root, "client/src/components/sales/pos", path);
      expect([...reachable(g, start)].filter(path => path.includes("/pages/"))).toEqual([]);
      expect(components(g).some(group => group.includes(start))).toBe(false);
    }
  });
  it.each(["statement", "debt", "installment", "warranty", "repair", "invoice", "loyalty"] as const)("gates %s before selecting a view", kind => {
    const target = { kind, id: "synthetic-id" };
    expect(mayOpenCustomerRecord(target, access)).toBe(true);
    expect(mayOpenCustomerRecord(target, { ...access, loading: true })).toBe(false);
    expect(mayOpenCustomerRecord(target, { ...access, error: true })).toBe(false);
    expect(mayOpenCustomerRecord(target, { ...access, canView: () => false })).toBe(false);
    expect(mayOpenCustomerRecord({ ...target, id: "" }, access)).toBe(false);
    expect(mayOpenCustomerRecord({ ...target, payment: true }, { ...access, debtsManage: false, installmentsManage: false })).toBe(false);
  });
  it("retains strict management permissions for payments", () => {
    expect(mayOpenCustomerRecord({ kind: "debt", id: "d", payment: true }, access)).toBe(true);
    expect(mayOpenCustomerRecord({ kind: "installment", id: "i", payment: true }, access)).toBe(true);
    expect(mayOpenCustomerRecord({ kind: "invoice", id: "s", payment: true }, access)).toBe(false);
  });
  it("unauthorized targets never invoke a lazy loader; authorized render does", () => {
    const load = vi.fn(async () => ({ default: () => createElement("p", null, "detail") }));
    const Detail = lazy(load);
    const views = Object.fromEntries(["statement", "debt", "installment", "warranty", "repair", "invoice", "loyalty"].map(kind => [kind, Detail])) as CustomerRecordViews;
    function Consumer({ allowed }: { allowed: boolean }) {
      const injected = useCustomerRecordViews(); const target: RecordTarget = { kind: "debt", id: "d" };
      if (!mayOpenCustomerRecord(target, { ...access, canView: () => allowed })) return createElement("p", null, "unavailable");
      return createElement(Suspense, { fallback: "loading" }, createElement(injected!.debt, { id: "d", onClose() {} }));
    }
    const render = (allowed: boolean) => renderToString(createElement(CustomerRecordHost, { views, children: createElement(Consumer, { allowed }) }));
    expect(render(false)).toContain("unavailable"); expect(load).not.toHaveBeenCalled();
    render(true); expect(load).toHaveBeenCalledOnce();
  });
  it("legacy route adapters remain lazy and preserve id, payment and close contracts", () => {
    const source = readFileSync(join(root, "client/src/composition/customerRecordViews.tsx"), "utf8");
    expect(source).toContain('lazy(() => import("@/pages/Home"))');
    expect(source).toContain('lazy(() => import("@/pages/Debts"))');
    expect(source).toContain("targetId={id} startPayment={payment} onSettled={onClose}");
    expect(source).toContain("profileId={id}"); expect(source).toContain("repairId={id}");
    expect(source).not.toContain("QueryClientProvider");
  });
});

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("XM-14-06 collector/UI separation", () => {
  it("static library graph has no strongly connected components", () => {
    const g = graph(files(join(root, "lib/boosthis-runtime-web/src")), false);
    expect(components(g).map(group => group.map(path => path.replace(root + "/", "")))).toEqual([]);
    const dependencies = reachable(g, join(root, "lib/boosthis-runtime-web/src/vitals.ts"));
    expect([...dependencies].some(path => /\/(bubble|runtime|index)\.ts$/.test(path))).toBe(false);
  });
  it("collector import outside DOM performs no IO and does not load presentation", async () => {
    const io = vi.fn(() => { throw new Error("unexpected IO"); });
    vi.stubGlobal("fetch", io);
    const engine = await import("../lib/boosthis-runtime-web/src/vitals");
    expect(typeof engine.getVitals).toBe("function"); expect(io).not.toHaveBeenCalled();
    engine.startWebVitals({ bubble: false }); expect(io).not.toHaveBeenCalled();
  });
  it("explicit false hides UI and kill switch overrides true", async () => {
    const { resolveBubbleVisibility } = await import("../lib/boosthis-runtime-web/src/bubbleVisibility");
    expect(resolveBubbleVisibility(false)).toBe(false);
    expect(resolveBubbleVisibility(true)).toBe(true);
    vi.stubGlobal("BOOSTHIS_DISABLED", true); expect(resolveBubbleVisibility(true)).toBe(false);
  });
  it("bubble:false returns before any DOM attachment even with browser globals", async () => {
    const body = vi.fn();
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", { get body() { body(); throw new Error("DOM must not be read"); } });
    const { mountBubbleIfEnabled } = await import("../lib/boosthis-runtime-web/src/bubble");
    expect(() => mountBubbleIfEnabled(false)).not.toThrow();
    expect(body).not.toHaveBeenCalled();
  });
  it("pure span labels preserve the existing emitter contract", async () => {
    const leaf = await import("../lib/boosthis-runtime-web/src/spanLabel");
    const emitter = await import("../lib/boosthis-runtime-web/src/spanEmitter");
    expect(emitter.spanLabel).toBe(leaf.spanLabel);
    expect(leaf.spanLabel("get", "https://example.invalid/orders/123?private=hidden#ignored")).toBe("GET /orders/:id");
    expect(leaf.spanLabel("POST", "https://example.invalid/checkout")).toBe("POST /checkout");
  });
  it("adapter failures cannot interrupt business work", async () => {
    const { composeWebRuntime } = await import("../lib/boosthis-runtime-web/src/runtime");
    const collect = vi.fn(() => { throw new Error("collector failed"); }); const mount = vi.fn(() => { throw new Error("UI failed"); });
    expect(() => composeWebRuntime({ bubble: false }, { collect, mount })).not.toThrow();
    expect(collect).toHaveBeenCalledOnce(); expect(mount).toHaveBeenCalledWith(false);
  });
  it("ERP adapter retains PROD/test/config gates and bubble:false", () => {
    const source = readFileSync(join(root, "client/src/lib/boosthis.ts"), "utf8");
    expect(source).toContain("if (!import.meta.env.PROD) return");
    expect(source).toContain('import.meta.env.MODE === "test"'); expect(source).toContain("bubble: false");
    expect(source).toContain("catch");
  });
});
