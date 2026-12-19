/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Spinner } from "@/components/ui/spinner";
import { OperationalQueryState } from "@/components/OperationalQueryState";

let el: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("No network in presentation tests"); }));
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("X-Milon loading mark", () => {
  it("keeps all gradients, clipping and ribbon instances local when several loads overlap", () => {
    act(() => root.render(h(React.Fragment, null, h(Spinner, { size: 80 }), h(Spinner, { size: 16 }))));
    const ids = Array.from(el.querySelectorAll("[id]"), node => node.id);
    expect(new Set(ids).size).toBe(12);
    expect(ids).toHaveLength(12);
    const marks = Array.from(el.querySelectorAll("svg.xm-spinner"));
    expect(marks.map(mark => mark.getAttribute("width"))).toEqual(["80", "16"]);
    for (const mark of marks) {
      expect(mark.querySelectorAll(".xm-spin-orbit use")).toHaveLength(2);
      expect(mark.querySelector(".xm-spin-mark [clip-path] .xm-spin-glint rect")).not.toBeNull();
      for (const item of mark.querySelectorAll("[href],[fill],[clip-path]")) {
        for (const name of ["href", "fill", "clip-path"]) {
          const id = item.getAttribute(name)?.match(/#([^\)]+)/)?.[1];
          if (id) expect(mark.contains(document.getElementById(id))).toBe(true);
        }
      }
    }
  });

  it("announces a named standalone mark once, and never repeats an action label", () => {
    act(() => root.render(h("div", null, h(Spinner, { "aria-label": "جارٍ التحميل" }), h("button", { disabled: true }, h(Spinner), "حفظ"))));
    expect(el.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(el.querySelector('[role="status"]')?.getAttribute("aria-label")).toBe("جارٍ التحميل");
    expect(el.querySelector('button:disabled svg[aria-hidden="true"]')).not.toBeNull();
  });

  it("replaces the loader immediately on error and preserves retry", () => {
    const onRetry = vi.fn();
    act(() => root.render(h(OperationalQueryState, { kind: "loading", title: "Loading" })));
    expect(el.querySelector('[role="status"][aria-busy="true"] svg.xm-spinner')).not.toBeNull();
    act(() => root.render(h(OperationalQueryState, { kind: "error", title: "Failed", onRetry })));
    expect(el.querySelector(".xm-spinner")).toBeNull();
    const retry = el.querySelector<HTMLButtonElement>('[role="alert"] button');
    expect(retry).not.toBeNull();
    act(() => retry!.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
