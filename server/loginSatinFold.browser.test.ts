/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement, StrictMode, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { startLoginSatinFold } from "../client/src/components/branding/loginSatinFold";

const seenKey = "xm:login-satin-fold:v1";
const sprite = "/milon-brand/v3/login-satin-fold-v1.webp";
const connectionDescriptor = Object.getOwnPropertyDescriptor(navigator, "connection");

// jsdom's real Storage queues synthetic storage-event timers even without another
// window. Keep storage isolated so timer assertions observe only product timers.
function isolatedStorage(values: Map<string, string>): Storage {
  return {
    get length() { return values.size; },
    clear() { values.clear(); },
    getItem(key) { return values.get(String(key)) ?? null; },
    key(index) { return [...values.keys()][index] ?? null; },
    removeItem(key) { values.delete(String(key)); },
    setItem(key, value) { values.set(String(key), String(value)); },
  };
}

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function mediaQuery(media: string) {
  const target = new EventTarget();
  return Object.assign(target, {
    media,
    matches: false,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(target.addEventListener.bind(target)),
    removeEventListener: vi.fn(target.removeEventListener.bind(target)),
  });
}

// Deliberately not a real Image: setting src must never perform a network request.
class ControlledImage {
  naturalWidth = 336;
  naturalHeight = 1680;
  decoding = "";
  fetchPriority = "";
  pending = deferred();
  decode = vi.fn(() => this.pending.promise);
  requestedWith: { decoding: string; fetchPriority: string } | undefined;
  private source = "";

  constructor() {
    images.push(this);
  }

  set src(value: string) {
    this.requestedWith = { decoding: this.decoding, fetchPriority: this.fetchPriority };
    this.source = value;
  }

  get src() {
    return this.source;
  }
}

let images: ControlledImage[];
let motion: ReturnType<typeof mediaQuery>;
let colors: ReturnType<typeof mediaQuery>;
let matchMedia: ReturnType<typeof vi.fn>;
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let disposers: Array<() => void>;
let root: Root | undefined;
let link: HTMLAnchorElement;
let hidden: ReturnType<typeof vi.spyOn>;
let localValues: Map<string, string>;
let storageGet: MockInstance<Storage["getItem"]>;
let storageSet: MockInstance<Storage["setItem"]>;
let storageRemove: MockInstance<Storage["removeItem"]>;

function fixture() {
  document.body.innerHTML = `
    <div class="public-shell">
      <header class="public-header"><a class="public-brand" href="/" aria-label="Milon home"><span>Milon</span></a></header>
      <main><form>
        <label for="fold-username">Username or email</label>
        <input id="fold-username" name="username" autocomplete="username" />
        <label for="fold-password">Password</label>
        <input id="fold-password" name="password" type="password" autocomplete="current-password" />
        <input id="fold-remember" name="remember" type="checkbox" />
        <label for="fold-remember">Remember me</label>
        <button type="submit">Sign in</button>
      </form></main>
    </div>`;
  return document.querySelector<HTMLAnchorElement>(".public-brand")!;
}

function start(target: HTMLElement = link) {
  const cleanup = startLoginSatinFold(target);
  disposers.push(cleanup);
  return cleanup;
}

function frame() {
  const current = [...frames.values()];
  frames.clear();
  current.forEach(callback => callback(performance.now()));
}

function beginDecode(target: HTMLElement = link) {
  start(target);
  frame();
  frame();
  return images[images.length - 1];
}

async function decoded(image: ControlledImage = images[0]) {
  image.pending.resolve();
  await image.pending.promise;
  await Promise.resolve();
}

async function microtasks() {
  await Promise.resolve();
  await Promise.resolve();
}

function animationEnd(target: HTMLElement = link, name = "xm-login-satin-frames") {
  // jsdom does not implement AnimationEvent or CSS animation playback.
  const event = new Event("animationend", { bubbles: true });
  Object.defineProperty(event, "animationName", { value: name });
  target.dispatchEvent(event);
}

function expectStatic(target: HTMLElement = link) {
  expect(target.hasAttribute("data-xm-fold")).toBe(false);
}

