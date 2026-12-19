/* @vitest-environment jsdom */
import React, { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ inputs: [] as { path: string; input: any; options: any }[], queries: {} as Record<string, any> }));
const query = (data: unknown) => ({ data, isSuccess: true, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
function routeNode(path = ""): any {
  return new Proxy(() => undefined, { get: (_target, prop) => {
    const key = String(prop);
    if (key === "useQuery") return (input: any, options: any) => {
      state.inputs.push({ path, input, options });
      return state.queries[path] ?? query(undefined);
    };
    return routeNode(path ? `${path}.${key}` : key);
  } });
}
vi.mock("@/lib/trpc", () => ({ trpc: routeNode() }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ language: "en", isRtl: false, text: (_ar: string, en: string) => en }) }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: {}, canView: (grant: string) => ["accounting", "sales"].includes(grant), isLoading: false, isError: false, refetch: vi.fn() }) }));
import { ClassicStatements } from "@/pages/AccountStatements";
let root: Root;
let container: HTMLDivElement;
async function render() { await act(async () => root.render(createElement(ClassicStatements))); }
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", "/account-statements?tab=delivery");
  state.inputs = [];
  state.queries = {
    "delivery.listCompanies": query([{ id: "inactive-archive", name: "Inactive historical carrier", isActive: false, pendingBalanceDinar: 0, totalDeliveries: 8 }]),
    "delivery.listTransactions": query([{ id: "historical-sale", transactionType: "sale", amountDinar: 12000, transactionDate: "2026-11-01", createdAt: "2026-11-01T12:00:00Z" }, { id: "historical-settlement", transactionType: "settlement", amountDinar: 12000, transactionDate: "2026-11-02", createdAt: "2026-11-02T12:00:00Z" }]),
  };
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe("R7 historical delivery statements", () => {
  it("explicitly retrieves inactive companies and opens their existing transactions even after full settlement", async () => {
    await render();
    expect(state.inputs).toContainEqual(expect.objectContaining({ path: "delivery.listCompanies", input: { includeInactive: true } }));
    const account = [...container.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find(button => button.textContent?.includes("Inactive historical carrier"));
    expect(account).toBeDefined();
    await act(async () => account!.click());
    expect(state.inputs).toContainEqual(expect.objectContaining({ path: "delivery.listTransactions", input: { companyId: "inactive-archive" }, options: { enabled: true } }));
    expect(container.textContent).toContain("Delivery statement");
    const table = container.querySelector('[role="region"][aria-label="Delivery entries table"]');
    expect(table?.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(table?.textContent).toContain("12,000");
    expect(table?.getAttribute("tabindex")).toBe("0");
  });
});
