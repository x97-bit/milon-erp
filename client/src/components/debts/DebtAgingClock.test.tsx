/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDebtBusinessDay } from "./DebtAgingModel";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
function Clock() { return React.createElement("span", null, useDebtBusinessDay()); }
async function mount() {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(React.createElement(Clock)));
}
beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove(); root = undefined; container = undefined;
  vi.useRealTimers();
});

describe("Baghdad aging clock", () => {
  it("refreshes at Baghdad midnight and cancels its scheduled refresh on unmount", async () => {
    vi.setSystemTime(new Date("2026-12-15T20:59:59.000Z"));
    await mount();
    expect(container?.textContent).toBe("2026-12-15");
    await act(async () => { vi.advanceTimersByTime(1100); });
    expect(container?.textContent).toBe("2026-12-16");
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => root!.unmount()); root = undefined;
    expect(vi.getTimerCount()).toBe(0);
  });
  it("refreshes a suspended tab on visibility return without accumulating timers", async () => {
    vi.setSystemTime(new Date("2026-12-15T10:00:00.000Z"));
    await mount();
    vi.setSystemTime(new Date("2026-12-17T21:00:00.000Z"));
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(container?.textContent).toBe("2026-12-18");
    expect(vi.getTimerCount()).toBe(1);
  });
});
