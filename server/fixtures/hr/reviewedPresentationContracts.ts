import ts from "typescript";
import { reviewedHRServerCalls } from "../../hrReviewedSourceContracts";

/** Only reviewed literal/template display-copy wrappers in toast messages are
 * presentation changes. Payloads, endpoints, callback effects and interpolation
 * expressions remain protected by the unchanged historical call fingerprints.
 */
export function reviewedLocalizedHRServerCalls(path: string, content: string): string[] {
  const file = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const unwrapMessage = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "uiCopy"
      && node.arguments.length === 1 && (ts.isStringLiteral(node.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(node.arguments[0]))) {
      edits.push({ start: node.getStart(file), end: node.end, text: node.arguments[0].getText(file) });
      return;
    }
    if (ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && node.tag.text === "uiCopy") {
      edits.push({ start: node.getStart(file), end: node.end, text: node.template.getText(file) });
      return;
    }
    ts.forEachChild(node, unwrapMessage);
  };
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && /^toast\.(success|info|error)$/.test(node.expression.getText(file)) && node.arguments[0]) {
      unwrapMessage(node.arguments[0]);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  // Do not allow a renamed/shadowed function to masquerade as display-only copy.
  if (edits.length) {
    const imported = file.statements.some(node => ts.isImportDeclaration(node)
      && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === "@/lib/displayCopy"
      && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)
      && node.importClause.namedBindings.elements.some(binding => binding.name.text === "useDisplayCopy" && !binding.propertyName));
    if (!imported) throw new Error("Expected the reviewed display-copy import");
    const validateBindings = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "uiCopy"
        && (!node.initializer || !ts.isCallExpression(node.initializer)
          || node.initializer.expression.getText(file) !== "useDisplayCopy" || node.initializer.arguments.length !== 0)) {
        throw new Error("Expected uiCopy to bind only useDisplayCopy()");
      }
      ts.forEachChild(node, validateBindings);
    };
    validateBindings(file);
  }
  let normalized = content;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    normalized = normalized.slice(0, edit.start) + edit.text + normalized.slice(edit.end);
  }
  return reviewedHRServerCalls(path, normalized);
}
