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
  error: false, fetching: false, unified: false,
  settings: { stars: [] as string[], recent: [] as string[], list: false },
}));
const trpc = {
  useUtils: () => ({ partyDirectory: { preferences: { setData: vi.fn() } }, partyBrowse: { invalidate: vi.fn() } }),
  partyDirectory: {
    preferences: { useQuery: () => ({ data: { version: 0, settings: state.settings, unified: {enabled:state.unified,write:false} }, refetch: vi.fn(), isError: false }) },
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
  "@/hooks/usePermissions": { usePermissions: () => ({ permissions:{accountingManage:state.grants.has("accountingManage")}, canView: (key: string) => state.grants.has(key) }) },
  wouter: { useSearch: () => state.search, useLocation: () => ["/account-statements", state.navigate] },
  "./GlobalPartySelector": { GlobalPartySelector: () => null, partyUrl: (id: string) => `/account-statements?unified=${id}` },
  "./UnifiedReview": { UnifiedReview: () => null },
  "./UnifiedEditor": { UnifiedEditor: () => null },
  "./UnifiedReportView": { UnifiedReportView: () => null },
  "./PartyPanel": { PartyPanel: ({ onOpenStatement }: any) => createElement("button", { "data-account-statement": "", onClick: onOpenStatement }, "Comprehensive account statement") }, "./PartyEditor": { NewParty: () => null },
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
  const details = container.querySelector<HTMLDetailsElement>("details.sh-filters")!;
  await act(async () => details.querySelector("summary")!.click());
  expect(details.open).toBe(true);
  await act(async () => filter(name).click());
  expect(details.open).toBe(false);
  await render();
}
const query = () => state.inputs.at(-1)!;

beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.locale = "en"; state.search = ""; state.error = false; state.fetching = false; state.unified=false;
  state.grants = new Set(["debts", "installments", "maintenance"]); state.inputs = [];
  state.data = { items: [], total: 7, more: false, unlinkedCount: 5 };
  state.settings = { stars: [], recent: [], list: false };
  state.navigate.mockReset().mockImplementation((path: string) => { state.search = path.split("?")[1] ?? ""; });
  state.mutate.mockReset(); localStorage.clear(); sessionStorage.clear();
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe("auditmod3 Hub review and count units", () => {
  it("includes unlinked cards in All and labels the subset on a single Review control", async () => {
    await render();
    expect(query().input).toEqual({ filter: "all", q: "", offset: 0, keys: undefined, includeUnlinked:true });
    expect(container.querySelector(".sh-search b")?.textContent).toBe("7");
    expect(container.textContent).toContain("Cards including unlinked records");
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
    ["ar", "بطاقات تشمل غير المرتبط", "بطاقات غير مرتبطة مميزة: 5", "rtl"],
    ["ckb", "کارتەکان لەگەڵ تۆمارە نەبەستراوەکان", "کارتە جیاوازە نەبەستراوەکان: 5", "rtl"],
    ["en", "Cards including unlinked records", "Distinct unlinked cards: 5", "ltr"],
  ])("preserves %s copy and direction", async (locale, description, count, direction) => {
    state.locale = locale; await render();
    expect(container.querySelector(".sh-root")?.getAttribute("dir")).toBe(direction);
    expect(container.textContent).toContain(description);
    expect(container.textContent).toContain(count);
  });
});

describe('Cross-view decision states', () => {
  it('does not announce a stale empty result when a refresh is outstanding', async () => {
    state.data = {items:[],total:0,unlinkedCount:0}; state.fetching=true; await render();
    expect(container.querySelector('.sh-search b')?.textContent).toBe('…');
    expect(container.querySelector('.sh-blank')).toBeNull();
    state.fetching=false; await render();
    expect(container.querySelector('.sh-search b')?.textContent).toBe('0');
    expect(container.querySelector('.sh-blank')).not.toBeNull();
  });
  it('provides an action for review-only matches and does not mislabel them as missing', async () => {
    state.data={items:[],total:0,more:false,unlinkedCount:3}; await render();
    const search=container.querySelector('input')!;
    await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(search,'Case-A');search.dispatchEvent(new Event('input',{bubbles:true}));});
    await act(async()=>{await new Promise(r=>setTimeout(r,250));});
    expect(container.textContent).not.toContain('No matching accounts');
    const btn=container.querySelector<HTMLButtonElement>('[data-open-review]')!;
    expect(btn).toBeTruthy(); await act(async()=>btn.click()); await render();
    expect(query().input).toMatchObject({filter:'review',q:'Case-A',offset:0});
    expect(state.mutate).not.toHaveBeenCalled();
  });
  it('never invents a supplier balance or passes a long internal key off as a public code', async () => {
    const code='ABCD9876ZXCV12345';
    state.data={items:[{key:`supplier:${code}`,kind:'supplier',code,name:'Lab',iqd:null,usd:null,metric:'none'}, {key:'delivery:B',kind:'delivery',code:'B',name:'Paid',iqd:0,usd:0,metric:'pending'}],total:2,unlinkedCount:0};await render();
    const c=container.querySelector('[data-kind="supplier"]')!;
    expect(c.querySelector('.sh-identity')?.textContent).not.toContain(code);
    expect(c.querySelector('.sh-amount')?.textContent).toContain('Balance not shown here');
    expect(container.querySelector('[data-kind="delivery"] .sh-amount')?.textContent).toContain('0 IQD');
  });
  it('clears a scoped review without changing the search or promotions',async()=>{
    state.search='tab=review&reviewKind=debt'; await render();
    const btn=container.querySelector<HTMLButtonElement>('[data-review-all]')!;expect(btn).toBeTruthy();
    await act(async()=>btn.click());await render();expect(query().input.filter).toBe('review'); expect(query().input).not.toHaveProperty('reviewKind'); expect(state.mutate).not.toHaveBeenCalled();
  });
});

