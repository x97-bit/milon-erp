import { readFileSync } from "node:fs";
import { initialHtml } from "./initialHtml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { afterPrimaryContent } from "../client/src/lib/afterPrimaryContent";

const render = initialHtml(readFileSync("client/index.html", "utf8"),
  '"assets/Login-abcdef.js","assets/Landing-zyx123.js","assets/Login-ab12.css","assets/Inventory-old.js"');
const html = render("/");

describe("initial public resources", () => {
  it("aliases Cairo to the existing variable Milon Cairo file without Google requests", () => {
    const identity = readFileSync("client/src/styles/milon-identity.css", "utf8");
    const font = "/milon-brand/media/fe356932d23e9a9a74f667a0.woff2";
    expect(identity).toContain(`url("${font}")`);
    expect(html).toContain(`font-family: "Cairo"`);
    expect(html).toContain("font-weight: 200 1000");
    expect(html).toContain("font-display: swap");
    expect(html).toContain(`href="${font}"`);
    expect(html).toMatch(/as="font"\s+type="font\/woff2"\s+crossorigin/);
    expect(html).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  });

  it.each(["/", "/landing", "/login", "/dashboard", "/blog"])(
    "only preloads the primary image on landing routes: %s", pathname => {
      const doc = render(pathname);
      const home = pathname === "/" || pathname === "/landing";
      expect(doc.includes('as="image" fetchpriority="high" href="/milon-brand/media/0eb970a16d6054da71008079.webp"')).toBe(home);
      expect(doc.includes('/assets/Login-abcdef.js')).toBe(pathname === "/login");
      expect(doc.includes('/assets/Login-ab12.css')).toBe(pathname === "/login");
      expect(doc.includes('/assets/Landing-zyx123.js')).toBe(home);
      expect(doc).not.toContain('Inventory-old');
    },
  );

  it("keeps the hero chunk separate and swaps the accessible placeholder on resolution without a timer", () => {
    const source = readFileSync("client/src/App.tsx", "utf8");
    const landing = source.slice(source.indexOf("function Landing()"), source.indexOf("// Lazy load Home"));
    expect(landing).toContain('void import("./pages/Landing").then');
    expect(landing).toContain("if (!page) return <PageLoader />");
    expect(landing).toContain("if (active) setPage(module)");
    expect(landing).toContain("throw failure.error");
    expect(landing).not.toMatch(/setTimeout|requestIdleCallback/);
  });

  it("preserves SEO, server head insertion anchor and privacy-aware analytics", () => {
    expect(html).toContain('<link rel="canonical"');
    expect(html.match(/type="application\/ld\+json"/g)).toHaveLength(5);
    expect(html).toContain("<noscript>");
    expect(html).toContain("</head>");
    expect(html).toContain('data-do-not-track="true"');
    expect(html).toContain('src="%VITE_ANALYTICS_ENDPOINT%/umami"');
  });
});

describe("monitoring scheduling", () => {
  let ready: boolean;
  let mutation: () => void;
  let disconnect: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    ready = false;
    mutation = () => {};
    disconnect = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/login" } });
    vi.stubGlobal("document", {
      querySelector: vi.fn(() => ready ? {} : null),
      getElementById: () => ({}),
    });
    vi.stubGlobal("MutationObserver", class {
      constructor(callback: () => void) { mutation = callback; }
      observe() {}
      disconnect() { disconnect(); }
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("does not import monitoring during a lazy-route loader or immediately on idle", () => {
    const start = vi.fn();
    const idle = vi.fn();
    window.requestIdleCallback = idle;
    afterPrimaryContent(start);
    vi.advanceTimersByTime(1_500);
    expect(idle).not.toHaveBeenCalled();
    ready = true;
    mutation();
    mutation();
    vi.advanceTimersByTime(2_499);
    expect(idle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(idle).toHaveBeenCalledTimes(1);
    expect(idle).toHaveBeenCalledWith(start, { timeout: 3_000 });
    expect(disconnect).toHaveBeenCalledOnce();
    idle.mock.calls[0][0]();
    expect(start).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(20_000);
    expect(idle).toHaveBeenCalledOnce();
  });

  it("eventually starts once even if the route never mounts and idle API is absent", () => {
    const start = vi.fn();
    afterPrimaryContent(start);
    vi.advanceTimersByTime(10_499);
    expect(start).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(start).toHaveBeenCalledOnce();
    mutation();
    vi.advanceTimersByTime(20_000);
    expect(start).toHaveBeenCalledOnce();
  });

  it("gives other routes the same content grace period without observing them", () => {
    window.location.pathname = "/dashboard";
    const start = vi.fn();
    afterPrimaryContent(start);
    vi.advanceTimersByTime(2_499);
    expect(start).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(start).toHaveBeenCalledOnce();
    expect(document.querySelector).not.toHaveBeenCalled();
  });
});
