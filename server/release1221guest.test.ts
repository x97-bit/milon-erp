/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirectRow } from "./directStatements";

const h = vi.hoisted(() => ({
  locale: "en",
  grants: ["sales", "maintenance"] as string[],
  calls: [] as { path: string; input: unknown; enabled: boolean }[],
  report: undefined as any,
  reportReads: vi.fn(),
  write: vi.fn(),
  setData: vi.fn(),
  preferences: { version: 0, settings: { stars: [], recent: [], list: false } },
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({ locale: h.locale }),
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ canView: (key: string) => h.grants.includes(key) }),
}));
vi.mock("@/components/statements/PartyPanel", () => ({
  PartyPanel: ({ item }: any) => createElement("div", { "data-selected-account": item.key }, item.name),
}));
vi.mock("@/components/statements/PartyEditor", () => ({ NewParty: () => null }));
vi.mock("@/components/statements/reportExports", () => ({
  downloadReportCsv: vi.fn(), downloadReportExcel: vi.fn(), printReport: vi.fn(),
}));
vi.mock("@/lib/trpc", () => {
  function query(path: string, input: unknown, options: any = {}) {
    h.calls.push({ path, input, enabled: options.enabled !== false });
    // Model a query request on mount/input change, not on local-filter renders.
    React.useEffect(() => {
      if (path === "directStatements.report" && options.enabled !== false)
        h.reportReads(input);
    }, [path, JSON.stringify(input), options.enabled]);
    const data = path === "directStatements.report" ? h.report
      : path === "partyDirectory.preferences" ? h.preferences
        : path === "partyBrowse.list" ? {
          items: [{ key: "customer:synthetic", kind: "customer", name: "SYNTHETIC ACCOUNT", code: "SYNTHETIC-CODE", metric: "due", iqd: 100 }],
          total: 1, more: false,
        } : undefined;
    return { data, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  }
  function node(path = ""): any {
    return new Proxy(() => undefined, { get(_, prop) {
      const key = String(prop);
      if (key === "useQuery") return (input: unknown, options: unknown) => query(path, input, options);
      if (key === "useMutation") return () => ({ mutateAsync: h.write });
      if (key === "useUtils") return () => ({
        partyDirectory: { preferences: { setData: h.setData } },
        partyBrowse: { invalidate: vi.fn() },
      });
      return node(path ? `${path}.${key}` : key);
    } });
  }
  return { trpc: node() };
});
import { Hub } from "@/components/statements/Hub";
import { DirectStatement } from "@/components/statements/DirectStatement";

function row(id: string, audience: DirectRow["audience"], overrides: Partial<DirectRow> = {}): DirectRow {
  return {
    id, audience, kind: "sale", date: "2026-12-05", reference: `SN-${id}`,
    originalReference: `SN-${id}`, identity: `IDENTITY-${id}`, seller: "SELLER",
    employeeKey: "seller", currency: "IQD", amount: 100, affectsDirectNet: true,
    channel: "cash", direction: "in", quantity: 1, ...overrides,
  };
}
function report(rows = [row("guest-sale", "guest"), row("registered-sale", "registered")]) {
  return {
    storeId: "synthetic-store", dateFrom: "2026-12-01", dateTo: "2026-12-21", rows,
    sections: { sales: true, returns: true, repairs: true, delivery: true, costs: false },
    warnings: [], excluded: { ambiguous: 0, usd: 0, invalid: 0, revision: 0 },
    incomplete: false, employees: [], products: [],
  };
}
let root: Root | undefined;
let container: HTMLDivElement;
async function render(Component: React.ComponentType<any> = Hub, props = {}) {
  if (!root) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(createElement(Component, props)));
}
async function click(selector: string) {
  const element = container.querySelector<HTMLButtonElement>(selector);
  expect(element).not.toBeNull();
  await act(async () => element!.click());
}
async function change(selector: string, value: string) {
  const element = container.querySelector<HTMLSelectElement | HTMLInputElement>(selector)!;
  expect(element).not.toBeNull();
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}
function identity() {
  return container.querySelector<HTMLSelectElement>(".xd-refine label:nth-child(2) select")!;
}
function ids() {
  return [...container.querySelectorAll(".xd-table-wrap tbody tr")].map(tr => tr.querySelector("td:nth-child(3) small")?.textContent);
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  h.locale = "en";
  h.grants = ["sales", "maintenance"];
  h.calls = [];
  h.report = report();
  h.reportReads.mockReset();
  h.write.mockReset().mockImplementation(async ({ settings }) => ({ settings, version: 1 }));
  h.setData.mockReset();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, "", "/account-statements?tab=customers&reviewKind=debt&keep=synthetic");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  vi.unstubAllGlobals();
});