describe('one account directory',()=>{
  it('renders an unlinked USD zero once without sending the user elsewhere and clears stale entries',async()=>{
    state.data={items:[{key:'debt:Z',kind:'debt',code:'Z',name:'USD example',review:true,iqd:0,usd:0,debtCurrency:'USD',metric:'payable'}],total:1,unlinkedCount:1};
    await render();
    expect(container.querySelector('details.sh-filters')?.hasAttribute('open')).toBe(false);
    expect(container.querySelectorAll('.sh-card')).toHaveLength(1);
    expect(container.querySelector('.pc-unlinked')?.textContent).toContain('Not linked');
    expect(container.querySelector('.sh-amount')?.textContent).toBe('Payable0.00 USD');
    expect(container.querySelector('[data-open-review]')).toBeNull();
    expect(container.querySelector('[data-filter="all"]')).toBeNull();
    state.fetching=true;await render();expect(container.querySelector('.sh-card')).toBeNull();
    expect(state.mutate).not.toHaveBeenCalled();
  });
  it('keeps the role, page, text, and selected key, never a phone or name in the URL',async()=>{
    state.unified=true;state.search='tab=suppliers';state.grants=new Set(['suppliers','purchases','sales','accountingManage']);
    state.data={items:[{key:'party:Alpha',kind:'party',code:'A-1',name:'Alpha',roles:['customer','supplier','delivery'],iqd:null,usd:null,metric:'none'}],total:49,more:true};
    state.mutate.mockImplementation(async ({settings})=>({settings,version:1}));
    await render();const input=container.querySelector('input')!;
    await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'07700000000');input.dispatchEvent(new Event('input',{bubbles:true}));});
    await act(async()=>{await new Promise(r=>setTimeout(r,250));});
    const next=[...container.querySelectorAll('button')].find(b=>b.textContent==='Next')!;
    await act(async()=>next.click());expect(query().input.offset).toBe(48);
    expect(container.querySelector('.sh-id')?.textContent).toBe('Customer · Supplier · Delivery');
    await act(async()=>container.querySelector<HTMLButtonElement>('.sh-pick')!.click());await render();
    expect(state.search).toBe('tab=suppliers');expect(query().options.enabled).toBe(true);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Person or company profile');
    await act(async()=>document.querySelector<HTMLButtonElement>('[data-account-statement]')!.click());await render();
    expect(state.search).toBe('tab=suppliers&unified=Alpha');expect(query().options.enabled).toBe(false);
    expect(container.querySelector('[data-manage-account]')).not.toBeNull();
    expect(container.querySelector('[data-directory-back]')?.textContent).toBe('Back to profile');
    await act(async()=>container.querySelector<HTMLButtonElement>('[data-directory-back]')!.click());await render();
    expect(query().input).toMatchObject({filter:'supplier',offset:48,q:'07700000000'});
    expect(state.search).toBe('tab=suppliers');expect(container.querySelector('.sh-card')?.getAttribute('data-active')).toBe('true');
    expect(state.mutate).toHaveBeenCalledTimes(1);
    expect(state.mutate.mock.calls[0][0].settings.recent).toEqual(['party:Alpha']);
  });
});
