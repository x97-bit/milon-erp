/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as icons from "lucide-react";
import * as dialog from "@radix-ui/react-dialog";

const state = vi.hoisted(() => ({
  locale: "en", search: "", grants: new Set<string>(), navigate: vi.fn(), mutate: vi.fn(),
  inputs: [] as Array<{ input: any; options: any }>, data: {} as any,
  error: false, fetching: false,
  settings: { stars: [] as string[], recent: [] as string[], list: false },
}));
const trpc = {
  useUtils: () => ({ partyDirectory: { preferences: { setData: vi.fn() } }, partyBrowse: { invalidate: vi.fn() } }),
  partyDirectory: {
    preferences: { useQuery: () => ({ data: { version: 0, settings: state.settings }, refetch: vi.fn(), isError: false }) },
    savePreferences: { useMutation: () => ({ mutateAsync: state.mutate }) },
  },
  partyBrowse: { list: { useQuery: (input: any, options: any) => {
    state.inputs.push({ input, options });
    return { data: state.data, isError: state.error, isLoading: false, isFetching: state.fetching, refetch: vi.fn() };
  } } },
};
// Exercise the real Hub source with isolated dependency seams. Loading its TSX in
// memory avoids materializing unrelated hidden files in the sparse worktree.
const modules: Record<string, unknown> = {
  react: React, "lucide-react": icons, "@radix-ui/react-dialog": dialog,
  "@/contexts/WorkspaceLocale": { useWorkspaceLanguage: () => ({ locale: state.locale }) },
  "@/hooks/usePermissions": { usePermissions: () => ({ canView: (key: string) => state.grants.has(key) }) },
  wouter: { useSearch: () => state.search, useLocation: () => ["/account-statements", state.navigate] },
  "./PartyPanel": { PartyPanel: () => null }, "./PartyEditor": { NewParty: () => null },
  "./DirectStatement": { DirectStatement: () => null }, "./hub.css": {}, "./party.css": {},
  "./words": { words: (lang: string) => (ar: string, en: string, ckb: string) => lang === "ckb" ? ckb : lang === "en" ? en : ar },
  "@/lib/trpc": { trpc },
};
const compiled = ts.transpileModule(readFileSync("client/src/components/statements/Hub.tsx", "utf8"), {
  fileName: "Hub.tsx", compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
}).outputText;
const loaded = { exports: {} as any };
new Function("require", "module", "exports", "React", compiled)((name: string) => {
  if (!(name in modules)) throw new Error(`Unexpected Hub dependency: ${name}`);
  return modules[name];
}, loaded, loaded.exports, React);
const Hub = loaded.exports.Hub as React.ComponentType;
let root: Root;
let container: HTMLDivElement;
const render = () => act(async () => root.render(createElement(Hub)));
const filter = (name: string) => container.querySelector<HTMLButtonElement>(`button[data-filter="${name}"]`)!;
async function click(name: string) {
  await act(async () => filter(name).click());
  await render();
}
const query = () => state.inputs.at(-1)!;

beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.locale = "en"; state.search = ""; state.error = false; state.fetching = false;
  state.grants = new Set(["debts", "installments", "maintenance"]); state.inputs = [];
  state.data = { items: [], total: 2, more: false, unlinkedCount: 5 };
  state.settings = { stars: [], recent: [], list: false };
  state.navigate.mockReset().mockImplementation((path: string) => { state.search = path.split("?")[1] ?? ""; });
  state.mutate.mockReset(); localStorage.clear(); sessionStorage.clear();
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe("auditmod3 Hub review and count units", () => {
  it("labels All as active non-review cards and adds a separate count to the existing Review control", async () => {
    await render();
    expect(query().input).toEqual({ filter: "all", q: "", offset: 0, keys: undefined });
    expect(container.querySelector(".sh-search b")?.textContent).toBe("2");
    expect(container.textContent).toContain("Active cards excluding review records");
    expect(container.textContent).toContain("Distinct unlinked cards: 5");
    expect(filter("review").textContent).toBe("Review · 5");
    expect(container.querySelectorAll('[data-filter="review"]')).toHaveLength(1);
    expect(state.mutate).not.toHaveBeenCalled();
  });

  it("separates debt account cards, all debt records and distinct unlinked debt cards", async () => {
    state.search = "tab=debts";
    state.data = { items: [], total: 2, unlinkedCount: 1, debtSummary: { records: 7, receivableIqd: 900, receivableUsd: 0, payableIqd: 100, payableUsd: 0 } };
    await render();
    expect(container.querySelector(".sh-search b")?.textContent).toBe("2");
    expect(container.textContent).toContain("Debt account cards, not debt records");
    expect(container.textContent).toContain("Debt records · 7");
    expect(container.textContent).toContain("Distinct unlinked cards: 1");
    await click("review");
    expect(query().input).toMatchObject({ filter: "review", reviewKind: "debt", offset: 0 });
    expect(state.navigate).toHaveBeenLastCalledWith("/account-statements?tab=review&reviewKind=debt", { replace: true });
    expect(filter("review").textContent).toContain("Review · Debts");
    expect(state.mutate).not.toHaveBeenCalled();
  });

  it.each([["customers", "customer"], ["installments", "installment"], ["maintenance", "maintenance"]])("opens existing Review from %s within the current activity", async (tab, reviewKind) => {
    state.search = `tab=${tab}`;
    await render(); await click("review");
    expect(query().input).toMatchObject({ filter: "review", reviewKind, q: "", offset: 0 });
  });

  it("preserves search and resets review scope when returning to All", async () => {
    state.search = "tab=review&reviewKind=debt";
    await render();
    const search = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "Synthetic");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 250)); });
    expect(query().input).toMatchObject({ filter: "review", reviewKind: "debt", q: "Synthetic" });
    // Accounts is the existing way back to All, not a new grant or record action.
    const accounts = [...container.querySelectorAll<HTMLButtonElement>(".pc-head button")].find(b => b.textContent?.trim() === "Accounts")!;
    await act(async () => accounts.click()); await render();
    expect(query().input).toMatchObject({ filter: "all", q: "Synthetic", offset: 0 });
    expect(query().input).not.toHaveProperty("reviewKind");
    expect(state.search).toBe("tab=all");
  });

  it("never broadens a recognized review scope just because the UI lacks its grant", async () => {
    state.search = "tab=review&reviewKind=debt"; state.grants.clear();
    await render();
    expect(filter("debt")).toBeNull();
    expect(query().input).toMatchObject({ filter: "review", reviewKind: "debt" });
    // The server sees the exact scope and filters source tables using existing grants.
    expect(state.mutate).not.toHaveBeenCalled();
  });

  it("keeps global Review available from All and strips stale scopes on another activity", async () => {
    await render(); await click("review");
    expect(query().input).toMatchObject({ filter: "review" });
    expect(query().input).not.toHaveProperty("reviewKind");
    state.search = "tab=review&reviewKind=debt"; await render();
    await click("maintenance");
    expect(query().input).toMatchObject({ filter: "maintenance" });
    expect(query().input).not.toHaveProperty("reviewKind");
    expect(state.search).toBe("tab=maintenance");
  });

  it("hides stale unlinked counters on errors and refreshes and preserves a real zero", async () => {
    state.fetching = true; await render();
    expect(filter("review").textContent).toBe("Review");
    expect(container.textContent).not.toContain("Distinct unlinked cards:");
    state.fetching = false; state.error = true; await render();
    expect(filter("review").textContent).toBe("Review");
    expect(container.querySelector(".sh-search b")?.textContent).toBe("—");
    state.error = false; state.data.unlinkedCount = 0; await render();
    expect(filter("review").textContent).toBe("Review · 0");
    expect(container.textContent).toContain("Distinct unlinked cards: 0");
  });

  it.each([
    ["ar", "بطاقات نشطة دون سجلات المراجعة", "بطاقات غير مرتبطة مميزة: 5", "rtl"],
    ["ckb", "کارتە چالاکەکان بەبێ تۆمارەکانی پێداچوونەوە", "کارتە جیاوازە نەبەستراوەکان: 5", "rtl"],
    ["en", "Active cards excluding review records", "Distinct unlinked cards: 5", "ltr"],
  ])("preserves %s copy and direction", async (locale, description, count, direction) => {
    state.locale = locale; await render();
    expect(container.querySelector(".sh-root")?.getAttribute("dir")).toBe(direction);
    expect(container.textContent).toContain(description);
    expect(container.textContent).toContain(count);
  });
});