describe("release 1221 proven walk-in statement entry", () => {
  it("is discoverable but lazy, filters proven guests only, clears selection and returns to accounts without reopening it", async () => {
    await render();
    expect(container.querySelectorAll('[data-filter="direct"]')).toHaveLength(1);
    expect(container.querySelector('[data-filter="guest"]')).toBeNull();
    expect(container.querySelector('[data-filter="direct"]')?.getAttribute("title")).toContain("walk-in sales");
    expect(h.calls.every(call => ["partyBrowse.list", "partyDirectory.preferences"].includes(call.path))).toBe(true);
    expect(h.reportReads).not.toHaveBeenCalled();
    await click(".sh-pick");
    expect(container.querySelector("[data-selected-account]")).not.toBeNull();
    // Choosing an existing account retains its pre-existing recent-preference behavior.
    h.write.mockClear();
    await click('[data-filter="direct"]');
    await change(".xd-refine label:nth-child(2) select", "guest");
    expect(container.querySelector("[data-selected-account]")).toBeNull();
    expect(identity().value).toBe("guest");
    expect(ids()).toEqual(["guest-sale"]);
    expect(identity().selectedOptions[0].textContent).toBe("Proven walk-in");
    expect(container.querySelectorAll('.xd-refine option[value="guest"]')).toHaveLength(1);
    expect(new URLSearchParams(window.location.search).get("audience")).toBe("guest");
    expect(new URLSearchParams(window.location.search).has("reviewKind")).toBe(false);
    expect(new URLSearchParams(window.location.search).get("keep")).toBe("synthetic");
    expect(h.calls.filter(call => call.path === "partyBrowse.list").at(-1)?.enabled).toBe(false);
    expect(h.reportReads).toHaveBeenCalledTimes(1);
    expect(h.write).not.toHaveBeenCalled();
    await click(".pc-head .pc-actions button:first-child");
    expect(container.querySelector(".xd-root")).toBeNull();
    expect(container.querySelector("[data-selected-account]")).toBeNull();
    expect(container.querySelector(".sh-card")?.getAttribute("data-active")).toBe("false");
    expect(new URLSearchParams(window.location.search).has("audience")).toBe(false);
    expect(h.write).not.toHaveBeenCalled();
  });

  it("keeps all direct sales and identity choices and switches an already-open report without a new read", async () => {
    await render();
    await click('[data-filter="direct"]');
    expect(identity().value).toBe("all");
    expect(ids()).toEqual(["guest-sale", "registered-sale"]);
    await change(".xd-refine label:nth-child(2) select", "guest");
    expect(identity().value).toBe("guest");
    expect(ids()).toEqual(["guest-sale"]);
    await change(".xd-refine label:nth-child(2) select", "registered");
    expect(ids()).toEqual(["registered-sale"]);
    expect(new URLSearchParams(window.location.search).get("audience")).toBe("registered");
    expect(identity().value).toBe("registered");
    expect(identity().selectedOptions[0].textContent).toBe("Registered customer");
    await change(".xd-refine label:nth-child(2) select", "all");
    expect(ids()).toEqual(["guest-sale", "registered-sale"]);
    expect(new URLSearchParams(window.location.search).has("audience")).toBe(false);
    await change(".xd-refine label:nth-child(2) select", "guest");
    await change(".xd-refine label:nth-child(2) select", "all");
    expect(identity().value).toBe("all");
    expect(h.reportReads).toHaveBeenCalledTimes(1);
    expect(h.write).not.toHaveBeenCalled();
  });

  it("preserves activity, payment, search, draft dates and page size while filtering by identity", async () => {
    h.report = report([
      row("guest-return", "guest", { kind: "return", channel: "electronic", amount: -50, direction: "out" }),
      row("registered-return", "registered", { kind: "return", channel: "electronic", amount: -50, direction: "out" }),
      row("guest-cash", "guest"),
    ]);
    await render();
    await click('[data-filter="direct"]');
    await change(".xd-refine label:first-child select", "return");
    await change(".xd-refine label:nth-child(3) select", "electronic");
    await change(".xd-search input", "return");
    await change(".xd-filters input:first-of-type", "2026-12-03");
    await change(".xd-pagination select", "50");
    const queryInput = h.reportReads.mock.calls[0][0];
    await change(".xd-refine label:nth-child(2) select", "guest");
    expect(ids()).toEqual(["guest-return"]);
    expect(container.querySelector<HTMLSelectElement>(".xd-refine label:first-child select")?.value).toBe("return");
    expect(container.querySelector<HTMLSelectElement>(".xd-refine label:nth-child(3) select")?.value).toBe("electronic");
    expect(container.querySelector<HTMLInputElement>(".xd-search input")?.value).toBe("return");
    expect(container.querySelector<HTMLInputElement>(".xd-filters input:first-of-type")?.value).toBe("2026-12-03");
    expect(container.querySelector<HTMLSelectElement>(".xd-pagination select")?.value).toBe("50");
    await change(".xd-refine label:nth-child(2) select", "all");
    expect(ids()).toEqual(["guest-return", "registered-return"]);
    expect(h.reportReads).toHaveBeenCalledTimes(1);
    expect(h.calls.filter(call => call.path === "directStatements.report").every(call => JSON.stringify(call.input) === JSON.stringify(queryInput))).toBe(true);
    expect(h.write).not.toHaveBeenCalled();
  });

  it("resets pagination when the audience selector changes an open report's identity", async () => {
    h.report = report(Array.from({ length: 60 }, (_, index) => row(
      `event-${index}`, index % 2 ? "registered" : "guest",
    )));
    await render();
    await click('[data-filter="direct"]');
    await click('.xd-pagination button[aria-label="Next page"]');
    expect(container.querySelector(".xd-pagination span")?.textContent).toBe("2 / 3 · 60");
    await change(".xd-refine label:nth-child(2) select", "guest");
    expect(container.querySelector(".xd-pagination span")?.textContent).toBe("1 / 2 · 30");
    expect(ids()[0]).toBe("event-0");
    expect(ids().every(id => Number(id?.split("-")[1]) % 2 === 0)).toBe(true);
    await click('.xd-pagination button[aria-label="Next page"]');
    await change(".xd-refine label:nth-child(2) select", "all");
    expect(container.querySelector(".xd-pagination span")?.textContent).toBe("1 / 3 · 60");
    expect(h.reportReads).toHaveBeenCalledTimes(1);
    expect(h.write).not.toHaveBeenCalled();
  });

  it.each([
    ["ar", "زائر موثّق", "rtl"],
    ["en", "Proven walk-in", "ltr"],
    ["ckb", "میوانی سەلمێنراو", "rtl"],
  ])("localizes the identity choice in %s and preserves report direction", async (locale, label, direction) => {
    h.locale = locale;
    await render();
    expect(container.querySelector('[data-filter="direct"]')?.getAttribute("title")).toBeTruthy();
    await click('[data-filter="direct"]');
    expect(identity().querySelector('option[value="guest"]')?.textContent).toBe(label);
    await change(".xd-refine label:nth-child(2) select", "guest");
    expect(container.querySelector(".xd-root")?.getAttribute("dir")).toBe(direction);
    expect(identity().value).toBe("guest");
    expect(h.write).not.toHaveBeenCalled();
  });

  it("does not bypass existing direct-section visibility with a guest URL", async () => {
    h.grants = [];
    window.history.replaceState(null, "", "/account-statements?tab=direct&audience=guest");
    await render();
    expect(container.querySelector('[data-filter="guest"]')).toBeNull();
    expect(container.querySelector('[data-filter="direct"]')).toBeNull();
    expect(container.querySelector(".xd-root")).toBeNull();
    expect(h.reportReads).not.toHaveBeenCalled();
  });

  it("accepts only known identity URL values and maintains standalone report filtering", async () => {
    window.history.replaceState(null, "", "/account-statements?tab=direct&audience=missing-profile");
    await render();
    expect(identity().value).toBe("all");
    expect(ids()).toEqual(["guest-sale", "registered-sale"]);
    await act(async () => root!.unmount());
    root = undefined;
    container.remove();
    await render(DirectStatement, { lang: "en" });
    await change(".xd-refine label:nth-child(2) select", "guest");
    expect(ids()).toEqual(["guest-sale"]);
    await change(".xd-refine label:nth-child(2) select", "all");
    expect(ids()).toEqual(["guest-sale", "registered-sale"]);
    expect(h.write).not.toHaveBeenCalled();
  });
});
