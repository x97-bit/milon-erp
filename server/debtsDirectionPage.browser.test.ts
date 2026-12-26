/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { summarizeDebts } from "../shared/debtDirection";
import { debtSearchFixturePage1218 } from "./debtPagedSearchFixture1218.testHelper";

const today = "2026-10-21";
const debtRows = [
  { id: "d-r1", customerName: "زبون لنا", customerPhone: "07700000001", description: "شاشة", direction: "receivable", currency: "IQD", totalAmount: "450000.00", paidAmount: "50000.00", remainingAmount: "400000.00", status: "active", createdAt: `${today}T08:00:00.000Z`, dueDate: null, notes: null },
  { id: "d-p1", customerName: "محل الأمين", customerPhone: null, description: "بضاعة بالدين", direction: "payable", currency: "IQD", totalAmount: "600000.00", paidAmount: "100000.00", remainingAmount: "500000.00", status: "active", createdAt: `${today}T09:00:00.000Z`, dueDate: null, notes: null },
];
const summary = summarizeDebts(debtRows);
const stats = {
  totalDebts: 1, activeDebts: 1, paidDebts: 0, overdueDebts: 0,
  totalIQD: summary.receivable.totalIQD, remainingIQD: summary.receivable.remainingIQD, paidIQD: summary.receivable.paidIQD,
  totalUSD: 0, remainingUSD: 0, paidUSD: 0,
  allRecords: 2, receivable: summary.receivable, payable: summary.payable, netIQD: summary.netIQD, netUSD: summary.netUSD,
};

const mutations: Record<string, ReturnType<typeof vi.fn>> = {};
const permissionState = { canAccounting: true, canOpen: true };
const drawer = vi.hoisted(() => ({ profileId: "" }));
vi.mock("@/components/sales/pos/CustomerCard", () => ({ CustomerCard: (props: any) => { drawer.profileId = props.profile.id; return null; } }));

const loadStatement = vi.fn((_input: { id: string }): unknown => undefined);
function queryResult(path: string, input?: unknown) {
  const data = path === "debts.searchPage" ? debtSearchFixturePage1218(debtRows, input) : path === "debts.stats" ? stats : path === "debts.getPayments" ? [] : path === "customerDirectory.workflowAvailability" ? { enabled: false, required: false } : undefined;
  return { data, error: null, isLoading: false, isFetching: false, refetch: vi.fn().mockResolvedValue({ data }) };
}
function createTrpcNode(path = ""): any {
  return new Proxy(() => undefined, {
    get(_target, property) {
      const key = String(property);
      if (key === "useQuery" && path === "debts.statement") return (input: { id: string }, options?: {enabled?: boolean}) => ({
        ...queryResult(path), data: options?.enabled === false ? undefined : loadStatement(input),
      });
      if (key === "useQuery") return (input: unknown) => queryResult(path, input);
      if (key === "useMutation") return () => {
        mutations[path] ||= vi.fn();
        return { mutate: mutations[path], isPending: false };
      };
      if (key === "useUtils") return () => createTrpcNode("utils");
      if (key === "invalidate" || key === "prefetch") return vi.fn().mockResolvedValue(undefined);
      return createTrpcNode(path ? `${path}.${key}` : key);
    },
  });
}

vi.mock("@/lib/trpc", () => ({ trpc: createTrpcNode() }));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canManage: (page: string) => (page === "accounting" ? permissionState.canAccounting : true),
    canView: () => true,
    isAdmin: false,
    permissions: { salesAdd: permissionState.canOpen },
    isLoading: false,
  }),
}));

import Debts from "@/pages/Debts";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function renderPage(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(Debts)));
}
const buttons = () => Array.from(document.body.querySelectorAll("button"));
const byText = (text: string) => buttons().find((b) => b.textContent?.includes(text));
async function click(el: Element | undefined | null) {
  expect(el, "element to click").toBeTruthy();
  await act(async () => (el as HTMLElement).click());
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of Object.keys(mutations)) delete mutations[key];
  permissionState.canAccounting = true;
  permissionState.canOpen = true;
  drawer.profileId = "";
  loadStatement.mockReset();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  document.body.innerHTML = "";
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("debt grid inspector", () => {
  const history = {
    kind: "debt", id: "d-r1", currency: "IQD", direction: "receivable", warnings: [],
    registeredTotal: 450000, registeredPaid: 50000, currentBalance: 400000,
    rows: [{id: "receipt-1", description: "Only this account", increase: 0, decrease: 50000, date: today}],
  };
  it("loads only the selected ID and never carries a namesake's history or payout rights forward", async () => {
    const original = debtRows[1].customerName;
    debtRows[1].customerName = debtRows[0].customerName;
    permissionState.canAccounting = false;
    loadStatement.mockReturnValue(history);
    try {
      await renderPage(1500);
      expect(loadStatement).not.toHaveBeenCalled();
      await click(container?.querySelector('[data-account-id="d-r1"]'));
      expect(loadStatement).toHaveBeenLastCalledWith({id: "d-r1"});
      expect(document.querySelector('#db-inspector .db-events')?.textContent).toContain("Only this account");
      await click(container?.querySelector('[data-account-id="d-p1"]'));
      expect(loadStatement).toHaveBeenLastCalledWith({id: "d-p1"});
      expect(document.querySelector('#db-inspector .db-hero')?.textContent).toContain("500,000");
      expect(document.querySelector('#db-inspector .db-events')).toBeNull();
      expect(document.querySelector('#db-inspector [data-debt-payment="payable"]:disabled')).toBeTruthy();
      await click(container?.querySelector('[data-view="list"]'));
      expect(document.querySelector('#db-inspector')).toBeNull();
      expect(container?.querySelectorAll('.pearl-08-account-row')).toHaveLength(2);
      await click(container?.querySelector('[data-view="grid"]'));
      expect(container?.querySelectorAll('.db-select')).toHaveLength(2);
      expect(document.querySelector('#db-inspector')).toBeNull();
    } finally { debtRows[1].customerName = original; }
  });
  it.each([{currency: "USD"}, {currentBalance: 399999}, {id: "different"}, {warnings: ["unconfirmed"]}])(
    "withholds mismatched or flagged history: %j", async mismatch => {
      loadStatement.mockReturnValue({...history, ...mismatch});
      await renderPage(1500);
      await click(container?.querySelector('[data-account-id="d-r1"]'));
      expect(document.querySelector('#db-inspector [role="alert"]')).toBeTruthy();
      expect(document.querySelector('#db-inspector .db-events')).toBeNull();
      expect(document.querySelector('#db-inspector .db-hero')?.textContent).toContain("400,000");
    });
});

