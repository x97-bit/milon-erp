// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePermissionLanguage } from "../client/src/hooks/usePermissionLanguage";
import { SHARED_LOCALE_KEY, SHARED_LOCALE_EVENT } from "../client/src/contexts/WorkspaceLocale";
import { loadSorani } from "../client/src/lib/sorani";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
function LanguageProbe({ id }: { id: string }) {
  const { locale, language, text, setLanguage, isRtl } = usePermissionLanguage();
  return React.createElement("section", { id, dir: isRtl ? "rtl" : "ltr", "data-language": language, "data-locale": locale },
    React.createElement("span", null, text("الصلاحيات", "Permissions")),
    React.createElement("button", { onClick: () => setLanguage("en") }, "English"),
    React.createElement("button", { onClick: () => setLanguage("ar") }, "العربية"),
    React.createElement("button", { onClick: () => setLanguage("ckb") }, "کوردی (سۆرانی)"),
  );
}

const probe = (id: string) => React.createElement(LanguageProbe, { id });
describe("permission interface language", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const originalLanguage = document.documentElement.lang;
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = "ar";
    window.dispatchEvent(new CustomEvent(SHARED_LOCALE_EVENT, { detail: null }));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.lang = "ar";
    await act(async () => window.dispatchEvent(new CustomEvent(SHARED_LOCALE_EVENT, { detail: null })));
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.lang = originalLanguage;
  });
  it("uses Arabic and RTL for an Arabic page without a saved preference", async () => {
    await act(async () => root.render(probe("first")));
    expect(host.querySelector("section")?.getAttribute("dir")).toBe("rtl");
    expect(host.textContent).toContain("الصلاحيات");
  });
  it("supports an English document and ignores an invalid stored language", async () => {
    document.documentElement.lang = "en-US";
    window.localStorage.setItem("milon-permission-language", "invalid");
    await act(async () => root.render(probe("first")));
    expect(host.querySelector("section")?.getAttribute("dir")).toBe("ltr");
    expect(host.querySelector("span")?.textContent).toBe("Permissions");
  });
  it("persists explicit choices and updates all mounted permission components", async () => {
    await act(async () => root.render(React.createElement(React.Fragment, null, probe("first"), probe("second"))));
    await act(async () => (host.querySelector("#first button") as HTMLButtonElement).click());
    expect(window.localStorage.getItem("milon-permission-language")).toBe("en");
    expect(Array.from(host.querySelectorAll("section")).map(el => el.getAttribute("data-language"))).toEqual(["en", "en"]);
    expect(host.querySelector("#second span")?.textContent).toBe("Permissions");
    await act(async () => (host.querySelectorAll("#second button")[1] as HTMLButtonElement).click());
    expect(host.querySelector("#first span")?.textContent).toBe("الصلاحيات");
  });
  it("works when persistence is blocked without changing the site document direction", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage disabled"); });
    await act(async () => root.render(probe("first")));
    await act(async () => (host.querySelector("button") as HTMLButtonElement).click());
    expect(host.querySelector("section")?.getAttribute("data-language")).toBe("en");
    expect(document.documentElement.lang).toBe("ar");
  });
  it("handles cross-tab storage events and ignores unrelated events", async () => {
    await act(async () => root.render(probe("first")));
    window.localStorage.setItem("milon-permission-language", "en");
    await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: "unrelated" })));
    expect(host.querySelector("section")?.getAttribute("data-language")).toBe("ar");
    await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: "milon-permission-language" })));
    expect(host.querySelector("section")?.getAttribute("data-language")).toBe("en");
  });

  it("shares explicit Sorani across mounted permission components while retaining binary keys and document ownership", async () => {
    window.localStorage.setItem("milon-permission-language", "en");
    window.localStorage.setItem("milon-workspace-locale", "ar");
    window.localStorage.setItem("milon-public-language", "en");
    await act(async () => root.render(React.createElement(React.Fragment, null, probe("first"), probe("second"))));
    await act(async () => { (host.querySelectorAll("#first button")[2] as HTMLButtonElement).click(); await loadSorani(); });
    expect(Array.from(host.querySelectorAll("section")).map(el => [el.dataset.locale, el.dataset.language, el.dir])).toEqual([
      ["ckb", "ar", "rtl"], ["ckb", "ar", "rtl"],
    ]);
    expect(host.querySelector("#second span")?.textContent).toBe("دەسەڵاتەکان");
    expect(window.localStorage.getItem(SHARED_LOCALE_KEY)).toBe("ckb");
    expect(window.localStorage.getItem("milon-permission-language")).toBe("en");
    expect(window.localStorage.getItem("milon-workspace-locale")).toBe("ar");
    expect(window.localStorage.getItem("milon-public-language")).toBe("en");
    expect(document.documentElement.lang).toBe("ar");
    await act(async () => (host.querySelectorAll("#second button")[1] as HTMLButtonElement).click());
    expect(Array.from(host.querySelectorAll("section")).map(el => el.dataset.locale)).toEqual(["ar", "ar"]);
    expect(window.localStorage.getItem(SHARED_LOCALE_KEY)).toBeNull();
    expect(window.localStorage.getItem("milon-permission-language")).toBe("ar");
    expect(window.localStorage.getItem("milon-workspace-locale")).toBe("ar");
    expect(window.localStorage.getItem("milon-public-language")).toBe("en");
    expect(document.documentElement.lang).toBe("ar");
  });

  it("reads a shared saved Sorani preference and restores the independent English preference after a cross-tab clear", async () => {
    window.localStorage.setItem("milon-permission-language", "en");
    window.localStorage.setItem(SHARED_LOCALE_KEY, "ckb");
    await loadSorani();
    await act(async () => root.render(probe("first")));
    expect(host.querySelector("section")?.dataset.locale).toBe("ckb");
    expect(host.querySelector("section")?.dataset.language).toBe("ar");
    expect(host.querySelector("section")?.dir).toBe("rtl");
    expect(host.querySelector("span")?.textContent).toBe("دەسەڵاتەکان");
    await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: "unrelated", newValue: null })));
    expect(host.querySelector("section")?.dataset.locale).toBe("ckb");
    window.localStorage.removeItem(SHARED_LOCALE_KEY);
    await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: SHARED_LOCALE_KEY, oldValue: "ckb", newValue: null })));
    expect(host.querySelector("section")?.dataset.locale).toBe("en");
    expect(host.querySelector("span")?.textContent).toBe("Permissions");
    expect(host.querySelector("section")?.dir).toBe("ltr");
    expect(document.documentElement.lang).toBe("ar");
  });

  it("uses the Sorani document fallback without writing a legacy language preference", async () => {
    document.documentElement.lang = "ckb";
    await loadSorani();
    await act(async () => root.render(probe("first")));
    expect(host.querySelector("section")?.dataset.locale).toBe("ckb");
    expect(host.querySelector("section")?.dataset.language).toBe("ar");
    expect(host.querySelector("span")?.textContent).toBe("دەسەڵاتەکان");
    expect(window.localStorage.getItem("milon-permission-language")).toBeNull();
    expect(document.documentElement.lang).toBe("ckb");
  });
});
