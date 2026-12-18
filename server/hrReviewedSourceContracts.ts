import ts from "typescript";

const printer = ts.createPrinter({ removeComments: true });
const baselineReset = '        departmentBaseline.current = { name: "", description: "" };\n';
const narrowedPicker = 'trpc.hr.employees.list.useQuery({ status: "active" }, { enabled: needsEmployeePicker && canView("hrEmployees") })';
const historicalPicker = 'trpc.hr.employees.list.useQuery({ status: "active" }, { enabled: needsEmployeePicker })';

/** Normalize only reviewed local baseline resets and the narrower employee grant.
 * Every other callback statement, query option, endpoint and payload stays hashed.
 */
export function reviewedHRServerCalls(path: string, content: string): string[] {
  const file = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const calls: string[] = [];
  let resets = 0;
  let pickers = 0;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(file);
      if (/^(?:trpc\.|utils\.)/.test(callee) || /\.(?:mutate|mutateAsync)$/.test(callee)) {
        let printed = printer.printNode(ts.EmitHint.Unspecified, node, file);
        if (path.endsWith("/HRPeopleWorkspace.tsx") && /^trpc\.hr\.departments\.(create|update)\.useMutation$/.test(callee)) {
          if (printed.split(baselineReset).length !== 2) throw new Error("Expected one reviewed department baseline reset per successful mutation");
          printed = printed.replace(baselineReset, "");
          resets += 1;
        }
        if (path.endsWith("/HREntitlementsWorkspace.tsx") && callee === "trpc.hr.employees.list.useQuery") {
          if (printed !== narrowedPicker) throw new Error("Employee picker must retain its explicit hrEmployees view requirement");
          printed = historicalPicker;
          pickers += 1;
        }
        calls.push(printed);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (path.endsWith("/HRPeopleWorkspace.tsx") && resets !== 2) throw new Error("Expected both department mutation baseline resets");
  if (path.endsWith("/HREntitlementsWorkspace.tsx") && pickers !== 1) throw new Error("Expected one bounded employee picker query");
  return calls;
}
