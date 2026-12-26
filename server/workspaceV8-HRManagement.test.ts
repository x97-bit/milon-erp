/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reviewedLocalizedHRServerCalls as reviewedHRServerCalls } from "./fixtures/hr/reviewedPresentationContracts";

const mocks = vi.hoisted(() => ({
  createOptions: {} as any,
  create: { mutate: vi.fn(), isPending: false },
  mutation: { mutate: vi.fn(), isPending: false },
  success: vi.fn(), error: vi.fn(),
  invalidate: vi.fn(),
  me: vi.fn(),
}));
const liveClient = vi.hoisted(() => ({ users: { me: { query: mocks.me } } }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({
  isLoading: false, isError: false,
  // The employee-record scenarios need these grants, not owner/account powers.
  canView: (key: string) => ["hrEmployees", "hrPayroll"].includes(key),
  canManage: (key: string) => ["hrEmployees", "hrPayroll"].includes(key),
}) }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ client: liveClient, hr: { employees: { invalidate: mocks.invalidate }, departments: { invalidate: mocks.invalidate }, payroll: { invalidate: mocks.invalidate } } }),
  hr: {
    employees: {
      list: { useQuery: () => ({ data: [], isLoading: false, isFetching: false, refetch: vi.fn() }) },
      getById: { useQuery: () => ({ data: null, refetch: vi.fn() }) },
      performance: { useQuery: () => ({ data: [], isLoading: false, isFetching: false }) },
      create: { useMutation: (options: any) => { mocks.createOptions = options; return mocks.create; } },
      update: { useMutation: () => mocks.mutation },
      delete: { useMutation: () => mocks.mutation },
    },
    departments: {
      list: { useQuery: () => ({ data: [], isLoading: false }) },
      create: { useMutation: () => mocks.mutation },
      update: { useMutation: () => mocks.mutation },
      delete: { useMutation: () => mocks.mutation },
    },
  },
} }));
vi.mock("@/components/counter/CounterPage", () => ({ CounterToolbar: ({ children, className, label }: any) => createElement("div", { className, "aria-label": label }, children) }));
vi.mock("@/components/ui/alert-dialog", () => {
  const part = ({ children, ...props }: any) => createElement("div", props, children);
  const button = ({ children, ...props }: any) => createElement("button", props, children);
  return {
    AlertDialog: ({ open, children, onOpenChange }: any) => open ? createElement("div", { role: "alertdialog" }, createElement("button", { onClick: () => onOpenChange(false), "data-stay": true }, "البقاء في المهمة"), children) : null,
    AlertDialogContent: part, AlertDialogHeader: part, AlertDialogTitle: part, AlertDialogDescription: part, AlertDialogFooter: part,
    AlertDialogCancel: () => null, AlertDialogAction: button,
  };
});
import HRPeopleWorkspace from "@/components/hr/workspace/HRPeopleWorkspace";

