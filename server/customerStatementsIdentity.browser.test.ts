/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { v4statementFixture } from "./v4statementFixtures";

const state = vi.hoisted(() => ({
  language: "en", rows: [] as any[], ledger: {} as any,
  inputs: [] as Array<{ input: any; options: any }>,
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  isRtl: state.language === "ar", text: (ar: string, en: string) => state.language === "ar" ? ar : en,
}) }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({
  canView: (grant: string) => grant === "accounting", isLoading: false, isError: false, refetch: vi.fn(),
}) }));
function routeNode(route = ""): any {
  return new Proxy(() => undefined, { get: (_target, prop) => {
    const key = String(prop);
    if (key === "useQuery") return (input: any, options: any) => {
      if (route === "accounting.statements.customer") {
        state.inputs.push({ input, options });
        return state.ledger;
      }
      return query(route === "accounting.statements.customers" ? state.rows : undefined);
    };
    return routeNode(route ? `${route}.${key}` : key);
  } });
}
vi.mock("@/lib/trpc", () => ({ trpc: routeNode() }));
import { ClassicStatements as AccountStatements } from "@/pages/AccountStatements";
function query(data: any, overrides: any = {}) {
  return { data, isSuccess: true, isLoading: false, isFetching: false, isError: false, refetch: vi.fn(), ...overrides };
}
const name = "SYNTHETIC SAME NAME";
function row(key: string, overrides: any = {}) {
  return {
    name, customerName: name, statementKey: `profile:${key}`, identityKind: "profile", customerProfileId: key, publicCode: `FULL-CODE-${key}`,
    invoices: 1, units: 2, salesTotal: { IQD: 100, USD: 0 }, openDebt: { IQD: 50, USD: 0 }, openInstallments: { IQD: 0, USD: 0 }, ...overrides,
  };
}
function ledger(key: string, description: string) {
  return query(v4statementFixture({ statementKey: key, entries: [{ id: "entry", type: "purchase", description, currency: "IQD", date: "2026-12-01", debit: 50, credit: 0, runningBalance: 50 }] }));
}
let root: Root | undefined;
let container: HTMLDivElement;
async function render() {
  if (!root) {
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  }
  await act(async () => root?.render(createElement(AccountStatements)));
}
async function select(label: string) {
  const button = [...container.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find(b => b.textContent?.includes(label));
  expect(button).toBeDefined();
  await act(async () => button?.click());
}
async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => { setter?.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}
beforeEach(() => {
  vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  state.language = "en"; state.inputs = [];
  state.rows = [row("A"), row("B"), row("legacy", { statementKey: `legacy:${name}`, identityKind: "legacy_name", customerProfileId: null, publicCode: null })];
  state.ledger = ledger("profile:A", "A-ONLY-EVIDENCE");
  window.history.replaceState(null, "", "/account-statements?tab=customers");
});
afterEach(async () => {
  await act(async () => root?.unmount()); root = undefined; container?.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("customer statement page identity", () => {
  it("selects same-name profiles independently and changes the ID-bearing query/cache input", async () => {
    await render();
    const rows = [...container.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")];
    expect(rows).toHaveLength(3);
    expect(container.textContent).toContain("FULL-CODE-A"); expect(container.textContent).toContain("FULL-CODE-B");
    expect(container.textContent).toContain("Grouped by historical name — not an identified person");
    await select("FULL-CODE-A");
    expect(state.inputs.at(-1)?.input).toEqual({ customerProfileId: "A", dateFrom: undefined, dateTo: undefined, page: 0 });
    expect(container.textContent).toContain("A-ONLY-EVIDENCE");
    await select("FULL-CODE-B");
    expect(state.inputs.at(-1)?.input).toEqual({ customerProfileId: "B", dateFrom: undefined, dateTo: undefined, page: 0 });
    expect(rows.map(b => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
    // Even if a consumer supplies stale success data, another identity cannot render/export it.
    expect(container.textContent).not.toContain("A-ONLY-EVIDENCE");
    expect([...container.querySelectorAll<HTMLButtonElement>("button")].filter(b => /PDF|CSV/.test(b.textContent || "")).every(b => b.disabled)).toBe(true);
    state.ledger = ledger("profile:B", "B-ONLY-EVIDENCE"); await render();
    expect(container.textContent).toContain("B-ONLY-EVIDENCE");
    expect(container.textContent).toContain("Includes only contracts linked to this profile and their receipts. Unlinked historical contracts remain in historical-name groups.");
    expect(container.textContent).toContain("Unlinked historical contracts remain in historical-name groups");
  });

  it("keeps date filters with the profile ID and sends legacy requests by exact historical name", async () => {
    await render(); await select("FULL-CODE-A");
    await type(container.querySelector<HTMLInputElement>('input[aria-label="From date"]')!, "2026-12-01");
    await type(container.querySelector<HTMLInputElement>('input[aria-label="To date"]')!, "2026-12-02");
    expect(state.inputs.at(-1)?.input).toEqual({ customerProfileId: "A", dateFrom: "2026-12-01", dateTo: "2026-12-02", page: 0 });
    state.ledger = ledger(`legacy:${name}`, "LEGACY-EVIDENCE");
    await select("Grouped by historical name");
    expect(state.inputs.at(-1)?.input).toEqual({ customerName: name, dateFrom: "2026-12-01", dateTo: "2026-12-02", page: 0 });
    expect(container.textContent).toContain("LEGACY-EVIDENCE");
    expect(container.textContent).not.toContain("A-ONLY-EVIDENCE");
  });

  it("searches by full display code and includes profile identity or the legacy warning in print export", async () => {
    const write = vi.fn();
    vi.spyOn(window, "open").mockReturnValue({ document: { write, close: vi.fn() }, print: vi.fn() } as any);
    await render();
    await type(container.querySelector<HTMLInputElement>('#customer-search')!, "FULL-CODE-B");
    expect(container.querySelectorAll("button[aria-pressed]")).toHaveLength(1);
    state.ledger = ledger("profile:B", "B-ONLY-EVIDENCE"); await select("FULL-CODE-B");
    const print = () => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("Print / save PDF"))!;
    await act(async () => print().click());
    expect(write.mock.calls.at(-1)?.[0]).toContain("FULL-CODE-B");
    await type(container.querySelector<HTMLInputElement>('#customer-search')!, "");
    state.ledger = ledger(`legacy:${name}`, "LEGACY-EVIDENCE"); await select("Grouped by historical name");
    await act(async () => print().click());
    expect(write.mock.calls.at(-1)?.[0]).toContain("Grouped by historical name — not an identified person");
  });

  it("still supports an OFF legacy directory without metadata", async () => {
    state.rows = [{ name, invoices: 1, units: 1, salesTotal: { IQD: 10, USD: 0 }, openDebt: { IQD: 0, USD: 0 }, openInstallments: { IQD: 0, USD: 0 } }];
    state.ledger = query(v4statementFixture({ entries: [] }));
    await render(); await select(name);
    expect(state.inputs.at(-1)?.input).toEqual({ customerName: name, dateFrom: undefined, dateTo: undefined, page: 0 });
    expect([...container.querySelectorAll<HTMLButtonElement>("button")].filter(b => /PDF|CSV/.test(b.textContent || "")).every(b => !b.disabled)).toBe(true);
  });
});
