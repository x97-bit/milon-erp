/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { v4statementFixture } from "./v4statementFixtures";

const state = vi.hoisted(() => ({
  language: "ar",
  queries: {} as Record<string, any>,
  inputs: [] as { path: string; input: unknown; options: unknown }[],
  grants: ["accounting"] as string[],
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    isRtl: state.language === "ar",
    text: (ar: string, en: string) => state.language === "ar" ? ar : en,
  }),
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ permissions:{}, canView: (grant: string) => state.grants.includes(grant), isLoading: false, isError: false, refetch: vi.fn() }),
}));
function routeNode(route = ""): any {
  return new Proxy(() => undefined, {
    get: (_target, prop) => {
      const key = String(prop);
      if (key === "useQuery") return (input: unknown, options: unknown) => {
        state.inputs.push({ path: route, input, options });
        return state.queries[route] || query(undefined, { isSuccess: false });
      };
      return routeNode(route ? `${route}.${key}` : key);
    },
  });
}
vi.mock("@/lib/trpc", () => ({ trpc: routeNode() }));
import AccountStatements, { ClassicStatements } from "@/pages/AccountStatements";

function query(data: unknown, overrides: Record<string, unknown> = {}) {
  return { data, isSuccess: true, isLoading: false, isFetching: false, isError: false, refetch: vi.fn(), ...overrides };
}
let root: Root | undefined;
let container: HTMLDivElement;
let open: ReturnType<typeof vi.spyOn>;
async function render(component=ClassicStatements) {
  if (!root) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => root?.render(createElement(component)));
}
async function select(label: string) {
  const button = [...container.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find(b => b.textContent?.includes(label));
  expect(button).toBeDefined();
  await act(async () => button?.click());
}
async function typeDate(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  state.language = "ar";
  state.queries = {};
  state.inputs = [];
  state.grants = ["accounting"];
  window.history.replaceState(null, "", "/account-statements?tab=customers");
  open = vi.spyOn(window, "open").mockReturnValue(null);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function customer() {
  state.queries["accounting.statements.customers"] = query([{
    name: "SYNTHETIC-CUSTOMER", invoices: 2, units: 3,
    salesTotal: { IQD: 1234, USD: 10 }, openDebt: { IQD: 100, USD: 0 },
    openInstallments: { IQD: 0, USD: 5 },
  }]);
  state.queries["accounting.statements.customer"] = query(v4statementFixture({ entries: [{
    id: "synthetic-entry", type: "purchase", description: "SYNTHETIC-ENTRY",
    date: "2026-11-01", debit: 100, credit: 0, runningBalance: 100,
  }] }));
}

describe("Workspace v8 AccountStatements presentation", () => {
  it("loads bounded customer pages explicitly and exports only after exact period completeness", async () => {
    customer(); state.language = "en";
    const initial = state.queries["accounting.statements.customer"].data as any;
    initial.paging.nextPage = 1; initial.periodTotalsByCurrency.IQD.entryCount = 2;
    await render(); await select("SYNTHETIC-CUSTOMER");
    const exports = () => [...container.querySelectorAll<HTMLButtonElement>("button")].filter(b => /PDF|CSV/.test(b.textContent || ""));
    expect(exports().every(b => b.disabled)).toBe(true);
    expect(state.inputs.filter(v => v.path === "accounting.statements.customer").at(-1)?.input).toMatchObject({ page: 0 });
    state.queries["accounting.statements.customer"] = query({ ...initial, entries: [{ ...initial.entries[0], id: "second", description: "SECOND-PAGE" }], paging: { ...initial.paging, page: 1, nextPage: null } });
    const next = [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Load next movement page");
    expect(next).toBeDefined(); await act(async () => next!.click());
    expect(state.inputs.filter(v => v.path === "accounting.statements.customer").at(-1)?.input).toMatchObject({ page: 1 });
    expect(container.textContent).toContain("SYNTHETIC-ENTRY"); expect(container.textContent).toContain("SECOND-PAGE");
    expect(exports().every(b => !b.disabled)).toBe(true);
  });
  it("labels balances, states export limits and provides a named keyboard-scroll table", async () => {
    customer();
    await render();
    await select("SYNTHETIC-CUSTOMER");
    expect(container.querySelector('[data-milon-page="AccountStatements"]')).not.toBeNull();
    expect(container.textContent).toContain("دين:");
    expect(container.textContent).toContain("أقساط:");
    expect(container.textContent).toContain("ملخص الحساب العام");
    expect(container.textContent).toContain("مع علامة اتجاه المبلغ (+ زيادة الرصيد، − خفضه)");
    expect(container.textContent).toContain("لا يضم المرجع");
    expect(container.textContent).toContain("تصدير CSV (Excel)");
    expect(container.textContent).toContain("1,234 IQD · $10.00");
    const region = container.querySelector('[role="region"][aria-label="جدول حركات ذمم العميل"]');
    expect(region?.getAttribute("tabindex")).toBe("0");
    expect(region?.getAttribute("aria-describedby")).toBe("account-statements-scroll-hint");
    expect(region?.querySelector("caption")?.textContent).toContain("IQD");
    const detail = state.inputs;
    expect(detail.some(call => call.path === 'statementDirectory.list')).toBe(false);
    expect(detail.some(call => call.path === "accounting.statements.customer")).toBe(true);
    expect(detail.every(call => call.path.startsWith("accounting.statements.customer"))).toBe(true);
    expect(container.querySelector('[role="tab"][data-state="active"]')?.textContent).toBe("حسابات الزبائن");
    expect(window.location.search).toBe("?tab=customers");
  });

  it("keeps customer date drafts and unchanged query input while awaiting data; rejected queries never export stale balances", async () => {
    customer();
    await render();
    await select("SYNTHETIC-CUSTOMER");
    const from = container.querySelector<HTMLInputElement>('input[aria-label="من تاريخ"]')!;
    const to = container.querySelector<HTMLInputElement>('input[aria-label="إلى تاريخ"]')!;
    expect(container.querySelector(`label[for="${from.id}"]`)?.textContent).toBe("من تاريخ");
    await typeDate(from, "2026-11-01");
    state.queries["accounting.statements.customer"].isFetching = true;
    await render();
    expect(container.querySelector('input[aria-label="من تاريخ"]')).toBe(from);
    expect(from.value).toBe("2026-11-01");
    expect(container.textContent).not.toContain("SYNTHETIC-ENTRY");
    await typeDate(to, "2026-11-20");
    expect(state.inputs.filter(v => v.path === "accounting.statements.customer").at(-1)?.input).toEqual({
      customerName: "SYNTHETIC-CUSTOMER", dateFrom: "2026-11-01", dateTo: "2026-11-20", page: 0,
    });
    state.queries["accounting.statements.customer"] = query({ entries: [{ description: "REJECTED-STALE-ENTRY" }] }, { isSuccess: false, isFetching: false, isError: true });
    await render();
    expect(from.value).toBe("2026-11-01");
    expect(to.value).toBe("2026-11-20");
    expect(container.textContent).not.toContain("REJECTED-STALE-ENTRY");
    const exports = [...container.querySelectorAll<HTMLButtonElement>("button")].filter(b => /PDF|CSV/.test(b.textContent || ""));
    expect(exports).toHaveLength(2);
    expect(exports.every(b => b.disabled)).toBe(true);
    await act(async () => exports.forEach(b => b.click()));
    expect(open).not.toHaveBeenCalled();
  });

  it("explains employee payroll-only export in English and still waits for every financial source", async () => {
    state.language = "en";
    state.grants = ["accounting", "hrEmployees", "hrPayroll", "hrAdvances", "hrRewards"];
    window.history.replaceState(null, "", "/account-statements?tab=employees");
    state.queries["hr.employees.list"] = query([{ id: "synthetic-employee", name: "SYNTHETIC-EMPLOYEE", baseSalary: 2000 }]);
    state.queries["hr.payroll.list"] = query([{ employeeId: "synthetic-employee", id: "synthetic-payroll", month: 11, year: 2026, netSalary: 9876, status: "paid" }]);
    state.queries["hr.advances.list"] = query([], { isFetching: true });
    state.queries["hr.rewardsPenalties.list"] = query([]);
    await render();
    await select("SYNTHETIC-EMPLOYEE");
    expect(container.textContent).not.toContain("9,876");
    expect(container.textContent).toContain("Export remains unavailable");
    state.queries["hr.advances.list"].isFetching = false;
    await render();
    expect(container.textContent).toContain("Current-month salaries");
    expect(container.textContent).toContain("CSV contains payroll rows only");
    expect(container.textContent).toContain("without a date filter");
    expect(container.textContent).toContain("Base salary:");
    expect(container.textContent).toContain("Print / save PDF");
  });
  it("does not mount an employee branch requested by URL without every required HR grant", async () => {
    customer();
    state.grants = ["accounting", "hrEmployees", "hrPayroll", "hrAdvances"];
    state.queries["hr.employees.list"] = query([{ id: "forbidden-employee", name: "FORBIDDEN-EMPLOYEE" }]);
    window.history.replaceState(null, "", "/account-statements?tab=employees");
    await render();
    expect(container.querySelector('[role="tab"][data-state="active"]')?.textContent).toBe("حسابات الزبائن");
    expect(container.textContent).toContain("SYNTHETIC-CUSTOMER");
    expect(container.textContent).not.toContain("FORBIDDEN-EMPLOYEE");
    expect(state.inputs.some(call => call.path.startsWith("hr."))).toBe(false);
  });
});

it("loads only the selected supplier statement, with no extra list of purchases or payments", async () => {
  state.grants = ["accounting", "purchases", "suppliers"];
  window.history.replaceState(null, "", "/account-statements?tab=suppliers");
  state.queries["suppliers.list"] = query([{ id: "s-one", name: "TEST-SUPPLIER" }]);
  state.queries["accounting.statements.supplier"] = query(v4statementFixture({ entries: [] }, { id: "s-one" }));
  await render();
  await select("TEST-SUPPLIER");
  expect(state.inputs).toContainEqual(expect.objectContaining({
    path: "accounting.statements.supplier", input: expect.objectContaining({ supplierId: "s-one" }), options: { enabled: true },
  }));
  expect(state.inputs.some(call => /^supplier(Payments|Purchases)\./.test(call.path))).toBe(false);
});

it('uses only the scoped page and preferences on hub entry; no legacy directory or eager reports', async()=>{
 state.queries['partyBrowse.list']=query({items:[{key:'customer:abc',kind:'customer',name:'Shared',code:'CHK',metric:'due',iqd:150,usd:0}],more:false,total:1});
 await render(AccountStatements);
 expect(container.querySelectorAll('.sh-card')).toHaveLength(1);
 expect(container.querySelector('.sh-card')?.textContent).toContain('150');
 expect(state.inputs.every(x=>['partyBrowse.list','partyDirectory.preferences'].includes(x.path))).toBe(true);
 expect(state.inputs.find(x=>x.path==='partyBrowse.list')?.input).toMatchObject({filter:'customer',q:'',offset:0});
 state.queries['partyBrowse.list']={...state.queries['partyBrowse.list'],isError:true};await render(AccountStatements);
 expect(container.querySelector('.sh-card')).toBeNull();expect(container.querySelector('[role=alert]')?.textContent).toContain('تعذّر تحميل الحسابات');
});
