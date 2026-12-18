/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PUBLIC_LANGUAGE_KEY,
  PublicLocaleProvider,
  usePublicLocale,
} from "@/components/public/PublicLocale";
import { LanguageChoice } from "@/components/LanguageChoice";
import { readWorkspaceLocale, readWorkspaceLanguage, SHARED_LOCALE_EVENT, SHARED_LOCALE_KEY, type Locale } from "@/contexts/WorkspaceLocale";
import { usePermissionLanguage } from "@/hooks/usePermissionLanguage";
import { loadSorani } from "@/lib/sorani";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function LocaleProbe() {
  const { locale, language, setLanguage, text, isRtl } = usePublicLocale();
  return createElement(
    "section",
    { "data-language": language, "data-locale": locale, dir: isRtl ? "rtl" : "ltr" },
    createElement("span", { "data-testid": "localized-copy" }, text("العربية", "English")),
    createElement("span", { "data-testid": "fallback-copy" }, text("Uncatalogued UI fixture", "English fixture")),
    createElement("button", { type: "button", onClick: () => setLanguage("ar") }, "العربية"),
    createElement("button", { type: "button", onClick: () => setLanguage("en") }, "English"),
    createElement(LanguageChoice, { locale, onChange: setLanguage, label: "Public language" }),
    createElement(PermissionProbe),
  );
}
function PermissionProbe() {
  const { locale, language, text } = usePermissionLanguage();
  return createElement("aside", { "data-permission-locale": locale, "data-language": language }, text("الصلاحيات", "Permissions"));
}

let container: HTMLDivElement;
let root: Root | undefined;
let originalLang: string | null;
let originalDir: string | null;

async function mountLocale() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(PublicLocaleProvider, null, createElement(LocaleProbe)));
  });
}

async function unmountLocale() {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
}

function language() {
  return container.querySelector("section")?.getAttribute("data-language");
}

