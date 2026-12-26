import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { syntaxTokens } from "./fixtures/sourceSyntaxContains";

const page = "client/src/pages/Warranties.tsx";
const directory = "client/src/components/warranties/";
// Immutable local branch revision reviewed before extraction; never a moving HEAD.
const original = execFileSync("git", ["show", "68301200873f148384802b2296fdbc8b1d11c67f:" + page], { encoding: "utf8" });
const read = (path: string) => readFileSync(path, "utf8");
const sources = () => [read(page), ...["warrantyModel.ts", "useWarrantyData.ts", "useWarrantyWorkflow.ts", "useWarrantyForms.ts", "useWarrantyDialogState.ts", "WarrantyForms.tsx", "WarrantyDialogs.tsx"].filter(name => existsSync(directory + name)).map(name => read(directory + name))];
function nodes(source: string, predicate: (node: ts.Node, file: ts.SourceFile) => boolean) {
  const file = ts.createSourceFile("contract.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const result: string[] = [];
  function visit(node: ts.Node) {
    if (predicate(node, file)) result.push(syntaxTokens(node.getText(file)));
    ts.forEachChild(node, visit);
  }
  visit(file);
  return result;
}
function initializer(source: string, name: string) {
  const file = ts.createSourceFile("contract.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const result: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.initializer && (node.name.getText(file) === name || (ts.isArrayBindingPattern(node.name) && node.name.elements.some(element => ts.isBindingElement(element) && element.name.getText(file) === name)))) result.push(syntaxTokens(node.initializer.getText(file)));
    ts.forEachChild(node, visit);
  }
  visit(file);
  return result;
}
const dialog = (node: ts.Node, file: ts.SourceFile) => ts.isJsxElement(node) && node.openingElement.tagName.getText(file) === "Dialog";
const form = (node: ts.Node, file: ts.SourceFile) => ts.isJsxElement(node) && node.openingElement.tagName.getText(file) === "form";

describe("XM-14-03 warranty container original operation contracts", () => {
  it.each(["requested", "utils", "extendMutation", "createWarrantyMutation", "voidWarrantyMutation", "createClaimMutation", "updateClaimMutation", "resolveClaimMutation", "syncMaintenanceMutation", "runAuthorizedWarrantyAction", "filteredWarranties", "changeSaleSearch", "selectSale", "salesQuery", "resultsCurrent", "filteredSales", "salePagination", "linkedIdentity", "confirm", "handleSubmit", "resolutionForm", "extendDays", "extendReason", "voidReason", "problemDescription", "technicianName", "exclusions", "startDate"])("preserves original %s initializer, payload, validation and recovery", name => {
    const before = initializer(original, name);
    expect(before.length).toBeGreaterThan(0);
    const after = sources().flatMap(source => initializer(source, name));
    expect(after, name).toEqual(before);
  });
  it("preserves all nine query inputs/options including permission-gated inventory and target isolation", () => {
    const query = (node: ts.Node, file: ts.SourceFile) => ts.isCallExpression(node) && /trpc\..*useQuery/.test(node.expression.getText(file));
    const before = nodes(original, query).sort();
    expect(before).toHaveLength(9);
    expect(sources().flatMap(source => nodes(source, query)).sort()).toEqual(before);
  });
  it("preserves all seven dialogs, dismissal handlers, action gates, financial payloads and disabled guards", () => {
    const before = nodes(original, dialog).sort();
    expect(before).toHaveLength(7);
    expect(sources().flatMap(source => nodes(source, dialog)).sort()).toEqual(before);
  });
  it("preserves both forms with every input, submit handler, field label, busy/error state and draft binding", () => {
    const before = nodes(original, form).sort();
    expect(before).toHaveLength(2);
    expect(sources().flatMap(source => nodes(source, form)).sort()).toEqual(before);
  });
  it("preserves all three leave guards with their original dirty predicates", () => {
    const guard = (node: ts.Node, file: ts.SourceFile) => ts.isCallExpression(node) && node.expression.getText(file) === "useWorkspaceLeaveGuard";
    const before = nodes(original, guard).sort();
    expect(before).toHaveLength(3);
    expect(sources().flatMap(source => nodes(source, guard)).sort()).toEqual(before);
  });
  it("preserves every original button and shortcut-facing action in tables, dialogs and forms", () => {
    const button = (node: ts.Node, file: ts.SourceFile) => (ts.isJsxElement(node) && ["Button", "button"].includes(node.openingElement.tagName.getText(file))) || (ts.isJsxSelfClosingElement(node) && node.tagName.getText(file) === "Button");
    const before = nodes(original, button).sort();
    expect(before.length).toBeGreaterThan(20);
    expect(sources().flatMap(source => nodes(source, button)).sort()).toEqual(before);
  });
  it.each(["exportWarrantiesToCSV", "exportWarrantiesToPDF", "pageRef", "activeTab", "statusFilter", "searchQuery"])("keeps retained page %s behavior unchanged", name => {
    expect(initializer(read(page), name)).toEqual(initializer(original, name));
    expect(initializer(original, name).length).toBeGreaterThan(0);
  });
  it("preserves tab presentation, financial reporting table and viewport observer cleanup", () => {
    const presentation = (node: ts.Node, file: ts.SourceFile) => ts.isJsxElement(node) && ["Tabs", "table"].includes(node.openingElement.tagName.getText(file));
    expect(nodes(read(page), presentation)).toEqual(nodes(original, presentation));
    const layout = (node: ts.Node, file: ts.SourceFile) => ts.isCallExpression(node) && node.expression.getText(file) === "useLayoutEffect";
    expect(nodes(read(page), layout)).toEqual(nodes(original, layout));
  });
});
