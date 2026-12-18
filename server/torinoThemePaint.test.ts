/* @vitest-environment jsdom */
import React, { act, createElement as h, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, useTheme } from "@/contexts/ThemeContext";

let root: Root;
let el: HTMLDivElement;
let control: ReturnType<typeof useTheme>;
let commits: [string, boolean][];
function Page() {
  control = useTheme();
  const theme = control.theme;
  useEffect(() => { commits.push([theme, document.documentElement.classList.contains("dark")]); }, [theme]);
  return h("input", { defaultValue: "" });
}
function mount(switchable = true) {
  act(() => root.render(h(ThemeProvider, { switchable, defaultTheme: "light", children: h(Page) })));
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  document.documentElement.classList.remove("dark", "theme-transition");
  el = document.createElement("div"); document.body.append(el); root = createRoot(el); commits = [];
});
afterEach(() => {
  act(() => root.unmount()); el.remove(); localStorage.clear();
  document.documentElement.classList.remove("dark", "theme-transition");
  vi.unstubAllGlobals();
});
describe("workspace palette commit", () => {
  it.each(["dark", "light"] as const)("applies saved %s by the first consumer effect without a document-wide transition", (theme) => {
    localStorage.setItem("theme", theme);
    document.documentElement.classList.toggle("dark", theme !== "dark");
    mount();
    expect(commits).toEqual([[theme, theme === "dark"]]);
    expect(document.documentElement.classList.contains("theme-transition")).toBe(false);
  });
  it("keeps a draft, focus and saved preference across temporary mode, restore and explicit toggle", () => {
    localStorage.setItem("theme", "dark"); mount();
    const field = el.querySelector("input")!; field.value = "unsaved"; field.focus();
    act(() => control.setTemporaryTheme("light"));
    expect(localStorage.getItem("theme")).toBe("dark");
    act(() => control.restoreTheme());
    expect(localStorage.getItem("theme")).toBe("dark");
    act(() => control.toggleTheme!());
    expect(localStorage.getItem("theme")).toBe("light");
    expect(commits).toEqual([["dark", true], ["light", false], ["dark", true], ["light", false]]);
    expect(document.documentElement.classList.contains("theme-transition")).toBe(false);
    expect(document.activeElement).toBe(field); expect(field.value).toBe("unsaved");
  });
  it("does not overwrite a saved preference when switching is disabled", () => {
    localStorage.setItem("theme", "dark"); mount(false);
    expect(commits).toEqual([["light", false]]); expect(control.toggleTheme).toBeUndefined();
    expect(localStorage.getItem("theme")).toBe("dark");
  });
});
