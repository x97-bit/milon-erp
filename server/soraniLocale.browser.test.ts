/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceLocaleProvider, useWorkspaceLanguage, readWorkspaceLocale, SHARED_LOCALE_KEY, WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";
import { PublicLocaleProvider, usePublicLocale, PUBLIC_LANGUAGE_KEY } from "@/components/public/PublicLocale";
import { LanguageChoice } from "@/components/LanguageChoice";
import { PosCustomerPicker } from "@/components/sales/pos/PosCustomerPicker";
import { useDisplayCopy } from "@/lib/displayCopy";
import { allNavItems } from "@/config/storeNavigation";
import { suggestApps } from "@/lib/launcherDiscovery";
import { loadSorani, sorani, soraniTemplate } from "@/lib/sorani";

const fixture = vi.hoisted(() => ({
  profile: { id: "test-customer", publicCode: "CUST-TEST-42", name: "المبيعات", phone: "07000000421", note: "حفظ" },
  query: vi.fn(), save: vi.fn(), select: vi.fn(),
}));
vi.mock("@/lib/trpc", () => ({ trpc: { customerDirectory: {
  search: { useQuery: (input: unknown) => {
    fixture.query(input);
    return { data: { items: [fixture.profile], exactNameCount: 12, hasMore: false } };
  } },
  create: { useMutation: () => ({ mutateAsync: fixture.save }) },
} } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let node: HTMLDivElement;
function Store() {
  const { locale, setLanguage, text } = useWorkspaceLanguage();
  const copy = useDisplayCopy();
  return h(Fragment, null,
    h(LanguageChoice, { locale, onChange: setLanguage }),
    h("input", { id: "draft", defaultValue: "" }),
    h("output", null, text("المبيعات", "Sales"), " / ", copy("حفظ")),
    h(PosCustomerPicker, { legacy: true, name: fixture.profile.name, phone: "", selected: null, onSelect: fixture.select, onClear: vi.fn() }));
}
function Public() {
  const { locale, setLanguage, text } = usePublicLocale();
  return h(Fragment, null, h(LanguageChoice, { locale, onChange: setLanguage }), h("output", null, text("تسجيل الدخول", "Sign in")));
}
async function choose(locale: string) {
  const selector = node.querySelector("select")!;
  await act(async () => {
    selector.value = locale;
    selector.dispatchEvent(new Event("change", { bubbles: true }));
    if (locale === "ckb") await loadSorani();
  });
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.clearAllMocks();
  localStorage.clear();
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
});
afterEach(async () => {
  if (node.querySelector("select")) await choose("ar");
  await act(async () => root.unmount());
  node.remove();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("Sorani display locale", () => {
  it("shares Kurdish across public → workspace, preserving both previous preferences", async () => {
    localStorage.setItem(PUBLIC_LANGUAGE_KEY, "en");
    localStorage.setItem(WORKSPACE_LOCALE_KEY, "ar");
    await act(async () => root.render(h(PublicLocaleProvider, null, h(Public))));
    expect(node.querySelector("output")?.textContent).toBe("Sign in");
    expect(Array.from(node.querySelectorAll("option"), option => option.value)).toEqual(["ar", "en", "ckb"]);
    await choose("ckb");
    expect(node.querySelector("output")?.textContent).toBe("چوونەژوورەوە");
    expect(localStorage.getItem(SHARED_LOCALE_KEY)).toBe("ckb");
    expect(readWorkspaceLocale()).toBe("ckb");
    await act(async () => root.render(h(WorkspaceLocaleProvider, null, h(Store))));
    expect(node.querySelector("select")?.value).toBe("ckb");
    expect(document.documentElement.lang).toBe("ckb");
    expect(document.documentElement.dir).toBe("rtl");
    await choose("ar");
    expect(localStorage.getItem(PUBLIC_LANGUAGE_KEY)).toBe("en");
    expect(localStorage.getItem(SHARED_LOCALE_KEY)).toBeNull();
  });
  it("changes labels, not the draft, matching profile, notes, counts or submitted identity", async () => {
    await act(async () => root.render(h(WorkspaceLocaleProvider, null, h(Store))));
    const draft = node.querySelector<HTMLInputElement>("#draft")!;
    draft.value = "کڕیار $& ⟦0⟧";
    await choose("ckb");
    expect(node.querySelector("output")?.textContent).toBe("فرۆشتنەکان / پاشەکەوتکردن");
    expect(node.querySelector('[data-testid="pos-customer-exact-count"]')?.textContent).toBe("ژمارەی کڕیاران بەم ناوە: 12");
    const row = node.querySelector<HTMLElement>('[data-testid="pos-customer-result"]')!;
    for (const value of ["المبيعات", "CUST-TEST-42", "حفظ", "0421"]) expect(row.textContent).toContain(value);
    expect(fixture.query.mock.calls.every(([input]) => input.query === fixture.profile.name)).toBe(true);
    expect(fixture.select).not.toHaveBeenCalled();
    await act(async () => row.click());
    expect(fixture.select).toHaveBeenCalledWith(fixture.profile);
    expect(fixture.save).not.toHaveBeenCalled();
    await choose("en");
    expect(document.documentElement.dir).toBe("ltr");
    expect(node.querySelector("output")?.textContent).toContain("Sales");
    await choose("ar");
    expect(document.documentElement.dir).toBe("rtl");
    expect(node.querySelector("output")?.textContent).toBe("المبيعات / حفظ");
    expect(node.querySelector("#draft")).toBe(draft);
    expect(draft.value).toBe("کڕیار $& ⟦0⟧");
  });
  it("respects external tab changes and does not switch on invalid codes", async () => {
    await act(async () => root.render(h(WorkspaceLocaleProvider, null, h(Store))));
    await loadSorani();
    await act(async () => {
      localStorage.setItem(SHARED_LOCALE_KEY, "ckb");
      window.dispatchEvent(new StorageEvent("storage", { key: SHARED_LOCALE_KEY, newValue: "ckb" }));
    });
    expect(node.querySelector("select")?.value).toBe("ckb");
    await act(async () => window.dispatchEvent(new CustomEvent("milon:workspace-locale", { detail: "unknown" })) && undefined);
    expect(document.documentElement.lang).toBe("ckb");
    await act(async () => {
      localStorage.removeItem(SHARED_LOCALE_KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: SHARED_LOCALE_KEY, newValue: null }));
    });
    expect(node.querySelector("select")?.value).toBe("ar");
  });
  it("loads once, protects interpolation boundaries and only suggests permitted destinations", async () => {
    const first = loadSorani();
    expect(loadSorani()).toBe(first);
    await first;
    const raw = "$& ⟦0⟧  001 1,500.00 IQD";
    expect(soraniTemplate`عدد الزبائن بهذا الاسم: ${raw}`).toBe(`ژمارەی کڕیاران بەم ناوە: ${raw}`);
    expect(sorani("\nبيع   جديد ")).toBe("\nفرۆشتنی نوێ ");
    expect(sorani("__proto__")).toBe("__proto__");
    expect(sorani("not in dictionary")).toBe("not in dictionary");
    const inventory = allNavItems.filter(x => x.href === "/inventory");
    expect(inventory).toHaveLength(1);
    expect(suggestApps(inventory, "کۆگا")).toEqual(inventory);
    expect(suggestApps(inventory, "فرۆشتنەکان")).toEqual([]);
    expect(suggestApps(inventory, "المخزون")).toEqual(inventory);
  });
});
