import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { HR_WORKSPACE_DESTINATIONS } from "../client/src/lib/hrWorkspaceNavigation";
import { canManageStaffAccounts } from "../client/src/components/hr/workspace/hrStaffAccountsAccess";
import { isHRPeopleAccountPrincipal } from "../client/src/components/hr/workspace/HRPeopleAccountAccess";
import { reviewedLocalizedHRServerCalls as reviewedHRServerCalls } from "./fixtures/hr/reviewedPresentationContracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DisplayLocaleContext, useDisplayCopy } from "../client/src/lib/displayCopy";

const source = resolve(import.meta.dirname, "..");
// Historical fingerprints are unchanged. Only literal/template toast display
// wrappers are reviewed separately; server contracts retain their original pins.
const baseServerCalls: Record<string, string> = {
  "client/src/components/hr/workspace/HRAttendanceWorkspace.tsx": "5836e32abb5e56081b70074d89a5a9d5264f453b5878c9277cd4cad522c1f7be",
  "client/src/components/hr/workspace/HRDailyDeductionReport.tsx": "96dcde89699efee0a327291205d81181a6bc47e673121de1b475535c474b28c2",
  "client/src/components/hr/workspace/HREntitlementsWorkspace.tsx": "425a35511c81e5971c6061954563d33185faba419899e82e0e90346764e84b95",
  "client/src/components/hr/workspace/HRPayrollWorkspace.tsx": "cdf18beed468a95de8902ccabe7cf721be7a869f5452701b5f43f741bb1d71dc",
  "client/src/components/hr/workspace/HRPeopleWorkspace.tsx": "80d96ad360bee305aca081a0505b210e0f22a4ef8c0bcf5d2f87dabd5ce50838",
  "client/src/components/hr/workspace/HRScheduleWorkspace.tsx": "d10ab6ebb30331288fd499b09bc97766ce3fe4f26905543b5bb427895242a9fe",
  "client/src/components/hr/workspace/HRTimeOffWorkspace.tsx": "d401b8fe070766b8bbc3960809f9f3cbad1adcca2d22e483778e003d69cfd608"
};
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const workspace = "client/src/components/hr/workspace";
const paths = readdirSync(resolve(source, workspace)).filter((name) => name.endsWith(".tsx")).map((name) => `${workspace}/${name}`);
const read = (path: string, root = source) => readFileSync(resolve(root, path), "utf8");
const parse = (path: string, root = source) => ts.createSourceFile(path, read(path, root), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const printer = ts.createPrinter({ removeComments: true });
// These are reviewed integration additions, not files in the historical baseline.
const integrationCalls: Record<string, string[]> = {
  [`${workspace}/HRPeopleAccountAccess.tsx`]: [
    "trpc.useUtils", "client.users.me.query", "trpc.useUtils", "client.hr.employees.getById.query",
  ],
  [`${workspace}/HRStaffAccountsPanel.tsx`]: [
    "trpc.useUtils", "trpc.users.list.useQuery", "trpc.users.availableEmployeeProfiles.useQuery",
    "utils.users.list.invalidate", "utils.users.availableEmployeeProfiles.invalidate", "utils.hr.employees.list.invalidate", "utils.permissions.get.invalidate",
    "trpc.users.create.useMutation", "trpc.users.update.useMutation", "trpc.users.delete.useMutation", "trpc.users.toggleActive.useMutation", "trpc.users.changePassword.useMutation",
    "changePasswordMutation.mutate", "createMutation.mutate", "updateMutation.mutate", "toggleActiveMutation.mutate", "deleteMutation.mutate",
  ],
  [`${workspace}/hrStaffAccountsAccess.tsx`]: ["trpc.useUtils", "client.users.me.query"],
};

function serverCalls(path: string, root: string) {
  return reviewedHRServerCalls(path, read(path, root));
}

function curatedCalls(path: string) {
  const file = parse(path);
  const calls: Array<{ callee: string; args: string[] }> = [];
  // A chained .then/.catch is not a second endpoint invocation.
  const memberPath = (node: ts.Expression): string | null => {
    if (ts.isIdentifier(node)) return node.text;
    if (!ts.isPropertyAccessExpression(node)) return null;
    const parent = memberPath(node.expression);
    return parent ? `${parent}.${node.name.text}` : null;
  };
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = memberPath(node.expression);
      if (callee && (/^(?:trpc\.|utils\.|client\.)/.test(callee) || /\.(?:mutate|mutateAsync)$/.test(callee))) {
        calls.push({ callee, args: node.arguments.map(arg => printer.printNode(ts.EmitHint.Unspecified, arg, file)) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return calls;
}

const compact = (value: string) => value.replace(/\s+/g, "");
function callArgs(path: string, callee: string) {
  const calls = curatedCalls(path).filter(call => call.callee === callee);
  expect(calls, `${path}: exactly one ${callee}`).toHaveLength(1);
  return calls[0].args.map(compact);
}

function protectedFunctions(path: string, names: string[], root: string) {
  const file = parse(path, root);
  return file.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text)).map((node) => printer.printNode(ts.EmitHint.Unspecified, node, file));
}

describe("Pearl HR source presentation contracts", () => {
  it("is valid TSX in every owned workspace and the root", () => {
    for (const path of [...paths, "client/src/pages/HRManagement.tsx"]) {
      expect((parse(path) as ts.SourceFile & { parseDiagnostics: unknown[] }).parseDiagnostics, path).toHaveLength(0);
    }
  });

  it("accounts for every TSX module as an original workspace or an explicitly reviewed integration addition", () => {
    expect(Object.keys(baseServerCalls)).toHaveLength(7);
    expect(Object.keys(baseServerCalls)).toContain(`${workspace}/HRPeopleWorkspace.tsx`);
    expect(paths.toSorted()).toEqual([...Object.keys(baseServerCalls), ...Object.keys(integrationCalls)].toSorted());
  });

  it.each(Object.entries(baseServerCalls))("does not change original server queries, mutation payloads or invalidations in %s", (path, historicalHash) => {
    const all = serverCalls(path, source);
    if (path === `${workspace}/HRPayrollWorkspace.tsx`) {
      // Pin both new fields exactly, then verify the complete historical payload and callbacks.
      const extension = '    requestId: paymentRequest.current,\n    ...(bankEnabled && paymentMethod === "bank_transfer" && paymentBank ? { bank: paymentBank } : {}),\n';
      const pay = all.filter(call => call.startsWith('markPaidMutation.mutate('));
      expect(pay).toHaveLength(1);
      expect(pay[0].startsWith('markPaidMutation.mutate({\n' + extension)).toBe(true);
      all[all.indexOf(pay[0])] = pay[0].replace(extension, '');
    }
    const incremental = all.filter(call => call.startsWith("trpc.hr.payroll.update?.useMutation?.(") || call.startsWith("updateSalaryMutation.mutate("));
    if (path === `${workspace}/HRPayrollWorkspace.tsx`) {
      expect(incremental).toHaveLength(2);
      expect(digest(incremental)).toBe("de62be5b6eb47ce06020628f9668e58689af0c9289503c7391b570b21ac2f41d");
    } else expect(incremental).toEqual([]);
    expect(digest(all.filter(call => !incremental.includes(call))), path).toBe(historicalHash);
  });

  it("rejects endpoint, payload, callback and picker-grant counterexamples after reviewed normalization", () => {
    const people = `${workspace}/HRPeopleWorkspace.tsx`;
    const content = read(people);
    for (const changed of [
      content.replace("createEmployee.mutate(createEmployeePayload() as any)", "createEmployee.mutate({ name: 'wrong' } as any)"),
      content.replace("utils.hr.departments.invalidate()", "utils.hr.employees.invalidate()"),
      content.replace('toast.success(uiCopy("تمت إضافة القسم"))', 'toast.success(uiCopy("wrong success"))'),
    ]) {
      expect(changed).not.toBe(content);
      expect(digest(reviewedHRServerCalls(people, changed))).not.toBe(baseServerCalls[people]);
    }
    expect(() => reviewedHRServerCalls(people, content.replace('departmentBaseline.current = { name: "", description: "" };', 'departmentBaseline.current = { name: "unexpected", description: "" };'))).toThrow();
    const entitlement = `${workspace}/HREntitlementsWorkspace.tsx`;
    expect(() => reviewedHRServerCalls(entitlement, read(entitlement).replace('needsEmployeePicker && canView("hrEmployees")', 'needsEmployeePicker'))).toThrow();
  });

  it.each(["HREntitlementsWorkspace", "HRPayrollWorkspace", "HRPeopleWorkspace", "HRTimeOffWorkspace"])("still rejects endpoint, invalidation and translated callback changes in %s", (name) => {
    const path = `${workspace}/${name}.tsx`;
    const content = read(path);
    for (const changed of [
      content.replace(/trpc\.hr\./, "trpc.wrong."),
      content.replace(/utils\.hr\./, "utils.wrong."),
      content.replace(/uiCopy\("([^"]+)"\)/g, 'uiCopy("wrong message")'),
    ]) {
      expect(changed).not.toBe(content);
      expect(digest(reviewedHRServerCalls(path, changed))).not.toBe(baseServerCalls[path]);
    }
    expect(() => reviewedHRServerCalls(path, content.replaceAll("const uiCopy = useDisplayCopy();", "const uiCopy = unsafeCopy();"))).toThrow("Expected uiCopy");
  });

  it("does not normalize display-copy expressions in payloads or changed template interpolations", () => {
    const people = `${workspace}/HRPeopleWorkspace.tsx`;
    const content = read(people);
    const changed = content.replace("name: departmentDraft.name.trim(),", 'name: uiCopy("wrong department"),');
    expect(changed).not.toBe(content);
    expect(digest(reviewedHRServerCalls(people, changed))).not.toBe(baseServerCalls[people]);
    const payroll = `${workspace}/HRPayrollWorkspace.tsx`;
    const changedPayroll = read(payroll).replace('uiCopy`تم اعتماد ${data.count} كشفاً للصرف`', 'uiCopy`تم اعتماد ${data.wrongCount} كشفاً للصرف`');
    expect(changedPayroll).not.toBe(read(payroll));
    expect(digest(reviewedHRServerCalls(payroll, changedPayroll))).not.toBe(baseServerCalls[payroll]);
  });

  it.each(["ar", "en"] as const)("display-copy callbacks preserve exact literal and interpolated message content in %s", (locale) => {
    const values: string[] = [];
    const Message = () => {
      const copy = useDisplayCopy();
      values.push(copy("تمت إضافة القسم"), copy`تم اعتماد ${3} كشفاً للصرف`);
      return null;
    };
    renderToStaticMarkup(createElement(DisplayLocaleContext.Provider, { value: locale }, createElement(Message)));
    expect(values).toEqual(["تمت إضافة القسم", "تم اعتماد 3 كشفاً للصرف"]);
  });

  it.each(Object.entries(integrationCalls))("limits the reviewed account integration calls in %s", (path, allowedCalls) => {
    expect(curatedCalls(path).map(call => call.callee), path).toEqual(allowedCalls);
  });

  it("verifies principals and employee scope through abortable direct calls, never a cached principal query", () => {
    const people = `${workspace}/HRPeopleAccountAccess.tsx`;
    const staff = `${workspace}/hrStaffAccountsAccess.tsx`;
    expect(callArgs(people, "client.users.me.query")).toEqual(["undefined", "{signal:controller.signal}"]);
    expect(callArgs(staff, "client.users.me.query")).toEqual(["undefined", "{signal}"]);
    expect(callArgs(people, "client.hr.employees.getById.query")).toEqual(["{id:employeeId}", "{signal:controller.signal}"]);
    expect(read(people)).toContain("if (!grantsReady)");
    expect(read(people)).toContain('employee?.id === employeeId && employee.storeId === storeId ? "ready" : "error"');
    for (const path of [people, staff]) {
      expect(read(path), path).toContain("sessionChangeStamp()");
      expect(read(path), path).toContain("subscribeToSessionChanges");
      expect(read(path), path).not.toContain("trpc.users.me.useQuery");
    }
  });

  it("keeps account management exclusive to a verified store owner, not HR grants or platform roles", () => {
    const owner = { openId: "fixture-owner", storeId: "fixture-store", role: "store_admin" };
    for (const allows of [canManageStaffAccounts, isHRPeopleAccountPrincipal]) {
      expect(allows(owner)).toBe(true);
      for (const role of ["user", "agent", "admin", "root", "owner", ""]) expect(allows({ ...owner, role }), role).toBe(false);
      expect(allows({ ...owner, openId: "" })).toBe(false);
      expect(allows({ ...owner, storeId: "" })).toBe(false);
      expect(allows(null)).toBe(false);
      expect(allows(undefined)).toBe(false);
    }
  });

  it("bounds account reads to fresh store data and preserves employee-only mutation payloads and link invalidations", () => {
    const path = `${workspace}/HRStaffAccountsPanel.tsx`;
    for (const callee of ["trpc.users.list.useQuery", "trpc.users.availableEmployeeProfiles.useQuery"]) {
      expect(callArgs(path, callee)).toEqual(["undefined", '{refetchOnMount:"always",staleTime:0}']);
    }
    expect(callArgs(path, "createMutation.mutate")).toEqual([compact(`{
      username,
      password: formData.password,
      displayName: formData.displayName || formData.username,
      role: "user",
      employeeId: formData.employeeId,
      permissions: newEmployeePermissionsPayload(newEmployeePermissions),
    }`)]);
    expect(callArgs(path, "updateMutation.mutate")).toEqual(["{openId:editingUser.openId,data:updateData,}"]);
    expect(callArgs(path, "changePasswordMutation.mutate")).toEqual(["{currentPassword:passwordData.currentPassword,newPassword:passwordData.newPassword,}"]);
    for (const callee of ["toggleActiveMutation.mutate", "deleteMutation.mutate"]) expect(callArgs(path, callee)).toEqual(["openId"]);
    for (const callee of ["utils.users.list.invalidate", "utils.users.availableEmployeeProfiles.invalidate", "utils.hr.employees.list.invalidate", "utils.permissions.get.invalidate"]) {
      expect(callArgs(path, callee)).toEqual([]);
    }
    const content = read(path);
    expect(content).toContain('account.role === "user" && account.storeId === principal.storeId');
    expect(content).toContain("account.employeeId === employeeId");
    expect(content).toContain("isCurrent() && users?.some(account => account.openId === openId)");
    expect(content).toContain("snapshotEmployeePermissions(RESTRICTED_EMPLOYEE_PERMISSIONS)");
    expect(content).toContain("employeeEditableKeys.map(key => [key, values[key] === true])");
  });

  it("preserves signed integer display boundaries and currency-partitioned totals", () => {
    const path = `${workspace}/HRPayrollWorkspace.tsx`;
    const names = ["payrollCurrencyAmount", "payrollCurrencyTotals", "formatPayrollMoney", "formatStoredMoney", "formatSignedMoney", "payrollName"];
    expect(digest(protectedFunctions(path, names, source))).toBe("f037ab0745d95e1ddbf40b7918d7a9dfec960963bd8a5506fb4b1bc19a738ab7");
  });

  it("preserves historical v1 and current missing-checkout v2 evidence classification and monetary display", () => {
    const path = `${workspace}/HRDailyDeductionReport.tsx`;
    const names = ["money", "minutes", "hasHistoricalVerifiedEvidence", "needsCurrentMissingCheckoutReview", "verification", "missingCheckoutLateAmount", "notable"];
    expect(digest(protectedFunctions(path, names, source))).toBe("d860209ea1acb86270ac35d182ada82f7f5d5b289e9cee97ab48b851aea42194");
  });

  it("keeps exactly six independent lazy workspace destinations and no stacked attendance/payroll demo", () => {
    expect(HR_WORKSPACE_DESTINATIONS.map((item) => item.id)).toEqual(["people", "attendance", "schedule", "time-off", "entitlements", "payroll"]);
    const root = read("client/src/pages/HRManagement.tsx");
    expect(root).toContain("switch (resolution.destination)");
    expect(root).toContain("canOpenHRDestination(item.id, canView, canManage)");
    expect(root).not.toContain("trpc.");
    expect(root).not.toContain("HRSmartAttendance");
    expect(root).toContain('import "@/styles/pearl-10-hr.css"');
  });

  it("retains permission-gated on-demand evidence, confirmed-only pay and paid-only reversal", () => {
    const payroll = read(`${workspace}/HRPayrollWorkspace.tsx`);
    expect(payroll).toContain('canView("hrPayroll") && canView("hrAttendance")');
    expect(payroll).toContain("reportAllowed && deductionReportTarget");
    expect(payroll).toContain('selectedPayroll.status !== "confirmed"');
    expect(payroll).toContain('selectedPayroll.status !== "paid"');
    expect(payroll).toContain("sequence.current += 1");
    const attendance = read(`${workspace}/HRAttendanceWorkspace.tsx`);
    expect(attendance).toContain("enabled: auditOpen");
    expect(attendance).toContain('row.source === "punch"');
    expect(attendance).toContain("&& date < today");
    expect(attendance).toContain("&& !row.correction");
    expect(attendance).toContain("لا يُعامل الخروج المفقود كغياب أو نصف يوم تلقائياً");
  });

  it("inherits locale direction and preserves numeric isolates", () => {
    for (const path of paths) expect(read(path)).not.toContain('dir="rtl"');
    for (const name of ["HRPayrollWorkspace", "HRAttendanceWorkspace"]) {
      const content = read(`${workspace}/${name}.tsx`);
      expect(content).toContain("useWorkspaceLanguage");
      expect(content).toContain('dir="ltr"');
    }
  });

  it("uses scoped Pearl tokens, logical sizing, 44px controls, contained tables and safe areas", () => {
    const css = read("client/src/styles/pearl-10-hr.css");
    for (const token of ["#F5F6F8", "#FFFFFF", "#DCE1E7", "#18283E", "#5D6A7A", "#25634A", "#815800", "#9C3542"]) expect(css).toContain(token);
    expect(css).toContain("min-block-size: 44px");
    expect(css).toContain("env(safe-area-inset-bottom)");
    expect(css).toContain("border-inline-start");
    expect(css).toContain("contain: paint");
    expect(css).toContain("prefers-reduced-motion");
    expect(css).not.toMatch(/(?:^|\})\s*(?:html|body|#root)[^{]*\{/m);
    for (const path of paths) expect(read(path), path).not.toContain("--counter-orange");
  });
});
