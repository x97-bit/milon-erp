/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as icons from "lucide-react";
import * as dialog from "@radix-ui/react-dialog";

const h = {
  locale: "en", search: "", admin: false, salesAdd: false, enabled: true, capError: false,
  relatedError: false, fetching: false, placeholder: false, detailError: false,
  related: [] as any[], cards: [] as any[], detail: {} as any,
  settings: { stars: [] as string[], recent: [] as string[], list: false },
  navigate: vi.fn(), save: vi.fn(), link: vi.fn(), reads: [] as any[], invalidations: vi.fn(),
};
const t = (lang: string) => (ar: string, en: string, ckb: string) => lang === "ar" ? ar : lang === "ckb" ? ckb : en;
const invalidate = { invalidate: h.invalidations };
const mutation = () => ({ isPending: false, mutateAsync: h.link });
const trpc = {
  useUtils: () => ({ partyDirectory: { ...invalidate, detail: invalidate, expenseOptions: invalidate, preferences: { setData: vi.fn() } }, partyBrowse: invalidate, statementDirectory: invalidate, partyVouchers: invalidate, unified: invalidate }),
  partyDirectory: {
    preferences: { useQuery: () => ({ data: { version: 0, settings: h.settings, unified: { enabled: h.enabled, write: false } }, isError: h.capError, refetch: vi.fn() }) },
    savePreferences: { useMutation: () => ({ mutateAsync: h.save }) },
    detail: { useQuery: ({ key }: any) => ({ data: { ...h.detail, key,
      ...(key.startsWith('customer:') ? { profile: null, rows: [{ id: 'source-ref23', kind: 'reference', note: 'Original customer reference fixture', createdAt: '2026-01-01' }] } : {}),
    }, isError: h.detailError, isFetching: false }) },
    expenseOptions: { useQuery: () => ({ data: [], isError: false }) },
    link: { useMutation: mutation }, unlink: { useMutation: mutation }, attach: { useMutation: mutation }, detachExpense: { useMutation: mutation },
  },
  partyBrowse: {
    list: { useQuery: (input: any, options: any) => { h.reads.push({ input, options }); return { data: { items: h.cards, total: h.cards.length, more: false, unlinkedCount: 0 }, isError: false, isFetching: false, isLoading: false, refetch: vi.fn() }; } },
    related: { useQuery: () => ({ data: { items: h.related }, isError: h.relatedError, isFetching: h.fetching, isPlaceholderData: h.placeholder, refetch: vi.fn() }) },
  },
};
function load(name: string, dependencies: Record<string, unknown>): any {
  const compiled = ts.transpileModule(readFileSync(`client/src/components/statements/${name}.tsx`, "utf8"), {
    fileName: `${name}.tsx`, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  }).outputText;
  const modules: Record<string, unknown> = {
    react: React, "lucide-react": icons, "@radix-ui/react-dialog": dialog,
    "@/contexts/WorkspaceLocale": { useWorkspaceLanguage: () => ({ locale: h.locale }) },
    "@/hooks/usePermissions": { usePermissions: () => ({ permissions: { accountingManage: h.admin, salesAdd: h.salesAdd }, canView: () => false }) },
    "@/lib/trpc": { trpc }, "./words": { words: t }, ...dependencies,
  };
  const module = { exports: {} as any };
  new Function("require", "module", "exports", "React", compiled)((key: string) => {
    if (!(key in modules)) throw new Error(`Unexpected ${name} dependency: ${key}`);
    return modules[key];
  }, module, module.exports, React);
  return module.exports;
}
const { PartyInfo } = load("PartyInfo", {
  "./PartyEditor": { PartyEditor: () => createElement("div", { "data-editor": "" }) },
  "./PartyRemoval": { PartyRemoval: () => createElement("div", { "data-management": "" }, "Management") },
  "@/components/v2/party": { default: () => { throw new Error("Party finance must not mount without accountingView"); } },
});
const { PartyPanel } = load("PartyPanel", {
  "./PartyInfo": { PartyInfo },
  "./PartyVouchers": { PartyVouchers: ({ partyKey }: any) => createElement("div", { "data-vouchers": partyKey }, "Cash voucher fixture") },
  "./StatementBody": { StatementBody: ({ card }: any) => createElement("div", { "data-original-statement": `${card.kind}:${card.id}` }, "Original statement fixture") },
});
const { Hub } = load("Hub", {
  wouter: { useSearch: () => h.search, useLocation: () => ["/account-statements", h.navigate] },
  "./PartyPanel": { PartyPanel }, "./PartyEditor": { NewParty: () => null },
  "./GlobalPartySelector": { GlobalPartySelector: () => createElement("div", { "data-identity-directory": "" }, "Identity fixture") },
  "./UnifiedReview": { UnifiedReview: () => createElement("div", { "data-review": "" }, "Review fixture") },
  "./UnifiedEditor": { UnifiedEditor: () => { throw new Error("Extended writes are forbidden"); } },
  "./UnifiedReportView": { UnifiedReportView: ({ id }: any) => createElement("div", { "data-comprehensive": id }, "Comprehensive fixture") },
  "./DirectStatement": { DirectStatement: () => null }, "./hub.css": {}, "./party.css": {},
});
const party = { key: "party:person23", kind: "party", name: "Synthetic Person", code: "A-23", metric: "none", iqd: null, usd: null };
const customer = { kind: "customer", id: "customer23", name: "Historical Customer", code: "C-23", metric: "debts", iqd: 0, usd: 0 };
let root: Root;
let host: HTMLDivElement;
let view: React.ReactNode;
async function render(next?: React.ReactNode) {
  if (next !== undefined) view = next;
  await act(async () => root.render(React.isValidElement(view) ? React.cloneElement(view) : view));
}
async function click(selector: string) {
  const node = document.querySelector<HTMLButtonElement>(selector);
  expect(node, selector).not.toBeNull();
  await act(async () => node!.click());
  await render();
}
async function button(text: string) {
  const node = [...document.querySelectorAll<HTMLButtonElement>("button")].find(x => x.textContent?.trim() === text);
  expect(node, text).toBeTruthy();
  await act(async () => node!.click());
  await render();
}
const text = () => document.body.textContent ?? "";
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden"); }));
  h.locale = "en"; h.search = ""; h.admin = false; h.salesAdd = false; h.enabled = true; h.capError = false;
  h.relatedError = false; h.fetching = false; h.placeholder = false; h.detailError = false;
  h.related = []; h.cards = [party]; h.reads = [];
  h.settings = { stars: [], recent: [], list: false };
  h.detail = { name: party.name, profile: { id: "person23", version: 1, code: "A-23", archived: false }, admin: false,
    rows: [{ id: "ref23", kind: "reference", note: "Historical reference fixture", createdAt: "2026-01-01" }], log: [], more: false };
  h.navigate.mockReset().mockImplementation((path: string) => { h.search = path.split("?")[1] ?? ""; });
  h.save.mockReset().mockImplementation(async ({ settings, version }) => ({ settings, version: version + 1 }));
  h.link.mockReset().mockResolvedValue({}); h.invalidations.mockReset();
  sessionStorage.clear(); localStorage.clear();
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("profile-first account UI · independent synthetic fixture", () => {
  it.each([["en", "ltr", "Open profile", "Comprehensive account statement", "Back to profile"], ["ar", "rtl", "فتح الملف", "الكشف الشامل للحساب", "رجوع إلى الملف"], ["ckb", "rtl", "کردنەوەی پڕۆفایل", "کەشفی گشتیی هەژمار", "گەڕانەوە بۆ پڕۆفایل"]])("opens one profile then its explicit statement and returns in %s", async (locale, dir, open, statement, back) => {
    h.locale = locale; h.search = "tab=customers&keep=fixture"; h.related = [customer];
    await render(createElement(Hub));
    expect(document.querySelector('[data-filter="unified"]')).toBeNull();
    expect(document.querySelectorAll('.sh-card')).toHaveLength(1);
    expect(document.querySelector('.sh-link')?.textContent).toContain(open);
    await click('.sh-pick');
    expect(h.search).toBe("tab=customers&keep=fixture");
    expect(document.querySelector('[role="dialog"]')?.getAttribute('dir')).toBe(dir);
    expect(document.querySelector('[data-comprehensive]')).toBeNull();
    expect(document.querySelector('.pc-tabs')).toBeNull();
    expect(text()).toContain("Historical reference fixture");
    expect(document.querySelector('[data-account-statement]')?.textContent).toBe(statement);
    expect(document.querySelectorAll('.pc-profile-links')).toHaveLength(1);
    await click('[data-account-statement]');
    expect(document.querySelector('[data-comprehensive]')?.getAttribute('data-comprehensive')).toBe("person23");
    expect(document.querySelector('[data-directory-back]')?.textContent).toBe(back);
    expect(document.querySelector('[data-identity-directory]')).toBeNull();
    expect(h.reads.at(-1).options.enabled).toBe(false);
    await click('[data-directory-back]');
    expect(h.search).toBe("tab=customers&keep=fixture");
    expect(document.querySelector('[data-account-statement]')).not.toBeNull();
    expect(document.querySelector('.sh-card')?.getAttribute('data-active')).toBe('true');
    expect(text()).toContain("Historical reference fixture");
    expect(h.link).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("retains authorized identity review and never exposes it as another ordinary directory", async () => {
    h.admin = true;
    await render(createElement(Hub));
    expect(document.querySelector('[data-filter="unified"]')?.textContent).toBe("Identity review");
    await click('[data-filter="unified"]');
    expect(document.querySelector('[data-review]')).not.toBeNull();
    expect(document.querySelector('[data-identity-directory]')).not.toBeNull();
    expect(h.link).not.toHaveBeenCalled();
  });

  it("does not mount a competing directory through a bookmarked ordinary-user URL", async () => {
    h.search = "unified=all";
    await render(createElement(Hub));
    expect(document.querySelector('[data-review]')).toBeNull();
    expect(document.querySelector('[data-identity-directory]')).toBeNull();
    await click('[data-directory-back]');
    expect(h.search).toBe(""); expect(document.querySelector('.sh-card')).not.toBeNull();
  });

  it.each(["disabled", "error", "archived"])("keeps documents and original source statements when comprehensive reading is %s", async reason => {
    if (reason === "disabled") h.enabled = false;
    if (reason === "error") h.capError = true;
    if (reason === "archived") { h.cards = [{ ...party, archived: true }]; h.detail.profile.archived = true; }
    h.related = [customer];
    await render(createElement(Hub)); await click('.sh-pick');
    expect(document.querySelector('[data-account-statement]')).toBeNull();
    expect(text()).toContain("Historical reference fixture");
    await button("Customer · Historical Customer");
    expect(document.querySelector('[data-original-statement]')?.getAttribute('data-original-statement')).toBe('customer:customer23');
    await button("Profile & references");
    expect(text()).toContain("Original customer reference fixture");
    await click('[data-profile-back]');
    expect(document.querySelector('.pc-tabs')).toBeNull();
    expect(text()).toContain("Historical reference fixture");
    expect(h.link).not.toHaveBeenCalled();
  });

  it("keeps linked movements, cash vouchers, historical profiles and an explicit profile return", async () => {
    h.related = [customer, { kind: "debt", id: "debt23", name: "Settled historical debt", metric: "debts", iqd: 0, usd: 0 }];
    await render(createElement(PartyPanel, { item: party, lang: 'en', compact: false, close: vi.fn(), filter: 'debt' }));
    expect(document.querySelector('.pc-tabs')).toBeNull();
    expect(text()).toContain("Historical reference fixture");
    await button("Linked records");
    await button("Debt · Settled historical debtdebt23");
    expect(document.querySelector('[data-original-statement]')?.getAttribute('data-original-statement')).toBe('debt:debt23');
    await click('[data-profile-back]');
    await button("Independent cash vouchers");
    expect(document.querySelector('[data-vouchers]')?.getAttribute('data-vouchers')).toBe('party:person23');
    await click('[data-profile-back]');
    await button("Customer · Historical Customer");
    await button("Profile & references");
    expect(text()).toContain("Original customer reference fixture");
    await click('[data-profile-back]');
    expect(document.querySelector('.pc-tabs')).toBeNull();
    expect(text()).toContain("Historical reference fixture");
  });

  it("preserves management and audit access behind existing permissions", async () => {
    h.admin = true; h.detail.admin = true;
    h.detail.log = [{ id: 'log23', action: 'edit', changed: ['name'], reason: 'Audit reason fixture', actor: 'manager', at: '2026-01-01' }];
    await render(createElement(Hub)); await click('.sh-pick');
    expect(text()).toContain('Audit reason fixture');
    await click('[data-account-statement]');
    await click('[data-manage-account]');
    expect(document.querySelector('[data-management]')).not.toBeNull();
    expect(h.link).not.toHaveBeenCalled();
  });

  it("explains existing-customer linking and requires explicit identity confirmation", async () => {
    h.admin = true; h.salesAdd = true; h.detail.admin = true;
    h.cards = [{ ...customer, key: 'customer:customer23', kind: 'customer' }];
    await render(createElement(PartyInfo, { item: party, lang: 'en', related: [], close: vi.fn() }));
    expect(text()).toContain('Do not create another profile');
    await button('Link customer');
    expect(text()).toContain('A matching name or phone alone does not prove identity');
    const input = document.querySelector<HTMLInputElement>('input')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'C-23'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 260)); });
    await button('Historical Customer · C-23');
    expect(h.link).not.toHaveBeenCalled();
    await button('Confirm link');
    expect(h.link).toHaveBeenCalledWith({ id: 'person23', version: 1, sourceKey: 'customer:customer23', expectedName: 'Historical Customer', confirmed: true });
    expect(h.invalidations).toHaveBeenCalled();
  });

  it("explains linking to an ordinary user without offering unauthorized mutations", async () => {
    await render(createElement(PartyInfo, { item: party, lang: 'en', related: [], close: vi.fn() }));
    expect(text()).toContain('Ask an authorized manager');
    expect([...document.querySelectorAll('button')].some(x => x.textContent === 'Link customer')).toBe(false);
    expect(h.link).not.toHaveBeenCalled();
  });

  it.each(['refresh', 'error', 'placeholder', 'ambiguous'])("never treats %s links as evidence for access signals", async reason => {
    h.related = [customer];
    if (reason === 'refresh') h.fetching = true;
    if (reason === 'error') h.relatedError = true;
    if (reason === 'placeholder') h.placeholder = true;
    if (reason === 'ambiguous') h.related.push({ ...customer, id: 'other23' });
    const preserve = vi.fn();
    await render(createElement(PartyPanel, { item: party, lang: 'en', compact: false, close: vi.fn(), filter: 'all', onLinkedCustomer: preserve }));
    expect(preserve).not.toHaveBeenCalled();
    expect(text()).toContain('Historical reference fixture');
    if (reason !== 'ambiguous') expect(text()).not.toContain('Ask an authorized manager');
  });

  it("carries access signals using the returned physical customer link only, retaining the original favorite", async () => {
    h.related = [customer]; h.settings = { stars: ['customer:customer23'], recent: ['customer:customer23', 'debt:older23'], list: false };
    await render(createElement(Hub)); await click('.sh-pick');
    const settings = h.save.mock.calls.at(-1)![0].settings;
    expect(settings.stars).toEqual(['party:person23', 'customer:customer23']);
    expect(settings.recent).toEqual(['party:person23', 'debt:older23']);
    expect(h.link).not.toHaveBeenCalled();
  });

  it("never evicts existing favorites when the access-signal limit is full", async () => {
    h.related = [customer];
    h.settings.stars = [...Array.from({ length: 199 }, (_, i) => `debt:favorite${i}`), 'customer:customer23'];
    const original = [...h.settings.stars];
    await render(createElement(Hub)); await click('.sh-pick');
    expect(h.save.mock.calls.at(-1)![0].settings.stars).toEqual(original);
    expect(h.link).not.toHaveBeenCalled();
  });

  it("does not move access signals into an archived profile", async () => {
    h.related = [customer];
    const preserve = vi.fn();
    await render(createElement(PartyPanel, { item: { ...party, archived: true }, lang: 'en', compact: false, close: vi.fn(), filter: 'all', onLinkedCustomer: preserve }));
    expect(preserve).not.toHaveBeenCalled();
    expect(text()).toContain('Historical reference fixture');
  });

  it("does not infer links from matching names or codes or lose unrelated favorites", async () => {
    h.related = []; h.settings.stars = ['customer:customer23'];
    await render(createElement(Hub)); await click('.sh-pick');
    expect(h.save.mock.calls.at(-1)![0].settings.stars).toEqual(['customer:customer23']);
    expect(h.link).not.toHaveBeenCalled();
  });
});
