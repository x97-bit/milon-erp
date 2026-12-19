import ts from "typescript";
import { runInNewContext } from "node:vm";

// Evaluate only parser-selected production expressions/functions, never the
// application module or its imports (no database, network or app bootstrap).
export const parse = (source: string) => ts.createSourceFile(
  "contract.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX,
);

export function nodes<T extends ts.Node>(root: ts.Node, guard: (node: ts.Node) => node is T): T[] {
  const found: T[] = [];
  function visit(node: ts.Node) {
    if (guard(node)) found.push(node);
    ts.forEachChild(node, visit);
  }
  visit(root);
  return found;
}

export function variable(root: ts.Node, name: string): ts.Expression {
  const matches = nodes(root, ts.isVariableDeclaration).filter(node => node.name.getText() === name);
  if (matches.length !== 1 || !matches[0].initializer) throw new Error(`Expected one initialized ${name}`);
  return matches[0].initializer;
}

export function namedFunction(root: ts.Node, name: string): ts.FunctionDeclaration {
  const matches = nodes(root, ts.isFunctionDeclaration).filter(node => node.name?.text === name);
  if (matches.length !== 1) throw new Error(`Expected one function ${name}`);
  return matches[0];
}

export function evaluate<T>(expression: ts.Node, bindings: Record<string, unknown> = {}): T {
  // Export modifiers are declaration-only; removing one does not change behavior.
  const text = expression.getText().replace(/^export\s+/, "");
  const output = ts.transpileModule(`const __value = (${text}); __value;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
    reportDiagnostics: true,
  });
  const errors = output.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error) ?? [];
  if (errors.length) throw new Error(ts.flattenDiagnosticMessageText(errors[0].messageText, "\n"));
  return runInNewContext(output.outputText, { ...bindings }, { timeout: 1_000 }) as T;
}

// A plain element tree keeps callback/accessibility proofs local and DOM-free.
export type Element = { type: unknown; props: Record<string, any>; children: unknown[] };
export const ReactTree = {
  createElement(type: unknown, props: Record<string, any> | null, ...children: unknown[]): Element {
    return { type, props: props ?? {}, children: children.flat(Infinity) };
  },
};
export function elements(value: unknown): Element[] {
  if (!value || typeof value !== "object" || !("children" in value)) return [];
  const element = value as Element;
  return [element, ...element.children.flatMap(elements)];
}

export function jsxCallbacks(root: ts.Node, attribute: string): ts.Expression[] {
  return nodes(root, ts.isJsxAttribute)
    .filter(node => node.name.getText() === attribute)
    .map(node => node.initializer)
    .filter((node): node is ts.JsxExpression => !!node && ts.isJsxExpression(node))
    .map(node => node.expression)
    .filter((node): node is ts.Expression => !!node);
}

export { ts };