let root: Root;
let host: HTMLDivElement;
const render = async () => { await act(async () => root.render(createElement(HRPeopleWorkspace))); };
const click = async (text: string) => {
  const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text);
  expect(button, `button ${text}`).toBeTruthy();
  await act(async () => button!.click());
};
const input = async (id: string, value: string) => {
  await act(async () => {
    const element = host.querySelector<HTMLInputElement>(`#${id}`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
beforeEach(async () => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.create.isPending = false;
  mocks.create.mutate.mockReset(); mocks.success.mockReset(); mocks.error.mockReset();
  mocks.invalidate.mockReset();
  mocks.me.mockReset().mockResolvedValue({ openId: "fixture-hr-user", storeId: "fixture-store", role: "user" });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await render();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("HR v8 bounded employee UI", () => {
  it("connects task heading, search label and employee select labels", async () => {
    expect(host.querySelector("#hr-people-directory-title")?.textContent).toBe("دليل الموظفين");
    expect(host.querySelector('label[for="hr-people-search"]')).toBeTruthy();
    expect(mocks.me).toHaveBeenCalledWith(undefined, { signal: expect.any(AbortSignal) });
    expect([...host.querySelectorAll("button")].some(button => button.textContent === "حسابات الموظفين")).toBe(false);
    await click("إضافة موظف");
    for (const id of ["department", "employment", "salary-currency", "gender"]) {
      expect(host.querySelector(`label[for="hr-people-${id}"]`)).toBeTruthy();
      expect(host.querySelector(`#hr-people-${id}`)).toBeTruthy();
    }
  });
  it("keeps the edited draft until explicit local discard", async () => {
    await click("إضافة موظف"); await input("hr-people-name", "مسودة صناعية");
    await click("العودة إلى الدليل");
    expect(host.querySelector('[role="alertdialog"]')).toBeTruthy();
    expect(host.querySelector<HTMLInputElement>("#hr-people-name")?.value).toBe("مسودة صناعية");
    await click("البقاء في المهمة");
    expect(host.querySelector<HTMLInputElement>("#hr-people-name")?.value).toBe("مسودة صناعية");
    await click("إلغاء"); await click("تجاهل المسودة");
    expect(host.querySelector("#hr-people-directory-title")).toBeTruthy();
    expect(mocks.create.mutate).not.toHaveBeenCalled();
  });
  it("does not announce success or discard a draft on rejected create, and preserves payload", async () => {
    await click("إضافة موظف"); await input("hr-people-name", "  مسودة صناعية  ");
    await click("حفظ ملف الموظف");
    const payload = mocks.create.mutate.mock.calls[0][0];
    expect(payload).toEqual({ name: "مسودة صناعية", hireDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), employmentType: "full_time", baseSalary: 0, salaryCurrency: "IQD" });
    await act(async () => mocks.createOptions.onError(new Error("رفض صناعي")));
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledWith("رفض صناعي");
    expect(host.querySelector<HTMLInputElement>("#hr-people-name")?.value).toBe("  مسودة صناعية  ");
    expect(host.querySelector("#hr-people-create-title")).toBeTruthy();
  });
  it("blocks local exits while save is pending and resets only on confirmed success", async () => {
    await click("إضافة موظف"); await input("hr-people-name", "مسودة صناعية");
    await click("حفظ ملف الموظف"); mocks.create.isPending = true; await render();
    for (const label of ["إلغاء", "العودة إلى الدليل"]) {
      const target = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === label)!;
      expect(target.disabled).toBe(true); await act(async () => target.click());
    }
    expect(host.querySelector<HTMLInputElement>("#hr-people-name")?.value).toBe("مسودة صناعية");
    expect(mocks.success).not.toHaveBeenCalled();
    mocks.create.isPending = false;
    await act(async () => mocks.createOptions.onSuccess());
    expect(host.querySelector("#hr-people-directory-title")).toBeTruthy();
    expect(mocks.success).toHaveBeenCalledTimes(1);
    expect(mocks.success).toHaveBeenCalledWith("تمت إضافة الموظف بنجاح");
    expect(mocks.invalidate).toHaveBeenCalledTimes(1);
  });
  it("distinguishes the unapplied evidence period from an empty applied result", async () => {
    await click("أدلة الأداء");
    expect(host.textContent).toContain("اختر فترة ثم اضغط تطبيق الفترة لقراءة أدلة الأداء.");
    expect(host.textContent).not.toContain("لا توجد أدلة أداء ضمن الفترة المطبقة.");
    await click("تطبيق الفترة");
    expect(host.textContent).toContain("لا توجد أدلة أداء ضمن الفترة المطبقة.");
  });
});

const source = resolve(import.meta.dirname, "..");
const paths = ["client/src/pages/HRManagement.tsx", "client/src/components/hr/workspace/HRPeopleWorkspace.tsx", "client/src/components/hr/workspace/HRPayrollWorkspace.tsx", "client/src/components/hr/ShiftDeductionRules.tsx", "client/src/components/hr/HRShifts.tsx", "client/src/components/hr/WeeklyShiftEditor.tsx"];
function serverCallDigest(path: string) {
  const calls = reviewedHRServerCalls(path, readFileSync(resolve(source, path), "utf8"));
  const extra = calls.filter(call => call.startsWith("trpc.hr.payroll.update?.useMutation?.(") || call.startsWith("updateSalaryMutation.mutate("));
  if (path === paths[2]) {
      // Pin both new fields exactly, then verify the complete historical payload and callbacks.
      const extension = '    requestId: paymentRequest.current,\n    ...(bankEnabled && paymentMethod === "bank_transfer" && paymentBank ? { bank: paymentBank } : {}),\n';
      const pay = calls.filter(call => call.startsWith('markPaidMutation.mutate('));
      expect(pay).toHaveLength(1);
      expect(pay[0].startsWith('markPaidMutation.mutate({\n' + extension)).toBe(true);
      calls[calls.indexOf(pay[0])] = pay[0].replace(extension, '');
    expect(extra).toHaveLength(2);
    expect(createHash("sha256").update(JSON.stringify(extra)).digest("hex")).toBe("de62be5b6eb47ce06020628f9668e58689af0c9289503c7391b570b21ac2f41d");
  } else expect(extra).toEqual([]);
  return createHash("sha256").update(JSON.stringify(calls.filter(call => !extra.includes(call)))).digest("hex");
}
describe("HR v8 source-only checks", () => {
  it("parses only the six changed TSX files", () => {
    for (const path of paths) {
      const file = ts.createSourceFile(path, readFileSync(resolve(source, path), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      expect((file as ts.SourceFile & { parseDiagnostics: unknown[] }).parseDiagnostics, path).toHaveLength(0);
    }
  });
  it("preserves query, mutation payload and invalidation AST from 83f6de65 after reviewed display-only toast localization", () => {
    const hashes = ["4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945", "80d96ad360bee305aca081a0505b210e0f22a4ef8c0bcf5d2f87dabd5ce50838", "cdf18beed468a95de8902ccabe7cf721be7a869f5452701b5f43f741bb1d71dc", "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945", "b9e75dc8d3fe73027a7028ed85356942597d5b6f156f97b74e6488891508d4b9", "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945"];
    paths.forEach((path, i) => expect(serverCallDigest(path), path).toBe(hashes[i]));
  });
  it("renders all mobile performance evidence from the same existing fields", () => {
    const people = readFileSync(resolve(source, paths[1]), "utf8");
    const evidence = people.slice(people.indexOf("function PerformanceEvidence"));
    for (const field of ["maintenance.inProgress", "maintenance.delivered", "maintenance.chargeAmount", "cash.cashInIQD", "cash.cashOutIQD", "linkedAccount"]) expect(evidence).toContain(field);
    expect(evidence).toContain("{maintenance(row)}"); expect(evidence).toContain("{cash(row)}"); expect(evidence).toContain("{link(row)}");
    expect(evidence).not.toContain("trpc.");
  });
});