describe.each([390, 1280])("debts page with لنا and علينا at %ipx", (width) => {
  it("marks standalone receivables but never a supplier payable as an unassigned customer", async () => {
    await renderPage(width);
    expect(container?.querySelectorAll('[data-unassigned-debt]')).toHaveLength(1);
    expect(byText("ملف الزبون")).toBeUndefined();
  });
  it.each([true, false])("opens only the exact linked profile with customer access %s", async allowed => {
    permissionState.canOpen = allowed;
    const row = debtRows[0] as typeof debtRows[number] & {customerProfileId?: string};
    row.customerProfileId = "profile-real";
    try {
      await renderPage(width);
      expect(container?.querySelectorAll('[data-unassigned-debt]')).toHaveLength(0);
      if (allowed) {
        await click(byText("ملف الزبون"));
        await act(async () => { await vi.dynamicImportSettled(); });
        expect(drawer.profileId).toBe("profile-real");
      } else {
        expect(byText("ملف الزبون")).toBeUndefined();
        expect(drawer.profileId).toBe("");
      }
    } finally { delete row.customerProfileId; }
  });
  it("shows what is owed to us, what we owe, and the net", async () => {
    await renderPage(width);
    const summaryBox = container?.querySelector('[data-testid="debts-summary"]');
    const text = summaryBox?.textContent || "";
    expect(text).toContain("لنا · المتبقي عند الآخرين");
    expect(text).toContain("400,000");
    expect(text).toContain("علينا · المتبقي للآخرين");
    expect(text).toContain("500,000");
    expect(text).toContain("الصافي (لنا − علينا)");
    expect(text).toContain("100,000");
    expect(text).toContain("الصافي علينا");
    // Each card is tagged with its direction.
    expect(container?.querySelector('[data-debt-direction="receivable"]')?.textContent).toContain("دين لنا");
    expect(container?.querySelector('[data-debt-direction="payable"]')?.textContent).toContain("دين علينا");
  });

  it("filters by direction with the tabs", async () => {
    await renderPage(width);
    const tabs = container?.querySelector('[data-testid="debt-direction-tabs"]');
    const payableTab = Array.from(tabs?.querySelectorAll("button") || []).find((b) => b.textContent?.includes("ديون علينا"));
    await click(payableTab);
    expect(payableTab?.getAttribute("aria-pressed")).toBe("true");
    expect(container?.textContent).toContain("محل الأمين");
    expect(container?.textContent).not.toContain("زبون لنا");
    const receivableTab = Array.from(tabs?.querySelectorAll("button") || []).find((b) => b.textContent?.includes("ديون لنا"));
    await click(receivableTab);
    expect(container?.textContent).toContain("زبون لنا");
    expect(container?.textContent).not.toContain("محل الأمين");
  });

  it("asks for the direction when adding and sends it to the server", async () => {
    await renderPage(width);
    await click(byText("إضافة دين"));
    const choice = document.body.querySelector('[data-testid="debt-direction-choice"]');
    expect(choice?.textContent).toContain("دين لنا");
    expect(choice?.textContent).toContain("دين علينا");
    const payable = choice?.querySelector('[data-direction="payable"]');
    await click(payable);
    expect(payable?.getAttribute("aria-checked")).toBe("true");
    expect(document.body.textContent).toContain("اسم الدائن (لمن ندين)");
    const name = document.body.querySelector<HTMLInputElement>("#debt-party-name");
    const amount = Array.from(document.body.querySelectorAll<HTMLInputElement>('#debt-total-amount'))[0];
    const setValue = (input: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(async () => {
      setValue(name!, "محل النور");
      setValue(amount, "250000");
    });
    await click(byText("تسجيل دين علينا"));
    expect(mutations["debts.create"]).toHaveBeenCalledTimes(1);
    expect(mutations["debts.create"].mock.calls[0][0]).toMatchObject({ direction: "payable", customerName: "محل النور", totalAmount: 250000 });
  });

  it("blocks repaying a debt we owe without accounting permission, but still allows collecting", async () => {
    permissionState.canAccounting = false;
    await renderPage(width);
    const repay = buttons().find((b) => b.textContent?.trim() === "سداد");
    const collect = buttons().find((b) => b.textContent?.trim() === "تحصيل");
    expect(repay?.disabled).toBe(true);
    expect(repay?.getAttribute("title")).toContain("صلاحية إدارة الحسابات");
    expect(collect?.disabled).toBe(false);
  });
});