// Count probe attempts separately from the sole post-decode marker commit.
// A denied/unverified probe must not attempt to remove an unowned value.
function expectStorageWrites(probes: number, markerAttempt = false, removals = probes) {
  const writes = Array.from({ length: probes }, () => [seenKey, ""]);
  if (markerAttempt) writes.push([seenKey, "1"]);
  expect(storageSet.mock.calls).toEqual(writes);
  expect(storageRemove.mock.calls).toEqual(Array.from({ length: removals }, () => [seenKey]));
}

function expectNoPlayback(probes = 0, removals = probes) {
  expectStatic();
  expectStorageWrites(probes, false, removals);
  expect(frames.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localValues = new Map();
  vi.spyOn(window, "localStorage", "get").mockReturnValue(isolatedStorage(localValues));
  vi.spyOn(window, "sessionStorage", "get").mockReturnValue(isolatedStorage(new Map()));
  images = [];
  frames = new Map();
  nextFrame = 0;
  disposers = [];
  root = undefined;
  motion = mediaQuery("(prefers-reduced-motion: reduce)");
  colors = mediaQuery("(forced-colors: active)");
  matchMedia = vi.fn((query: string) => {
    if (query === motion.media) return motion as unknown as MediaQueryList;
    if (query === colors.media) return colors as unknown as MediaQueryList;
    return mediaQuery(query) as unknown as MediaQueryList;
  });
  vi.stubGlobal("matchMedia", matchMedia);
  vi.stubGlobal("Image", ControlledImage);
  vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => {
    const id = ++nextFrame;
    frames.set(id, callback);
    return id;
  }));
  vi.stubGlobal("cancelAnimationFrame", vi.fn((id: number) => frames.delete(id)));
  hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: false } });
  storageGet = vi.spyOn(localStorage, "getItem");
  storageSet = vi.spyOn(localStorage, "setItem");
  storageRemove = vi.spyOn(localStorage, "removeItem");
  link = fixture();
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  disposers.forEach(dispose => dispose());
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("lang");
  document.documentElement.removeAttribute("dir");
  delete document.documentElement.dataset.theme;
  vi.clearAllTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  if (connectionDescriptor) Object.defineProperty(navigator, "connection", connectionDescriptor);
  else Reflect.deleteProperty(navigator, "connection");
});

