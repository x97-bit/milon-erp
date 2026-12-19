/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installStaleChunkRecovery, isChunkLoadError, reloadOnceForStaleChunks } from "@/lib/chunkReload";

describe("stale release chunk recovery", () => {
  const reload = vi.fn();
  const originalLocation = window.location;

  beforeEach(() => {
    sessionStorage.clear();
    reload.mockClear();
    Object.defineProperty(window, "location", { value: { ...originalLocation, reload }, configurable: true });
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", { value: originalLocation, configurable: true });
  });

  it("recognises chunk download failures from every major browser, and nothing else", () => {
    expect(isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: https://x-milon.com/assets/Home-abc.js"))).toBe(true);
    expect(isChunkLoadError(new TypeError("error loading dynamically imported module"))).toBe(true);
    expect(isChunkLoadError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("Unable to preload CSS for /assets/x.css"))).toBe(true);
    expect(isChunkLoadError(new Error("Cannot read properties of undefined (reading 'map')"))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  it("reloads once, then lets the error screen show if the failure repeats", () => {
    const start = 1_000_000;
    expect(reloadOnceForStaleChunks(start)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadOnceForStaleChunks(start + 5_000)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    // A later release, well after the cooldown, can recover again.
    expect(reloadOnceForStaleChunks(start + 60_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("does not reload while offline", () => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    expect(reloadOnceForStaleChunks()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("handles Vite's preload error event by reloading instead of surfacing the error", () => {
    installStaleChunkRecovery();
    const event = new Event("vite:preloadError", { cancelable: true });
    window.dispatchEvent(event);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    const repeat = new Event("vite:preloadError", { cancelable: true });
    window.dispatchEvent(repeat);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(repeat.defaultPrevented).toBe(false);
  });
});