async function choose(label: "العربية" | "English") {
  const button = Array.from(container.querySelectorAll("button")).find(element => element.textContent === label);
  if (!button) throw new Error(`تعذر العثور على زر اللغة ${label}`);
  await act(async () => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

async function chooseLocale(locale: Locale) {
  const select = container.querySelector("select")!;
  await act(async () => {
    select.value = locale;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    if (locale === "ckb") await loadSorani();
  });
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  localStorage.clear();
  originalLang = document.documentElement.getAttribute("lang");
  originalDir = document.documentElement.getAttribute("dir");
  document.documentElement.setAttribute("lang", "seed-language");
  document.documentElement.setAttribute("dir", "ltr");
  window.dispatchEvent(new CustomEvent(SHARED_LOCALE_EVENT, { detail: null }));
});

afterEach(async () => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.lang = "seed-language";
  await act(async () => { window.dispatchEvent(new CustomEvent(SHARED_LOCALE_EVENT, { detail: null })); });
  await unmountLocale();
  localStorage.clear();
  sessionStorage.removeItem("locale-test-opaque-value");
  if (originalLang === null) document.documentElement.removeAttribute("lang");
  else document.documentElement.setAttribute("lang", originalLang);
  if (originalDir === null) document.documentElement.removeAttribute("dir");
  else document.documentElement.setAttribute("dir", originalDir);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("public locale provider", () => {
  it("uses Arabic by default, persists an explicit English choice, restores it, and restores the document on unmount", async () => {
    await mountLocale();

    expect(language()).toBe("ar");
    expect(container.querySelector('[data-testid="localized-copy"]')?.textContent).toBe("العربية");
    expect(document.documentElement.lang).toBe("ar");
    expect(document.documentElement.dir).toBe("rtl");

    await choose("English");
    expect(language()).toBe("en");
    expect(container.querySelector('[data-testid="localized-copy"]')?.textContent).toBe("English");
    expect(localStorage.getItem(PUBLIC_LANGUAGE_KEY)).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");

    await unmountLocale();
    expect(document.documentElement.lang).toBe("seed-language");
    expect(document.documentElement.dir).toBe("ltr");

    await mountLocale();
    expect(language()).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
  });

  it("does not read or overwrite the independent permission-language storage key", async () => {
    localStorage.setItem("milon-permission-language", "en");
    await mountLocale();

    expect(language()).toBe("ar");
    expect(localStorage.getItem(PUBLIC_LANGUAGE_KEY)).toBeNull();
    await choose("English");
    expect(localStorage.getItem(PUBLIC_LANGUAGE_KEY)).toBe("en");
    expect(localStorage.getItem("milon-permission-language")).toBe("en");
  });

  it("shares Sorani across public, workspace and permissions without overwriting their independent ar/en preferences", async () => {
    localStorage.setItem(PUBLIC_LANGUAGE_KEY, "en");
    localStorage.setItem("milon-workspace-locale", "ar");
    localStorage.setItem("milon-permission-language", "en");
    sessionStorage.setItem("locale-test-opaque-value", "اسم متجر Customer 123 $ ⟦0⟧");
    const opaque = sessionStorage.getItem("locale-test-opaque-value");
    await mountLocale();
    expect(language()).toBe("en");
    expect(container.querySelector("aside")?.textContent).toBe("Permissions");
    expect(container.querySelector("select")?.getAttribute("aria-label")).toBe("Public language");

    await chooseLocale("ckb");
    expect(container.querySelector("section")?.dataset.locale).toBe("ckb");
    expect(language()).toBe("ar"); // Legacy dictionary/layout key stays binary.
    expect(container.querySelector('[data-testid="localized-copy"]')?.textContent).toBe("عەرەبی");
    expect(container.querySelector('[data-testid="fallback-copy"]')?.textContent).toBe("Uncatalogued UI fixture");
    expect(container.querySelector("aside")?.dataset.permissionLocale).toBe("ckb");
    expect(container.querySelector("aside")?.dataset.language).toBe("ar");
    expect(container.querySelector("aside")?.textContent).toBe("دەسەڵاتەکان");
    expect(document.documentElement.lang).toBe("ckb"); expect(document.documentElement.dir).toBe("rtl");
    expect(readWorkspaceLocale()).toBe("ckb"); expect(readWorkspaceLanguage()).toBe("ar");
    expect(localStorage.getItem(SHARED_LOCALE_KEY)).toBe("ckb");
    expect(localStorage.getItem(PUBLIC_LANGUAGE_KEY)).toBe("en");
    expect(localStorage.getItem("milon-workspace-locale")).toBe("ar");
    expect(localStorage.getItem("milon-permission-language")).toBe("en");
    expect(sessionStorage.getItem("locale-test-opaque-value")).toBe(opaque);

    await unmountLocale();
    expect(document.documentElement.lang).toBe("seed-language"); expect(document.documentElement.dir).toBe("ltr");
    await mountLocale();
    expect(container.querySelector("section")?.dataset.locale).toBe("ckb");
    expect(document.documentElement.lang).toBe("ckb");
    await chooseLocale("ar");
    expect(localStorage.getItem(SHARED_LOCALE_KEY)).toBeNull();
    expect(localStorage.getItem(PUBLIC_LANGUAGE_KEY)).toBe("ar");
    expect(localStorage.getItem("milon-workspace-locale")).toBe("ar");
    expect(localStorage.getItem("milon-permission-language")).toBe("en");
    expect(container.querySelector("aside")?.textContent).toBe("Permissions");
    expect(readWorkspaceLocale()).toBe("ar");
    expect(document.documentElement.lang).toBe("ar"); expect(document.documentElement.dir).toBe("rtl");
    sessionStorage.removeItem("locale-test-opaque-value");
  });

  it("loads a persisted shared Sorani preference and honors shared cross-tab changes but ignores unrelated events", async () => {
    localStorage.setItem(PUBLIC_LANGUAGE_KEY, "en");
    localStorage.setItem(SHARED_LOCALE_KEY, "ckb");
    await loadSorani();
    await mountLocale();
    expect(container.querySelector("section")?.dataset.locale).toBe("ckb");
    expect(document.documentElement.lang).toBe("ckb");
    await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: "unrelated", newValue: "ar" })));
    expect(container.querySelector("section")?.dataset.locale).toBe("ckb");
    localStorage.removeItem(SHARED_LOCALE_KEY);
    await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: SHARED_LOCALE_KEY, oldValue: "ckb", newValue: null })));
    expect(container.querySelector("section")?.dataset.locale).toBe("en");
    expect(language()).toBe("en");
    expect(document.documentElement.lang).toBe("en"); expect(document.documentElement.dir).toBe("ltr");
  });

  it("changes language and direction even when localStorage is unavailable", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("Storage disabled");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Storage disabled");
    });

    await mountLocale();
    expect(language()).toBe("ar");
    expect(document.documentElement.lang).toBe("ar");
    expect(document.documentElement.dir).toBe("rtl");

    await choose("English");
    expect(language()).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
  });

  it("can leave shared Sorani for English when preference storage is unavailable", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Storage disabled"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage disabled"); });
    await mountLocale();
    await chooseLocale("ckb");
    expect(container.querySelector("section")?.dataset.locale).toBe("ckb");
    expect(language()).toBe("ar");
    expect(container.querySelector('[data-testid="localized-copy"]')?.textContent).toBe("عەرەبی");
    expect(document.documentElement.lang).toBe("ckb"); expect(document.documentElement.dir).toBe("rtl");
    await choose("English");
    expect(container.querySelector("section")?.dataset.locale).toBe("en");
    expect(document.documentElement.lang).toBe("en"); expect(document.documentElement.dir).toBe("ltr");
  });
});