describe("login satin fold progressive enhancement", () => {
  it("waits two frames, probes before a low-priority async request, and commits seen only after decode", async () => {
    const request = vi.spyOn(ControlledImage.prototype, "src", "set");
    start();
    expect(frames.size).toBe(1);
    expect(images).toHaveLength(0);
    expectStorageWrites(0);
    frame();
    expect(images).toHaveLength(0);
    expectStorageWrites(0);
    frame();
    expect(images).toHaveLength(1);
    expect(images[0].src).toBe(sprite);
    expect(images[0].requestedWith).toEqual({ decoding: "async", fetchPriority: "low" });
    expect(images[0].decode).toHaveBeenCalledOnce();
    expect(storageGet.mock.calls).toEqual([[seenKey], [seenKey], [seenKey]]);
    expect(storageGet.mock.invocationCallOrder[1]).toBeLessThan(storageSet.mock.invocationCallOrder[0]);
    expect(storageSet.mock.invocationCallOrder[0]).toBeLessThan(storageGet.mock.invocationCallOrder[2]);
    expect(storageGet.mock.invocationCallOrder[2]).toBeLessThan(storageRemove.mock.invocationCallOrder[0]);
    expect(storageRemove.mock.invocationCallOrder[0]).toBeLessThan(request.mock.invocationCallOrder[0]);
    expect(request.mock.invocationCallOrder[0]).toBeLessThan(images[0].decode.mock.invocationCallOrder[0]);
    expectStatic();
    expectStorageWrites(1);
    expect(localStorage.getItem(seenKey)).toBeNull();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(649);
    expectStatic();
    expectStorageWrites(1);
    await decoded();
    expect(link.getAttribute("data-xm-fold")).toBe("active");
    expectStorageWrites(1, true);
    expect(localStorage.getItem(seenKey)).toBe("1");
    expect(sessionStorage.getItem(seenKey)).toBeNull();
  });

  it("plays the real stylesheet's 800ms single iteration and restores the static signature on animationend", async () => {
    // Duration lives in CSS, not the helper. jsdom cannot synthesize its animationend.
    const css = readFileSync(resolve("client/src/styles/login-satin-fold.css"), "utf8");
    expect(css).toMatch(/animation:\s*xm-login-satin-frames\s+800ms\s+steps\(23,\s*end\)\s+1\s+both\s*;/);
    expect(css).toMatch(/@media\s+screen\s+and\s+\(prefers-reduced-motion:\s*no-preference\)\s+and\s+\(forced-colors:\s*none\)/);
    expect(css).toMatch(/pointer-events:\s*none\s*;/);
    beginDecode();
    await decoded();
    await vi.advanceTimersByTimeAsync(799);
    expect(link.getAttribute("data-xm-fold")).toBe("active");
    await vi.advanceTimersByTimeAsync(1);
    animationEnd();
    expectStatic();
    expect(vi.getTimerCount()).toBe(0);
    expectStorageWrites(1, true);
  });

  it("persists once per browser across cleanup, session clearing, new links, and module reloads", async () => {
    beginDecode();
    await decoded();
    animationEnd();
    disposers[0]();
    sessionStorage.clear();
    vi.resetModules();
    const reloaded = await import("../client/src/components/branding/loginSatinFold");
    const nextLink = document.createElement("a");
    document.body.append(nextLink);
    disposers.push(reloaded.startLoginSatinFold(nextLink));
    frame();
    frame();
    expect(images).toHaveLength(1);
    expectStorageWrites(1, true);
    expectStatic(nextLink);
    expect(frames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["1", "seen", "true"])("skips an existing persistent marker %s without fetching or overwriting it", async marker => {
    localStorage.setItem(seenKey, marker);
    storageSet.mockClear();
    start()();
    expect(images).toHaveLength(0);
    expect(motion.addEventListener).not.toHaveBeenCalled();
    expectNoPlayback();
    expect(localStorage.getItem(seenKey)).toBe(marker);
  });

  it.each([
    "reduced motion", "save data", "forced colors", "hidden document", "missing matchMedia",
    "throwing matchMedia", "legacy media listener", "blocked storage getter", "blocked storage read",
  ])("safely skips %s before scheduling, requesting images, or writing storage", condition => {
    if (condition === "reduced motion") motion.matches = true;
    if (condition === "save data") (navigator as Navigator & { connection: { saveData: boolean } }).connection.saveData = true;
    if (condition === "forced colors") colors.matches = true;
    if (condition === "hidden document") hidden.mockReturnValue(true);
    if (condition === "missing matchMedia") vi.stubGlobal("matchMedia", undefined);
    if (condition === "throwing matchMedia") matchMedia.mockImplementation(() => { throw new Error("unsupported media query"); });
    if (condition === "legacy media listener") Object.defineProperty(motion, "addEventListener", { value: undefined });
    if (condition === "blocked storage getter") vi.spyOn(window, "localStorage", "get").mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
    if (condition === "blocked storage read") storageGet.mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
    const cleanup = start();
    expect(() => { cleanup(); cleanup(); }).not.toThrow();
    expect(images).toHaveLength(0);
    if (condition !== "blocked storage read") expect(storageGet).not.toHaveBeenCalled();
    expectNoPlayback();
  });

  it("times out an undecoded image at exactly 650ms and cannot play when it eventually decodes", async () => {
    beginDecode();
    await vi.advanceTimersByTimeAsync(649);
    expect(motion.removeEventListener).not.toHaveBeenCalled();
    expectStorageWrites(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(motion.removeEventListener).toHaveBeenCalledOnce();
    expectNoPlayback(1);
    await decoded();
    expectNoPlayback(1);
    expect(images).toHaveLength(1);
  });

  it("treats a rejected image decode as a harmless static fallback", async () => {
    const image = beginDecode();
    image.pending.reject(new Error("invalid WebP"));
    await microtasks();
    expectNoPlayback(1);
    expect(motion.removeEventListener).toHaveBeenCalledOnce();
  });

  it("handles a synchronous decode exception without marking the browser seen", () => {
    start();
    frame();
    const decode = vi.spyOn(ControlledImage.prototype, "src", "set");
    decode.mockImplementation(function (this: ControlledImage) {
      this.decode.mockImplementation(() => { throw new Error("decoder unavailable"); });
    });
    frame();
    expectNoPlayback(1);
  });

  it("skips browsers without image.decode instead of requesting an unusable sprite", () => {
    vi.stubGlobal("Image", class extends ControlledImage {
      constructor() {
        super();
        Object.defineProperty(this, "decode", { value: undefined });
      }
    });
    beginDecode();
    expect(images).toHaveLength(1);
    expect(images[0].src).toBe("");
    expectNoPlayback();
  });

  it.each(["QuotaExceededError", "SecurityError"])("does not request or decode a sprite when the writability probe throws %s", errorName => {
    localValues.set("unrelated-preference", "keep");
    storageSet.mockImplementation(() => { throw new DOMException("write denied", errorName); });
    const image = beginDecode();
    expect(image.src).toBe("");
    expect(image.requestedWith).toBeUndefined();
    expect(image.decode).not.toHaveBeenCalled();
    expectNoPlayback(1, 0);
    expect(localValues.get(seenKey)).toBeUndefined();
    expect(localValues.get("unrelated-preference")).toBe("keep");
    expect(motion.removeEventListener).toHaveBeenCalledOnce();
  });

  it("does not request or decode a sprite when storage silently denies the empty probe write", () => {
    storageSet.mockImplementation(() => {});
    const image = beginDecode();
    expect(image.src).toBe("");
    expect(image.decode).not.toHaveBeenCalled();
    expect(storageGet.mock.calls).toEqual([[seenKey], [seenKey], [seenKey]]);
    expectNoPlayback(1, 0);
    expect(localValues.has(seenKey)).toBe(false);
  });

  it("does not request or remove an unverified probe when its verification read throws", () => {
    storageGet.mockReturnValueOnce(null).mockReturnValueOnce(null).mockImplementationOnce(() => {
      throw new DOMException("read denied", "SecurityError");
    });
    const image = beginDecode();
    expect(image.src).toBe("");
    expect(image.decode).not.toHaveBeenCalled();
    expectNoPlayback(1, 0);
    expect(localValues.get(seenKey)).toBe("");
  });

  it("does not request if removing the probe throws, and its empty residue does not count as seen", async () => {
    storageRemove.mockImplementationOnce(() => { throw new DOMException("remove denied", "SecurityError"); });
    const failed = beginDecode();
    expect(failed.src).toBe("");
    expect(failed.decode).not.toHaveBeenCalled();
    expectNoPlayback(1);
    expect(localValues.get(seenKey)).toBe("");
    const retry = beginDecode();
    expect(retry.src).toBe(sprite);
    expect(retry.decode).toHaveBeenCalledOnce();
    expect(localValues.has(seenKey)).toBe(false);
    expectStorageWrites(2);
    await decoded(retry);
    expect(link.getAttribute("data-xm-fold")).toBe("active");
    expectStorageWrites(2, true);
    expect(localValues.get(seenKey)).toBe("1");
  });

  it.each(["1", "another-writer"])("preserves a raced marker %s at the second read without probing or requesting", marker => {
    start();
    frame();
    localValues.set(seenKey, marker);
    frame();
    expect(images).toHaveLength(0);
    expectNoPlayback();
    expect(localValues.get(seenKey)).toBe(marker);
  });

  it.each(["1", "another-writer", null])("does not request or remove a raced probe value %s that it cannot verify as empty", marker => {
    storageSet.mockImplementation((key, value) => {
      localValues.set(key, value);
      // Model another writer changing/removing the value before verification.
      if (marker === null) localValues.delete(seenKey);
      else localValues.set(seenKey, marker);
    });
    const image = beginDecode();
    expect(image.src).toBe("");
    expect(image.decode).not.toHaveBeenCalled();
    expectNoPlayback(1, 0);
    expect(localStorage.getItem(seenKey)).toBe(marker);
  });

  it.each(["1", "another-writer"])("preserves a raced marker %s during decode without committing or playing", async marker => {
    const image = beginDecode();
    expect(image.src).toBe(sprite);
    localValues.set(seenKey, marker);
    await decoded(image);
    expectNoPlayback(1);
    expect(localValues.get(seenKey)).toBe(marker);
  });

  it.each([[0, 0], [335, 1680], [336, 1679], [672, 3360]])("rejects incorrectly decoded sprite dimensions %sx%s", async (width, height) => {
    const image = beginDecode();
    image.naturalWidth = width;
    image.naturalHeight = height;
    await decoded(image);
    expectNoPlayback(1);
  });

  it("does not activate when persistent storage writes become blocked after decoding", async () => {
    beginDecode();
    storageSet.mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    await decoded();
    expectStorageWrites(1, true);
    expectStatic();
    expect(localStorage.getItem(seenKey)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["before fetch", "after decode"])("handles storage reads becoming blocked %s", async stage => {
    start();
    frame();
    if (stage === "before fetch") storageGet.mockImplementation(() => { throw new Error("blocked read"); });
    frame();
    if (stage === "after decode") {
      storageGet.mockImplementation(() => { throw new Error("blocked read"); });
      await decoded();
    }
    expect(images).toHaveLength(stage === "before fetch" ? 0 : 1);
    expectNoPlayback(stage === "before fetch" ? 0 : 1);
  });

  it.each(["before frames", "between frames", "during decode"])("cancels unmount %s without late playback or committing seen", async stage => {
    const cleanup = start();
    if (stage !== "before frames") frame();
    if (stage === "during decode") frame();
    cleanup();
    cleanup();
    frame();
    frame();
    if (images[0]) await decoded();
    await vi.advanceTimersByTimeAsync(2000);
    expect(images).toHaveLength(stage === "during decode" ? 1 : 0);
    expectNoPlayback(stage === "during decode" ? 1 : 0);
  });

  it.each(["before fetch", "during decode"])("rejects a detached link %s even without explicit cleanup", async stage => {
    start();
    frame();
    if (stage === "during decode") frame();
    link.remove();
    if (stage === "before fetch") frame();
    else await decoded();
    expectNoPlayback(stage === "during decode" ? 1 : 0);
  });

  it("survives a real StrictMode effect setup/cleanup/setup with exactly one fetch and playback", async () => {
    function Enhancement() {
      const ref = useRef<HTMLAnchorElement>(null);
      useEffect(() => {
        if (ref.current) return startLoginSatinFold(ref.current);
      }, []);
      return createElement("a", { ref, href: "/" }, "Milon");
    }
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(createElement(StrictMode, null, createElement(Enhancement))));
    expect(motion.addEventListener).toHaveBeenCalledTimes(2);
    expect(motion.removeEventListener).toHaveBeenCalledOnce();
    expect(images).toHaveLength(0);
    expect(frames.size).toBe(1);
    frame();
    frame();
    expect(images).toHaveLength(1);
    await decoded();
    const strictLink = container.querySelector("a")!;
    expect(strictLink.getAttribute("data-xm-fold")).toBe("active");
    expectStorageWrites(1, true);
    await act(async () => root!.unmount());
    root = undefined;
    expectStatic(strictLink);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels a superseded pending decode and does not replay the stale instance", async () => {
    const stale = beginDecode();
    disposers[0]();
    const current = beginDecode();
    await decoded(stale);
    expectStatic();
    expectStorageWrites(2);
    await decoded(current);
    expect(link.getAttribute("data-xm-fold")).toBe("active");
    expectStorageWrites(2, true);
  });

  it("makes the second concurrent enhancer skip its fetch if the first decoded before its second frame", async () => {
    beginDecode();
    const other = document.createElement("a");
    document.body.append(other);
    start(other);
    frame();
    await decoded();
    frame();
    expect(images).toHaveLength(1);
    expect(link.getAttribute("data-xm-fold")).toBe("active");
    expectStatic(other);
    expectStorageWrites(1, true);
  });

  it("lets only one concurrently decoding enhancer claim the persistent marker", async () => {
    const first = beginDecode();
    const other = document.createElement("a");
    document.body.append(other);
    const second = beginDecode(other);
    expect(images).toHaveLength(2);
    await decoded(second);
    await decoded(first);
    expectStatic();
    expect(other.getAttribute("data-xm-fold")).toBe("active");
    expectStorageWrites(2, true);
    animationEnd(other);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores unrelated and descendant animationend events, then cleans up the correct one", async () => {
    beginDecode();
    await decoded();
    animationEnd(link, "another-animation");
    animationEnd(link.querySelector("span")!);
    expect(link.getAttribute("data-xm-fold")).toBe("active");
    animationEnd();
    expectStatic();
    expect(vi.getTimerCount()).toBe(0);
    animationEnd();
    expectStorageWrites(1, true);
  });

  it("falls back at exactly 900ms if animationend is missing, with no replay or extra writes", async () => {
    beginDecode();
    await decoded();
    await vi.advanceTimersByTimeAsync(899);
    expect(link.getAttribute("data-xm-fold")).toBe("active");
    await vi.advanceTimersByTimeAsync(1);
    expectStatic();
    expect(vi.getTimerCount()).toBe(0);
    start();
    frame();
    frame();
    expect(images).toHaveLength(1);
    expectStorageWrites(1, true);
  });

  it.each(["reduced motion", "visibility", "pagehide"])("cancels %s during decode and ignores its eventual resolution", async reason => {
    beginDecode();
    if (reason === "reduced motion") {
      motion.matches = true;
      motion.dispatchEvent(new Event("change"));
    } else if (reason === "visibility") {
      hidden.mockReturnValue(true);
      document.dispatchEvent(new Event("visibilitychange"));
    } else window.dispatchEvent(new Event("pagehide"));
    expectNoPlayback(1);
    await decoded();
    expectNoPlayback(1);
  });

  it.each(["reduced motion", "visibility", "pagehide"])("restores the static signature if %s changes during playback", async reason => {
    beginDecode();
    await decoded();
    if (reason === "reduced motion") {
      motion.matches = true;
      motion.dispatchEvent(new Event("change"));
    } else if (reason === "visibility") {
      hidden.mockReturnValue(true);
      document.dispatchEvent(new Event("visibilitychange"));
    } else window.dispatchEvent(new Event("pagehide"));
    expectStatic();
    expect(vi.getTimerCount()).toBe(0);
    expect(localStorage.getItem(seenKey)).toBe("1");
    expectStorageWrites(1, true);
  });

  it.each(["reduced motion", "hidden"])("rechecks %s before fetch and again after decode without relying on change events", async reason => {
    const makeIneligible = () => {
      if (reason === "reduced motion") motion.matches = true;
      else hidden.mockReturnValue(true);
    };
    start();
    frame();
    makeIneligible();
    frame();
    expect(images).toHaveLength(0);
    expectNoPlayback();
    motion.matches = false;
    hidden.mockReturnValue(false);
    beginDecode();
    makeIneligible();
    await decoded();
    expectNoPlayback(1);
  });

  it("removes every registered lifecycle listener and animation listener, with idempotent cleanup", async () => {
    const documentAdd = vi.spyOn(document, "addEventListener");
    const documentRemove = vi.spyOn(document, "removeEventListener");
    const windowAdd = vi.spyOn(window, "addEventListener");
    const windowRemove = vi.spyOn(window, "removeEventListener");
    const linkAdd = vi.spyOn(link, "addEventListener");
    const linkRemove = vi.spyOn(link, "removeEventListener");
    beginDecode();
    await decoded();
    const stop = motion.addEventListener.mock.calls.find(([type]) => type === "change")![1];
    const onEnd = linkAdd.mock.calls.find(([type]) => type === "animationend")![1];
    expect(documentAdd).toHaveBeenCalledWith("visibilitychange", stop);
    expect(windowAdd).toHaveBeenCalledWith("pagehide", stop);
    const cleanup = disposers[0];
    cleanup();
    cleanup();
    expect(motion.removeEventListener.mock.calls).toEqual([["change", stop]]);
    expect(documentRemove.mock.calls).toEqual([["visibilitychange", stop]]);
    expect(windowRemove.mock.calls).toEqual([["pagehide", stop]]);
    expect(linkRemove.mock.calls).toEqual([["animationend", onEnd]]);
    expectStatic();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never hijacks form focus, typing, label activation, submission, or brand-link navigation", async () => {
    const username = document.querySelector<HTMLInputElement>("#fold-username")!;
    const password = document.querySelector<HTMLInputElement>("#fold-password")!;
    const remember = document.querySelector<HTMLInputElement>("#fold-remember")!;
    const label = document.querySelector<HTMLLabelElement>('label[for="fold-remember"]')!;
    const usernameLabel = document.querySelector<HTMLLabelElement>('label[for="fold-username"]')!;
    const form = document.querySelector("form")!;
    const originalForm = form.outerHTML;
    const originalLink = link.innerHTML;
    const submits: FormData[] = [];
    const clicks: boolean[] = [];
    form.addEventListener("submit", event => {
      submits.push(new FormData(form));
      event.preventDefault(); // The test's application handler, not the enhancement.
    });
    link.addEventListener("click", event => {
      clicks.push(event.defaultPrevented);
      event.preventDefault(); // Avoid jsdom's unimplemented real navigation.
    });
    username.focus();
    beginDecode();
    expect(document.activeElement).toBe(username);
    username.value = "owner@example.test";
    const typing = new Event("input", { bubbles: true, cancelable: true });
    expect(username.dispatchEvent(typing)).toBe(true);
    expect(typing.defaultPrevented).toBe(false);
    await decoded();
    expect(document.activeElement).toBe(username);
    expect(username.value).toBe("owner@example.test");
    password.focus();
    password.value = "synthetic-password";
    expect(password.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }))).toBe(true);
    expect(document.activeElement).toBe(password);
    expect(usernameLabel.control).toBe(username);
    expect(label.control).toBe(remember);
    label.click();
    expect(remember.checked).toBe(true);
    expect(form.outerHTML).toBe(originalForm);
    expect(link.innerHTML).toBe(originalLink);
    expect(link.getAttribute("href")).toBe("/");
    expect(link.getAttribute("aria-label")).toBe("Milon home");
    expect(link.tabIndex).toBe(0);
    link.focus();
    expect(document.activeElement).toBe(link);
    expect(link.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))).toBe(true);
    link.click();
    expect(clicks).toEqual([false]);
    form.requestSubmit();
    expect(submits).toHaveLength(1);
    expect(submits[0].get("username")).toBe("owner@example.test");
    expect(submits[0].get("password")).toBe("synthetic-password");
    expect(submits[0].get("remember")).toBe("on");
    animationEnd();
    expect(document.activeElement).toBe(link);
    expect(username.value).toBe("owner@example.test");
    expect(password.value).toBe("synthetic-password");
  });

  it.each([
    ["ar", "rtl", 390, "dark"],
    ["ar", "rtl", 1440, "light"],
    ["en", "ltr", 390, "light"],
    ["en", "ltr", 1440, "dark"],
  ] as const)("supports %s/%s at %spx with %s appearance without changing layout or language", async (lang, dir, width, appearance) => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    document.documentElement.dataset.theme = appearance;
    vi.stubGlobal("innerWidth", width);
    const before = document.body.innerHTML;
    beginDecode();
    await decoded();
    expect(link.getAttribute("data-xm-fold")).toBe("active");
    expect(window.innerWidth).toBe(width);
    expect(document.documentElement.lang).toBe(lang);
    expect(document.documentElement.dir).toBe(dir);
    expect(document.documentElement.dataset.theme).toBe(appearance);
    animationEnd();
    expect(document.body.innerHTML).toBe(before);
    delete document.documentElement.dataset.theme;
  });
});
